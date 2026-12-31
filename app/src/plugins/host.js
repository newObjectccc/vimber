import { commandKey, onlyCommand } from '../platform.js';
import { tr, language } from '../i18n.js';
import { esc } from '../ansi.js';
import { tabWithin } from '../focus.js';
import { keyHint } from '../bindings/runtime.js';
import { resolvePlugins, SERVICES, localRouting } from './registry.js';
import { inbox, pendingCounter, defaults, emptyData, matching, worker, closed, phaseName, sourceName } from './inbox.js';
import { sandbox } from './demo.js';
import { briefing } from './brief.js';
import { dayKey } from './deadlines.js';
import { MANAGE } from './menu.js';
import './appearance.css';
import { fullCatalog } from './official/catalog.js';
import { checkUpdates, updateTick, updateCount, managerKey } from './official/updates.js';
import { syncDrivers } from './official/runtime.js';
import { loadSources } from './sources/runtime.js';
import { sessionPairs } from './paired-sessions.js';
import { createDrivers } from './drivers.js';
import { sessionActions } from './contributions.js';
import { CanvasLinks } from './canvas.js';
import { icon, button, small, errorBox } from './ui.js';
import './station.css';
import './today.css';

// All contributions share the same host adapter. Plugin manifests have no
// reference to the bridge, native APIs, terminal, or the user's token store.
export class PluginHost {
  constructor(root, host) {
    this.root = root;
    this.host = host;
    this.registry = resolvePlugins([]);
    this.switches = {};
    this.real = emptyData();
    this.pendingCount = pendingCounter(this.real);
    this.canvas = new CanvasLinks();
    this.samples = new Map();
    this.dayCache = new Map();
    this.insights = new Map();
    this.jobs = new Map(); this.briefErrors = new Map();
    this.forms = new Map(); this.replyDrafts = new Map();
    this.syncErrors = new Map();
    this.syncingSources = new Set();
    this.tab = 'all'; this.search = ''; this.panel = ''; this.demo = false;
    root.innerHTML = '<div class="vc-page"></div><div class="vc-toast" role="status" hidden></div><dialog class="vc-modal"></dialog>';
    this.page = root.querySelector('.vc-page');
    this.dialog = root.querySelector('dialog');
    this.toast = root.querySelector('.vc-toast');
    this.drivers = createDrivers(this);
    this.page.addEventListener('click', e => {
      this.cancelLeader();
      const el = e.target.closest('[data-op]');
      // A pointer click should not capture the next Space leader. Tabbing
      // between buttons retains the platform's Space activation.
      if (e.detail && el && document.activeElement === el) el.blur();
      if (el && !el.disabled) {
        if (this.driver?.action) this.driver.action(el.dataset.op, el.dataset);
        else this.act(el.dataset.op, el.dataset);
      }
    });
    this.page.addEventListener('change', e => this.change(e.target));
    const filter = e => {
      if (e.isComposing || e.target.dataset.field !== 'search' || e.target.value === this.search) return;
      this.search = e.target.value; this.selected = ''; this.paint({ top: true, scroll: true });
    };
    this.page.addEventListener('input', filter);
    this.page.addEventListener('compositionend', filter);
    this.dialog.addEventListener('click', e => {
      if (e.target.closest('[data-op="dismiss"]') && !this.submitting) this.dialog.close();
      const original = e.target.closest('[data-op="original"]');
      if (original && !this.demo && !this.submitting) {
        this.rpc('original',{id:original.dataset.id,version:original.dataset.version}).catch(err => {
          if (this.dialog.open) this.dialog.querySelector('.vc-dialog-error').innerHTML = errorBox(err);
        });
      }
      const suggestion = e.target.closest('[data-fill]');
      const goal = this.dialog.querySelector('[name=goal]');
      if (suggestion && goal) { goal.value = suggestion.dataset.fill; goal.focus(); }
    });
    this.dialog.addEventListener('keydown', e => {
      if (this.panel === 'manager') tabWithin(this.dialog,e);
    });
    this.dialog.addEventListener('cancel', e => { if (this.submitting) e.preventDefault(); });
    this.dialog.addEventListener('submit', e => this.submit(e));
    this.dialog.addEventListener('close', () => {
      if (this.dialog.open) return;
      this.dialog.innerHTML = ''; this.onSubmit = null; this.canSubmit = null;
      this.driver?.dialogClosed?.();
    });
  }

