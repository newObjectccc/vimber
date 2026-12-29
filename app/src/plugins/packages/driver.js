import { tr, language } from '../../i18n.js';
import { esc } from '../../ansi.js';
import { icon, button, small, errorBox } from '../ui.js';
import { packageCall, reference } from './catalog.js';
import { projectData, scopedCards, changes, readEndpoint } from './context.js';
import { compilePanel } from './ui.js';
import { validateGrants } from './manifest.js';
import './panel.css';

const runningWrites = new Map();

// Each open gets a new owner. Async loads, file picks, fetches and saves
// check that owner before touching the page. No work runs while unmounted.
class Panel {
  constructor(h) {
    this.h = h;
    this.spec = h.spec;
    this.permissions = [];
    this.controller = new AbortController();
    this.busy = true;
  }

  get closed() { return this.controller.signal.aborted; }

  close() {
    this.controller.abort();
    this.vm?.stop();
    this.vm = null;
    this.controls = null;
  }

  async open() {
    const { h, spec } = this;
    h.page.innerHTML = `<header class="vc-head vp-head">
      <h1>${icon(spec.view.icon,20)}${esc(spec.view.title)}</h1><span class="vc-head-note">${tr('Standalone plugin · v{0}', esc(spec.version))}</span>
      <span class="vc-spacer"></span>
      ${button('permissions',tr('Permissions'),'shield','quiet')}
      ${small('refresh',tr('Refresh · R'),'sync')}${small('manage',tr('Manage plugins'),'plugin')}${small('close',tr('Back · Esc'),'x')}
    </header><main class="vc-page-body"><div class="vp-root vp-stack" aria-busy="true">
      <div class="vc-blank" role="status">${tr('Starting plugin…')}</div></div></main>`;
    this.root = h.page.querySelector('.vp-root');
    try {
      await runningWrites.get(spec.id);
      if (this.closed) return;
      const [source, { sandbox }] = await Promise.all([
        packageCall(h,'load',reference(spec)), import('./sandbox.js'),
      ]);
      if (this.closed) return;
      this.permissions = validateGrants(spec.permissions, source.grants);
      this.storage = source.storage;
      this.vm = sandbox();
      await this.vm.start(source.code);
      if (this.closed) return;
      this.previous = projectData(h.host, this.permissions);
      await this.update([{ type:'open' }], this.previous);
    } catch (error) { this.fail(error); }
  }

  fail(error) {
    if (this.closed) return;
    this.close();
    this.root.setAttribute('aria-busy','false');
    this.root.innerHTML = `<div class="vp-panel">
      <h2>${tr('Plugin stopped')}</h2>${errorBox(error.message || error)}
      <div class="vc-actions">${button('retry',tr('Retry'),'sync','primary')}${button('manage',tr('Manage plugins'),'plugin','outline')}</div></div>`;
    this.h.host.guide();
  }

  async save(data) {
    if (!this.permissions.includes('storage') || JSON.stringify(this.storage) === JSON.stringify(data)) return;
    const { h, spec } = this;
    const write = packageCall(h,'save',{ ...reference(spec), data });
    runningWrites.set(spec.id, write);
    try { await write; this.storage = data; }
    finally { if (runningWrites.get(spec.id) === write) runningWrites.delete(spec.id); }
  }

  async update(events, data = projectData(this.h.host, this.permissions)) {
    this.busy = true;
    this.root.setAttribute('aria-busy','true');
    try {
      for (const event of events) {
        const ctx = { event, permissions:this.permissions, ...data, language };
        if (this.permissions.includes('storage')) ctx.storage = this.storage;
        const result = await this.vm.send(ctx);
        if (this.closed) return;
        const controls = compilePanel(result.ui, ctx, this.spec.endpoints);
        await this.save(result.storage);
        if (this.closed) return;
        this.paint(controls, event.type);
      }
    } catch (error) { this.fail(error); }
    finally {
      this.busy = false;
      if (!this.closed) this.root.setAttribute('aria-busy','false');
    }
  }

  values() {
    const inputs = this.root.querySelectorAll('[data-panel-field]');
    return Object.fromEntries([...inputs].map(input => [input.dataset.panelField,input.value]));
  }

  paint(controls, type) {
    const { root } = this;
    const scroll = root.parentElement.scrollTop;
    const values = this.values();
    const active = document.activeElement;
    const focused = root.contains(active) ? active.dataset : null;
    const prior = this.controls?.actions[focused?.index];
    const selection = focused?.panelField && [active.selectionStart,active.selectionEnd];
    root.innerHTML = controls.html || `<div class="vc-blank">${tr('Plugin returned no displayable content')}</div>`;
    this.controls = controls;
    for (const input of root.querySelectorAll('[data-panel-field]')) {
      const id = input.dataset.panelField;
      if (type !== 'action' && Object.hasOwn(values,id)) input.value = values[id];
      if (id === focused?.panelField) {
        input.focus({ preventScroll:true });
        input.setSelectionRange(...selection);
      }
    }
    if (prior) {
      const index = controls.actions.findIndex(a => a.type === prior.type && a.id === prior.id && a.index === prior.index);
      if (index >= 0) root.querySelector('[data-index="' + index + '"]')?.focus({ preventScroll:true });
    }
    root.parentElement.scrollTop = scroll;
    this.h.host.guide();
  }