  get visible() { return !!this.panel; }
  get daily() { return this.spec?.view.kind === 'dailyBrief'; }
  get home() { return this.forSpec(this.spec)?.panel || (this.daily ? 'today' : 'inbox'); }
  forSpec(p) { return this.drivers.get(p?.view.kind); }
  get driver() {
    const d = this.forSpec(this.spec);
    return d?.panel === this.panel ? d : null;
  }
  // Drivers own page-local listeners and work. Always close the previous
  // instance before a switch, reload, settings round trip or uninstall.
  mount(args = { resume: true }) {
    const driver = this.driver;
    if (!driver || this.mounted === driver) return;
    this.unmount();
    this.mounted = driver;
    driver.open(args);
  }
  unmount() {
    const mounted = this.mounted;
    this.mounted = null;
    mounted?.close();
  }
  get activeDrivers() {
    return new Set(this.registry.active.map(p => this.forSpec(p)).filter(Boolean));
  }
  inputScope(input) {
    if (this.dialog.open) return this.driver?.dialogScope || 'stationDialog';
    if (this.driver?.editing?.()) return this.driver.editorScope;
    if (input) return this.driver?.inputScope || (this.driver ? 'pluginSearch' : 'stationInput');
    return ['today','inbox','handoff'].includes(this.panel) ? this.panel : 'plugin';
  }
  ownsScope(scope) {
    return scope === 'plugin' || scope === 'pluginSearch' || !!this.driver &&
      (scope === this.driver.dialogScope || scope === this.driver.editorScope);
  }
  get readerReturn() { return this.panel === 'today' || this.driver?.returnFromReader ? this.panel : null; }
  localKey(e) {
    if (this.panel === 'manager' && !this.dialog.open) return managerKey(this,e);
    if (this.dialog.open) return this.driver?.dialogKey?.(e);
    return this.driver?.key?.(e);
  }
  leave() { if (!this.driver?.leave?.()) this.exit(); }
  get sessionActions() { return sessionActions(this.registry.active); }
  rowActions(actions) {
    actions.splice(2, 0, ...this.sessionActions.map(({ key, command, label, icon }) => ({ key, command, label, icon })));
    return actions;
  }
  runRowAction(command) {
    const action = this.sessionActions.find(a => a.command === command);
    if (!action) return false;
    this.open(action.plugin);
    return true;
  }
  decorateGuide(hints, view) {
    for (const a of this.sessionActions) {
      const key = ['NORMAL','SIDEBAR'].includes(hints.name) ? keyHint('plugin.'+a.plugin.id, a.plugin.keys.open?.replace('<Space>', 'Space ') || '') :
        ['READ','AGENT','NVIM','YAZI'].includes(hints.name) && view?.tool !== 'markdown' ? keyHint('app.'+a.command,a.display) : '';
      if (key) hints.keys.splice(3, 0, [key,a.hint]);
    }
  }
  guide() {
    if (this.panel === 'manager') return {name:'PLUGIN',color:'blue',keys:[['u',tr('Check for updates')],['j k',tr('Move')],['Tab',tr('Switch action')],['Enter',tr('Select')],['Esc',tr('Back')]]};
    const own = this.driver?.guide?.();
    if (own) return own;
    const keys = this.panel === 'today' ? [['j k', tr('Select')], ['Enter', tr('Next step')], ['l', tr('Original')], ['/', tr('Search')], ['g',tr('AI planning')], ...(this.demo ? [] : [['⌘V',tr('Paste')]])] :
      this.panel === 'handoff' ? [['⌘↵',tr('Preview')]] :
      this.panel === 'inbox' ? [['j k', tr('Select')], ['/', tr('Search')], ['Enter', tr('Locate')], ['⌘↵', tr('Preview')], ['a', tr('Add')]] : [];
    return { name: this.panel === 'flow' ? 'FLOW' : 'PLUGIN', color: 'blue', keys: [...keys, ['Space',tr('Menu')], ['Esc', tr('Back')], ['?', tr('Help')]] };
  }
  helpGroups() {
    const rows = [...this.registry.active.map(p => [':' + p.command + '  ' + (p.keys.open || ''), p.view.title]),
      [':plugins  Space P', tr('Plugins · Install, enable, disable and reload')],
      ['Space C  :colorscheme', tr('Preview and choose a theme · Follow system')],
      ['Space t  Space e', tr('Change window opacity · Show or hide sidebar')],
      ['Space ,  :set', tr('Edit appearance · View or try settings')],
      ['⌘;  Esc', tr('Canvas · Go up a level')]];
    for (const a of this.sessionActions) rows.splice(1, 0, [a.display, a.label + ` ${tr('· Canvas, reader or terminal')}`]);
    for (const d of this.activeDrivers) if (d.helpWhenHidden) rows.push(...d.help());
    if (this.registry.active.some(p => ['dailyBrief', 'taskList'].includes(p.view.kind))) rows.push(
      [tr('Today  j k  Enter  l'), tr('Select · Next step · View original or session')],
      [tr('Today  ⌘V'), tr('Paste text and preview it before adding to Today')],
      [tr('Today  g  a  s  /'), tr('Organize Today · Paste request · Later · Search all material')],
      [tr('All material  j k  /  Enter  ⌘↵'), tr('Select · Search · Locate · Preview assignment')]);
    const active = this.driver?.helpTitle && this.driver.help?.();
    return { rows, extra: active?.length ? [[this.driver.helpTitle, active]] : [] };
  }
  get arranging() { return this.jobs.get(this.spec?.id); }
  get organizing() { return !!this.arranging; }
  get briefError() { return this.briefErrors.get(this.spec?.id); }
  get run() { return this.data.runs.find(r => r.id === this.runId); }
  get canDemo() { return this.spec?.opts?.sources.some(s => Object.hasOwn(SERVICES, s)); }
  get feeds() { return this.real.feeds.filter(f => this.spec?.opts?.sources.includes(f.source)); }
  get syncing() { return this.syncingSources.size > 0; }
  get data() { return this.demo ? this.sample.data : this.real; }
  get state() { return this.demo ? this.sample.state : this.host.state; }
  get routing() {
    return this.demo ? { ...this.spec, opts: { ...this.spec.opts, workspaceByProject: { PAY: 'checkout', WEB: 'storefront' } } }
      : localRouting(this.spec, this.host.state);
  }
  get agents() { return this.host.agents().map(a => this.demo ? { ...a, available: true } : a); }
  status(c) { return this.demo ? c.status : this.host.status(c); }
  rpc(op, args = {}) { return this.host.invoke('plugin_host', { request: { api: 1, op, ...args } }); }

  async start() {
    try { await this.reload(); void checkUpdates(this); }
    catch (e) { this.error = String(e); this.host.notice(tr('Plugin load failed · :plugins to retry')); }
  }

  languageChanged() {
    this.dayCache.clear();
    for (const { driver } of this.officialDrivers?.values() || []) driver.setLanguage?.(language);
    this.paint({ scroll:true });
  }

  reload() {
    // Serialize native menu refreshes with an install or settings change.
    const prior = this.reloading || Promise.resolve();
    const pending = prior.catch(() => {}).then(() => this.loadCatalog())
      .finally(() => { if (this.reloading === pending) this.reloading = null; });
    return this.reloading = pending;
  }

  async loadCatalog() {
    const { files, switches, offline, official } = await fullCatalog(this);
    const prior = this.home;
    this.unmount();
    this.files = files;
    this.switches = switches;
    for (const row of official.states.values()) {
      const old = this.official?.get(row.id);
      if (old && old.revision === row.revision && !row.updates.queued &&
          old.pack?.version === row.pack?.version) {
        row.offer = old.offer; row.checked = old.checked; row.updateError = old.updateError;
      }
    }
    this.registry = await syncDrivers(this, official, files, switches);
    this.sourceError = '';
    try { this.sourcePackages = await loadSources(this); }
    catch (e) { this.sourcePackages = []; this.sourceError = String(e.message || e); }
    this.dayCache.clear();
    this.error = '';
    if (this.spec) this.spec = this.registry.active.find(p => p.id === this.spec.id);
    if (!this.spec) {
      this.demo = false;
      this.returnPanel = '';
      if (this.visible && this.panel !== 'manager') this.panel = 'manager';
    } else if (this.home !== prior) {
      if (this.panel === 'manager') this.returnPanel = '';
      else this.panel = this.home;
    }
    // A station sync error must not leave a newly installed panel unmounted.
    if (!offline) {
      try { await this.refresh(); }
      catch (e) { this.error = `${tr('Work Station sync failed ·')} ` + String(e); }
    }
    if (this.visible && (offline || this.error || this.driver && !this.mounted)) this.paint();
    this.host.render();
  }

  async refresh(poll = false) {
    const data = await this.rpc('snapshot', { since: poll ? this.real.revision : null });
    if (!data || data.revision < this.real.revision) return;
    this.real = data;
    this.pendingCount = pendingCounter(data);
    // Projection survives disabling a view. A previously managed session
    // keeps its resume and ownership checks even when its UI is unavailable.
    const projected = sessionPairs(data.launches, data.delegations);
    this.canvas.replace(this.host.state, [...projected, ...data.runs]);
    for (const d of this.activeDrivers) d.update?.(data);
    if (this.visible && (!this.demo || this.panel === 'manager')) this.paint();
    this.host.render();
  }

  tick() {
    updateTick(this);
    for (const d of this.activeDrivers) d.tick?.();
    if (this.panel === 'today' && !this.demo && !this.syncing && !this.dialog.open && !document.hidden &&
        Date.now() - this.lastDaySync > 5 * 60 * 1000) {
      void this.syncAll(true);
    }
    if (this.polling || (!this.real.runs.some(worker) && ![...this.activeDrivers].some(d => d.polling?.()))) return;
    this.polling = this.refresh(true).catch(e => this.notice(e, true)).finally(() => { this.polling = null; });
  }