  tick() {
    // AppKit marks a covered but mounted window hidden. Its host polls still
    // contain real transitions. Leaving this panel disposes the guest instead.
    if (this.closed || this.busy || this.h.dialog.open || !this.spec.events.length ||
        this.root.contains(document.activeElement) && document.activeElement.matches('input')) return;
    const data = projectData(this.h.host, this.permissions);
    const events = changes(this.spec.events,this.previous,data);
    this.previous = data;
    if (events.length) void this.update(events,data);
  }

  target(id) {
    if (!this.permissions.includes('sessions.read')) return;
    return scopedCards(this.h.host.state).find(c => c.id === id);
  }

  async select(control) {
    if (this.closed || this.busy || !control || this.h.dialog.open) return;
    const { h, spec } = this;
    if (control.type === 'action') {
      return this.update([{ ...control, values:this.values() }]);
    }
    if (control.type === 'file' && this.permissions.includes('files.pick')) {
      this.busy = true;
      try {
        const file = await h.host.invoke('choose_plugin_file',{bundle:false});
        if (!this.closed && file) await this.update([{ type:'file', name:file.name, content:file.content }]);
      } finally { this.busy = false; }
      return;
    }
    if (control.type === 'network' && this.permissions.includes('network.read')) {
      const url = spec.endpoints[control.index];
      h.ask(tr('Allow this one-time read?'), `<p>${tr('{0} requests up to 64 KB of public text from this fixed URL.', esc(spec.view.title))}</p>
        <pre class="vc-code">${esc(url)}</pre><p class="vc-sub">${tr('No credentials or plugin data will be sent. The site will see your network address.')}</p>`,
      tr('Read once'), async () => {
        if (this.closed) return;
        const request = new AbortController();
        const abort = () => request.abort();
        this.controller.signal.addEventListener('abort',abort,{ once:true });
        const timer = setTimeout(abort,10000);
        try {
          const content = await readEndpoint(url,request.signal);
          if (!this.closed) await this.update([{ type:'network', index:control.index, content }]);
        } catch (error) {
          throw Error(tr('Read failed. Check the network and source CORS settings.') + error.message);
        } finally {
          clearTimeout(timer);
          this.controller.signal.removeEventListener('abort',abort);
        }
      });
      return;
    }
    const target = this.target(control.id);
    if (!target) throw Error(tr('Session moved or closed. Refresh the plugin.'));
    if (control.type === 'session' && this.permissions.includes('sessions.open')) {
      h.exit();
      h.host.read(target);
    } else if (control.type === 'terminal' && this.permissions.includes('terminal.open')) {
      h.ask(tr('Interact with this session?'), `<p>${tr('{0} suggests opening “{1}”. This may wake the session. The plugin cannot receive terminal content or send keystrokes.', esc(spec.view.title), esc(h.host.title(target)))}</p>`,
        tr('Start interacting'), async () => {
          if (this.closed || this.target(control.id) !== target || h.host.inputBusy(target) ||
              target.planned || ['planned','starting','blocked'].includes(h.host.status(target))) {
            throw Error(tr('This session can’t be used now. Check its status on the canvas.'));
          }
          h.exit();
          await h.host.terminal(target.id,false);
        });
    }
  }

  async act(op, index) {
    const { h } = this;
    if (op === 'close') return h.exit();
    if (op === 'manage') return h.manage();
    if (op === 'retry' || op === 'refresh' && this.closed) return h.open(this.spec);
    if (op === 'permissions') {
      const { editPermissions } = await import('./manager.js');
      if (h.spec === this.spec && h.panel === 'extension' && !h.dialog.open) editPermissions(h,this.spec);
    } else if (op === 'refresh' && !this.busy) {
      await this.update([{type:'refresh'}]);
    } else if (op === 'panel-action') {
      await this.select(this.controls?.actions[index]);
    }
  }

  key(e) {
    if (this.h.dialog.open || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.target?.closest?.('input,textarea,select')) {
      if (e.key !== 'Enter' || !e.target.dataset.panelField) return false;
      e.preventDefault();
      if (!this.closed && !this.busy && !e.repeat) void this.update([{type:'action', id:e.target.dataset.panelField, values:this.values()}]);
      return true;
    }
    const shortcut = this.controls?.keys.get(e.key);
    if (e.key !== 'R' && !shortcut) return false;
    e.preventDefault();
    if (!e.repeat) void this.act(shortcut ? 'panel-action' : 'refresh',shortcut?.index).catch(e => this.h.notice(e,true));
    return true;
  }

  shortcuts() {
    return [...(this.controls?.keys || [])].map(([k,action]) => [k, action.title]);
  }
}

export default {
  kind:'panel', panel:'extension',
  create(h) {
    let view;
    return {
      inputScope:'stationInput', returnFromReader:true,
      open() { view = new Panel(h); void view.open(); },
      close() { view?.close(); view = null; },
      back: () => h.exit(),
      sessionsChanged: () => view?.tick(),
      key: e => view?.key(e),
      action: (op, data) => view?.act(op,data.index).catch(error => h.notice(error,true)),
      guide: () => ({ name:'PLUGIN', color:'blue', keys:[...(view?.shortcuts() || []).slice(0,4),['R',tr('Refresh')],['Space',tr('Menu')],['Esc',tr('Back')],['?',tr('Help')]] }),
      get helpTitle() { return tr('Standalone plugin'); },
      help: () => [...(view?.shortcuts() || []),['R',tr('Reload authorized data')],['Space P',tr('Permissions, updates or removal')],['Esc',tr('Return to canvas')]],
    };
  },
};