  // The sidebar renders on every keystroke. Recompute an inbox only when its
  // snapshot, clock, session signals or per-view preferences actually change.
  dayFor(spec, demo = false) {
    const state = demo ? this.sample.state : this.host.state, now = demo ? this.sample.now : Date.now();
    const status = demo ? c => c.status : this.host.status;
    const result = this.insights.get(spec.id);
    if (result && result.day !== dayKey(now)) this.insights.delete(spec.id);
    const insights = demo ? this.sample.insights : this.insights.get(spec.id)?.entries;
    const build = () => briefing({ data: demo ? this.sample.data : this.real,
      state, spec: demo ? this.routing : localRouting(spec, state), status, detail:demo ? undefined : this.host.detail, now, insights });
    if (demo) return build();
    const stamp = JSON.stringify([Math.floor(now / 60000), new Date(now).getTimezoneOffset(), state.ws,
      state.workspaces.map(w => [w.name,w.path]),state.cards.filter(c => !c.kind).map(c => {
        // A planned namesake can change a visible session's canvas number.
        if (c.planned && !c.deliveryPending) return [c.id,c.title,c.ws,c.agent];
        const s = status(c);
        return [c.id,c.title,c.ws,c.agent,c.kind,c.planned,!!c.deliveryPending,!!c.draft,c.stationRun,
          s,this.host.detail?.(c),s === 'waiting' ? c.preview : null];
      })]);
    const old = this.dayCache.get(spec.id);
    if (old && old.stamp === stamp && old.data === this.real && spec === old.spec &&
        old.insights === insights && old.memory === state.pluginDay && old.routes === state.pluginRoutes &&
        old.responses === state.pluginResponses) return old.value;
    const value = build();
    this.dayCache.set(spec.id, { stamp, spec, insights, data: this.real, memory: state.pluginDay, routes: state.pluginRoutes, responses:state.pluginResponses, value });
    return value;
  }

  sessionsChanged() {
    this.mounted?.sessionsChanged?.();
    if (this.panel !== 'today' || this.demo || !this.views || this.dialog.open || this.acting) return;
    if (this.day !== this.dayFor(this.spec)) this.paint();
  }

  get bindings() { return this.canvas.bindings; }
  session(card) { return this.canvas.rule(card); }
  revealOwner(card) {
    const owner = this.canvas.owner(card);
    if (owner) this.openLink(owner);
    else this.manage();
  }
  openLink(id) { this.showRun(id, true); }
  rows() {
    return this.registry.active.map(p => ({ type: 'plugin', key: 'plugin:' + p.id, plugin: p }));
  }
  shortcuts() {
    return [...this.registry.active.filter(p => p.keys.open).map(p => [p.keys.open.at(-1), p.view.title]), ['P', tr('Plugin manager')]];
  }
  sidebar(row, selected) {
    const p = row.plugin;
    const active = this.visible && this.panel !== 'manager' && this.spec?.id === p.id;
    const daily = p.view.kind === 'dailyBrief';
    const driver = this.forSpec(p);
    const count = driver ? driver.count?.() || 0 :
      daily ? this.dayFor(p, active && this.demo).count :
      active && this.demo ? inbox(this.data, p).pending.length : this.pendingCount(p);
    const caption = driver?.caption && count ? ` · ${driver.caption(count)}` : count ? ` ${daily ? tr('· {0} tasks and sessions awaiting replies', count) : count === 1 ? tr('· 1 task') : tr('· {0} tasks', count)}` : '';
    const shortcut = keyHint('plugin.' + p.id,p.keys.open ? 'Space ' + p.keys.open.at(-1) : '');
    const label = esc(`${p.view.title} · :${p.command}${shortcut ? ' · ' + shortcut : ''}${caption}`);
    return `<button type="button" tabindex="-1" class="row vc-entry${active ? ' on' : ''}${selected ? ' sel' : ''}" data-plugin="${esc(p.id)}"
      ${active ? 'aria-current="page"' : ''} aria-label="${label}" title="${label}">
      ${icon(p.view.icon)}<span class="t">${esc(p.view.title)}</span>
      ${count ? `<span class="vc-count">${count}</span>` : `<span class="a">${esc(shortcut.replace(/^Space /,'␣ ') || ':' + p.command)}</span>`}
    </button>`;
  }
  manageEntry() {
    const updates = updateCount(this);
    const active = this.panel === 'manager';
    const key = esc(keyHint('menu.plugins','Space P'));
    return `<button type="button" tabindex="-1" class="vc-manage${active ? ' on' : ''}" data-manage
      ${active ? 'aria-current="page"' : ''} aria-label="${tr('Manage plugins{0} · :plugins · {1}', updates ? ` ${tr('· Update available')} ` + updates : "", key)}" title="${tr('Manage plugins{0} · :plugins · {1}', updates ? ` ${tr('· Update available')} ` + updates : "", key)}">${icon('plugin')}
      <span class="t">${tr('Plugins{0}{1}', updates ? '<b class="vu-count">↑ '+updates+'</b>' : '', this.registry.issues.length || this.error ? ` ${tr('· Check configuration')}` : '')}</span><span class="a">${key.replace(/^Space /,'␣ ')}</span></button>`;
  }
  command(name) {
    if (name === 'plugins') { this.manage(); return true; }
    const spec = this.registry.byCommand(name);
    if (!spec) return false;
    this.open(spec);
    return true;
  }
  key(k) {
    if (k === 'P') { this.manage(); return true; }
    const spec = this.registry.byKey(k);
    if (!spec) return false;
    this.open(spec);
    return true;
  }

  menuSelect(id) {
    this.cancelLeader();
    if (id === MANAGE) {
      if (this.panel !== 'manager') this.manage();
      return;
    }
    const spec = this.registry.active.find(p => p.id === id);
    if (spec && !(this.panel === this.home && this.spec === spec)) this.open(spec);
  }

  cancelLeader() {
    if (!this.pendingKey) return;
    this.pendingKey = false;
    this.host.leader?.('Escape');
  }

  open(spec, live = false, launch) {
    if (!spec) return;
    this.unmount();
    const changed = spec.id !== this.spec?.id;
    this.spec = spec;
    this.returnPanel = '';
    if (this.forSpec(spec)) {
      this.demo = false;
      this.panel = this.home;
      this.runId = '';
      this.pendingKey = false;
      this.mount({ launch, resume: false });
      this.enter();
      return;
    }
    if (!this.samples.has(spec.id)) this.samples.set(spec.id, sandbox(spec));
    this.sample = this.samples.get(spec.id);
    const first = !inbox(this.real, spec).all.length && !this.feeds.length && !this.real.runs.length && !this.real.hidden.length;
    // Daily views always open on the user's day. Examples are opt-in.
    this.demo = !this.daily && !live && this.canDemo && first && !this.host.state.pluginLive?.[spec.id];
    this.panel = this.home; this.runId = ''; this.pendingKey = false;
    this.resetDay();
    if (changed || !this.selected) this.resetFilter();
    this.enter();
    if (!this.demo) this.syncAll(true);
  }
  manage() {
    if (this.panel === 'manager') return this.back();
    this.unmount();
    this.returnPanel = this.panel;
    this.panel = 'manager'; this.enter();
  }
  showRun(id, fromCanvas = false, fromManager = false) {
    for (const driver of this.drivers.values()) {
      const launch = driver.launch?.(id,this.real);
      if (!launch) continue;
      const spec = this.registry.active.find(p => this.forSpec(p) === driver);
      if (!spec) return this.host.notice(tr('Enable the matching workflow plugin first'));
      return this.open(spec, false, launch);
    }
    if (this.real.launches?.some(launch => launch.id === id) || this.real.delegations?.some(d => d.id === id))
      return this.host.notice(tr('Install and enable the matching workflow plugin in :plugins'));
    const run = (fromCanvas || fromManager ? this.real : this.data).runs.find(r => r.id === id);
    if (!run) return this.notice(tr('Assignment record not found'), true);
    this.unmount();
    if (fromCanvas || fromManager) {
      this.spec = this.registry.plugins.find(p => p.id === run.plugin) ||
        { id: run.plugin, enabled: false, view: { title: tr('Workflow history') }, opts: { sources: [] } };
      this.demo = false;
    }
    if (this.panel !== 'flow') this.flowBack = this.panel === 'inbox' ? 'inbox' : this.home;
    this.runId = id; this.panel = 'flow'; this.fromCanvas = fromCanvas; this.fromManager = fromManager;
    this.enter();
  }
  enter() {
    this.cancelLeader();
    this.host.enter(); this.paint();
  }
  exit() {
    this.unmount();
    this.cancelLeader();
    this.panel = ''; this.pendingKey = false;
    this.toast.hidden = true; this.page.innerHTML = '';
    this.host.exit();
  }
  back() {
    if (this.driver) return this.driver.back();
    if (this.panel === 'manager') {
      if (this.returnPanel && this.spec?.enabled) {
        this.panel = this.returnPanel; this.returnPanel = '';
        this.mount();
        this.paint(); this.host.render();
      } else this.exit();
      return;
    }
    if (this.panel === 'today') {
      if (this.expanded || this.onlyRisk) {
        if (this.expanded) this.expanded = ''; else this.onlyRisk = false;
        this.paint(); return;
      }
      this.exit(); return;
    }
    let next = this.home;
    if (this.panel === 'flow') {
      if (this.fromManager) { this.panel = 'manager'; this.returnPanel = ''; this.enter(); return; }
      if (this.fromCanvas || !this.spec.enabled) { this.exit(); return; }
      this.tab = 'all'; this.selected = closed(this.run) ? '' : this.runId;
      this.search = ''; this.searching = false;
      next = this.flowBack || this.home;
    } else if (this.panel === 'sources') {
      next = this.sourcesBack || this.home;
    } else if (this.panel === 'inbox') {
      if (this.searching) { this.resetFilter(); this.paint(); return; }
      if (!this.daily) { this.exit(); return; }
    }
    this.panel = next; this.paint(); this.host.render();
  }

  resetDay() {
    this.undoResponse = null; this.copiedReply = '';
    this.expanded = ''; this.cursor = ''; this.onlyRisk = false; this.showMore = false;
    this.showRest = null; this.restLimit = 8; this.dayScroll = 0; this.keyboardDay = false;
  }
  resetFilter() { this.tab = 'all'; this.selected = ''; this.searching = false; this.search = ''; }
  setEnvironment(demo) {
    this.demo = demo;
    if (!demo) {
      this.host.state.pluginLive ||= {};
      this.host.state.pluginLive[this.spec.id] = true;
    }
    this.panel = this.home; this.resetFilter(); this.resetDay(); this.paint(); this.host.render();
    if (!demo) this.syncAll(true);
  }
  visibleRows() { return matching(inbox(this.data, this.spec)[this.tab], this.search); }
  selectedRow() { return this.visibleRows().find(r => r.id === this.selected); }

  loadForm(row) {
    if (!row || row.kind !== 'pending') { this.form = null; return; }
    const id = [this.spec.id, this.demo, row.id].join('/');
    let f = this.forms.get(id);
    if (!f || f.item.version !== row.item.version) {
      const notes = f?.notes || '';
      f = defaults(this.routing, row, this.state); f.notes = notes;
      if (!this.agents.some(a => a.available && a.id === f.agent)) f.agent = this.agents.find(a => a.available)?.id || '';
      this.forms.set(id, f);
    }
    this.form = f;
  }

  paint({ search = false, scroll = false, top = false } = {}) {
    if (!this.visible) return;
    if (this.driver) {
      this.mount();
      this.driver?.paint?.(scroll);
      return;
    }
    if (!this.views) {
      this.page.innerHTML = `<div class="vc-blank" role="status">${tr('Opening…')}</div>`;
      this.loading ||= Promise.all([import('./views.js'), import('./panels.js'), import('./actions.js'), import('./day-actions.js'), import('./packages/gallery.js')])
        .then(([views, panels, actions, daily, gallery]) => {
          this.views = { ...views, ...panels, ...actions, ...daily, ...gallery };
          this.paint();
        }).catch(() => {
          this.loading = null;
          this.page.innerHTML = errorBox(tr('Can’t load the plugin view. Press Esc to go back and retry.'));
        });
      return;
    }
    const { manager, sources, pipeline, header, list, detail, collection } = this.views;
    const positions = new Map([...this.page.querySelectorAll('[data-scroll]')].map(el => [el.dataset.scroll, el.scrollTop]));
    const focused = ['today','manager'].includes(this.panel) && this.page.contains(document.activeElement) && document.activeElement.dataset;
    if (positions.has('day') && this.panel !== 'today') this.dayScroll = positions.get('day');
    if (this.panel === 'manager') {
      this.page.innerHTML = manager(this);
      if (focused?.op) [...this.page.querySelectorAll('[data-op]')].find(b =>
        b.dataset.op === focused.op && b.dataset.id === focused.id && b.dataset.folder === focused.folder)?.focus({preventScroll:true});
    }
    else if (this.panel === 'sources') this.page.innerHTML = sources(this);
    else if (this.panel === 'flow' && this.run) this.page.innerHTML = pipeline(this, this.run);
    else if (this.panel === 'today') {
      this.day = this.dayFor(this.spec, this.demo);
      if (!this.day.risks.length) this.onlyRisk = false;
      this.page.innerHTML = this.views.daily(this,this.day);
      this.views.setCursor(this);
      if (focused?.op) [...this.page.querySelectorAll('[data-op]')].find(b =>
        b.dataset.op === focused.op && b.dataset.id === focused.id)?.focus({ preventScroll:true });
    } else if (this.panel === 'handoff') {
      const row = this.selectedRow();
      if (row?.kind !== 'pending' || row.item.version !== this.form?.item.version) {
        this.panel = this.home; this.paint(); this.notice(tr('Material changed. Check the latest content and assign again.'),true); return;
      }
      this.page.innerHTML = this.views.handoff(this,detail);
    }
    else {
      this.panel = 'inbox';
      const rows = this.visibleRows();
      const row = rows.find(r => r.id === this.selected) || rows[0];
      this.selected = row?.id; this.loadForm(row);
      const input = this.page.querySelector('.vc-search');
      // Replacing the focused input would end an IME composition and move
      // the caret. Keep it mounted through filtering and background sync.
      if (this.searching && input && input === document.activeElement) {
        const group = inbox(this.data, this.spec);
        this.page.querySelector('.vc-head').outerHTML = header(this);
        this.page.querySelector('.vc-pending').textContent = group.pending.length + ` ${tr('Queued')}`;
        this.page.querySelector('.vc-collection').innerHTML = collection(this, group);
        this.page.querySelector('.vc-detail').innerHTML = detail(this);
      } else {
        this.page.innerHTML = header(this) + `<main class="vc-inbox">${list(this)}<section class="vc-detail">${detail(this)}</section></main>`;
      }
    }
    for (const el of this.page.querySelectorAll('[data-scroll]')) {
      if (top && el.dataset.scroll === 'detail') continue;
      el.scrollTop = positions.get(el.dataset.scroll) ?? (el.dataset.scroll === 'day' ? this.dayScroll : 0);
    }
    if (scroll) this.page.querySelector('.vc-item.on')?.scrollIntoView({ block: 'nearest' });
    if (search) {
      const input = this.page.querySelector('[data-field="search"]');
      input?.focus(); input?.setSelectionRange(input.value.length, input.value.length);
    }
  }

  change(input) {
    if (!this.form) return;
    const k = input.dataset.field;
    if (!['workspace', 'card', 'agent', 'review', 'auto', 'isolated'].includes(k)) return;
    this.toast.hidden = true;
    const f = this.form;
    f[k] = input.type === 'checkbox' ? input.checked : input.value;
    if (k === 'workspace') Object.assign(f, { card: '', mapped: false, auto: false, warning: '', picked: true });
    if (k === 'agent') f.auto = false;
    if (!f.auto) f.isolated = false;
    this.paint();
    this.page.querySelector(`[data-field="${k}"]`)?.focus({ preventScroll: true });
    if (k === 'auto' && f.auto) this.page.querySelector('.vc-settings')?.scrollIntoView({ block: 'nearest' });
  }

  notice(text, error = false) {
    if (!this.visible) { this.host.notice(String(text)); return; }
    clearTimeout(this.toastTimer);
    this.toast.classList.toggle('alert', error);
    this.toast.textContent = String(text);
    this.toast.hidden = false;
    this.toastTimer = setTimeout(() => { this.toast.hidden = true; }, error ? 6900 : 3000);
  }

  ask(title, body, ok, onSubmit, destructive = false, canSubmit = null) {
    if (this.dialog.open) return;
    this.onSubmit = onSubmit;
    this.canSubmit = canSubmit;
    this.dialog.setAttribute('aria-label', title);
    this.dialog.innerHTML = `<form><div class="vc-row vc-dialog-top"><h2>${esc(title)}</h2><span class="vc-spacer"></span>${small('dismiss', tr('Close'), 'x')}</div>
      <div class="vc-dialog-body">${body}<div class="vc-dialog-error"></div></div><div class="vc-actions vc-dialog-foot">
      ${button('dismiss', ok ? tr('Cancel') : tr('Close'), '', 'quiet')}
      ${ok ? `<button class="vc-button ${destructive ? 'stop' : 'primary'}" type="submit">${esc(ok)}</button>` : ''}</div></form>`;
    this.dialog.showModal();
    this.dialog.querySelector('input:not([type=checkbox]),textarea')?.focus();
  }

  async submit(e) {
    e.preventDefault();
    if (this.submitting || !this.onSubmit || this.canSubmit?.() === false) return;
    this.submitting = true;
    const form = e.target, values = new FormData(form), submit = form.querySelector('[type="submit"]'), label = submit.textContent;
    form.querySelector('.vc-dialog-error').replaceChildren();
    submit.textContent = tr('Processing…'); submit.disabled = true;
    try {
      await this.onSubmit(values);
      this.dialog.close();
    } catch (error) {
      form.querySelector('.vc-dialog-error').innerHTML = errorBox(error);
      form.querySelector('.vc-dialog-error').scrollIntoView({ block: 'nearest' });
    } finally {
      this.submitting = false; submit.disabled = this.canSubmit?.() === false; submit.textContent = label;
      this.driver?.submitted?.();
    }
  }

  async syncSource(source, config = {}, silent = false) {
    if (this.syncingSources.has(source)) return;
    this.syncingSources.add(source); this.syncErrors.delete(source);
    if (this.panel === 'sources' || (this.panel === 'today' && !this.demo)) this.paint();
    try {
      const result = await this.rpc('sync', { config: { source, ...config } });
      await this.refresh();
      if (!silent) this.notice(sourceName(source) + (result.more ? ` ${tr('Batch synced. More items available.')}` : ` ${tr('Sync complete')}`));
    } catch (error) {
      this.syncErrors.set(source, String(error));
      if (silent) this.notice(sourceName(source) + ' · ' + error, true);
      else throw error;
    } finally {
      this.syncingSources.delete(source);
      if (this.panel === 'sources' || (['today','inbox'].includes(this.panel) && !this.demo)) this.paint();
    }
  }
  async syncAll(auto = false) {
    if (this.panel === 'today' && !this.demo) this.lastDaySync = Date.now();
    const ready = this.spec.opts.sources.filter(source => {
      const feed = this.feeds.find(f => f.source === source);
      return source.startsWith('file.') || (feed?.connected && (!auto || Date.now() - feed.at > 5 * 60 * 1000));
    });
    if (!ready.length && !auto) return this.notice(tr('Connect your account in Sources first.'));
    await Promise.all(ready.map(source => this.syncSource(source, {}, true)));
    if (!auto && ready.every(s => !this.syncErrors.has(s))) this.notice(tr('Sync complete'));
  }

  async act(op, data = {}) {
    if (this.acting || this.dialog.open) return;
    this.toast.hidden = true;
    this.acting = true;
    const trigger = ['dispatch','quick-auto'].includes(op) && this.page.querySelector('[data-op="'+op+'"]');
    const caption = trigger && trigger.innerHTML;
    if (trigger) { trigger.disabled = true; trigger.textContent = tr('Working…'); }
    try {
      if (!this.views) await this.loading;
      if (this.visible && this.views) await this.views.operate(this, op, data);
    }
    catch (error) { this.notice(error, true); }
    finally {
      this.acting = false;
      if (trigger?.isConnected) { trigger.disabled = false; trigger.innerHTML = caption; }
    }
  }

  keydown(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (this.dialog.open) {
      if (this.driver?.dialogKey) return this.driver.dialogKey(e);
      if (commandKey(e) && e.key === 'Enter') { e.preventDefault(); if (!e.repeat) this.dialog.querySelector('form')?.requestSubmit(); }
      return;
    }
    if (!this.pendingKey && this.driver?.key?.(e)) return;
    const input = e.target.closest?.('input,textarea,select');
    if (this.panel === 'today' && !this.demo && !input && !e.target.isContentEditable &&
        onlyCommand(e) && !e.shiftKey && (e.code === 'KeyV' || e.key === 'v')) {
      e.preventDefault(); this.cancelLeader();
      if (!e.repeat) this.act('paste-task');
      return;
    }
    if (commandKey(e) && e.key === 'Enter' && ['inbox','handoff'].includes(this.panel)) {
      e.preventDefault();
      if (e.repeat) return;
      if (this.panel === 'handoff' && this.form.adjusting) this.page.querySelector('[data-op="adjust"]')?.click();
      else if (this.panel === 'handoff') this.act('preview-plan');
      else this.page.querySelector('[data-op="dispatch"],[data-op="pipeline"]')?.click();
      return;
    }
    if (e.metaKey || e.altKey) return;
    if (this.pendingKey) {
      if (['Shift','Control','CapsLock'].includes(e.key)) return;
      e.preventDefault();
      this.cancelLeader();
      if (!input && !e.ctrlKey && !this.key(e.key)) this.host.leader?.(e.key);
      return;
    }
    if (e.key === 'Escape' || (e.ctrlKey && e.key === '[')) {
      e.preventDefault(); this.pendingKey = false;
      if (input && input.dataset.field !== 'search') { input.blur(); return; }
      this.back(); return;
    }
    if (input) {
      if (e.key === 'Enter' && input.dataset.field === 'search') { e.preventDefault(); input.blur(); }
      return;
    }
    if (e.ctrlKey && e.key === 'h') { e.preventDefault(); this.exit(); this.host.side(); return; }
    if (e.ctrlKey) return;
    const k = e.key;
    if (k === ' ' && e.target.tagName !== 'BUTTON') {
      this.pendingKey = true; e.preventDefault(); this.host.leader?.(' '); return;
    }
    if (k === 'q') { e.preventDefault(); this.back(); return; }
    if (k === ':') { e.preventDefault(); this.host.command(); return; }
    if (this.panel === 'today') { this.views?.dayKeydown(this,e); return; }
    if (this.panel !== 'inbox') return;
    if (k === '/') { e.preventDefault(); this.act('search'); return; }
    if (k === 'a') { e.preventDefault(); this.act('add'); return; }
    if (['j', 'k', 'ArrowDown', 'ArrowUp'].includes(k)) {
      e.preventDefault();
      const rows = this.visibleRows(), i = rows.findIndex(r => r.id === this.selected);
      const next = rows[i + (k === 'j' || k === 'ArrowDown' ? 1 : -1)];
      if (next) { this.selected = next.id; this.paint({ scroll: true, top: true }); }
    } else if (k === 'Enter' && e.target.tagName !== 'BUTTON') {
      e.preventDefault();
      if (this.selectedRow()?.run) this.act('pipeline');
      else this.page.querySelector('[data-field="workspace"],[data-op="add"]')?.focus();
    }
  }

  help() {
    if (this.driver) return this.driver.where?.() || this.spec.id;
    if (this.panel === 'manager') return tr('Installation, permissions and updates');
    if (this.panel === 'today') return this.demo ? tr('Today demo · No agent calls') : tr('Today');
    if (this.panel === 'handoff') return tr('Confirm assignment');
    if (this.panel === 'sources') return tr('Sources · Read-only sync');
    if (this.panel === 'flow') return phaseName[this.run?.phase] || tr('Workflow diagram');
    return [this.demo ? tr('Demo') : tr('My tasks'), this.selectedRow()?.item.title].filter(Boolean).join(' · ');
  }
}
