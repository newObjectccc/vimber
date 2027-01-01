import { setLanguage, language, normalizeLanguage } from './language.js';
import { bindShell } from './shell.js';
import { tr, localize } from './i18n.js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { W, H, STEP, OPP, freeSpot, nearest, order, bbox, previewLines, titleFrom } from './model.js';
import { plain, esc, setColors } from './ansi.js';
import { text as setText, html as setHtml, classes, previewCache, cardBody, directions, minimap, agentName, statusChip, questionBadge, questionLabel, replyTime } from './canvas-dom.js';
import { agentState, asItem, singleFlight, needsAttention, resumeCandidate, sessionLabels, unstarted } from './agent-status.js';
import { age, hasUnread, markRead, observeTurn, replyLabel, restoreReplies } from './replies.js';
import { agentChoice, agentMenu, missingAgent } from './agent-picker.js';
import { setupPrompt, welcome } from './welcome.js';
import { tabWithin } from './focus.js';
import './welcome.css';
import './agent-picker.css';
import { TerminalView } from './term.js';
import { htmlButton } from './agent-html.js';
import { agentPasteKey, supportsImagePaste } from './agent-paste.js';
import { linuxDesktop, keyLabel, commandKey as hasCommand, commandAlias } from './platform.js';
import { positionZoom, zoomButton, zoomHeader } from './card-zoom.js';
import './card-zoom.css';
import { ReadView, canReadLog, wrap } from './reader.js';
import { guide, prefixGuide, READ_HELP, TOOL_HELP, KEY_HELP, VISUAL_HELP } from './keys.js';
import { createHelp, HELP_MENU } from './help.js';
import { pathArg, parentPath, folderChoices, dirsHtml } from './project-folders.js';
import { fpsMeter } from './fps.js';
import { createMotion } from './motion.js';
import { createMotionPicker } from './motion-picker.js';
import { KEYS, TEMPLATE, ALPHAS, appearanceFile, appearancePositions, appearanceTarget, keyOf, parseValue, parseConfig, readConfigChange, themeVars, windowColor, fontChain } from './config.js';
import { keyFile, isMap, mapTemplate } from './bindings/map.js';
import { catalog, notes } from './bindings/catalog.js';
import { ariaKeys, asKey, display } from './bindings/notation.js';
import { createBindings, keymap, shortcut, keyHint, bindingText, guideLabels } from './bindings/runtime.js';
import { createSettings, appearanceList, schemeList, fileTabs, files as configFiles } from './bindings/panel.js';
import './style.css';
import './canvas-motion.css';
import { createThemes } from './themes/picker.js';
import { createSessionSwitcher } from './session-switcher.js';
import './session-switcher.css';
import { sidebarModel, sidebarCursor, createSidebar } from './sidebar.js';
import { sidebarFilters, filterBar, emptyFilter, statusOptions, updateCounts } from './sidebar-filters.js';
import './sidebar-filters.css';
import { createSidebarMenu, menuButton, neighborAfterDelete, rowActions } from './sidebar-menu.js';
import './sidebar-menu.css';
import { resourceMonitor } from './resources.js';
import './resources.css';
import { PluginHost } from './plugins/host.js';
import { icon } from './plugins/ui.js';
import { MANAGE, createMenuSync } from './plugins/menu.js';
import { isHostCommand } from './plugins/registry.js';
import { allCards, cardTitles, fixFocus, groupOf, isCover, isNote, members, reveal, visible } from './canvas.js';
import { createSaver } from './saver.js';
import { eyeButton, shownPaths, restoreFilter, projectScene, selection, workspaceHint } from './visibility.js';
import './visibility.css';
import { noteHtml } from './composer.js';
import { createForks } from './fork.js';
import { forkLabel } from './fork-model.js';
import { createKeyboard } from './keyboard.js';
import { isConsensus, consensusGraph, toLayout, fromLayout, pair, connected, supported, setLinked,
  delivery, deliverySummary, connections, linkPath, noteBody, port } from './consensus.js';
import { createLinkPicker, LINK_MENU } from './link-picker.js';
import './consensus.css';

bindShell(document);
const WS_COLORS = ['#fc9867', '#a9dc76', '#ab9df2', '#78dce8', '#ffd866', '#ff6188'];
const bindings = createBindings();
const TOOLS = { i: 'agent', e: 'nvim', y: 'yazi' };
const COLOR = { markdown: 'var(--magenta)', note: 'var(--magenta)', planned: 'var(--blue)', error: 'var(--orange)', blocked: 'var(--orange)', working: 'var(--yellow)', waiting: 'var(--red)', done: 'var(--green)', idle: 'var(--dim)', interrupted: 'var(--magenta)', exited: 'var(--orange)', saved: 'var(--line)', starting: 'var(--blue)' };
let LABEL;
localize(() => {
  LABEL = { markdown: tr('MD Shared context'), note: tr('◇ Note'), planned: tr('○ Not started'), error: tr('✕ Request failed'), blocked: tr('✕ Failed to start'), working: '● working', waiting: '● waiting', done: tr('● Turn complete'), idle: '● idle', interrupted: '● interrupted', exited: tr('✕ Exited'), saved: tr('◌ Suspended'), starting: tr('… Starting') };
});

const $ = id => document.getElementById(id);

/* Everything here is saved to disk. */
const state = { workspaces: [], cards: [], archive: [], groups: [], templates: [], macros: {}, batches: {}, external: null, ws: null, cur: null, curByWs: {}, cams: {}, marks: {}, alpha: 0, mini: true, sideHidden: false, sideSessionsOnly: false, folded: {}, lastView: null, lastAgent: 'claude', fps: false };
/* Everything here is forgotten on quit. */
const rt = {
  mode: 'normal', pane: 'canvas', sideKey: null, toks: [], msg: '', pop: '', search: '', flash: null,
  confirm: null, cmd: null, picker: null, view: null, dirs: null, ctrlBackslash: false,
  cam: { x: 0, y: 0, s: 1 }, back: [], fwd: [], visual: null, recording: null, guide: null, last: null, starting: new Map(),
  links: null, savingLinks: false, creatingNote: false,
  config: {}, configRaw: '', overrides: {}, help: false, copying: [],
};
const files = new Map(); // saved Markdown previews, deliberately not in state.json
const graph = consensusGraph(state);
// Rebuild with the sidebar. Cursor-only navigation reuses the same names.
let titleOf = cardTitles(state.cards);
const snaps = new Map(), statuses = new Map(), nodes = new Map();
const details = new Map(), launchErrors = new Map(), stopping = new Map();
let resumeBatch = null, shuttingDown = false;
let agents = [], userHome = '', configPath = '', themed = [], blur = null, loadingConfig = null, now = Date.now(), guideTimer, polling = null, dirSeq = 0, dirsReady = null;

const term = new TerminalView($('term'), { typed, exit: onExit, guide: () => renderGuide(true) });
const reader = new ReadView($('reader'), invoke, c => {
  // The capture can finish between polls, just before the user presses q.
  if (acknowledgeVisible(c)) render();
});
const showFps = fpsMeter($('fps'));
const previews = previewCache();
let mobile, mcp;
const mobilePanel = $('mobile-panel'), mcpPanel = $('mcp-panel');
const sideMenu = $('side-menu');
const showSideMenu = createSidebarMenu(sideMenu, () => {
  updatePluginMenu();
  renderGuide();
  // The shorter menu hints can clamp scrollTop at the end of a long list.
  // Record that resize even if the menu closes before ResizeObserver runs.
  resizeSidebar();
});
const themePanel = $('theme-picker');
const motionPanel = $('motion-picker');
const panelOpen = () => mobilePanel.open || mcpPanel.open || sideMenu.open || themePanel.open || motionPanel.open || preferences.dialog.open;

/* ---------- lookup ---------- */
const byId = id => state.cards.find(c => c.id === id);
const cur = () => { const c = byId(state.cur); return c && c.ws === state.ws ? c : null; };
const inWs = ws => state.cards.filter(c => c.ws === ws);
const here = () => visible(state);
const scene = () => projectScene(state, ws => visible(state, ws), cards => plugins.canvas.links(cards));
const all = () => allCards(state);
const findCard = id => byId(id) || state.archive.find(c => c.id === id);
const allOrder = () => state.workspaces.flatMap(w => order(inWs(w.path)));
const wsOf = path => state.workspaces.find(w => w.path === path) || { path, name: path.split('/').pop(), color: WS_COLORS[0] };
const kindOf = c => isConsensus(c) ? tr('Shared context') : isNote(c) ? tr('Note') : c.agent;
const statusOf = c => isConsensus(c) ? 'markdown' : isNote(c) ? 'note' : rt.starting.has(c.id) ? 'starting' : launchErrors.has(c.id) ? 'blocked' :
  (!c.stationRun && !c.startedAt && !c.sid && !snaps.get(c.id)?.exists) ? 'planned' : plugins.canvas.status(c, statuses.get(c.id) || 'saved');
const attention = c => needsAttention(statusOf(c), snaps.get(c.id));
const warningOf = c => launchErrors.get(c.id) || snaps.get(c.id)?.warning;
const badge = (c, status) => {
  if (status === 'saved' && unstarted(c)) return tr('◌ Not started');
  const text = details.get(c.id);
  if (text && status === 'exited') return `${tr('✕ Exited ·')} ` + esc(text);
  return (text && ['working', 'waiting', 'error'].includes(status)) ? '● ' + esc(text) : LABEL[status];
};
const kb = createKeyboard({ state, rt, cur, openWorkspace, statusOf, follow, fitAll, move, render,
  confirm, persist, graph, openSession, stopCard, pick, refresh, statuses, snaps, openExternal, renderGuide, canArchive,
  sessionRule: c => plugins.session(c), titleOf: c => titleOf(c), editorTheme: () => themes.editor(),
  sidebarNeighbor: c => neighborAfterDelete(sideModel.rows, c) });
const tilde = p => userHome && p.startsWith(userHome) ? '~' + p.slice(userHome.length) : p;

const forks = createForks({ state, rt, reader, keyboard: kb, agents: () => agents, render, persist, go: goto, tilde });
const forkSource = () => rt.pane === 'side' ? findCard(rt.sideKey) : cur();

const plugins = new PluginHost($('station'), {
  state, invoke, render, tilde, byId, agents: () => agents, status: statusOf, home: '',
  currentSession() {
    const c = rt.mode === 'read' ? reader.card : rt.mode === 'session' ? byId(rt.view.id) :
      rt.pane === 'side' && !rt.sideKey?.startsWith('plugin:') ? findCard(rt.sideKey) : cur();
    return c && !c.kind ? c : null;
  },
  guide: renderGuide,
  title: c => titleOf(c),
  detail(c) { return details.get(c.id) || ''; },
  sessionWarning(c) { return snaps.get(c.id)?.warning; },
  sessionEvent(c) { return snaps.get(c.id)?.eventAt; },
  refreshSessions: refresh,
  dutyBusy: c => rt.view?.id === c.id || rt.mcpBusy || rt.mobileBusy || resumeBatch ||
    !!plugins.session(c).blocked || plugins.canvas.pending(c),
  dutySubmitted: id => kb.edits.submitted(id),
  inputBusy(c) { return !!(rt.recording || state.external?.ids?.includes(c.id) || rt.starting.has(c.id) || stopping.has(c.id) || shuttingDown); },
  notice(text) { rt.msg = text; render(); },
  enter() {
    clearTimeout(guideTimer); rt.guide = null;
    rt.pluginReturn = false; rt.configPanel = null;
    if (rt.mode === 'session') { term.close(); rt.view = null; }
    if (rt.mode === 'read') reader.close();
    Object.assign(rt, { mode: 'plugin', pane: 'canvas', toks: [], pop: '', msg: '', dirs: null });
    render();
  },
  exit() {
    clearTimeout(guideTimer); rt.guide = null;
    document.activeElement?.blur();
    Object.assign(rt, { mode: 'normal', pane: 'canvas', toks: [], pop: '', msg: '' });
    render();
  },
  side() { focusSide(); render(); },
  read(c) { openReader(c); rt.pluginReturn = plugins.home; },
  command() { openCmd(':'); },
  leader(k) {
    clearTimeout(guideTimer); rt.guide = null; rt.toks = [];
    if (k === ' ') { rt.toks = [' ']; suggestKeys(); }
    else if (k === 'C' || k === 't' || k === 'e') {
      leader(k);
      if (k === 't') plugins.notice(rt.msg);
    } else if (k === ',') {
      const panel = plugins.panel;
      plugins.exit(); rt.configPanel = panel; editConfig(); return;
    } else if (k === 'h' || k === '?') { toggleHelp(); return; }
    render();
  },
  async flush() {
    if (!await persist()) throw new Error(tr('Couldn’t save the canvas. Check disk space and try again.'));
  },
  addWorkspace: input => registerWorkspace(input),
  // The on-call form can add a folder without switching the active board.
  registerProject(path) { registerPath(path); render(); },
  showProject(path) {
    const {ws,shownWorkspaces}=state;
    openWorkspace(path);
    render();
    // A failed binding or save should leave the previous shift visible.
    return () => {
      if (state.ws !== path) return;
      openWorkspace(ws,shownWorkspaces);
      render();
    };
  },
  canvas(r) {
    const c = byId(r.card);
    if (!c) return;
    // The canvas has just been unhidden. Do not animate from a stale camera
    // while the web view is occluded or throttling animation frames.
    motion.snap();
    goto(c);
    const link = plugins.canvas.links(here()).find(x => x.run.id === r.id);
    if (link) fitCards([c, link.to]); else follow(true);
    render();
  },
  async terminal(id, copied) {
    await openSession(id);
    if (rt.view?.id === id && copied) {
      rt.msg = tr('Draft copied · Check the input, then press ⌘V to paste · Click the workflow tab above to return to Work Station');
      render();
    }
  },
});

// Native menu and sidebar share active ids and navigation guards. Never
// take focus away from session search, a confirmation, command or client settings.
let syncPluginMenu, menuCache;
const finder = $('session-finder');
function menuAvailable() {
  return initialized && !rt.help && !rt.cmd && !finder.open && !plugins.dialog.open && !panelOpen() &&
    !rt.savingLinks && !rt.mcpBusy && !rt.mobileBusy && !rt.creatingNote && !dragLink &&
    ['normal','plugin','session','read'].includes(rt.mode);
}
function updatePluginMenu(force = false) {
  const active = plugins.panel === 'manager' ? MANAGE : plugins.visible ? plugins.spec?.id : null;
  if (menuCache?.registry !== plugins.registry || menuCache?.keymap !== keymap)
    menuCache = { registry:plugins.registry, active:plugins.registry.active, keymap };
  return syncPluginMenu?.(menuCache,active || null,menuAvailable(),force);
}
async function startPluginMenu() {
  const issue = message => {
    if (message === plugins.menuError) return;
    plugins.menuError = message;
    if (plugins.panel === 'manager' && !plugins.dialog.open) plugins.paint();
  };
  try {
    await listen('vc:plugin-menu', ({ payload }) => {
      if (menuAvailable() && !plugins.acting && !plugins.submitting) plugins.menuSelect(payload);
      updatePluginMenu(true);
    });
    syncPluginMenu = createMenuSync(args => {
      const hint = id => shortcut(id,false,'').replace(/^Space /,'␣ ');
      const entries = args.entries?.map(entry => ({ ...entry, hint:hint('plugin.' + entry.id) })) ?? null;
      return invoke('plugin_menu',{ ...args, entries, language, manager:hint('menu.plugins') });
    }, issue);
    const observer = new MutationObserver(() => updatePluginMenu());
    for (const dialog of document.querySelectorAll('dialog')) observer.observe(dialog,{attributeFilter:['open']});
    await updatePluginMenu();
  } catch (e) { issue(String(e)); }
}

function canVisitSession() {
  return menuAvailable() && !rt.pop && !rt.toks.length && !rt.recording && !rt.guide && !rt.ctrlBackslash &&
    !['config', 'draft'].includes(rt.view?.tool);
}

const resources = resourceMonitor($('resources'), invoke, id => {
  if (canVisitSession() && !plugins.acting && !plugins.submitting) visitSession({ id, archived: false }, true);
});

const switcher = createSessionSwitcher($('session-strip'), finder, {
  state, statusOf, snaps, details, tilde,
  current: () => reader.card?.id || state.cur,
  available: canVisitSession,
  busy: () => plugins.acting || plugins.submitting,
  restore() { if (rt.mode === 'session') term.focus(); },
  toggleSide() {
    state.sideHidden = !state.sideHidden;
    rt.pane = 'canvas';
    render();
    // An occluded WebView can defer ResizeObserver until the window is visible.
    if (rt.mode === 'session') term.fit();
  },
  visit: visitSession,
});

function visitSession(row, locate) {
  const c = findCard(row.id);
  if (!c || row.archived !== state.archive.includes(c)) return;
  const pluginReturn = plugins.readerReturn || rt.pluginReturn;
  if (rt.mode === 'session') closeSession({ covered: true });
  if (rt.mode === 'read') leaveReader();
  if (plugins.visible) plugins.exit();
  rt.pane = 'canvas'; rt.msg = '';
  if (state.cur && state.cur !== c.id) { rt.back.push(state.cur); rt.fwd = []; }
  if (locate) {
    revealSelection = true;
    if (isCover(state, c)) groupOf(state, c).folded = false;
    goto(c); follow(true); render();
  } else {
    // Reading a shelved card must not reopen it or start its agent.
    if (row.archived) openWorkspace(c.ws);
    openReader(c, row.archived);
    rt.pluginReturn = pluginReturn;
  }
}

/* ---------- appearance ---------- */
/* The step picked with <Space>t is remembered; the config file overrides it. */
const canPickTheme = () => menuAvailable() && !rt.recording && !plugins.acting && !plugins.submitting;
const themes = createThemes(themePanel, $('theme-button'), {
  state, rt, persist, list: () => invoke('list_themes'), focusTerm: () => term.focus(),
  available: canPickTheme,
  prepare() {
    plugins.cancelLeader();
    resetKeys();
    rt.pop = '';
  },
  repaint() {
    applyAppearance().catch(err => { rt.msg = String(err); renderGuide(); });
    render('theme');
  },
  notice(text, error) {
    if (plugins.visible) plugins.notice(text, error);
    else { rt.msg = text; renderGuide(); }
  },
});
const look = () => ({ ...(state.alpha && { background_opacity: ALPHAS[state.alpha] }), ...themes.values() });
const opacity = (v = look()) => v.background_opacity ?? ALPHAS[0];
const motionPicker = createMotionPicker(motionPanel, {
  state, persist, available:canPickTheme, prepare:resetKeys,
  restore(previous) {
    if (rt.mode === 'session') term.focus();
    else previous?.focus({ preventScroll:true });
  },
  applied(style) {
    motion.configure(look().motion, style.id);
    const message = `${tr('Canvas motion saved ·')} ` + style.name;
    if (plugins.visible) plugins.notice(message);
    else { rt.msg = message; renderGuide(); }
  },
});
const motion = createMotion(document, motionPicker.availability);

let paintedBackground;
function renderBackground() {
  const v = look(), alpha = opacity(v), color = windowColor(v, alpha);
  // WebKitGTK has an opaque backing surface. Avoid blending a dark theme
  // with WebKit's white default when opacity is below 100%.
  if (linuxDesktop) document.body.style.background = 'rgb(var(--panel))';
  if (paintedBackground === color) return;
  const { style } = $('win');
  style.setProperty('--window-opacity', alpha);
  style.background = color;
  paintedBackground = color;
}

async function applyAppearance() {
  const v = look(), root = document.documentElement.style;
  motion.configure(v.motion, state.motionStyle);
  const vars = themeVars(v);
  themed.forEach(name => root.removeProperty(name));
  themed = Object.keys(vars);
  themed.forEach(name => root.setProperty(name, vars[name]));
  setColors(v);
  previews.reset();
  if (reader.card && !reader.hits.length) reader.paint();
  root.setProperty('--read-size', (v.font_size || 14) + 'px');
  const width = v.sidebar_width ? v.sidebar_width + 'px' : '';
  if (width !== root.getPropertyValue('--preferred-side-width')) {
    root.setProperty('--preferred-side-width', width);
    if (!state.sideHidden) follow();
  }
  if (v.window_padding_width === undefined) {
    root.removeProperty('--term-margin'); root.removeProperty('--ui-padding');
  } else {
    root.setProperty('--term-margin', `${v.window_padding_width}px`);
    root.setProperty('--ui-padding', `clamp(8px,${v.window_padding_width}px,40px)`);
  }
  root.removeProperty('--mono');
  if (v.font_family) root.setProperty('--mono', fontChain(v.font_family, getComputedStyle(document.documentElement).getPropertyValue('--mono')));
  term.appearance(v);
  const radius = v.background_blur ?? null;
  if (radius !== blur) { blur = radius; await invoke('set_blur', { radius }); }
}

let configLines = [], appearanceErrors = [], positions = new Map(), sources = {}, configRegistry;
const settingData = () => ({
  values:look(), overrides:rt.overrides, bindings, positions, sources,
  theme:themes.selected(), schemes:themes.settings(), motionId:state.motionStyle,
  errors:[...bindings.errors, ...appearanceErrors],
});
// The webview hosts live terminals. Update labels and invalidate view caches
// in place, without reloading the page or touching card data.
async function chooseLanguage(value) {
  if (!setLanguage(value)) return;
  state.language = language;
  rt.last = null;
  rt.msg = '';
  themes.setCatalog();
  updateBindings();
  preferences.refresh();
  previews.reset();
  plugins.languageChanged();
  if (reader.card) reader.paint();
  render();
  if (!await persist()) {
    rt.msg = tr('Language changed for this run only. Check disk space and save again with :w.');
    renderGuide();
  }
  menuCache = null;
  updatePluginMenu(true);
}
const preferences = createSettings({
  chooseLanguage,
  read:settingData, available:canPickTheme, edit:editConfig, pickTheme:themes.open, pickMotion:motionPicker.open, prepare:resetKeys,
  restore() { if (rt.mode === 'session') term.focus(); },
});
function updateBindings() {
  configRegistry = plugins.registry;
  if (bindings.update(configLines,agents,plugins.registry.active)) {
    resetKeys();
    preferences.refresh();
    if (themePanel.open) themes.hints();
    if (motionPanel.open) motionPicker.hints();
    const keys = keymap.byId.get('app.theme').keys.map(ariaKeys).filter(Boolean);
    if (keys.length) $('theme-button').setAttribute('aria-keyshortcuts',keys.join(' '));
    else $('theme-button').removeAttribute('aria-keyshortcuts');
  }
}

function loadConfig() {
  loadingConfig ||= (async () => {
    const change = await readConfigChange(() => invoke('read_config'), rt.configRaw);
    if (!change) {
      if (configRegistry !== plugins.registry) updateBindings();
      return;
    }
    const { lines, raw } = change;
    const previous = rt.config, firstLoad = !rt.configRaw;
    const nextSources = {};
    const { values, errors } = parseConfig(lines.filter(l => !isMap(l)), previous, nextSources);
    const oldError = settingData().errors[0];
    /* A saved change to a setting wins over an earlier :set. */
    for (const key of Object.keys(rt.overrides)) if (values[key] !== previous[key]) delete rt.overrides[key];
    rt.configRaw = raw; rt.config = values;
    themes.setCatalog();
    configLines = lines; appearanceErrors = errors; sources = nextSources; positions = appearancePositions(lines);
    updateBindings();
    const problems = settingData().errors;
    if (problems.length) rt.msg = problems[0] + (bindings.errors.length ? ` ${tr('· Previous working shortcuts retained')}` : '');
    else if (oldError && rt.msg.startsWith(oldError)) rt.msg = tr('Configuration updated');
    preferences.refresh();
    // A resize may have painted the background before init restored the
    // saved motion and theme. Apply them even for a comments-only config.
    if (firstLoad || JSON.stringify(values) !== JSON.stringify(previous) || !paintedBackground) await applyAppearance();
  })().catch(err => { rt.msg = tr('Configuration · {0}', err); }).finally(() => { loadingConfig = null; });
  return loadingConfig;
}

function settingMessage(key) {
  const value = appearanceList(settingData()).find(row => row.id === key).current;
  const message = `${key}=${value}`;
  if (key === 'sidebar_width' && !state.sideHidden) {
    const actual = $('sidebar').offsetWidth;
    if (actual < Number(value)) return tr('{0} · {1} px in this window', message, actual);
  }
  return message;
}

/* `:set key=value`, `:set key?`, `:set key&` (back to the file's value). */
function setCommand(arg) {
  if (!arg) { rt.pop = 'set'; return; }
  const m = /^([a-z0-9_]+)\s*(?:([?&])|[=\s]\s*(.*))?$/i.exec(arg);
  const key = m && keyOf(m[1]);
  if (!m || !Object.hasOwn(KEYS, key)) { rt.msg = tr('E518: Unknown option: {0} (use :set to list all)', m ? m[1] : arg); return; }
  if (m[2] === '&') delete rt.overrides[key];
  else if (m[3] === undefined) { rt.msg = settingMessage(key); return; }
  else {
    const { value, error } = parseValue(key, m[3]);
    if (error) { rt.msg = `${m[1]} ${error}`; return; }
    rt.overrides[key] = value;
  }
  applyAppearance().then(render, err => { rt.msg = String(err); render(); });
  rt.msg = settingMessage(key);
}

function settingsTable() {
  const data = settingData();
  return table([[tr('Settings'),tr('Current value'),tr('Default value'),tr('Source')], ...[...appearanceList(data), ...schemeList(data)].map(r =>
    [r.id, r.current, r.factory, r.source])]);
}

const configLocation = () => configPath.replace(/[^/]+$/,rt.view?.file || appearanceFile);
const ensureConfig = () => invoke('create_config', { text:TEMPLATE, bindings:mapTemplate(catalog(agents,plugins.registry.active)) });
async function editConfig(file = appearanceFile, row, item) {
  if (plugins.visible) {
    const panel = plugins.panel;
    plugins.exit(); rt.configPanel = panel;
  }
  if (reader.card && rt.mode === 'read') leaveReader();
  resetKeys();
  Object.assign(rt, { mode:'session', pane:'canvas', pop:'', msg:'', view:{ id:'config', tool:'config', file, row }, ctrlBackslash:false });
  const opened = rt.view;
  term.close();
  render();
  try {
    // Refresh positions before supplementing a file a user might have edited
    // in a different program during the one-second watch interval.
    await loadConfig();
    if (rt.view !== opened) return;
    // Recreate missing template files only on an explicit edit. create_config
    // uses create_new so an existing file (including an empty one) stays intact.
    if (file !== 'config' && !configLines.some(l => !l.included && l.file === file)) {
      await ensureConfig();
      await loadConfig();
      if (rt.view !== opened) return;
    }
    const targetLine = file === keyFile ? bindings.editorTarget(item?.id) :
      file === appearanceFile ? appearanceTarget(configLines, positions, item?.id) : {};
    const { extra = '', extraRow } = targetLine;
    if (item?.id) row = targetLine.row;
    const [target,located] = await invoke('edit_config',{
      file, row:row || null, extra, extraRow:extraRow || null, theme:themes.editor(),
    });
    if (rt.view !== opened) return;
    await term.open(target);
    if (extra) await loadConfig();
    if (rt.view !== opened) return;
    if (extraRow) row = (file === keyFile ? bindings.positions : positions).get(item.id);
    opened.row = row;
    if (row && !located) rt.msg = tr('Your cursor stayed in place · To view {0} line {1}, use :{2}', file, row, row);
    else if (item?.code && !row) rt.msg = `${tr('Existing content kept · Append at the end of the file')} ` + item.code;
  } catch (err) {
    if (rt.view !== opened) return;
    closeSession();
    rt.msg = String(err);
  }
  render();
}

$('tabs').addEventListener('click', e => {
  const btn = e.target.closest('button');
  if (!btn || rt.view?.tool !== 'config' || !menuAvailable()) return;
  if (btn.dataset.file) {
    if (btn.dataset.file !== rt.view.file) editConfig(btn.dataset.file);
    else term.focus();
  } else if (btn.hasAttribute('data-settings')) preferences.show();
  else if (btn.hasAttribute('data-back')) closeSession();
});

/* ---------- camera ---------- */
const view = () => $('canvas').getBoundingClientRect();
// Leave room for the window header, navigation labels and compact mini-map.
const topGutter = 86, bottomGutter = 32;

function follow(centered) {
  const c = cur(); if (!c) return;
  const r = view(), cam = rt.cam, s = cam.s;
  if (centered) { delete cam.fit; cam.x = c.x + W / 2; cam.y = c.y + H / 2; return; }
  // When every card already fits, following an edge card must not push
  // the opposite edge back out of view.
  const bounds = bbox(shownPaths(state).length > 1 ? scene().points : here()), spare = r.width - (bounds.x2 - bounds.x1) * s;
  const mx = Math.min(68, r.width * .08, spare >= 32 ? spare / 2 : Infinity);
  const left = (c.x - cam.x) * s + r.width / 2, top = (c.y - cam.y) * s + r.height / 2;
  if (left < mx) cam.x -= (mx - left) / s; else if (left + W * s > r.width - mx) cam.x += (left + W * s - r.width + mx) / s;
  if (top < topGutter) cam.y -= (topGutter - top) / s;
  else if (top + H * s > r.height - bottomGutter) cam.y += (top + H * s - r.height + bottomGutter) / s;
}

function homeCam() {
  if (!here().length) return { x: 0, y: 0, s: 1 };
  const b = bbox(here());
  return { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2, s: 1 };
}

function fitAll() {
  const { points, groups } = scene();
  if (points.length) fitCards(points, view(), groups.length > 1);
}

function fitCards(list, r = view(), fit = false) {
  const b = bbox(list);
  const s = Math.max(.01, Math.min(1, (r.width - 66) / (b.x2 - b.x1), (r.height - topGutter - bottomGutter) / (b.y2 - b.y1)));
  rt.cam = { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 - (topGutter - bottomGutter) / (2 * s), s };
  if (fit) rt.cam.fit = true;
}

function setScale(s) {
  delete rt.cam.fit;
  rt.cam.s = s;
  const points = scene().points;
  if (!points.length) return;
  const b = bbox(points), r = view();
  if (s < .75 && (b.x2 - b.x1) * s < r.width && (b.y2 - b.y1) * s < r.height) { rt.cam.x = (b.x1 + b.x2) / 2; rt.cam.y = (b.y1 + b.y2) / 2; } else follow(true);
}

/* ---------- workspaces and cursor ---------- */
function openWorkspace(ws, paths = null) {
  if (ws === state.ws && !paths) return;
  const before = shownPaths(state);
  const sameBoard = before.length > 1 && !paths && before.includes(ws);
  const offset = sameBoard && scene().groups.find(g => g.ws === ws);
  if (state.ws) {
    if (before.length === 1) state.cams[state.ws] = { ...rt.cam };
    state.curByWs[state.ws] = state.cur;
  }
  if (paths) state.shownWorkspaces = paths;
  else if (state.shownWorkspaces && !before.includes(ws)) state.shownWorkspaces = selection(state, ws, 'show');
  state.ws = ws; rt.last = null;
  if (before.some(path => !shownPaths(state).includes(path))) mcp?.then(panel => panel.tick()).catch(() => {});
  const kept = byId(state.curByWs[ws]);
  state.cur = kept && kept.ws === ws ? kept.id : order(here())[0]?.id ?? null;
  fixFocus(state);
  if (offset) rt.cam = { ...rt.cam, x: rt.cam.x - offset.dx, y: rt.cam.y - offset.dy };
  else if (shownPaths(state).length > 1) fitAll();
  else rt.cam = state.cams[ws] ? { ...state.cams[ws] } : homeCam();
  follow();
}

function showProjects(ws, mode) {
  // With a manual filter the sidebar cursor can be on a hidden project.
  const row = mode === 'only' ? selectedSideRow() : null;
  const paths = selection(state, row?.ws ?? ws, mode);
  const focus = paths.includes(state.ws) ? state.ws : paths[0] ?? null;
  if (mode === 'only' && !focus) { rt.msg = workspaceHint(state); return render(); }
  openWorkspace(focus, paths);
  rt.toks = []; rt.pop = '';
  if (mode === 'only') {
    // No fixed list means shownPaths follows state.ws. An explicit list
    // stays fixed even when just one project is left by the eye buttons.
    delete state.shownWorkspaces;
    if (row?.type === 'open') goto(row.c);
    rt.msg = tr('Showing only {0} · Canvas follows sidebar selection · :showall to show all', wsOf(focus).name);
  } else {
    rt.msg = paths.length ? tr('Showing {0} / {1} projects · Editing {2}', paths.length, state.workspaces.length, wsOf(focus).name)
      : tr('Project hidden. Sessions keep running in the background · :showall to restore');
  }
  render();
}

function cycleWs(n) {
  const list = state.workspaces.filter(w => !state.shownWorkspaces || shownPaths(state).includes(w.path));
  if (!list.length) return;
  const i = list.findIndex(w => w.path === state.ws);
  openWorkspace(list[((i + n) % list.length + list.length) % list.length].path);
  if (rt.pane === 'side') rt.sideKey = state.cur || 'ws:' + state.ws;
}

function goto(c) { openWorkspace(c.ws); reveal(state, c); rt.last = null; state.cur = c.id; follow(); }

/* Reversing the last step returns to where it started, so l then h is a no-op. */
function stepFrom(id, dir, list) {
  const m = rt.last;
  if (m && m.to === id && dir === OPP[m.dir] && list.some(c => c.id === m.from)) return m.from;
  return nearest(list, id, dir);
}

function move(dir, n) {
  const list = here();
  let i=0;
  for (; i < n; i++) {
    const next = stepFrom(state.cur, dir, list);
    if (!next) { if (!i) rt.msg = tr('No card in direction {0} ({1} / {2} to cycle, {3} to jump)', dir, shortcut('canvas.next'), shortcut('canvas.previous'), shortcut('canvas.flash')); break; }
    rt.last = { from: state.cur, to: next, dir };
    state.cur = next;
  }
  follow();
  return i===n;
}

function jump(id, expand = false) {
  const c = findCard(id);
  if (expand && isCover(state,c)) groupOf(state,c).folded=false;
  if (!c || id === state.cur || !state.workspaces.some(w => w.path === c.ws)) return;
  rt.back.push(state.cur); rt.fwd = [];
  if (!byId(id)) kb.reopen(id);
  goto(c);
}

function hop(from, to) {
  while (from.length) {
    const c = byId(from.pop());
    if (c && c.id !== state.cur) { to.push(state.cur); goto(c); return; }
  }
  rt.msg = tr('End of jump list');
}

function cycle(dir, n, pred, none, list = order(here()), expand = false) {
  let i = list.findIndex(c => c.id === state.cur);
  if (i < 0) i = dir > 0 ? -1 : 0;
  // Counted jumps wrap over matches. Even an empty filter needs only one pass.
  const hits = [];
  for (let t = 1; t <= list.length && hits.length < n; t++) {
    const c = list[wrap(i + dir * t, list.length)];
    if (pred(c)) hits.push(c);
  }
  if (!hits.length) { rt.msg = none; return; }
  const found = hits[(n - 1) % hits.length];
  if (hits.length === 1 && found.id === state.cur && !(expand && isCover(state,found))) rt.msg = none;
  else jump(found.id, expand);
}

const matches = (c, pat) => [titleOf(c), c.body || '', c.draft || '', groupOf(state, c)?.name || '', wsOf(c.ws).name, kindOf(c), c.branch || '', statusOf(c), ...(files.get(c.id)?.lines || []), ...(c.preview || []).map(plain)]
  .join(' ').toLowerCase().includes(pat.toLowerCase());

function relLabels(list, visibleCards) {
  const out = new Map();
  if (!cur()) return out;
  const queue = [[state.cur, '']], seen = new Set([state.cur]);
  const scope = rt.mode === 'visual' ? 'visual' : 'canvas';
  const mapped = keymap.inputs.size ? new Map([...'hjkl'].map(d => [d,keymap.original(scope,d).keys[0]])) : null;
  while (queue.length) {
    const [id, path] = queue.shift();
    if (path.length >= 3) continue;
    for (const d of 'hjkl') {
      if (mapped && !mapped.get(d)) continue;
      const next = path ? nearest(list, id, d) : stepFrom(id, d, list);
      if (!next || seen.has(next)) continue;
      seen.add(next);
      const p = path + d;
      const card = visibleCards.get(next);
      if (motion.nearby(card)) {
        const label = p.replace(/(.)\1+/g, (run, ch) => run.length + ch);
        out.set(mapped ? display([...label].flatMap(k => mapped.get(k) || [k])) : label, card);
      }
      queue.push([next, p]);
    }
  }
  return out;
}

/* ---------- processes ---------- */
let pollError;
function refresh() {
  polling ||= (async () => {
    const cards = all().filter(c => !c.kind && (!c.planned || c.deliveryPending || c.toolOpened)
      && (!c.archivedAt || !snaps.has(c.id) || snaps.get(c.id).exists));
    const items = cards.map(asItem);
    const notes = graph.notes.map(({ id, ws }) => ({ id, ws }));
    // Shelved agents still need status updates, but don't sample their process trees.
    const memory = !state.sideHidden && !document.hidden ? cards.filter(c => !c.archivedAt).map(c => c.id) : null;
    if (memory) void resources.pollDisk();
    const result = await invoke('poll_sessions', { items, notes, memory });
    if (pollError && rt.msg === pollError) rt.msg = '';
    pollError = null;
    resources.sampled(memory ? result.now : null);
    now = result.now;
    rt.copying = result.copying || [];
    result.items.forEach((s, i) => apply(s, items[i]));
    for (const info of result.notes || []) {
      const note = byId(info.id);
      if (!isConsensus(note)) continue;
      files.set(note.id, info);
      if (!info.error) note.title = info.title || tr('Untitled shared context');
    }
    return true;
  })().catch(err => {
    resources.sampled(null);
    pollError = rt.msg = String(err);
    return false;
  }).finally(() => { polling = null; });
  return polling;
}

function apply(s, asked) {
  const c = findCard(s.id);
  // Drop answers about a process that has since been restarted.
  if (!c || asItem(c).startedAt !== asked.startedAt || rt.starting.has(s.id) || stopping.has(s.id) || shuttingDown) return;
  const previous = snaps.get(c.id);
  // Live input controls expire with this poll. Never restore them from a card preview.
  const { status, detail, ...controls } = agentState(c, s, now, plain(s.screen), c, previous);
  Object.assign(s, controls);
  snaps.set(c.id, s);
  statuses.set(c.id, status);
  details.set(c.id, detail);
  c.branch = s.branch || null;
  if (!c.sid && s.sid) { c.sid = s.sid; persist(); }
  reader.sync(s);
  // Work Station can report a completed delivery after its pane has exited.
  const phase = plugins.canvas.status(c, status);
  if (s.exists || phase !== 'saved') observeTurn(c, phase, status === 'done' ? s.eventAt || s.estimatedAt : 0, now);
  acknowledgeVisible(c);
  if (!s.exists) return;
  if (!s.dead) launchErrors.delete(c.id);
  if (c.planned && c.deliveryPending) { delete c.planned; c.startedAt ||= Date.now(); }
  if (previous?.screen !== s.screen || !c.preview) {
    const lines = previewLines(s.screen, 12, plain);
    if (lines.length) c.preview = lines;
  }
  if (s.prompt) {
    c.prompted = true;
    if (!c.named) { c.title = titleFrom(s.prompt) || c.title; c.named = true; }
  }
}

// A selection on the board isn't a view. Only acknowledge live output
// while it is visible, not under a dialog, in history, or during an attach.
function followingReply(c) {
  if (document.hidden || !document.hasFocus() || !menuAvailable()) return false;
  if (rt.mode === 'read') return reader.card === c && reader.follow && !reader.log && !reader.pending &&
    !reader.loading && !reader.query && !reader.finding && !!reader.text;
  return rt.mode === 'session' && rt.view.id === c.id && rt.view.tool === 'agent' &&
    !rt.view.resuming && term.client !== null && !rt.copying.includes(term.target) && !term.preview?.guide();
}

function acknowledgeVisible(c) {
  if (!hasUnread(c) || !followingReply(c)) return false;
  markRead(c);
  return true;
}

/* Never touches a live process unless `restart` is set. */
function startAgent(c, restart = false) {
  if (shuttingDown) return Promise.reject(tr('Stopping the process. Try again when it finishes.'));
  if (stopping.has(c.id)) return stopping.get(c.id).then(() => startAgent(c, restart));
  return singleFlight(rt.starting, c.id, async () => {
    renderSessionStatus(c.id);
    try {
      const rule = plugins.session(c);
      if (rule.blocked) throw new Error(rule.blocked);
      const res = await invoke('spawn_agent', { item: asItem(c), restart, strict: !!rule.strict });
      delete c.planned;
      if (res.sid) c.sid = res.sid;
      if (res.startedAt) c.startedAt = res.startedAt;
      if (!res.running) {
        Object.assign(c, { answeredAt: 0, interruptedAt: 0, lastStatus: 'idle' });
        snaps.delete(c.id); details.delete(c.id);
        statuses.set(c.id, 'idle');
      }
      launchErrors.delete(c.id);
      persist();
    } catch (err) {
      const s = snaps.get(c.id);
      if (!s?.exists || s.dead) launchErrors.set(c.id, String(err));
      throw err;
    }
  });
}

// Codex and Droid assign IDs during the first turn. On an immediate stop,
// give the backend one final chance to see the open file or first hook.
async function rememberIds(cards) {
  const pending = cards.filter(c => !c.sid && ['codex', 'droid'].includes(c.agent));
  if (!pending.length) return;
  const observed = all().filter(c => !c.kind);
  const { items } = await invoke('poll_sessions', { items: observed.map(asItem) });
  for (const c of pending) {
    const sid = items.find(s => s.id === c.id)?.sid;
    if (sid && !c.sid) c.sid = sid;
  }
  persist();
}

function stopCard(c) {
  const { id } = c, launch = rt.starting.get(id);
  return singleFlight(stopping, id, async () => {
    await launch?.catch(() => {});
    await rememberIds([c]);
    await invoke('kill_card', { id });
    delete c.toolOpened;
    launchErrors.delete(id); details.delete(id);
    snaps.delete(id); statuses.set(id, 'saved');
  });
}

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  resumeBatch = null;
  try {
    await Promise.allSettled([...rt.starting.values(), ...stopping.values()]);
    await rememberIds(all());
    await invoke('kill_server');
    all().forEach(x => { delete x.toolOpened; snaps.delete(x.id); statuses.set(x.id, 'saved'); });
    launchErrors.clear(); details.clear();
    rt.msg = tr('tmux terminals stopped · Work Station workflows keep running · :resume all to reattach this project');
  } finally {
    shuttingDown = false;
    render();
  }
}

/* ---------- read-only view ---------- */
function readList() {
  return reader.archived ? state.archive.filter(c => c.ws === state.ws) : order(inWs(state.ws));
}

function openReader(c, archived = false, log, fromZoom = false) {
  if (!archived) {
    if (isCover(state,c)) groupOf(state,c).folded = false;
    goto(c);
  }
  Object.assign(rt, { mode: 'read', pane: 'canvas', toks: [], pop: '', msg: '', cmd: null });
  reader.open(c, snaps.get(c.id), archived, log, plugins.canvas.summary(c));
  reader.fromZoom = fromZoom;
  markRead(c);
  render();
  if (reader.follow) reader.bottom();
}

function leaveReader(back = false) {
  reader.close();
  if (rt.pluginReturn && back && plugins.spec?.enabled) {
    plugins.panel = rt.pluginReturn; plugins.enter(); return;
  }
  rt.pluginReturn = false;
  Object.assign(rt, { mode: 'normal', toks: [], msg: '', pop: '' });
  follow();
  render();
}

function readKey(k) {
  const c = reader.card;
  const scrolling = ['j', 'k', 'C-d', 'C-u'].includes(k);
  if (!scrolling) motion.stopScroll();
  rt.msg = '';
  if (k === 'q') return leaveReader(true);
  if (k === 'F') return forks.open(c, [], reader.forkPoint());
  if (k === 'Escape') {
    if (rt.toks.length) rt.toks = [];
    else if (reader.query) reader.clearSearch();
    else return leaveReader(true);
    return renderGuide();
  }
  if (/^\d$/.test(k) && (k !== '0' || rt.toks.length) && rt.toks.at(-1) !== 'g') {
    if (rt.toks.length < 3) rt.toks.push(k);
    return renderGuide();
  }
  if (rt.toks.at(-1) === 'g') k = rt.toks.pop() + k;
  else if (k === 'g') { rt.toks.push(k); return renderGuide(); }
  const n = Number(rt.toks.join('')) || 1;
  rt.toks = [];
  if (k === 'i' || (k === 'e' && isConsensus(c))) {
    rt.pluginReturn = false;
    const { archived, fromZoom } = reader;
    reader.close();
    if (archived) kb.reopen(c.id);
    return openSession(c.id, 'agent', null, fromZoom);
  }
  if (k === 'h' || k === 'l') {
    const list = readList();
    if (list.length > 1) {
      const index = wrap(list.indexOf(c) + (k === 'h' ? -n : n), list.length);
      openReader(list[index], reader.archived);
      if (list[index] !== c) motion.changePage(k === 'h' ? -1 : 1);
      return;
    }
    rt.msg = tr('Only one session in this list');
  } else if (k === 'Tab' && canReadLog(c)) {
    openReader(c, reader.archived, !reader.log, reader.fromZoom);
    return motion.changePage(0);
  } else if (scrolling || k === 'gg' || k === 'G') {
    const from = reader.body.scrollTop;
    reader.scroll(k, n);
    if (scrolling) motion.scroll(from);
  } else if (k === '/') {
    reader.beginFind();
    return openCmd('/');
  } else if (k === 'n' || k === 'N') {
    if (!reader.query) rt.msg = tr('Use / to search the current view first');
    else reader.next(k === 'n' ? n : -n);
  } else rt.msg = tr('Read only · i to interact, q for canvas');
  renderGuide();
}

function renderReader() {
  const c = reader.card, list = readList(), status = statusOf(c);
  setText($('readTitle'), titleOf(c));
  setText($('readAgent'), kindOf(c));
  setHtml($('readStatus'), (reader.archived ? tr('Archived') : badge(c, status)) + questionBadge(snaps.get(c.id)));
  classes($('readStatus'), 's-' + (reader.archived ? 'saved' : status));
  setText($('readIndex'), `${reader.archived ? tr('History') : tr('Card')} ${list.indexOf(c) + 1} / ${list.length}`);
}

/* ---------- session view ---------- */
function explainBlockedSession(c) {
  const { blocked } = plugins.session(c);
  if (!blocked) return false;
  plugins.revealOwner(c);
  plugins.notice(blocked, true);
  return true;
}

function zoomCard(c) {
  if (rt.recording) { rt.msg = `${tr('First press')} ` + shortcut('canvas.record') + ` ${tr('to stop recording before zooming in')}`; return render(); }
  if (!c || isCover(state, c)) {
    rt.msg = c ? `${tr('First press')} ` + shortcut('canvas.read') + ` ${tr('to expand the group before zooming in')}` : tr('Select a card first');
    return render();
  }
  clearTimeout(guideTimer);
  rt.guide = null;
  motion.snap();
  rt.pane = 'canvas';
  if (c.ws !== state.ws) goto(c);
  else if (c.id !== state.cur) {
    rt.back.push(state.cur);
    rt.fwd = [];
    rt.last = null;
    state.cur = c.id;
  }
  // A planned card has no live process. Keep the normal explicit launch /
  // send confirmation, even when the user only intended to enlarge it.
  if (isNote(c) || c.planned || statusOf(c) === 'planned') {
    // CodeMirror may measure synchronously when it receives focus.
    positionZoom($('kb-layer'), c, rt.cam, view(), true);
    kb.edit([c], false, undefined, { inCard: true });
    return render('zoom');
  }
  return openSession(c.id, 'agent', null, true);
}

async function openSession(id, tool = 'agent', from = null, inCard = false) {
  const c = byId(id);
  if (!c) return;
  if (isNote(c)) return kb.edit([c]);
  if (isConsensus(c)) { tool = 'markdown'; from = null; }
  if (tool === 'agent' && explainBlockedSession(c)) return;
  if (tool === 'agent' && c.planned && c.fork?.method === 'draft') return kb.send([c]);
  if (!inCard) goto(c);
  Object.assign(rt, { mode: 'session', pane: 'canvas', toks: [], pop: '', msg: '', view: { id, tool, from, inCard }, ctrlBackslash: false });
  state.lastView = { id, tool, inCard };
  const opened = rt.view;
  term.close();
  const snap = snaps.get(id);
  if (tool === 'agent' && !c.planned && canReadLog(c) && (!snap?.exists || snap.dead || !plain(snap.screen || '').trim())) {
    // A previous snapshot is only a visual fallback. Do not write it into the PTY.
    opened.resuming = restoreHtml(c);
  }
  render(inCard ? 'zoom' : undefined);
  try {
    let target = `vc-${id}`;
    if (isConsensus(c)) target = await invoke('edit_consensus', { note: { id, ws: c.ws }, theme: themes.editor() });
    else if (tool === 'agent') await startAgent(c);
    else {
      target = await invoke('spawn_tool', { id, tool, cwd: c.cwd || c.ws, theme: tool === 'nvim' ? themes.editor() : null });
      c.toolOpened = true;
    }
    if (rt.view !== opened) return;
    renderSessionStatus(id);
    await term.open(target, tool, c.agent, opened.resuming ? () => {
      if (rt.view !== opened) return;
      opened.resuming = '';
      setHtml($('restore'), '');
      if (followingReply(c)) markRead(c);
    } : undefined);
    if (rt.view !== opened) return;
    if (tool === 'agent' && !opened.resuming) markRead(c);
  } catch (err) {
    if (rt.view !== opened) return;
    closeSession();
    rt.msg = String(err);
  }
  render();
}

// While the PTY attaches, only the in-card toolbar and key hints change.
// The completed attach (or an error) still refreshes the whole board.
function renderSessionStatus(id) {
  if (!rt.view?.inCard || rt.view.id !== id) return render();
  setHtml($('tabs'), tabsHtml());
  renderGuide(true);
}

async function openExternal(target) {
  const view = { id: target.slice(3), tool: 'draft' };
  Object.assign(rt, { mode: 'session', pane: 'canvas', toks: [], pop: '', msg: '', view });
  term.close();
  render();
  try {
    await term.open(target);
  } catch (err) {
    if (rt.view === view) closeSession();
    throw err;
  }
}

function closeSession({ covered = false } = {}) {
  const inCard = rt.view?.inCard;
  const note = rt.view?.tool === 'markdown';
  const panel = rt.view?.tool === 'config' && rt.configPanel;
  // A live PTY can show the reply before poll_sessions reports its timestamp.
  // The finder closes its dialog before visiting a result. Output behind
  // it was still covered when the user chose to leave.
  const card = rt.view?.tool === 'agent' && byId(rt.view.id);
  if (!covered && card && !hasUnread(card) && followingReply(card)) markRead(card);
  rt.configPanel = null;
  term.close();
  rt.mode = 'normal'; rt.view = null; rt.ctrlBackslash = false; rt.help = false;
  document.activeElement?.blur();
  if (panel && (panel === 'manager' || plugins.spec?.enabled)) {
    plugins.panel = panel; plugins.enter(); return;
  }
  if (!inCard) follow();
  render(inCard ? 'zoom' : undefined);
  if (note) refresh().then(render);
}

function openSavedChat() {
  if (rt.help || rt.view?.tool !== 'agent') return;
  const { id, inCard } = rt.view;
  const c = byId(id);
  if (!canReadLog(c)) {
    rt.msg = tr('No session history yet. Finish one turn first.');
    return renderGuide();
  }
  // Detach the viewer only. Keep the underlying agent, including any pending start.
  closeSession({ covered: true });
  openReader(c, false, true, inCard);
}

$('tabs').addEventListener('click', e => {
  if (e.target.closest('[data-conversation]')) return openSavedChat();
  if (!rt.help && rt.view?.tool === 'agent' && e.target.closest('[data-html-preview]')) {
    return term.preview?.toggle();
  }
  if (rt.help || !rt.view?.inCard) return;
  const action = e.target.closest('[data-zoom]')?.dataset.zoom;
  if (action === 'close') return closeSession();
  if (action === 'full') {
    // Resize the attached PTY in place without detaching or losing input.
    rt.view.inCard = state.lastView.inCard = false;
    render();
    term.fit();
    term.focus();
  }
});

$('canvas').addEventListener('pointerdown', e => {
  if (e.button !== 0 || rt.help || !rt.view?.inCard || $('session').contains(e.target)) return;
  e.stopPropagation();
  e.preventDefault();
  closeSession();
}, true);

function reopenLast() {
  const v = state.lastView;
  if (!v) rt.msg = tr('No session has been opened yet');
  else if (!byId(v.id)) rt.msg = tr('This session is archived. Open it from History in the sidebar.');
  else { jump(v.id); return openSession(v.id, v.tool, null, v.inCard); }
  render();
}

/* The tmux session behind the view ended (nvim :q, yazi q, or a kill). */
function onExit(target) {
  const v = rt.view;
  if (!v || !target.startsWith(`vc-${v.id}`)) return;
  if (v.tool === 'draft') { closeSession(); kb.dialogs.resumeExternal(); return; }
  if (v.tool !== 'agent' && v.from) openSession(v.id, v.from, null, v.inCard);
  else closeSession();
}

function typed(key, ctrlKey) {
  const c = rt.view?.tool === 'agent' && byId(rt.view.id);
  if (!c) return;
  const status = statusOf(c);
  const interrupt = c.agent === 'grok' ? ctrlKey && key === 'c' : key === 'Escape';
  if (interrupt && (status === 'working' || (c.agent === 'grok' && status === 'waiting'))) c.interruptedAt = Date.now();
  else if (status === 'waiting' && /^(Enter|Escape|[0-9yn])$/.test(key)) c.answeredAt = Date.now();
  else if (key === 'Enter') { c.prompted = true; c.interruptedAt = 0; c.answeredAt = 0; }
}

async function restart(id) {
  const c = byId(id);
  if (!c) return;
  if (explainBlockedSession(c)) return;
  try {
    await startAgent(c, true);
    if (['normal', 'busy'].includes(rt.mode) && state.cur === id) await openSession(id, 'agent');
  } catch (err) { rt.msg = String(err); }
  render();
}

/* ---------- cards ---------- */
function confirm(title, run, { background = false, action } = {}) {
  rt.mode = 'confirm';
  rt.confirm = { title, run, background, action };
}

/* ---------- agent picker ---------- */
let agentScan = null, reloadingPath = false, agentWarning = null, tmuxAvailable = false;
function refreshAgents(reload = false) {
  if (agentScan) {
    if (reload && !reloadingPath) return agentScan.then(() => refreshAgents(true));
    return agentScan;
  }
  reloadingPath = reload;
  if (reload && rt.picker) { rt.picker.notice = ''; render(); }
  agentScan = invoke('refresh_agents', { reload }).then(([list, warning, tmux]) => {
    agents = list;
    tmuxAvailable = tmux;
    updateBindings();
    agentWarning = warning;
    const p = rt.picker;
    if (!p || rt.mode !== 'picker') return;
    if (reload) p.refreshed = !warning;
    if (p.missing && list.some(a => a.id === p.missing && a.available)) {
      p.notice = ''; p.missing = '';
    }
    // Reordering or uninstalling a CLI must not redirect Enter to another one.
    if (p.selected && !list.some(a => a.id === p.selected && (p.plan || a.available))) {
      p.notice = tr('{0} is unavailable. Choose another option.', p.selected);
      p.missing = p.selected;
      p.selected = '';
    } else if (!p.selected && !p.notice) p.selected = agentChoice(list, p.plan, state.lastAgent);
  }).catch(err => { agentWarning = `${tr('Scan failed. Kept the previous list ·')} ` + err; }).finally(() => {
    agentScan = null;
    reloadingPath = false;
    if (rt.mode === 'picker' || !state.cards.length) render();
  });
  return agentScan;
}

function pick(dy, plan = null) {
  if (!state.ws) { rt.msg = workspaceHint(state); return; }
  rt.mode = 'picker';
  rt.picker = { dy, plan, selected: agentChoice(agents, plan, state.lastAgent), notice: '' };
  refreshAgents();
}

function pickerKey(k) {
  if (k === 'Escape' || k === 'q') { rt.mode = 'normal'; rt.picker = null; return render(); }
  if (k === 'C-r') return refreshAgents(true);
  const p = rt.picker;
  const step = ['ArrowDown','Tab','C-n'].includes(k) ? 1 : ['ArrowUp','C-p'].includes(k) ? -1 : 0;
  if (step) {
    p.notice = '';
    p.selected = agentChoice(agents, p.plan, p.selected, step);
    return render();
  }
  const id = k === 'Enter' ? p.selected : agents.find(a => a.key === k)?.id;
  if (id) chooseAgent(id);
  else if (k.length === 1 && agentScan) agentScan.then(() => {
    const found = agents.find(a => a.key === k);
    if (rt.picker === p && rt.mode === 'picker' && !rt.help && found) chooseAgent(found.id);
  });
}

async function chooseAgent(id) {
  const p = rt.picker;
  if (reloadingPath) return;
  const { dy, plan } = p;
  if (!plan) await refreshAgents();
  if (rt.mode !== 'picker' || rt.picker !== p || rt.help) return;
  const agent = agents.find(a => a.id === id);
  if (!agent || (!plan && !agent.available)) {
    p.notice = missingAgent(id, agent);
    p.missing = id;
    return render();
  }
  rt.mode = 'normal'; rt.picker = null;
  if (plan) {
    const card = kb.addCard(agent.id, plan.source || '', dy, { planned: true, draft: plan.text });
    return kb.edit([card]);
  }
  openSession(kb.addCard(agent.id, null, dy).id);
}

async function newAgent(id, title) {
  const ws = state.ws;
  rt.mode = 'busy';
  await refreshAgents();
  if (rt.mode !== 'busy') return;
  rt.mode = 'normal';
  const agent = agents.find(a => a.id === id);
  if (ws !== state.ws) rt.msg = tr('The current project changed. Choose it again.');
  else if (!agent?.available) rt.msg = missingAgent(id, agent);
  else return openSession(kb.addCard(id, title, H + STEP).id);
  render();
}

$('pop').addEventListener('click', e => {
  if (rt.mode !== 'picker' || rt.help) return;
  if (e.target.closest('[data-close-picker]')) return pickerKey('Escape');
  if (e.target.closest('[data-rescan]')) return refreshAgents(true);
  const row = e.target.closest('[data-cli]');
  if (row) chooseAgent(row.dataset.cli);
});

/* ---------- workspaces ---------- */
// Both :add and Pocket use the same canonical path, name and colour. Only
// a local action should move the desktop's focus or change layer visibility.
function registerPath(path) {
  if (!state.workspaces.some(w => w.path === path)) {
    const name = path === userHome ? '~' : path.split('/').pop();
    state.workspaces.push({ path, name, color: WS_COLORS[state.workspaces.length % WS_COLORS.length] });
  }
}

async function registerWorkspace(input) {
  if (!input) throw new Error(tr('Enter a project directory'));
  const path = await invoke('resolve_dir', { input });
  registerPath(path);
  if (!state.ws) openWorkspace(path);
  render();
  return path;
}

async function startAction(action) {
  rt.pane = 'canvas';
  rt.msg = '';
  if (action === 'language') return chooseLanguage(language === 'en' ? 'zh-CN' : 'en');
  if (action === 'plugins') return plugins.manage();
  if (action === 'session') { pick(H + STEP); return render(); }
  if (action === 'path') {
    openCmd(':');
    $('cmdi').value = 'add ~/';
    return cmdInput();
  }
  if (action === 'scan') {
    agentWarning = null;
    const scan = refreshAgents(true);
    render();
    return scan;
  }
  try {
    if (action === 'copy') {
      const text = setupPrompt(tmuxAvailable, agents.some(a => a.available));
      await invoke('clipboard_write', { text });
      rt.msg = tr('Setup prompt copied. Paste it into your AI assistant.');
    }
    if (action === 'folder') {
      const folder = await invoke('choose_project');
      if (!folder) return;
      await registerWorkspace(folder);
      await persist();
    }
  } catch (err) {
    rt.msg = String(err);
  }
  render();
}

async function submitFolder(d) {
  if (d.busy || d !== rt.dirs) return;
  const input = $('cmdi');
  if (!d.target) {
    d.error = tr('Enter a project directory');
    return render();
  }
  if (d.error && d.sel < 0) return cmdInput();
  // Keep the typed path available for corrections if the disk operation fails.
  d.busy = input.readOnly = true;
  render();
  try {
    const path = await invoke(d.creating ? 'create_project_dir' : 'resolve_dir', { input: d.target });
    closeCmd();
    registerPath(path);
    rt.pane = 'canvas'; openWorkspace(path);
    rt.msg = d.creating ? tr('Added project {0} (o for a new session)', tilde(path))
      : tr('Project {0} (o for a new session)', tilde(path));
  } catch (err) {
    d.error = String(err);
    input.focus();
  } finally {
    d.busy = input.readOnly = false;
    render();
  }
}

function removeWorkspace() {
  if (!state.ws) return;
  if (here().length) { rt.msg = tr('Archive the project’s cards with dd before removing it.'); return; }
  const gone = state.ws;
  if (state.archive.some(c => c.ws === gone && (c.toolOpened || (snaps.get(c.id)?.exists && !snaps.get(c.id).dead)))) {
    rt.msg = tr('Sessions are still running in the sidebar · Use :stop first'); return;
  }
  kb.clearHistory();
  state.workspaces = state.workspaces.filter(w => w.path !== gone);
  const paths = state.shownWorkspaces?.filter(ws => ws !== gone);
  openWorkspace(paths ? paths[0] ?? null : state.workspaces[0]?.path ?? null, paths);
  rt.msg = tr('Removed {0} from the sidebar. The folder is unchanged. Use :add to see its history again.', tilde(gone));
}

/* ---------- shared Markdown ---------- */
async function newNote(title = '') {
  if (!state.ws) { rt.msg = workspaceHint(state); return render(); }
  if (rt.creatingNote) return;
  const ws = state.ws, base = cur();
  const origin = base ? { x: base.x - W - 80, y: base.y } : { x: rt.cam.x - W / 2, y: rt.cam.y - H / 2 };
  rt.creatingNote = true; rt.msg = tr('Creating shared Markdown…');
  try {
    const info = await invoke('create_consensus', { ws, title });
    const note = { id: info.id, kind: 'markdown', ws, title: info.title || tr('Untitled shared context'),
      ...freeSpot(inWs(ws), origin.x, origin.y, 1) };
    files.set(note.id, info);
    state.cards.push(note);
    if (state.ws !== ws || rt.mode !== 'normal') {
      rt.msg = `${tr('Created shared context in')} ` + wsOf(ws).name + ` ${tr('· Select it and press e to edit')}`;
      return;
    }
    goto(note);
    if (base) fitAll();
    if (!await persist()) { rt.msg = `${tr('Couldn’t save the canvas. The original file is at')} ` + info.path; return; }
    if (cur() === note && rt.mode === 'normal') await openSession(note.id);
  } catch (err) { rt.msg = String(err); }
  finally { rt.creatingNote = false; render(); }
}

function showPath(note) {
  if (!isConsensus(note)) { rt.msg = tr('Select a shared context card first'); return render(); }
  const path = files.get(note.id)?.path;
  if (!path) { rt.msg = tr('Finding the file. Try again shortly.'); return render(); }
  rt.pop = 'mdpath'; rt.msg = tilde(path); rt.toks = [];
  render();
  $('md-path').focus();
  $('md-path').select();
}

const linkPicker = createLinkPicker($('pop'), {
  rt, graph, files, snaps, titleOf: c => titleOf(c), toggle: toggleLink, close: closeLinks, renderGuide,
  highlight(id) {
    const current = $('world').querySelector('.link-target'), next = nodes.get(id);
    if (current === next) return;
    current?.classList.remove('link-target');
    next?.classList.add('link-target');
  },
});

function showLinks(source, detachOnly = false) {
  if (isCover(state, source)) { rt.msg = `${tr('First press')} ` + shortcut('canvas.read') + ` ${tr('Expand the group and select a card')}`; return render(); }
  if (!source || isNote(source)) { rt.msg = tr('Select a session or shared context card first'); return render(); }
  goto(source);
  rt.links = linkPicker.open(source, detachOnly);
  Object.assign(rt, { pane: 'canvas', mode: 'links', toks: [], pop: '', msg: '' });
  render();
}

function closeLinks() {
  rt.mode = 'normal'; rt.links = null; render();
}

async function toggleLink(a, b) {
  const edge = pair(a, b);
  if (!edge || rt.savingLinks) return;
  const { card, note, linked } = edge;
  if (!linked && !supported(card)) { rt.msg = tr('This CLI doesn’t support shared context yet'); return render(); }
  // A drag can start on a second visible project. Bind undo and focus to
  // that project only once the pointer has landed on a valid target.
  if (a.ws !== state.ws) { rt.pane = 'canvas'; goto(a); }
  const saved = await kb.changeLinks(linked ? tr('Unlink context') : tr('Link context'), () => setLinked(graph, card, note, !linked));
  if (!saved) return;
  const status = delivery(card, note, files.get(note.id), snaps.get(card.id));
  rt.msg = linked ? tr('Unlinked · Future prompts won’t include this context. History is unchanged.')
    : tr('Linked “') + note.title + tr('” and “') + card.title + `${tr('” ·')} ` + status;
  render();
}

$('winbar').addEventListener('click', e => {
  if (rt.mobileBusy) return;
  if (rt.mode === 'normal' && !rt.help && !rt.savingLinks && e.target.closest('.new-note')) {
    rt.pop = ''; rt.toks = []; newNote();
  }
});

// Drag is optional. The same command is available from either endpoint.
let dragLink = null;
function pointerCard(e) {
  const card = byId(document.elementFromPoint(e.clientX, e.clientY)?.closest('.card')?.dataset.id);
  return isCover(state, card) ? null : card;
}
function finishDrag() {
  const old = dragLink;
  dragLink = null;
  $('world').classList.remove('connecting');
  $('lead').removeAttribute('d');
  for (const el of nodes.values()) el.classList.remove('drop-target', 'drop-cut');
  return old;
}
$('world').addEventListener('pointerdown', e => {
  if (rt.mobileBusy) return;
  if (rt.help || rt.mode !== 'normal' || e.button !== 0 || dragLink || rt.creatingNote || rt.savingLinks) return;
  const source = byId(e.target.closest('.card')?.dataset.id);
  if (!source || e.target.closest('[data-flow],[data-origin],.card-expand')) return;
  clearTimeout(guideTimer);
  rt.pop = ''; rt.toks = []; rt.guide = null; rt.msg = '';
  if (e.target.closest('.md-port')) {
    motion.snap();
    const r = e.target.closest('.md-port').getBoundingClientRect();
    dragLink = { source, x: r.left + r.width / 2, y: r.top + r.height / 2, clientX: e.clientX, clientY: e.clientY, pid: e.pointerId };
    $('world').setPointerCapture(e.pointerId);
    e.preventDefault();
  } else if (e.target.closest('.md-edit')) openSession(source.id);
  else if (e.target.closest('.md-location')) { goto(source); showPath(source); }
  else { rt.pane = 'canvas'; jump(source.id); render(); }
});
$('world').addEventListener('pointermove', e => {
  const d = dragLink;
  if (!d || d.pid !== e.pointerId) return;
  if (!d.moved && Math.hypot(e.clientX - d.clientX, e.clientY - d.clientY) < 5) return;
  d.moved = true;
  const target = pointerCard(e), edge = pair(d.source, target);
  const rect = $('world').getBoundingClientRect(), scale = rt.cam.s;
  const x = (d.x - rect.left) / scale, y = (d.y - rect.top) / scale;
  const dx = (e.clientX - rect.left) / scale, dy = (e.clientY - rect.top) / scale;
  $('world').classList.add('connecting');
  $('lead').setAttribute('d', 'M ' + x + ' ' + y + ' C ' + (x + dx) / 2 + ' ' + y + ' ' + (x + dx) / 2 + ' ' + dy + ' ' + dx + ' ' + dy);
  $('lead').classList.toggle('cut', !!edge?.linked);
  for (const [id, el] of nodes) {
    el.classList.toggle('drop-target', !!edge && id === target.id);
    el.classList.toggle('drop-cut', !!edge?.linked && id === target.id);
  }
  $('cmdp').textContent = edge ? (edge.linked ? tr('Release to unlink · History will be kept') : tr('Release to link · The next prompt will include saved context')) : (isConsensus(d.source) ? tr('Drag to a session card · Esc to cancel') : tr('Drag to a shared context card · Esc to cancel'));
});
$('world').addEventListener('pointerup', e => {
  if (!dragLink || e.pointerId !== dragLink.pid) return;
  const { source, moved } = finishDrag(), target = pointerCard(e);
  if (!moved) return showLinks(source);
  if (pair(source, target)) return toggleLink(source, target);
  rt.msg = target && source.ws !== target.ws
    ? tr('Unchanged · Both cards must be in the same project')
    : tr('Unchanged · Drag between a shared context card and a session card');
  render();
});
$('world').addEventListener('lostpointercapture', () => { if (dragLink) { finishDrag(); render(); } });
$('world').addEventListener('click', e => {
  if (rt.mode !== 'normal' || !menuAvailable() || !e.target.closest('.card-expand')) return;
  zoomCard(byId(e.target.closest('.card').dataset.id));
});
$('world').addEventListener('dblclick', e => {
  if (rt.mobileBusy) return;
  if (rt.help || rt.mode !== 'normal' || rt.savingLinks || rt.creatingNote || e.target.closest('button')) return;
  const card = byId(e.target.closest('.card')?.dataset.id);
  if (!card || card.id !== state.cur) return;
  if (isConsensus(card) && !isCover(state, card)) openSession(card.id);
  else handle('Enter');
});

/* ---------- sidebar ---------- */
const sidebar = createSidebar($('side'), renderSideHeader, renderSideCard);
const sideFilter = sidebarFilters(state);
const sideHost = { statusOf, snaps };
let revealSelection = false;
let sideModel = sidebarModel(state, [], sideHost);
const sideIndex = () => sideModel.indices.get(rt.sideKey) ?? -1;
const selectedSideRow = () => rt.pane === 'side' ? sideModel.rows[sideIndex()] : null;

function openStatusFilter() {
  const button = sidebar.filters.querySelector('[data-side-filter="menu"]');
  if (!button) return;
  button.scrollIntoView({ block: 'nearest' });
  showSideMenu.open(button, tr('Session status'), tr('Sidebar only · Includes archived sessions'), statusOptions(sideModel), key => {
    sideFilter.apply(key);
    render();
  });
}

/* The canvas follows whatever the sidebar cursor is on. */
function sideTo(i, explicit = false) {
  const { rows } = sideModel, row = rows[Math.max(0, Math.min(rows.length - 1, i))];
  if (!row) return;
  rt.sideKey = row.key;
  revealSelection = true;
  if (row.type === 'plugin') return 'navigate';
  if (!explicit && state.shownWorkspaces && !shownPaths(state).includes(row.ws)) return 'navigate';
  const same = state.ws === row.ws;
  openWorkspace(row.ws);
  if (row.type === 'open') goto(row.c);
  if (same) return 'navigate';
}

function focusSide() {
  revealSelection = true;
  state.sideHidden = false;
  rt.pane = 'side';
  const ws = state.ws || state.workspaces[0]?.path;
  rt.sideKey = sidebarCursor(sideModel, state.cur, ws);
}

const actionsFor = row => {
  const actions = rowActions(row, snaps.get(row?.key));
  if (actions.length && !row.c.kind) plugins.rowActions(actions);
  return actions;
};

function copyCard(c) {
  if (isNote(c)) kb.command('clone');
  else forks.open(c);
}

function runRowAction(row, action) {
  const c = row.c;
  if (action === 'archive') kb.archive([c], { sidebar: true });
  else if (action === 'restore') kb.reopen(c.id);
  else if (action === 'copy') copyCard(c);
  else if (!plugins.runRowAction(action)) kb.command(action);
}

function openRowMenu(row, el) {
  const actions = actionsFor(row);
  if (!actions.length || !menuAvailable() || plugins.acting || plugins.submitting) return;
  clearTimeout(guideTimer);
  rt.guide = null;
  rt.toks = [];
  const detail = kindOf(row.c) + (row.type === 'old' ? ` ${tr('· Archived')}` : ` ${tr('· On canvas')}`);
  showSideMenu(el?.querySelector('.side-more'), titleOf(row.c), detail, actions, key => {
    // Polling can replace or reorder DOM rows while the menu is up.
    const live = sideModel.rows.find(r => r.c === row.c && r.type === row.type);
    const action = actionsFor(live).find(item => item.key === key);
    if (!action || !menuAvailable() || plugins.acting || plugins.submitting) return;
    if (rt.mode === 'session') closeSession();
    if (rt.mode === 'read') leaveReader();
    if (plugins.visible) plugins.exit();
    rt.pop = ''; rt.msg = '';
    rt.pane = 'side'; rt.sideKey = live.key;
    runRowAction(live, action.command);
    render();
  });
}

function sideKeys(a, b, n) {
  const { rows } = sideModel, i = sideIndex(), row = rows[i];
  if (a === 'q') { rt.pane = 'canvas'; return; }
  if (a === 't' && state.workspaces.length) return sideFilter.apply('sessions');
  if (a === 'f') return openStatusFilter();
  if (a === 'j') return sideTo(i + n);
  if (a === 'k') return sideTo(i - n);
  if (a === 'G') return sideTo(rows.length - 1);
  if (!row) return 'bad';
  if (row.type === 'plugin') {
    if (a === 'l' || a === 'Enter') return plugins.open(row.plugin);
    if (a === 'h') { rt.pane = 'canvas'; return; }
    return 'bad';
  }
  if (row.c && row.key === rt.sideKey) {
    if (a === 'm' && !isConsensus(row.c)) return openRowMenu(row, sidebar.anchor(row.key));
    const action = actionsFor(row).find(item => item.key === a);
    if (action) return runRowAction(row, action.command);
  }
  if (a === 'x' || a === 'X') return showProjects(row.ws, a === 'X' ? 'only' : 'toggle');
  if (a === 'z') {
    if (!b) return 'wait';
    if (b !== 'a') return 'bad';
    sideFilter.folded[row.ws] = !sideFilter.folded[row.ws]; rt.sideKey = 'ws:' + row.ws; return;
  }
  if (a === 'h') { if (row.type === 'ws') sideFilter.folded[row.ws] = true; else rt.sideKey = 'ws:' + row.ws; return; }
  if (['Enter', 'i', 'l'].includes(a)) sideTo(i, true);
  if (a === 'Enter' && row.c) return openReader(row.c, row.type === 'old');
  if (a === 'i' && row.type === 'open') return openSession(row.c.id);
  if (a === 'l' || a === 'Enter') {
    if (row.type === 'ws' && row.folded) { sideFilter.folded[row.ws] = false; return; }
    if (row.type === 'old') return kb.reopen(row.c.id);
    rt.pane = 'canvas';
    return;
  }
  if (a === 'o') { openWorkspace(row.ws); rt.pane = 'canvas'; return pick(H + STEP); }
  return 'bad';
}

/* ---------- command line ---------- */
let pluginCommandFocus;
function openCmd(kind) {
  pluginCommandFocus = plugins.page.contains(document.activeElement) ? document.activeElement : null;
  if (rt.mode !== 'read') rt.mode = 'cmd';
  rt.cmd = kind; rt.dirs = null;
  const input = $('cmdi');
  input.placeholder = rt.mode === 'read' ? tr('Search this view') : kind === '/' ? tr('Search sessions') : tr('Enter a command');
  input.setAttribute('aria-label', input.placeholder);
  render();
  input.value = ''; input.focus();
}

function closeCmd() {
  const input = $('cmdi');
  input.blur(); input.style.display = 'none';
  if (rt.mode !== 'read') rt.mode = plugins.visible ? 'plugin' : 'normal';
  rt.cmd = null; rt.dirs = null; dirSeq++;
  // A :set or :colo command must not strand keyboard focus on the document.
  if (rt.mode === 'plugin' && plugins.page.contains(pluginCommandFocus)) {
    pluginCommandFocus.focus({ preventScroll:true });
  }
  pluginCommandFocus = null;
}

/* ---------- path popup ---------- */
async function listDirs() {
  const seq = ++dirSeq, arg = rt.cmd === ':' && pathArg($('cmdi').value);
  // An older result must never offer to create a path while the user edits it.
  rt.dirs = null;
  if (!arg) return;
  const result = await invoke('project_dirs', { input: arg.path }).catch(err => ({ error: String(err) }));
  if (seq !== dirSeq) return;
  rt.dirs = folderChoices(arg.path, result);
  render();
}

function cmdInput() {
  if (rt.mode === 'read') return reader.search($('cmdi').value);
  if (rt.cmd === '/') rt.search = $('cmdi').value;
  dirsReady = listDirs();
  render();
}

function typePath(path) {
  const input = $('cmdi');
  input.value = pathArg(input.value).prefix + path;
  cmdInput();
}

function runCommand(v) {
  const help = /^help(?:\s+(.+))?$/.exec(v);
  if (help) return toggleHelp(help[1]);
  if (/^language(?:\s|$)/.test(v)) {
    const code = v.slice(8).trim();
    if (!code) return preferences.show('all','language');
    if (code === 'en' || code === 'zh-CN') return chooseLanguage(code);
    rt.msg = tr('Use :language en or :language zh-CN');
    return;
  }
  const settingsCmd = /^(settings|keys)(?:\s+(.*))?$/.exec(v);
  if (settingsCmd) return preferences.show(settingsCmd[1] === 'keys' ? keyFile : 'all', settingsCmd[2]);
  if (v === 'motion') return motionPicker.open();
  if (v === 'config' || v === 'appearance') return editConfig();
  if (v === 'keymaps') return editConfig(keyFile);
  if (themes.command(v) || plugins.command(v)) return;
  if (plugins.visible) {
    if (!v) return;
    if (v === 'q') return plugins.back();
    if (/^set(?:\s|$)/.test(v)) {
      setCommand(v.slice(3).trim());
      if (rt.msg) plugins.notice(rt.msg,rt.msg.startsWith('E518'));
      return;
    }
    if (!isHostCommand(v.split(/\s/, 1)[0]) && !/^[~/]/.test(v)) {
      plugins.notice(tr('Unknown command :{0}. Press ? for available commands.', v), true); return;
    }
    if (!['fps','w','mobile'].includes(v)) plugins.exit();
  }
  if (v === 'mcp') { mcp?.then(panel => panel.open()); return; }
  if (v === 'showall' || v === 'hideall') return showProjects(null, v === 'showall' ? 'all' : 'none');
  if (v === 'only') return showProjects(state.ws, 'only');
  if (v === 'md' || v.startsWith('md ')) return newNote(v.slice(2).trim());
  if (v === 'link' || v === 'unlink') return showLinks(cur(), v === 'unlink');
  if (v === 'mdpath') return showPath(cur());
  if (v === 'zoom') return zoomCard(cur());
  if (v === 'mobile') { mobile?.then(m => m.open()); return; }
  if (v === 'copy') return copyCard(forkSource());
  if (kb.command(v)) return;
  let m;
  const c = cur();
  if ((m = v.match(/^fork(?:\s+(.+))?$/))) return forks.open(forkSource(), m[1]?.split(/[,\s]+/).filter(Boolean));
  if (v === 'origin') return forks.origin(forkSource());
  if (v === 'ls') rt.pop = 'ls';
  else if (v === 'q') rt.pop = '';
  else if (v === 'w') persist().then(ok => { if (ok) rt.msg = tr('Saved'); render(); });
  else if (v === 'noh') rt.search = '';
  else if (v === 'fps') state.fps = !state.fps;
  else if ((m = v.match(/^set(?:\s+(.*))?$/))) setCommand(m[1]?.trim());
  else if (v === 'rm') removeWorkspace();
  else if ((m = v.match(/^new(?:\s+(\S+))?(?:\s+(.+))?$/))) {
    if (!state.ws) rt.msg = workspaceHint(state);
    else if (!m[1]) pick(H + STEP);
    else newAgent(m[1], m[2]);
  }
  else if ((m = v.match(/^b\s+(.+)$/))) {
    const list = allOrder();
    // A nearby child can contain its parent's whole title. Prefer the
    // exact name over a partial match in a sibling's title or draft.
    const target = /^\d+$/.test(m[1]) ? list[m[1] - 1]
      : list.find(x => x.title === m[1]) || list.find(x => titleOf(x) === m[1]) || list.find(x => matches(x, m[1]));
    if (target) { rt.pane = 'canvas'; jump(target.id, true); } else rt.msg = tr('Session not found · {0}', m[1]);
  }
  else if (v === 'shutdown') confirm(tr('Stop all tmux terminals? Unsaved changes will be lost. Work Station workflows will continue. Stop them separately in Work Station.'), shutdown);
  else if (v === 'resume all') {
    if (resumeBatch) { rt.msg = tr('Reattaching sessions · i for progress · :shutdown to stop all terminals'); return; }
    const candidates = inWs(state.ws).filter(x => resumeCandidate(statusOf(x)));
    const asleep = candidates.filter(x => plugins.canvas.canResume(x));
    const skipped = candidates.length - asleep.length;
    const note = skipped ? ` ${tr('· Skipped {0} Work Station sessions pending startup or review', skipped)}` : '';
    if (!asleep.length) rt.msg = tr('No sessions to resume') + note;
    else confirm(tr('Resume sessions in {0} ({1})?{2}', wsOf(state.ws).name, asleep.length, note), async () => {
      const failures = [];
      resumeBatch = asleep;
      for (const x of asleep) {
        if (resumeBatch !== asleep || shuttingDown) return;
        if (!byId(x.id) || !resumeCandidate(statusOf(x))) continue;
        try { await startAgent(x); } catch (err) { failures.push(String(err)); }
      }
      if (resumeBatch !== asleep) return;
      resumeBatch = null;
      rt.msg = failures.length ? tr('{0} not resumed · {1}', failures.length, failures[0]) : `${tr('Resuming. Press')} ` + shortcut('canvas.interact') + ` ${tr('to view the session')}` + note;
      render();
    }, { background: true }); // i can join an in-flight launch. :shutdown can cancel the queue.
  }
  else if (!c && /^(rename|resume|restart|kill)\b/.test(v)) rt.msg = tr('Select a session first');
  else if (c && ['resume','restart','kill'].includes(v) && explainBlockedSession(c)) return;
  else if (v === 'resume') {
    if (c.planned && c.fork?.method === 'draft') return kb.send([c]);
    if (statusOf(c) !== 'planned' && !resumeCandidate(statusOf(c))) rt.msg = tr('This session is already running');
    else startAgent(c).then(render, err => { rt.msg = String(err); render(); });
  }
  else if (v === 'restart') confirm(tr('Restart “{0}”? Running tasks will stop. You can resume saved conversations.', c.title), () => restart(c.id));
  else if (v) rt.msg = tr('E492: Not an editor command: {0}', v);
}

async function commandKey(e) {
  e.stopPropagation();
  if (e.isComposing || e.keyCode === 229) return;
  if (rt.dirs?.busy) { e.preventDefault(); return; }
  const v = $('cmdi').value;
  const cancel = e.key === 'Escape' || (e.key === 'Backspace' && !v) || (e.ctrlKey && e.key === '[');
  if (rt.mode === 'read') {
    if (e.key === 'Tab') e.preventDefault();
    if (cancel || e.key === 'Enter') {
      e.preventDefault();
      reader.finishFind(cancel);
      closeCmd(); render();
    }
    return;
  }
  if (cancel) {
    e.preventDefault();
    if (rt.cmd === '/') rt.search = '';
    closeCmd(); render(); return;
  }
  const ctrl = e.ctrlKey && !e.metaKey && !e.altKey;
  const action = e.key === 'Enter' ? 'run'
    : e.key === 'Tab' ? (e.shiftKey ? 'up' : 'into')
    : e.key === 'ArrowDown' || (ctrl && e.key === 'n') ? 'next'
    : e.key === 'ArrowUp' || (ctrl && e.key === 'p') ? 'prev'
    : ctrl && e.key === 'w' ? 'up' : null;
  if (!action) return;
  if (action === 'run' || e.key === 'Tab' || (rt.cmd === ':' && pathArg(v))) e.preventDefault();
  /* The listing for the latest keystroke may still be on its way. */
  const seq = dirSeq;
  await dirsReady;
  if (rt.mode !== 'cmd' || seq !== dirSeq || $('cmdi').value !== v || rt.dirs?.busy) return;
  const d = rt.dirs;
  if (action === 'run') {
    if (d) return submitFolder(d);
    const kind = rt.cmd, text = $('cmdi').value;
    if (kind === ':' && text.trim() === 'add') {
      $('cmdi').value = 'add ';
      return cmdInput();
    }
    closeCmd(); rt.msg = '';
    if (kind === '/') {
      rt.search = text;
      if (text) cycle(1, 1, c => matches(c, text), tr('No matches for /{0}', text), order(inWs(state.ws)), true);
    } else runCommand(text.trim());
    return render();
  }
  if (!d) return;
  const n = d.items.length + Number(d.canCreate);
  if (action === 'up') return typePath(parentPath(pathArg($('cmdi').value).path));
  if (!n) return;
  d.error = '';
  if (action === 'into') {
    if (d.creating) return render();
    if (d.sel >= 0) return typePath(d.items[d.sel]);
    d.sel = 0;
  } else if (d.sel < 0) d.sel = action === 'next' ? 0 : n - 1;
  else d.sel = (d.sel + (action === 'next' ? 1 : n - 1)) % n;
  render();
}
$('cmdi').addEventListener('input', cmdInput);
$('pop').addEventListener('click', e => {
  const decision = e.target.closest('[data-confirm]');
  if (decision && rt.mode === 'confirm' && !rt.help) return handle(decision.dataset.confirm);
  if (!rt.dirs || rt.dirs.busy) return;
  if (e.target.closest('.dir-create') && rt.dirs.canCreate) {
    rt.dirs.sel = rt.dirs.items.length;
    return submitFolder(rt.dirs);
  }
  const row = e.target.closest('.dir');
  if (row) typePath(rt.dirs.items[row.dataset.i]);
});
$('fps').addEventListener('click', () => { state.fps = !state.fps; render(); });

/* ---------- normal mode keys ---------- */
function leader(k) {
  rt.pop = '';
  if (k === 'C') return themes.open();
  if (k === 'F') return forks.open(forkSource());
  if (plugins.key(k)) return;
  const c = cur();
  if (k === 'f') openCmd('/');
  else if (k === 'b') rt.pop = 'ls';
  else if (k === 'n') pick(H + STEP);
  else if (k === 'd') newNote();
  else if (k === 'l') showLinks(c);
  else if (k === 't') {
    state.alpha = (ALPHAS.indexOf(opacity()) + 1) % ALPHAS.length;
    const fixed = 'background_opacity' in rt.config;
    delete rt.overrides.background_opacity;
    if (fixed) rt.overrides.background_opacity = ALPHAS[state.alpha];
    rt.msg = tr('Background opacity {0}%{1}', Math.round(ALPHAS[state.alpha] * 100), fixed ? tr('(the configuration file takes effect on restart)') : '');
  }
  else if (k === ',') editConfig();
  else if (k === 'm') state.mini = !state.mini;
  else if (k === 'x' && c) kb.archive(kb.selected());
  else if (k === 'e') {
    if (plugins.visible) state.sideHidden = !state.sideHidden;
    else if (state.sideHidden) focusSide();
    else { state.sideHidden = true; rt.pane = 'canvas'; }
  }
  else if (k === '?' || k === 'h') toggleHelp();
  else return 'bad';
}

function canArchive(c) {
  if (plugins.canvas.pending(c)) {
    rt.msg = tr('This card is running a workflow. Finish or stop it in Work Station first.');
    return false;
  }
  return true;
}

function parse(toks) {
  const t = [...toks];
  let count = '';
  while (t.length && /^\d$/.test(t[0]) && (count || t[0] !== '0')) count += t.shift();
  if (!t.length) return 'wait';
  const n = Math.min(+count || 1, 99), [a, b] = t;

  const handled = kb.parse(t, n);
  if (handled) return handled;
  if (a === ' ') return b === undefined ? 'wait' : leader(b);
  if (a === ':') return openCmd(':');
  if (a === 'g') {
    if (!b) return 'wait';
    if (b === 'l') return showLinks(cur());
    if (b === 't' || b === 'T') return cycleWs(b === 't' ? n : -n);
    if (b !== 'g') return 'bad';
    if (rt.pane === 'side') return sideTo(0);
    if (!cur()) return 'bad';
    jump(order(here())[0].id);
    return 'navigate';
  }
  if (a === '[' || a === ']') {
    if (!b) return 'wait';
    if (b === 'f') return forks.family(forkSource(), a === '[');
    if (!['a', 'd', 'u'].includes(b)) return 'bad';
    rt.pane = 'canvas';
    const list = state.workspaces.flatMap(w => [...order(inWs(w.path)),
      ...state.archive.filter(c => c.ws === w.path && (b === 'u' || snaps.get(c.id)?.exists))]);
    const dir = a === ']' ? 1 : -1;
    if (b === 'u') return cycle(dir, n, hasUnread, hasUnread(cur()) ? tr('No other unread replies') : tr('No unread replies'), list, true);
    if (b === 'a') return cycle(dir, n, attention, tr('No other sessions need attention'), list, true);
    const done = c => statusOf(c) === 'done' || (statusOf(c) === 'saved' && c.lastStatus === 'done');
    return cycle(dir, n, done, tr('No other completed sessions'), list, true);
  }
  if (a === "'") {
    if (!b) return 'wait';
    const id = state.marks[/[A-Z]/.test(b) ? b : state.ws + ':' + b];
    if (!findCard(id)) { rt.msg = tr('E20: Mark {0} not set', b); return; }
    rt.pane = 'canvas';
    return jump(id, true);
  }
  if (a === '{' || a === '}') return cycleWs(a === '}' ? n : -n);
  if (rt.pane === 'side') return sideKeys(a, b, n);
  if (a === 'o' || a === 'O') return pick((a === 'o' ? 1 : -1) * (H + STEP));
  if (!cur()) return 'bad';
  if (a === 'Z') return 'zoom';

  if (a === '/') return openCmd('/');
  if (a === 'z') {
    if (!b) return 'wait';
    if (b === 'i') { if (rt.cam.s < 1) setScale(1); else openSession(state.cur); }
    else if (b === 'o') setScale(.5);
    else if (b === 'z') follow(true);
    else if (b === 'a') fitAll();
    else return 'bad';
    return;
  }
  if (a === 'm') {
    if (!b) return 'wait';
    if (!/^[a-zA-Z]$/.test(b)) return 'bad';
    state.marks[/[A-Z]/.test(b) ? b : state.ws + ':' + b] = state.cur; rt.msg = tr('Mark {0} → {1}', b, cur().title); return;
  }

  if (a === 'w' || a === 'b') {
    cycle(a === 'w' ? 1 : -1, n, () => true, tr('Only one session'));
    return 'navigate';
  }
  if (a === '0' || a === '$') {
    const row = here().filter(x => Math.abs(x.y - cur().y) < H * .75).sort((x, y) => x.x - y.x);
    jump(row[a === '0' ? 0 : row.length - 1].id);
    return 'navigate';
  }
  if (a === 'G') {
    const list = order(here());
    jump(list[count ? Math.min(n, list.length) - 1 : list.length - 1].id);
    return 'navigate';
  }
  if (a === 'n' || a === 'N') {
    if (!rt.search) { rt.msg = `${tr('First use')} ` + shortcut('canvas.search') + ` ${tr('Search')}`; return; }
    return cycle(a === 'n' ? 1 : -1, n, x => matches(x, rt.search), tr('No other matches for /{0}', rt.search), order(inWs(state.ws)), true);
  }
  if (a === 'Enter') return openReader(cur());
  if (a === 'i' || a === 'a') { openSession(state.cur); return; }
  if (a === 'e') { openSession(state.cur, 'nvim'); return; }
  if (a === '-') { openSession(state.cur, 'yazi'); return; }
  if (a === 's') {
    const r = view(), { x, y, s } = rt.cam, letters = 'asdfghjklqwertyuiopzxcvbnm';
    const seen = order(here()).filter(k => Math.abs(k.x + W / 2 - x) * s < r.width / 2 + W * s / 2 && Math.abs(k.y + H / 2 - y) * s < r.height / 2 + H * s / 2);
    rt.flash = Object.fromEntries(seen.slice(0, letters.length).map((k, i) => [letters[i], k.id]));
    rt.mode = 'flash'; return;
  }
  return 'bad';
}

function toggleHelp(initial = '') {
  plugins.cancelLeader();
  clearTimeout(guideTimer);
  rt.guide = null;
  rt.help = rt.help ? false : createHelp($('pop'), { scope: keyScope(), initial, close: toggleHelp, renderGuide });
  if (rt.mode === 'dialog') {
    const layer = kb.dialogs.modal.host;
    if (rt.help) rt.dialogFocus = document.activeElement;
    layer.inert = !!rt.help;
  }
  rt.toks = [];
  if (rt.help) document.activeElement?.blur();
  render();
  $('pop').scrollTop = 0;
  if (!rt.help) {
    if (rt.cmd) $('cmdi').focus();
    else if (rt.mode === 'session') term.focus();
    else if (rt.mode === 'dialog') {
      rt.dialogFocus?.focus();
      rt.dialogFocus = null;
    }
  }
}

function scrollPop(k) {
  const pop = $('pop');
  if (k === 'g') pop.scrollTop = 0;
  else if (k === 'G') pop.scrollTop = pop.scrollHeight;
  else if (['j','k','ArrowDown','ArrowUp'].includes(k)) pop.scrollTop += ['j','ArrowDown'].includes(k) ? 26 : -26;
  else if (k === 'PageDown' || k === 'PageUp') pop.scrollTop += pop.clientHeight * (k === 'PageUp' ? -.9 : .9);
  else if (k === 'C-u' || k === 'C-d') pop.scrollTop += pop.clientHeight / (k === 'C-u' ? -2 : 2);
  else return false;
  return true;
}

function suggestKeys() {
  const hint = prefixGuide(rt, guideContext());
  if (hint && plugins.visible) hint.rows = hint.rows.filter(([k]) => 'eCt,?'.includes(k));
  if (hint && hint.title === 'Space') hint.rows = [...plugins.shortcuts(), ...hint.rows];
  if (hint) guideTimer = setTimeout(() => { rt.guide = hint; render(); }, 290);
}

function handle(k) {
  clearTimeout(guideTimer);
  rt.guide = null;
  if (rt.mode === 'busy') return;
  if (rt.creatingNote || rt.savingLinks) return;
  if (dragLink) { if (k === 'Escape') { finishDrag(); render(); } return; }
  if (k === '?') return toggleHelp();
  if (rt.mode === 'links') return linkPicker.key(k);
  if (rt.pop === 'mdpath') { rt.pop = ''; rt.msg = ''; return render(); }
  if (rt.mode === 'read') return readKey(k);
  if (rt.mode === 'visual') {
    kb.visualKey(k);
    if (rt.toks.length) suggestKeys();
    return render();
  }
  if (rt.mode === 'picker') return pickerKey(k);
  if (rt.mode === 'confirm') {
    const { run, background } = rt.confirm;
    rt.confirm = null; rt.mode = 'normal';
    if (k === 'y') {
      rt.msg = '';
      const task = run();
      if (task?.then) {
        if (!background && rt.mode === 'normal') rt.mode = 'busy';
        task.catch(err => { rt.msg = String(err); }).finally(() => {
          if (!background && rt.mode === 'busy') rt.mode = 'normal';
          render();
        });
      }
    } else rt.msg = tr('Canceled');
    return render();
  }
  if (rt.mode === 'flash') {
    const id = rt.flash[k];
    rt.flash = null; rt.mode = 'normal';
    if (id) jump(id);
    return render();
  }
  if (rt.pop === 'ls' || rt.pop === 'set') {
    if (scrollPop(k)) return;
    rt.pop = '';
    if (k !== ':') return render();
  }
  rt.msg = '';
  if (k === 'Escape') {
    if (rt.toks.length) { rt.toks = []; rt.pop = ''; }
    else if (rt.pane === 'side') rt.pane = 'canvas';
    else rt.search = '';
    return render();
  }
  if (k.startsWith('C-') && !['C-w', 'C-v'].includes(k)) {
    rt.toks = []; rt.pop = '';
    const half = view().height / 2 / rt.cam.s;
    if (k === 'C-h') focusSide();
    else if (k === 'C-l') rt.pane = 'canvas';
    else if (k === 'C-o') { rt.pane = 'canvas'; hop(rt.back, rt.fwd); }
    else if (k === 'C-i') hop(rt.fwd, rt.back);
    else if (k === 'C-r') kb.history(true);
    else if (k === 'C-d' || k === 'C-u') {
      if (rt.pane === 'side') return render(sideTo(sidebar.halfPage(Math.max(0, sideIndex()), k === 'C-d' ? 1 : -1)));
      delete rt.cam.fit;
      rt.cam.y += (k === 'C-d' ? 1 : -1) * half;
    }
    return render();
  }
  rt.toks.push(k);
  if (k === 'r' && rt.toks.length === 1 && rt.pane === 'canvas') motion.snap();
  const result = parse(rt.toks);
  if (result !== 'wait') {
    if (result === 'bad') rt.msg = tr('Unbound key · {0} (? for help)', rt.toks.join('').replace(' ', '<leader>'));
    rt.toks = [];
  } else suggestKeys();
  if (result === 'zoom') return zoomCard(cur());
  render(result);
}

function resetKeys() {
  bindings.cancel();
  clearTimeout(guideTimer);
  rt.guide = null; rt.bindingHints = null; rt.toks = []; rt.ctrlBackslash = false;
}

function keyScope(target = document.activeElement, behind = false) {
  if (themePanel.open) return target?.id === 'th-query' ? 'themeFind' : 'theme';
  if (motionPanel.open) return 'motion';
  if (!behind && preferences.dialog.open) return 'settings';
  if (sideMenu.open) return 'actions';
  if (!behind && finder.open) return 'finder';
  if (rt.help) return rt.help.searching ? 'helpFind' : 'help';
  if (rt.cmd) return rt.mode === 'read' ? 'readFind' : 'command';
  if (rt.pop === 'ls' || rt.pop === 'set') return 'list';
  if (rt.pop === 'mdpath') return 'path';
  if (rt.mode === 'links' && rt.links.searching) return 'linkFind';
  const input = target?.closest?.('input,textarea,select,[contenteditable=true]');
  if (rt.mode === 'dialog') {
    const layer = kb.dialogs.modal.host;
    const phase = layer.querySelector('[data-phase]')?.dataset.phase;
    if (phase?.startsWith('review')) return 'review';
    if (phase === 'fork-loading') return 'loading';
    if (phase === 'origin') return layer.querySelector('#fork-view') ? 'forkRead' : 'origin';
    if (phase === 'fork') return input ? 'forkInput' : 'fork';
    if (layer.querySelector('.kb-chooser')) return layer.querySelector('.kb-chooser input') ? 'file' : 'choose';
    if (layer.classList.contains('card-editor')) return 'cardEditor';
    return layer.querySelector('#kb-editor') ? 'editor' : 'prompt';
  }
  if (plugins.visible) return plugins.inputScope(input);
  if (rt.mode === 'session') {
    const tool = rt.view.tool;
    if (tool === 'agent' || tool === 'config') return tool;
    return tool === 'draft' || tool === 'markdown' ? 'external' : 'tool';
  }
  return rt.mode === 'normal' ? rt.pane : rt.mode;
}

function backToCanvas() {
  if (rt.mode === 'session') return closeSession();
  if (rt.mode === 'read') return leaveReader();
  if (plugins.visible) return plugins.leave();
  if (state.external) kb.dialogs.resumeExternal(); else reopenLast();
}

function terminalAction(row) {
  const { id, tool } = rt.view;
  const file = configFiles.find(f => f.id === row.id)?.file;
  if (file) return file === rt.view.file ? term.focus() : editConfig(file);
  if (row.id === 'terminal.newline') return term.send('\n');
  if (row.id === 'terminal.conversation') return openSavedChat();
  if (row.id === 'terminal.html') return term.preview?.toggle();
  if (row.id === 'terminal.back') return closeSession();
  if (row.id === 'terminal.restart') {
    closeSession();
    confirm(tr('Restart this agent? Running tasks will stop. You can resume saved conversations.'), () => restart(id));
    return render();
  }
  if (row.id === 'terminal.history') {
    const target = term.target;
    if (target) invoke('scroll_up', { target }).then(() => {
      if (target === term.target) { rt.copying.push(target); renderGuide(); }
    }, err => { rt.msg = String(err); renderGuide(); });
    return;
  }
  const next = TOOLS[row.defaults[0][0].slice(2)];
  if (next && next !== tool) return openSession(id,next,tool,rt.view.inCard);
  if (next) return term.preview ? term.preview.focusTerminal() : term.focus();
}

function take(e) {
  e.preventDefault();
  e.stopImmediatePropagation();
}

// Capture before xterm pastes text/plain (empty for screenshots, sometimes
// a URL for web images). Send one unbracketed Ctrl+V for the entire paste.
$('term').addEventListener('paste', e => {
  if (term.client === null || keyScope(e.target) !== 'agent' || rt.copying.includes(term.target)) return;
  const { id } = rt.view;
  const key = agentPasteKey(e, byId(id)?.agent, snaps.get(id)?.inputMode);
  if (!key) return;
  take(e);
  term.send(key);
}, true);

function waitForKey(scope,result) {
  clearTimeout(guideTimer);
  rt.guide = null;
  rt.toks = result.buffer;
  rt.bindingHints = result.guide;
  rt.ctrlBackslash = scope === 'agent' && result.buffer[0] === 'C-\\';
  if (!rt.cmd && !rt.help && !rt.pop && ['normal','visual','plugin','read'].includes(rt.mode) && !panelOpen() && !finder.open) {
    if (!keymap.inputs.size && scope !== 'read') suggestKeys();
    else if (result.guide) guideTimer = setTimeout(() => { rt.guide = result.guide; render(); },290);
  }
  renderGuide();
}

function unmapped(scope,token,e) {
  if (plugins.ownsScope(scope)) return plugins.localKey(e);
  if (scope === 'canvas' && e.key === 'Tab' && $('empty').querySelector('.welcome') && tabWithin($('empty'),e)) return;
  if (scope === 'command' || scope === 'readFind') {
    if (token === 'Backspace' && !$('cmdi').value) return commandKey(e);
    if (token === 'Tab') take(e);
    return;
  }
  if (scope === 'picker' && agentScan && token.length === 1) {
    const picker = rt.picker;
    agentScan.then(() => {
      const found = keymap.lookup('picker',[token])?.entry?.row;
      if (picker === rt.picker && keyScope() === 'picker' && found?.agent) chooseAgent(found.agent);
    });
  }
  if (!['canvas','side','visual','links','confirm','picker','flash','read','list','help','path','actions','review','choose'].includes(scope)) {
    if (token === 'Enter' && ['prompt','settings','finder','file','helpFind'].includes(scope)) take(e);
    return;
  }
  if (e.metaKey || e.altKey || e.ctrlKey || /^F\d+$/.test(token)) return;
  take(e);
  if (scope === 'flash') return handle(token);
  if (scope === 'canvas' || scope === 'side') {
    rt.msg = `${tr('Unbound key ·')} ` + display([token]) + tr(' ({0} to find settings)', shortcut('app.settings'));
    renderGuide();
  }
}

// A held opener must not keep typing into the newly focused terminal or
// composer. Track the actual stroke, including the last key of a custom chord.
let heldOpener;
addEventListener('keyup', e => { if (heldOpener === (e.code || e.key)) heldOpener = null; }, true);
addEventListener('blur', () => { heldOpener = null; });
addEventListener('keydown', e => {
  if (heldOpener && heldOpener === (e.code || e.key)) {
    if (e.repeat) return take(e);
    heldOpener = null;
  }
  if (!initialized || mobilePanel.open || mcpPanel.open) return;
  if (rt.mobileBusy && (rt.mode === 'normal' || hasCommand(e))) return take(e);
  if (rt.savingLinks || rt.creatingNote || rt.mode === 'busy' || rt.links?.composing || rt.help?.composing) return;
  if (dragLink) { if (e.key === 'Escape') { take(e); finishDrag(); render(); } return; }
  const scope = keyScope(e.target);
  // Keep Space available as the leader even after tabbing through setup.
  if (scope === 'canvas' && e.target.matches?.('[data-start]') && !bindings.pending &&
      !e.metaKey && !e.ctrlKey && !e.altKey && ['Enter','Escape'].includes(e.key)) {
    take(e);
    if (e.key === 'Escape') e.target.blur();
    else if (!e.repeat) e.target.click();
    return;
  }
  if (scope === 'agent' && term.preview?.keydown(e)) {
    if (e.key === 'Escape') heldOpener = e.code || e.key;
    return;
  }
  if (scope === 'settings' && e.target.matches?.('[data-language]')) {
    if (e.key === 'Tab') {
      take(e);
      preferences.dialog.querySelector('input').focus();
    }
    return;
  }
  if (themePanel.open) {
    if (themes.saving) return take(e);
    if (e.target.closest?.('button') && !e.ctrlKey && !e.altKey && !e.metaKey && ['Enter',' '].includes(e.key)) return;
  }
  if (motionPanel.open) {
    if (motionPicker.saving) return take(e);
    if (e.target.closest?.('button:not([data-style])') && !e.ctrlKey && !e.altKey && !e.metaKey && ['Enter',' '].includes(e.key)) return;
  }
  if (configRegistry !== plugins.registry) updateBindings();
  // A plugin listbox keeps focus on its container during navigation. Give
  // it the same Space activation as a focused button before starting a chord.
  if (scope === 'plugin' && !bindings.pending && e.key === ' ' && !e.metaKey && !e.ctrlKey && !e.altKey &&
      e.target.matches?.('[role="listbox"][aria-activedescendant]') && plugins.localKey(e)) return;
  // Drivers may also own Enter on a focused button, including key repeat.
  if (plugins.visible && e.target.tagName === 'BUTTON' && !bindings.pending && !e.metaKey && !e.ctrlKey &&
      ['Enter',' '].includes(e.key) && !plugins.driver?.ownsButton?.(e)) return;
  let result = bindings.accept(scope,e,!!rt.recording);
  if (!result) return;
  if (result.replay) {
    resetKeys();
    term.send('\x1c');
    renderGuide();
    result = result.result;
    if (!result) return;
  }
  if (result.unbound) {
    if (linuxDesktop && e.isTrusted && ['agent','tool','external','config'].includes(scope) &&
        term.client !== null && !rt.copying.includes(term.target) &&
        ((e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) || (commandAlias(e) && !e.shiftKey)) &&
        ['KeyC','KeyV'].includes(e.code)) {
      take(e);
      if (e.repeat) return;
      const target = term.term;
      const fail = err => { rt.msg = String(err); renderGuide(); };
      if (e.code === 'KeyC') {
        const text = target?.getSelection();
        if (text) invoke('clipboard_write',{text}).catch(fail);
      } else {
        const id = rt.view?.id;
        const image = () => scope === 'agent' && supportsImagePaste(byId(id)?.agent, snaps.get(id)?.inputMode);
        invoke('clipboard_read',{preferImage:image()}).then(text => {
          // Do not send a delayed paste to another pane or a newly opened dialog.
          if (!target || term.term !== target || keyScope(document.activeElement) !== scope ||
              !document.hasFocus() || rt.copying.includes(term.target)) return;
          if (typeof text === 'string') target.paste(text);
          else if (image()) term.send('\x16');
        }).catch(fail);
      }
      return;
    }
    return unmapped(scope,result.unbound,e);
  }
  if (result.wait) { take(e); waitForKey(scope,result); return; }
  resetKeys();
  if (result.cancel) {
    take(e);
    if (result.invalid && ['canvas','side'].includes(scope)) rt.msg = `${tr('Unbound key ·')} ` + display(result.invalid);
    return render();
  }
  const { row, count, send } = result;
  const id = row.id;
  if (['canvas.zoom','canvas.interact','canvas.nvim','canvas.yazi','canvas.draft','canvas.append','app.back',
       'help.search','helpFind.locate','helpFind.cancel','popup.close','app.help','app.hint','motion.apply','motion.cancel'].includes(id))
    heldOpener = e.code || e.key;
  if (e.repeat && (['confirm','picker','actions','settings','review','fork','loading','links','linkFind','theme','themeFind','motion'].includes(scope) && !/\.(?:down|up|pageDown|pageUp)$/.test(id)
    || /^side\.(?:menu|sessions|filter|rename|copy|archive|stop|delete)$/.test(id) || /^(?:app\.|config\.|menu\.|agent\.|plugin\.|terminal\.(?:restart|html|conversation))/.test(id)))
    return take(e);
  // Leave Escape and movement to the foreground editor when a host dialog
  // declines the action, e.g. Vim Insert or a multiline follow-up prompt.
  if (rt.mode === 'dialog' && !rt.help && id !== 'app.help') {
    for (const token of send) kb.dialogs.modal.key(asKey(e,token));
    return;
  }
  if (id === 'app.find' || scope === 'finder') {
    switcher.keydown(asKey(e,send[0]));
    return;
  }
  if (scope === 'stationDialog' || scope === 'stationInput') {
    plugins.keydown(asKey(e,send[0]));
    return;
  }
  take(e);
  if (scope === 'settings') return preferences.key(id);
  if (scope === 'motion') return motionPicker.key(id);
  if (scope === 'theme' || scope === 'themeFind') return themes.key(id);
  if (id === 'app.theme' || id === 'menu.theme') return themes.open();
  if (id === 'menu.mcp') return mcp?.then(panel => panel.open());
  if (scope === 'linkFind' && id !== 'app.help') return linkPicker.key(send[0]);
  if (scope === 'actions') return showSideMenu.keydown(asKey(e,send[0]));
  if (id === 'app.settings') return preferences.show();
  if (row.sessionPlugin) {
    if (canVisitSession() && !reader.finding) plugins.menuSelect(row.sessionPlugin);
    return;
  }
  if (id === 'app.help' || id === 'app.hint' || id === 'menu.help') return toggleHelp();
  if (id === 'app.back') return backToCanvas();
  if (scope === 'help' || scope === 'helpFind') return rt.help.key(id,result.keys[0]) || scrollPop(send[0]);
  if (scope === 'command' || scope === 'readFind') return commandKey(asKey(e,send[0]));
  if (rt.mode === 'session') return terminalAction(row);
  if (row.agent) return chooseAgent(row.agent);
  if (row.plugin) return plugins.menuSelect(row.plugin);
  if (plugins.visible && scope !== 'list') {
    if (id === 'menu.plugins') return plugins.manage();
    if (plugins.driver?.shortcut?.(id, result.keys[0])) return;
    if (id.startsWith('menu.')) return plugins.host.leader(send.at(-1));
    return plugins.keydown(asKey(e,send[0]));
  }
  // Canonical spellings enter the command handlers once. Counts, registers,
  // and recorded operations survive a remap without recursive expansion.
  rt.toks = [...count,...send.slice(0,-1)];
  handle(send.at(-1));
},true);

function cancelKeys() {
  if (!bindings.pending) return;
  resetKeys();
  render();
}
addEventListener('blur',cancelKeys);
addEventListener('pointerdown',cancelKeys,true);
addEventListener('compositionstart',cancelKeys,true);

/* Keyboard first: a click outside the terminal must not steal focus from it. */
addEventListener('mousedown', e => {
  if (panelOpen()) return;
  if (rt.help && e.target.id === 'help-query') return;
  if (!rt.help && ($('kb-layer').contains(e.target) || e.target.id === 'md-path' || e.target.id === 'link-query')) return;
  if (!rt.help && (rt.cmd ? e.target === $('cmdi') : $('station').contains(e.target) || $('terminal-panes').contains(e.target) || $('readScroll').contains(e.target))) return;
  e.preventDefault();
});
$('side').addEventListener('contextmenu', e => {
  const row = e.target.closest('[data-side-card]');
  if (!row || !menuAvailable()) return;
  e.preventDefault();
  openRowMenu(sideModel.rows[sideModel.indices.get(row.sideKey)], row);
});
$('side').addEventListener('click', e => {
  if (!menuAvailable()) return;
  const filter = e.target.closest('[data-side-filter]')?.dataset.sideFilter;
  if (filter === 'menu') return openStatusFilter();
  if (filter) {
    sideFilter.apply(filter === sideFilter.status ? 'all' : filter);
    return render();
  }
  if (e.target.closest('[data-manage]')) return plugins.manage();
  const action = e.target.closest('[data-projects]')?.dataset.projects;
  const row = e.target.closest('.row');
  if (!row && !action) return;
  const i = sideModel.indices.get(row?.sideKey);
  const target = sideModel.rows[i];
  if (!target && !action) return;
  if (e.target.closest('.side-more')) {
    if (target?.c?.id === row.dataset.sideCard) openRowMenu(target, row);
    return;
  }
  if (target?.type === 'plugin') return plugins.open(target.plugin);
  if (rt.mode === 'session') closeSession();
  if (rt.mode === 'read') leaveReader();
  if (plugins.visible) plugins.exit();
  if (action) return showProjects(state.ws, action);
  if (e.target.closest('.vc-eye')) {
    rt.sideKey = target.key;
    return showProjects(target.ws, e.altKey ? 'only' : 'toggle');
  }
  if (e.target.closest('.project-fold')) {
    sideFilter.folded[target.ws] = !target.folded; rt.sideKey = target.key; return render();
  }
  sideTo(i, true); rt.pane = 'canvas';
  if (target.type === 'old') kb.reopen(target.c.id);
  render();
});
$('canvas').addEventListener('click', e => {
  if (rt.mobileBusy) return;
  const label = e.target.closest('[data-layer]');
  if (rt.mode === 'normal' && !rt.help && !rt.cmd && !rt.savingLinks && !rt.creatingNote) {
    const start = e.target.closest('[data-start]');
    if (start && initialized && !rt.pop) {
      if (e.detail) start.blur();
      return startAction(start.dataset.start);
    }
    if (e.target.closest('[data-projects="all"]')) return showProjects(null, 'all');
    if (label) { openWorkspace(label.dataset.layer); rt.pane = 'canvas'; return render(); }
  }
  const source = e.target.closest('[data-origin]');
  if (source && rt.mode === 'normal' && !rt.help && !rt.savingLinks && !rt.creatingNote) {
    const c = byId(source.dataset.origin);
    if (c) { goto(c); forks.origin(c); }
    return;
  }
  const link = e.target.closest('[data-flow]');
  if (!rt.help && !rt.savingLinks && !rt.creatingNote && link && (rt.mode === 'normal' || rt.mode === 'session')) plugins.openLink(link.dataset.flow);
});
addEventListener('resize', () => { follow(); render(); });
// A growing footer or a font change can move the selection off screen even
// at a fixed window size. Leave manual scrolling alone on ordinary polls.
function resizeSidebar() {
  if (state.sideHidden) return;
  sidebar.resize();
  resources.resize();
}
const sidebarResize = new ResizeObserver(resizeSidebar);
sidebarResize.observe($('side'));
sidebarResize.observe($('memory-list'));
sidebarResize.observe($('resources').firstElementChild);

/* ---------- rendering ---------- */
let CANVAS_HELP, COMMAND_HELP;
localize(() => {
  CANVAS_HELP = [
    [tr('Space d  :md [title]'), tr('Create shared Markdown in nvim · e to edit again · :mdpath for its location')],
    ['Space l  gl  :link', tr('Manage links · j k to choose, Space to toggle, Esc to go back. You can also drag the link button on a card.')],
    ['Z  :zoom', tr('Zoom a card on the canvas to use its terminal or edit its text · ⌘; to collapse')],
    [tr('Links /  ⌃n ⌃p  Enter'), tr('Search by title or agent · Select a result to toggle its link · Esc to end search')],
    [tr('Shared context scope'), tr('Linked sessions in the same workspace read the saved content on the next prompt. Unlinking keeps history.')],
    ['⌃h   ⌃l', tr('Projects / canvas · Space e to toggle the sidebar')],
    [tr('Sidebar j k   h l   za'), tr('Select · Collapse / expand · Toggle fold')],
    [tr('Sidebar t / f'), tr('Sessions only / filter by status · Sidebar only, including archived sessions')],
    [tr('Sidebar ⌃d ⌃u   gg G'), tr('Half a page down / up · First / last row')],
    [tr('Sidebar x / X'), tr('Toggle project visibility / isolate project · Click or ⌥-click the eye icon')],
    [':showall  :only  :hideall', tr('Show all / follow the selected project / hide all. Manual changes end follow mode. Sessions and links stay active.')],
    [tr('Sidebar Enter   i   l'), tr('Read only · Interact · Return to canvas or restore an archived card')],
    [tr('Sidebar m   r   c   d'), tr('More actions · Rename · Copy a conversation and select a fork point · Delete a local card with confirmation')],
    [tr('Sidebar a   s'), tr('Archive and keep running · Stop process with confirmation')],
    [tr(':add ~/path   :rm'), tr('Add or create a project folder / remove from sidebar')],
    ['Tab   ⌃w   ⌃n ⌃p   Enter', tr('Enter folder · Parent folder · Select · Add or create')],
    ['{ }   gT gt', tr('Previous / next project')],
    ['h j k l   w b   0 $   gg G', tr('Move by direction (optional count) · Reading order · Row ends · First / last')],
    [']a [a   ]d [d', tr('Jump across projects to a card that needs attention (including errors) or a finished turn')],
    [']u [u', tr('Next / previous unread reply across projects · Enter to read or i to interact')],
    ['s   /   n N', tr('Jump by letter · Find a card · Next / previous match')],
    ["m{a}   '{a}   ⌃o ⌃i", tr('Set mark · Jump back (uppercase across projects) · Jump history')],
    ['o O   Space n', tr('New session below / above')],
    [tr('Choose agent   ↑ ↓ Enter   Ctrl+R'), tr('Choose a local CLI / reload PATH and rescan')],
    ['Enter   i a   e   -', tr('Read only · Interact · nvim · yazi')],
    [tr('Click / double-click a session card'), tr('Select / read only')],
    ['zi zo zz za', tr('Zoom in / out / center / fit all')],
    ['H J K L   dd   u ⌃r', tr('Move · Archive and keep running · Undo / redo local edits')],
  ];
  COMMAND_HELP = [
    [tr(':help [keyword]'), tr('Search help for shortcuts, commands or descriptions')],
    [':mcp', tr('Configure local clients, review AI proposals, and inspect permissions and recent calls')],
    [':copy   :fork [pi,claude]   :origin', tr('Copy a conversation and open fork options / choose a fork target / view the original snapshot')],
    [tr(':new codex title   :rename'), tr('Create / rename')],
    [':resume [all]   :restart   :kill', tr('Reattach / restart / stop process')],
    [':ls   :b 3   :w   :noh', tr('List / jump / save layout / clear search')],
    [':shutdown', tr('Stop tmux processes. Stop Work Station workflows separately.')],
    ['Space C   :colorscheme   :colo', tr('Themes · j k to preview / Enter to apply / Esc to revert')],
    ['Space t   Space m   :fps', tr('Opacity / minimap / frame rate')],
    [':language [en / zh-CN]', tr('Choose language')],
  [':settings / :keys', tr('Find settings and shortcuts / shortcuts only · Optional keyword')],
    [':appearance / :keymaps', tr('Open appearance.conf / keymaps.conf in Neovim')],
    ['Space ,', tr('Edit configuration in nvim. Save to apply.')],
    [':set opacity=0.7   :set   :set blur&', tr('Try a setting / inspect settings / restore configured value')],
    [':motion', tr('Canvas motion · Preview and choose a glow, bounce or trail')],
    [':set motion=off   :set motion=auto', tr('Disable transitions / follow system Reduce Motion')],
  ];
});
const table = rows => '<table>' + rows.map(r => '<tr>' + r.map(x => `<td>${esc(x)}</td>`).join('') + '</tr>').join('') + '</table>';

function helpGroups() {
  if (keymap.inputs.size) {
    const { scope } = rt.help;
    const commands = COMMAND_HELP.filter(([key]) => key.startsWith(':'));
    const rows = keymap.rows.filter(r => r.scopes.includes(scope));
    const active = rows.map(r => [bindingText(r),r.label]);
    active.push(...(plugins.driver?.help?.() || []));
    return [
      [`${tr('Current mode ·')} ` + currentGuide(false).name, [[shortcut('app.settings'),tr('Find all settings and defaults')],...active]],
      [tr('Commands and appearance'), commands],
      [tr('Other modes'), keymap.rows.filter(r => !r.scopes.includes(scope)).map(r => [bindingText(r),r.section + ' · ' + r.label])],
      [tr('External tools and input'), notes.map(note => [note])],
    ];
  }
  const groups = [[tr('Canvas and projects'), CANVAS_HELP], [tr('Read-only view'), READ_HELP], [tr('Terminal and tools'), TOOL_HELP], [tr('Commands and appearance'), COMMAND_HELP]];
  const first = rt.mode === 'read' ? 1 : rt.mode === 'session' ? 2 : rt.cmd ? 3 : 0;
  groups.unshift(...groups.splice(first, 1));
  if (rt.mode === 'dialog') groups.unshift([tr('Editing and sending'), KEY_HELP]);
  else groups.splice(1, 0, [tr('Editing and sending'), KEY_HELP]);
  if (rt.mode === 'visual') groups.unshift([tr('Selection actions'), VISUAL_HELP]);
  const { rows, extra } = plugins.helpGroups();
  groups.splice(plugins.visible ? 0 : 1, 0, [tr('Plugins and Work Station'), rows]);
  groups.unshift(...extra);
  groups[0][1] = [['⌘,', tr('Search settings and shortcuts · Enter to edit · Tab to switch category')], ['⌘K', tr('Search all projects · Enter to read · ⌘Enter to locate on canvas')], ...groups[0][1]];
  const { name, keys } = currentGuide(false);
  if (name !== 'NORMAL' && name !== 'READ') groups.unshift([`${tr('Current mode ·')} ` + name, keys]);
  return groups;
}

function renderSideHeader(el, head) {
  const { w, ws, waiting, unread, folded } = head, on = !plugins.visible && ws === state.ws;
  const shown = shownPaths(state).includes(ws);
  classes(el, `row ws${on ? ' on' : ''}${shown ? '' : ' layer-off'}`);
  if (el.title !== tilde(w.path)) el.title = tilde(w.path);
  const badge = waiting && !(sideModel.filtered && waiting === head.count);
  const countLabel = sideModel.filtered ? tr('Matching sessions, including archived ones') : tr('Cards on the canvas');
  setHtml(el, `<button class="project-fold" title="${tr('{0}project list · za', folded ? tr('Expand') : tr('Fold'))}" aria-expanded="${!folded}">${folded ? '▸' : '▾'}</button><span class="t workspace-name" style="--ws-color:${esc(w.color)}">${esc(w.name)}</span>`
    + (badge ? `<span class="s-waiting" title="${tr('Pending')}">● ${waiting}</span>` : '')
    + (unread && sideModel.status !== 'unread' ? unreadIcon(tr('{0} unread', unread), unread) : '')
    + `<span class="a" title="${countLabel}">${head.count}</span>${eyeButton(esc(w.name), shown)}`);
}

function unreadIcon(label, count = '') {
  return `<span class="s-unread" role="img" title="${esc(label)}" aria-label="${esc(label)}">${icon('mail', 14)}${count}</span>`;
}

function renderSideCard(el, row) {
  const c = row.c, old = row.type === 'old', status = statusOf(c);
  const title = titleOf(c);
  if (el.title !== title) el.title = title;
  el.classList.toggle('old', old);
  el.classList.add('row');
  if (isConsensus(c)) {
    setHtml(el, `<span class="md-tag">${old ? '○ MD' : 'MD'}</span><span class="t">${esc(title)}</span><span class="a">${old ? age(c.archivedAt) : tr('Shared context')}</span>`);
    return;
  }
  el.dataset.sideCard = c.id;
  const label = isNote(c) ? tr('Note') : status === 'saved' && unstarted(c) ? tr('Unstarted') : sessionLabels[status];
  setHtml(el, `<span class="s-${status}" title="${label}">${isNote(c) ? '◇' : ['saved', 'planned'].includes(status) ? '◌' : '●'}</span>`
    + `<span class="t">${esc(title)}</span>${c.deliveryPending ? `<em>${tr('Verify')}</em>` : c.draft ? `<em>${tr('D')}</em>` : ''}`
    + questionBadge(snaps.get(c.id))
    + (hasUnread(c) ? unreadIcon(replyLabel(c, status)) : '')
    + (old ? `<span class="a">${tr('Archive · {0}', esc(['note','planned','saved'].includes(status) ? age(c.archivedAt) : label))}</span>`
      : isNote(c) ? `<span class="a">${tr('Note')}</span>` : agentName(c)) + menuButton(title));
}

function renderSide(navigating) {
  classes($('side'), rt.pane === 'side' && rt.mode !== 'session' ? 'active' : '');
  if (navigating) return;
  const paths = shownPaths(state), entries = plugins.rows();
  const previous = sideModel.rows[sideIndex()];
  sideModel = sidebarModel(state, entries, sideHost, sideFilter);
  if (rt.pane === 'side') rt.sideKey = sidebarCursor(sideModel, rt.sideKey, previous?.ws ?? state.ws);
  const heading = state.workspaces.length ? `<div class="project-toolbar"><b title="${tr('Visible / total projects')}">${tr('Projects')} <small>${paths.length} / ${state.workspaces.length}</small></b>
    <span><button data-projects="all" title="${tr('Show all projects · :showall')}">${tr('Show all')}</button>
    <button data-projects="only" title="${tr('Show just the selected project · :only · Follow sidebar selection')}"
      aria-pressed="${!!state.ws && !state.shownWorkspaces}" ${state.ws || selectedSideRow()?.ws ? '' : 'disabled'}>${tr('Only current')}</button></span></div>` : '';
  const hint = state.workspaces.length ? '' : `<div class="row hint">${tr(':add ~/project')}</div>`;
  sidebar.update(sideModel, plugins.manageEntry() + entries.map(r => plugins.sidebar(r, false)).join('') + heading + hint,
    heading ? filterBar(sideModel) : '', heading ? emptyFilter(sideModel) : '');
  updateCounts(sidebar.filters, sideModel.counts);
  if (sideMenu.open) updateCounts(sideMenu, sideModel.counts);
}

function cardContent(card, status, folded) {
  if (folded) {
    const group = members(state, card);
    return '<div class="body stack">' + group.slice(0, 5).map(c =>
      `<div>${hasUnread(c) ? replyTime(c.completedAt, replyLabel(c), true) : ''}<span class="s-${statusOf(c)}">●</span> ${questionBadge(snaps.get(c.id))}${esc(titleOf(c))}${c.draft ? ` ${tr('· Draft')}` : ''}</div>`).join('')
      + (group.length > 5 ? `<div class="dim">${tr('{0} more', group.length-5)}</div>` : '') + '</div>';
  }
  if (isNote(card)) {
    const source = card.body || '';
    const body = !card.named && /^\s*#+\s/.test(source) && source.trim().includes('\n')
      ? source.replace(/^\s*#+[^\n]*\n/, '') : source;
    return `<div class="body markdown">${noteHtml(body) || '<span class="dim">' + esc(shortcut('canvas.draft')) + ` ${tr('Write note')}</span>`}</div>`;
  }
  const draft = card.draft?.trim();
  const preview = previews.get(card);
  const text = card.deliveryPending ? `${tr('Press')} ` + shortcut('canvas.interact') + ` ${tr('to check the terminal · :checked to clear')}` : draft;
  const badge = text ? `<div class="draft-preview"><b>${card.deliveryPending ? tr('Needs review') : tr('Draft')}</b> ${esc(text.slice(0, 500))}</div>` : '';
  const origin = card.fork && !preview
    ? `<div class="fork-empty"><b>${tr('History ({0}) · {1}', esc(card.fork.messages), card.fork.branch ? tr('Separate worktree') : tr('Shared directory'))}</b>
      <span>${tr('{0} for history · {1} for parent · :origin for snapshot', esc(shortcut('canvas.read')), esc(shortcut('project.parent')))}</span><span>${esc(draft ? shortcut('menu.send') + ` ${tr('Preview send')}` : shortcut('canvas.interact') + ` ${tr('Take over ·')} ` + shortcut('canvas.draft') + ` ${tr('Write draft')}`)}</span></div>` : '';
  const fallback = origin || (!preview && plugins.canvas.preview(card));
  const empty = fallback || (status === 'planned' && !badge ? '<span class="dim">' + esc(shortcut('canvas.draft')) + ` ${tr('Draft ·')} ` + esc(shortcut('canvas.interact')) + ` ${tr('Start session')}</span>` : '');
  return `<div class="body${!preview ? ' no-output' : ''}">${preview}${empty}${badge}</div>`;
}

const frames = new Map();
function renderGroups(world, list) {
  const live = new Set();
  for (const group of state.groups) {
    if (group.folded) continue;
    const items = list.filter(c => c.ws === group.ws && c.group === group.id);
    if (items.length < 2) continue;
    const { x1, y1, x2, y2 } = bbox(items);
    // A group may be discontiguous. Don't draw a frame around unrelated cards.
    if (list.some(c => c.group !== group.id && c.x < x2 && c.x + W > x1 && c.y < y2 && c.y + H > y1)) continue;
    live.add(group.id);
    let frame = frames.get(group.id);
    if (!frame) {
      frame = document.createElement('div'); frame.className = 'group-frame';
      frame.appendChild(document.createElement('span'));
      frames.set(group.id,frame); world.prepend(frame);
    }
    setText(frame.firstChild, group.name + ' · ' + items.length);
    Object.assign(frame.style, { left: (x1 - 12) + 'px', top: (y1 - 12) + 'px',
      width: (x2 - x1 + 24) + 'px', height: (y2 - y1 + 24) + 'px' });
  }
  for (const [id,frame] of frames) if (!live.has(id)) { frame.remove(); frames.delete(id); }
}

function renderCards(board, r, navigating) {
  const expand = zoomButton();
  const list = board.cards;
  const world = $('world'), cam = rt.cam;
  if (dragLink?.moved) return;
  const focus = cur();
  const surface = JSON.stringify([state.ws, shownPaths(state)]);
  motion.canvas(surface, cam, r, focus);
  const shown = new Set(shownPaths(state));
  const layers = state.cards.filter(c => shown.has(c.ws));
  const { paths: notes, counts, hasNotes } = connections(layers, state.cur, list);
  const projectsWithNotes = new Set(layers.filter(isConsensus).map(c => c.ws));
  const originals = navigating ? null : new Map(layers.map(c => [c.id, c]));
  const labelScale = Math.max(1, Math.min(1.85, .88 / cam.s));
  const labels = board.labels.map(({ ws, x, y, count }) => {
    const w = wsOf(ws);
    const name = esc(w.name), detail = (count ? count + ` ${tr('cards')}` : tr('Empty project')) + (state.ws === ws ? ` ${tr('· Current')}` : '');
    return `<button data-layer="${esc(ws)}" title="${esc(tilde(ws))}" aria-label="${tr('Select project {0} · {1}', name, detail)}" aria-pressed="${state.ws === ws}" style="left:${x}px;top:${y}px;--pc:${w.color};--label-scale:${labelScale}"><b>${name}</b>${detail}</button>`;
  }).join('');
  setHtml($('project-labels'), labels);
  const visibleCards = new Map(list.map(c => [c.id, c]));
  directions($('directions'), relLabels(board.groups.find(g => g.ws === state.ws)?.cards || [], visibleCards), focus);
  const children = new Map();
  let paths = notes;
  for (const c of list) {
    const from = c.fork && visibleCards.get(c.fork.parent);
    if (!from || isCover(state, from) || isCover(state, c)) continue;
    const lit = state.cur === from.id || state.cur === c.id;
    paths += `<path class="fork-edge${lit ? ' lit' : ''}" d="${esc(linkPath(from, c))}"/>`;
    children.set(from.id, (children.get(from.id) || 0) + 1);
  }
  classes(world, (cam.s < .75 ? 'lod-map' : 'lod-read') + (hasNotes ? ' with-notes' : ''));
  setHtml($('edges'), paths);
  const hot = rt.links?.selected;
  if (navigating) {
    world.current?.classList.remove('cur');
    nodes.get(state.cur)?.classList.add('cur');
  } else {
    plugins.canvas.draw(world, board.links);
    renderGroups(world, list);
    for (const [id, el] of nodes) if (!visibleCards.has(id)) { el.remove(); nodes.delete(id); }
  }
  const selected = new Set(rt.visual ? kb.selected() : []);
  const flashOf = Object.fromEntries(Object.entries(rt.flash || {}).map(([k, id]) => [id, k]));
  for (const card of list) {
    let el = nodes.get(card.id);
    if (!el) { el = document.createElement('div'); el.dataset.id = card.id; nodes.set(card.id, el); world.appendChild(el); }
    const hide = card.id !== state.cur && !motion.nearby(card);
    if (el.hidden !== hide) el.hidden = hide;
    // Navigation changes link highlights and labels, never the card body.
    if (navigating) continue;
    const linked = plugins.canvas.linked(card);
    const group = groupOf(state, card), folded = isCover(state, card);
    const stack = folded ? members(state, card) : [];
    const waiting = stack.filter(attention).length;
    const unread = stack.filter(hasUnread).length;
    const status = waiting ? 'waiting' : statusOf(card);
    const reply = folded ? (unread ? tr('{0} unread', unread) : '') : replyLabel(card, status);
    const snap = folded ? null : snaps.get(card.id);
    classes(el, `card ${status}` + (card.id === state.cur ? ' cur' : '') + (rt.search && matches(card, rt.search) ? ' hit' : '')
      + (selected.has(card) ? ' picked' : '') + (folded ? ' folded' : '') + (card.deliveryPending ? ' needs-check' : '')
      + (snap?.pendingQuestions ? ' has-question' : '')
      + (linked && !folded ? ' linked' : '') + (card.id === hot ? ' link-target' : ''));
    const title = folded ? group.name : titleOf(originals.get(card.id));
    const session = !folded && !isNote(card) && !isConsensus(card);
    const label = title + (session ? ' · ' + card.agent : '') + ' · ' + LABEL[status]
      + (reply ? ' · ' + reply : '')
      + (snap?.pendingQuestions ? ' · ' + questionLabel(snap.pendingQuestions) : '');
    if (el.label !== label) { el.label = label; el.setAttribute('aria-label', label); }
    motion.position(el, card);
    const marks = Object.keys(state.marks).filter(m => state.marks[m] === card.id).map(m => m.split(':').pop());
    const before = status === 'saved' && ['working', 'waiting'].includes(card.lastStatus) ? ` ${tr('· Before stopping {0}', card.lastStatus)}` : '';
    const issue = warningOf(card);
    const family = card.fork && !folded
      ? `<button tabindex="-1" class="fork-lineage" data-origin="${esc(card.id)}" title="${tr('View fork snapshot · :origin')}">${esc(forkLabel(card.fork))}</button>`
      : '';
    const offspring = children.get(card.id);
    const lineage = (family ? ' · ' + family : '') + (offspring ? ` ${tr('· Forks {0}  ]f', offspring)}` : '');
    const badges = (marks.length ? `<span class="mk">'${esc(marks.join(" '"))}</span>` : '')
      + (flashOf[card.id] ? `<span class="flash">${flashOf[card.id]}</span>` : '')
      + (selected.has(card) ? '<span class="checkmark">✓</span>' : '');
    const count = counts.get(card.id) || 0;
    const chip = folded
      ? [stack.length + ' ' + tr('cards'), waiting && tr('{0} pending', waiting), unread && `<span class="s-unread">${esc(reply)}</span>`].filter(Boolean).join(' · ')
      : statusChip(status, badge(card, status)) + questionBadge(snap);
    let meta = folded ? `<div class="meta">${tr('{0} expand · {1} select group', esc(shortcut('canvas.read')), esc(shortcut('canvas.group')))}</div>`
      : `<div class="meta">${isNote(card) ? 'Markdown' : agentName(card)}${lineage}${group ? ' · <span class="group-tag">' + esc(group.name) + '</span>' : ''}${card.branch ? ' · ' + esc(card.branch) : ''}${before}</div>`;
    const link = session && projectsWithNotes.has(card.ws) && supported(card) ? port(count) : '';
    if (session && (reply || link)) {
      const stamp = reply ? replyTime(card.completedAt, reply, hasUnread(card)) : '';
      meta = `<div class="session-info">${meta}${stamp}${link}</div>`;
    }
    const html = (!folded && isConsensus(card) ? noteBody(card, files.get(card.id), count, title)
      : `<div class="head card-head${session ? ' session-head' : ''}"><span class="title">${folded ? '▸ ' : ''}${esc(title)}</span>`
      + `<span class="st s-${status}">${chip}</span>${meta}`
      + '</div>'
      + (family ? `<div class="fork-map">${family}</div>` : '')
      + (issue ? `<div class="agent-warning">${esc(issue)}</div>` : '')
      + cardContent(originals.get(card.id), status, folded)
      + (folded ? '' : plugins.canvas.badge(card)));
    cardBody(el, folded ? html : html + expand, badges);
  }
  world.current = nodes.get(state.cur);
}

function renderMini(list, r, navigating) {
  const mini = $('mini'), cam = rt.cam;
  const shown = !!(state.mini && list.length);
  $('canvas').classList.toggle('no-map', !shown);
  mini.style.display = shown ? '' : 'none';
  if (!shown) {
    if (!list.length && mini.markers) { mini.replaceChildren(); mini.markers = mini.viewport = mini.marker = null; }
    return;
  }
  const compact = list.some(c => (c.x + W - cam.x) * cam.s + r.width / 2 > r.width - 216
    && (c.y - cam.y) * cam.s + r.height / 2 < 174);
  $('canvas').classList.toggle('compact-map', compact);
  minimap(mini, list, state.cur, cam, r, c => snaps.get(c.id)?.pendingQuestions ? COLOR.waiting : COLOR[statusOf(c)], navigating);
}

function renderWinbar() {
  const list = inWs(state.ws), by = s => list.filter(c => statusOf(c) === s).length;
  const drafts = list.filter(c => unstarted(c) && statusOf(c) === 'saved').length;
  const sleeping = by('saved') - drafts;
  const w = state.ws && wsOf(state.ws);
  const docs = by('markdown');
  const html = w ? `<b class="workspace-name" style="--ws-color:${esc(w.color)}">${esc(w.name)}</b> <span class="dim ws-path">${esc(tilde(w.path))}</span>　${tr('{0} cards', list.length)}`
    + ` <button class="new-note" title="${tr('New shared Markdown · {0}', esc(shortcut('menu.consensus')))}">${tr('＋ Context{0}', docs ? ' ' + docs : '')}</button>`
    + ['planned', 'waiting', 'error', 'blocked', 'working', 'done', 'interrupted', 'idle', 'exited'].filter(by).map(s => `　<span class="s-${s}">● ${by(s)} ${s}</span>`).join('')
    + (sleeping ? `　<span class="s-saved">${tr('◌ {0} suspended · :resume all', sleeping)}</span>` : '')
    + (drafts ? `　<span class="s-saved">${tr('◌ {0} not started · Enter to view', drafts)}</span>` : '') : '';
  setHtml($('winbar'), html);
}

function conversationButton(c) {
  if (!canReadLog(c)) return '';
  const key = shortcut('terminal.conversation', false, '');
  const label = tr('Open saved conversation');
  return `<button type="button" data-conversation aria-label="${label}" title="${label}${key ? ' · ' + esc(key) : ''}">
    ${icon('clock', 14)}<span>${tr('Saved chat')}</span>${key ? `<kbd>${esc(key)}</kbd>` : ''}</button>`;
}

function restoreHtml(c) {
  const snapshot = plain((c.preview || []).join('\n')).trim();
  return `<div class="restore-status" role="status">${icon('sync', 16)} ${tr('Restoring conversation…')}</div>
    <div>${tr('You can open the saved chat while the terminal starts.')}</div>` +
    (snapshot ? `<div class="restore-label">${tr('Previous snapshot')}</div><pre>${esc(snapshot)}</pre>` : '');
}

function tabsHtml() {
  if (rt.view.tool === 'draft') {
    return `<span class="path">${tr('Neovim · Draft')}</span><span class="dim">${tr(':wq to update draft · :q! to discard unsaved edits')}</span><span class="spacer"></span><span class="tab">` + esc(shortcut('app.back')) + ` ${tr('Away')}</span>`;
  }
  if (rt.view.tool === 'config') {
    return fileTabs(rt.view);
  }
  const c = byId(rt.view.id), w = wsOf(c.ws);
  const preview = rt.view.tool === 'agent' ? conversationButton(c) + htmlButton(shortcut('terminal.html', false, ''), term.preview?.active) : '';
  if (rt.view.inCard) {
    const tool = rt.view.tool;
    const label = tool === 'agent' ? c.agent : tool === 'markdown' ? tr('Shared context · nvim') : tool;
    const status = statusOf(c);
    return zoomHeader(titleOf(c), label, tool === 'markdown' ? tr(':w to save · :wq to return')
      : tool === 'agent' ? `<span class="st s-${status}">${badge(c, status)}${questionBadge(snaps.get(c.id))}</span>` : '', preview);
  }
  if (isConsensus(c)) {
    const file = files.get(c.id);
    return '<span class="md-tag">MD</span><span class="path">' + esc(titleOf(c)) +
      '</span><span class="dim">' + esc(w.name) + ` ${tr('· Context · Linked to')} ` + connected(graph, c).length +
      ` ${tr('sessions')}</span><span class="spacer"></span><span class="tab">` + (file?.error ? tr('File unavailable') : tr(':w save')) +
      `</span><span class="tab">${tr(':wq return')}</span><span class="tab">` + esc(shortcut('app.back')) + ` ${tr('Canvas')}</span>`;
  }
  const status = statusOf(c);
  const linked = connected(graph, c);
  const receipt = deliverySummary(c, linked, files, snaps.get(c.id));
  return `<span class="path workspace-name" style="--ws-color:${esc(w.color)}">${esc(titleOf(c))}</span><span class="dim">${esc(w.name)}${c.branch ? ' · ' + esc(c.branch) : ''}</span><span class="st s-${status}">${badge(c, status)}${questionBadge(snaps.get(c.id))}</span><span class="spacer"></span>`
    + (linked.length ? `<span class="session-notes">${tr('Context {0} · {1}', linked.length, receipt)}</span>` : '')
    + plugins.canvas.badge(c)
    + preview
    + [['agent', c.agent], ['nvim', 'nvim'], ['yazi', 'yazi']].map(([id, label]) => `<span class="tab${id === rt.view.tool ? ' on' : ''}">${esc(shortcut('terminal.' + id) + ' ' + label)}</span>`).join('')
    + '<span class="tab">' + esc(shortcut('app.back')) + ` ${tr('Canvas')}</span>`;
}

function guideContext() {
  const row = selectedSideRow();
  const card = reader.card || (row ? row.c : cur());
  const snap = snaps.get(rt.view?.id ?? card?.id);
  return {
    agent: rt.view?.tool === 'agent' ? byId(rt.view.id)?.agent : card?.agent,
    inputMode: snap?.inputMode,
    pendingQuestions: snap?.pendingQuestions,
    questionIndex: snap?.questionIndex,
    pasteMapped: rt.view?.tool === 'agent' && !!keymap.lookup('agent', ['D-v']),
    handoff: card?.planned && card.fork?.method === 'draft',
    cover: isCover(state, card), note: isNote(card), markdown: isConsensus(card), plan: !!card?.planned, macros: state.macros, external: state.external,
    dialog: $('kb-layer').querySelector('[data-phase]')?.dataset.phase || ($('kb-editor') ? 'composer' : ''),
    row: row?.type ?? 'empty', hasCards: !!cur(), hasWorkspace: !!state.ws,
    log: reader.log, canLog: canReadLog(reader.card), hasPane: reader.snap?.exists, archived: reader.archived,
    finding: reader.finding, query: reader.query, copying: rt.copying.includes(term.target),
  };
}

function currentGuide(help = rt.help) {
  if (themePanel.open) return {
    name: 'THEME', color: 'blue',
    keys: document.activeElement?.id === 'th-query'
      ? [['↑ ↓',tr('Preview')], ['Enter',tr('Apply')], ['Esc',tr('Cancel')]]
      : [['j k',tr('Preview')], ['/',tr('Search')], ['Enter',tr('Apply')], ['Esc',tr('Cancel')]],
  };
  if (sideMenu.open && sideMenu.querySelector('[role=menuitemradio]')) return {
    name: 'FILTER', color: 'blue',
    keys: [['j k / ↑ ↓', tr('Choose status')], ['Enter', tr('Filter')], ['Home', tr('All statuses')], ['Esc', tr('Cancel')]],
  };
  if (sideMenu.open) return {
    name: 'MENU', color: 'blue',
    keys: [['j k / ↑ ↓', tr('Select')], ['Enter', tr('Run')], [tr('Letter'), tr('Interact now')], ['Esc', tr('Cancel')]],
  };
  if (plugins.visible && !help && !rt.cmd) return plugins.guide();
  const preview = !help && !rt.cmd && rt.mode === 'session' && term.preview?.guide();
  if (preview) return preview;
  const hints = guide({ ...rt, help }, guideContext());
  if (!rt.toks.length && !rt.cmd && plugins.host.currentSession()) plugins.decorateGuide(hints,rt.view);
  return hints;
}

function renderGuide(cursorOnly = false) {
  const c = reader.card || (rt.pane === 'side' ? findCard(rt.sideKey) : cur());
  const { name, color, keys:labels } = currentGuide();
  const keys = keymap.inputs.size && rt.bindingHints
    ? [...rt.bindingHints.rows.slice(0,6),['Esc',tr('Cancel')]]
    : guideLabels(keyScope(document.activeElement,true), labels);
  setText($('mode'), name);
  $('mode').style.background = `var(--${color})`;
  $('mode').style.color = `var(--on-${color},var(--ink))`;
  const reviewing = rt.view?.tool === 'agent' && c?.agent === 'codex' &&
    /Hooks need review|UserPromptSubmit hooks/.test(plain(snaps.get(c.id)?.screen || ''));
  const where = reviewing ? tr('Shared context requires trust for vc-consensus.sh · Check Review hooks or use /hooks later')
    : c ? `${wsOf(c.ws).name}  ${kindOf(c)} · ${titleOf(c)} [${c.archivedAt ? tr('Archived') : statusOf(c)}]` : '';
  const scheme = themes.selected();
  $('theme-button').title = [tr('Theme'), scheme.name, shortcut('menu.theme',false,''), shortcut('app.theme',false,'')].filter(Boolean).join(' · ');
  $('settings-open').disabled = !preferences.dialog.open && !canPickTheme();
  $('theme-button').disabled = !canPickTheme();
  setText($('where'), themePanel.open ? `${tr('Preview ·')} ` + scheme.name : sideMenu.open ? sideMenu.getAttribute('aria-label') : rt.help ? tr('Keyboard help') : rt.mode === 'confirm' ? rt.confirm.title
    : plugins.visible ? (plugins.panel === 'manager' ? tr('Plugin manager') : plugins.spec?.view.title || tr('Work Station')) + ' · ' + plugins.help()
    : rt.msg || (rt.mode === 'busy' ? tr('Working…') : rt.view?.tool === 'config' ? tilde(configLocation()) + (rt.view.row ? tr(' · Line {0}', rt.view.row) : '') + ` ${tr('· :w to save and apply')}` : where));
  $('where').classList.toggle('message', !!rt.msg && !rt.help);
  if ($('where').title !== $('where').textContent) $('where').title = $('where').textContent;
  setText($('showcmd'), (rt.recording ? '● REC @' + rt.recording.name + '  ' : '')
    + (rt.visual ? `${tr('Selected')} ` + kb.selected().length + ` ${tr('cards')}　` : '') + display(rt.toks));
  const { pending, unread } = switcher.refresh(cursorOnly === true);
  const next = [];
  if (rt.mode === 'normal' && !sideMenu.open && !rt.help && !rt.pop && !rt.cmd && !rt.toks.length) {
    const hint = (id, label) => {
      const key = shortcut(id, false, '');
      if (key && !keys.some(([k]) => k === key)) next.push(key + ' ' + label);
    };
    if (pending) hint('project.pending', tr('Next pending'));
    if (unread) hint('project.unread', tr('Unread'));
  }
  setText($('waitn'), next.join('　'));
  if (!dragLink?.moved) setText($('cmdp'), rt.help ? '' : rt.cmd || '');
  $('cmdi').style.display = rt.cmd && !rt.help ? 'block' : 'none';
  const hints = $('hints');
  const html = keys.map(([key, label]) => `<span><kbd>${esc(key)}</kbd>${esc(label)}</span>`).join('');
  setHtml(hints, html);
}

function render(reason) {
  const session = rt.mode === 'session', reading = rt.mode === 'read';
  const inCard = session && rt.view.inCard, full = session && !inCard;
  const board = full || reading || plugins.visible ? { cards: [] } : scene();
  const list = board.cards;
  // Opening a card changes the foreground surface. Reuse the current board
  // like cursor navigation, unless a click also switched cards or projects.
  const sameCard = reason === 'zoom' && $('world').current?.dataset.id === state.cur;
  const navigating = (reason === 'navigate' || sameCard) && list.length === nodes.size && list.length > 0 &&
    list.every(c => nodes.has(c.id));
  $('win').classList.toggle('noside', state.sideHidden);
  $('win').classList.toggle('session', full);
  $('win').classList.toggle('card-session', !!inCard);
  $('win').classList.toggle('zoom-ready', rt.mode === 'normal' && !rt.help && !rt.cmd && !rt.recording);
  $('win').classList.toggle('station', plugins.visible);
  $('win').classList.toggle('reading', reading);
  motion.panel(full ? 'session:' + rt.view.tool : reading ? 'read' : plugins.visible ? 'station' : 'canvas', cur());
  updatePluginMenu();
  renderBackground();
  if (!navigating) {
    const open = cardTitles(state.cards), old = cardTitles(state.archive);
    titleOf = c => c.archivedAt ? old(c) : open(c);
  }
  renderSide(navigating);
  if (!navigating && !state.sideHidden) resources.update(state, titleOf, statusOf, snaps);
  if (session) setHtml($('tabs'), tabsHtml());
  setHtml($('restore'), session && rt.view.resuming || '');
  let zoomPanel, zoomFrame;
  if (reading) renderReader();
  else if (!full && !plugins.visible) {
    const size = view();
    // The sidebar, the window and the saved window size can all change
    // independently. Reuse this frame's projection until the user pans or zooms.
    if (board.groups.length > 1 && rt.cam.fit && size.width && size.height) fitCards(board.points, size, true);
    if (!navigating) renderWinbar();
    renderCards(board, size, navigating);
    renderMini(list, size, navigating);
    if (inCard) {
      zoomPanel = $('session');
      zoomFrame = positionZoom(zoomPanel, byId(rt.view.id), rt.cam, size);
    } else if (rt.mode === 'dialog' && $('kb-layer').classList.contains('card-editor')) {
      zoomPanel = $('kb-layer').querySelector('.kb-paper');
      zoomFrame = positionZoom($('kb-layer'), cur(), rt.cam, size, true);
    }
  }
  const zoomCardNode = (zoomPanel || rt.mode === 'normal') ? nodes.get(inCard ? rt.view.id : state.cur) : null;
  motion.zoom(zoomCardNode, zoomPanel, zoomFrame, reason === 'zoom');
  if (rt.mode === 'dialog') kb.dialogs.updateStatus();

  const empty = $('empty');
  const showEmpty = !session && !reading && !plugins.visible && !list.length;
  empty.style.display = showEmpty ? 'block' : 'none';
  if (showEmpty) {
    empty.inert = rt.mode !== 'normal' || !!(rt.help || rt.cmd || rt.pop);
    const first = !state.workspaces.length || (state.ws && !state.cards.length && !state.archive.length);
    const hint = first ? welcome({project:state.ws && tilde(state.ws), agents, tmux:tmuxAvailable,
      scanning:reloadingPath, warning:agentWarning})
      : !state.ws ? `<b>${tr('All projects are hidden')}</b><p>${tr('Sessions keep running. Click the eye icon in the sidebar to show a project.')}</p><button data-projects="all">${tr('Show all projects　:showall')}</button>`
      : esc(tr('{0} New session　{1} Draft　{2} Note　{3} Shared context　{4} Shortcuts', shortcut('canvas.new'), shortcut('menu.plan'), shortcut('menu.note'), shortcut('menu.consensus'), shortcut('app.hint')));
    setHtml(empty, hint);
  }
  renderGuide(navigating);

  const pop = $('pop');
  const sideAction = rt.mode === 'confirm' && !rt.help && rt.pane === 'side' && rt.confirm.action;
  let html = '';
  if (rt.help) html = HELP_MENU;
  else if (rt.links) html = LINK_MENU;
  else if (rt.pop === 'mdpath') html = `<h3>${tr('Shared context file location')}</h3><input id="md-path" readonly aria-label="${tr('Shared context file location')}" value="` +
    esc(files.get(state.cur)?.path || '') + `"><div class="keys">${tr('⌘C to copy the full path')}　` + esc(shortcut('path.cancel')) + ` ${tr('Back')}</div>`;
  else if (rt.mode === 'picker') html = agentMenu(agents.map(a => ({
    ...a,key:shortcut('agent.' + encodeURIComponent(a.id),false,'')
  })), rt.picker,
    state.cards.length || state.archive.length ? state.lastAgent : null, reloadingPath, agentWarning);
  else if (rt.mode === 'confirm') html = `<h3>${tr('Confirm action')}</h3><p>` + esc(rt.confirm.title) + '</p>'
    + (sideAction ? `<div class="confirm-actions"><button data-confirm="n">${tr('Cancel')} <kbd>${esc(keyHint('confirm.no','Esc'))}</kbd></button><button data-confirm="y">${esc(sideAction)} <kbd>${esc(shortcut('confirm.yes'))}</kbd></button></div>`
      : '<div class="hint">' + esc(shortcut('confirm.yes')) + ` ${tr('Confirm')}　` + esc(keyHint('confirm.no',tr('n or Esc'),true)) + ` ${tr('Cancel')}</div>`);
  else if (rt.dirs) html = dirsHtml(rt.dirs, keyHint('command.accept', 'Enter'));
  else if (rt.guide) html = `<h3>${esc(rt.guide.title)}　<span class="dim">${tr('Next key · Esc to cancel')}</span></h3>` + table(rt.guide.rows);
  else if (rt.pop === 'ls') html = `<h3>${tr(':ls (:b number to jump)')}</h3>` + table(allOrder().map((x, i) => [String(i + 1) + (x.id === state.cur ? ' %a' : ''), wsOf(x.ws).name, kindOf(x), titleOf(x), statusOf(x)]));
  else if (rt.pop === 'set') html = '<h3>:set</h3>' + settingsTable();
  pop.style.display = html ? 'block' : 'none';
  classes(pop, rt.help ? 'help' : rt.links ? 'md-links' : rt.mode === 'picker' ? 'agent-picker' : rt.dirs ? 'dirs' : rt.guide ? 'guide' : sideAction ? 'confirm side-confirm' : rt.mode === 'confirm' ? 'confirm' : rt.pop);
  /* Rebuilding unchanged rows would swallow a click in progress. */
  if (pop.html !== html) {
    pop.innerHTML = html; pop.html = html; pop.scrollTop = 0;
    pop.querySelector('.agent-option.sel')?.scrollIntoView({ block: 'nearest' });
  }
  if (rt.help) {
    const groups = helpGroups();
    rt.help.paint(linuxDesktop ? groups.map(([title, rows]) =>
      [title, rows.map(row => row.map(keyLabel))]) : groups);
  }
  else if (rt.links) linkPicker.paint();
  showFps(!!state.fps);
  if (!navigating && !state.sideHidden) sidebar.measure();
  const selected = rt.pane === 'side' && !session ? sideModel.rows[sideIndex()]?.key : null;
  const focus = reader.card?.id || state.cur;
  const force = revealSelection || reason === 'navigate';
  revealSelection = false;
  sidebar.select(selected, sideModel.indices.has(focus) ? focus : 'ws:' + state.ws, plugins.visible, force);
  if (!state.sideHidden) resources.select(reader.card?.id || (rt.pane === 'side' ? rt.sideKey : state.cur), force);
  if (sideAction) {
    const top = $('side').querySelector('.row.sel')?.getBoundingClientRect().top || 40;
    pop.style.setProperty('--row-top', Math.max(32, Math.min(top - 6, $('main').clientHeight - pop.offsetHeight - 6)) + 'px');
  }

  if (reason === 'theme' || rt.savingLinks || rt.mcpBusy || rt.mobileBusy) return;
  if (navigating) {
    // Don't serialize and send every preview over IPC on every key repeat.
    // A full render (including the regular poll) always saves immediately.
    clearTimeout(navigationSave);
    navigationSave = setTimeout(persist, 100);
  } else persist();
}

let initialized = false, navigationSave;
function flushNavigation() {
  if (navigationSave) persist();
}
addEventListener('blur', flushNavigation);
addEventListener('pagehide', flushNavigation);
const save = createSaver(state => invoke('save_state', { state }), err => {
  rt.msg = tr('Save failed · {0} · :w to retry', err);
  if (rt.mode === 'normal') renderGuide();
});
function persist(linkChange = false) {
  // Resize and configuration events can render before init finishes reading disk.
  if (!initialized || (rt.savingLinks && !linkChange)) return Promise.resolve(false);
  clearTimeout(navigationSave);
  navigationSave = null;
  if (shownPaths(state).length > 1) state.boardCam = { ...rt.cam, fit: !!rt.cam.fit };
  else if (state.ws) state.cams[state.ws] = { ...rt.cam };
  return save(toLayout(state));
}

/* ---------- start ---------- */
async function start() {
  /* xterm caches glyph widths, so these must be in before a terminal opens. A missing face is fine. */
  await Promise.all(['"VC Narrow"', '"VC Narrow Nerd"'].map(f => document.fonts.load(`13px ${f}`, '…').catch(() => {})));
  const info = await invoke('init');
  agents = info.agents; userHome = info.userHome;
  tmuxAvailable = info.tmuxAvailable;
  if (info.state) Object.assign(state, fromLayout(info.state));
  restoreReplies(all());
  state.language = normalizeLanguage(state.language);
  setLanguage(state.language);
  restoreFilter(state);
  fixFocus(state);

  if (shownPaths(state).length > 1) rt.cam = { ...rt.cam, fit: true, ...state.boardCam };
  else if (state.ws) rt.cam = state.cams[state.ws] ? { ...state.cams[state.ws] } : homeCam();
  plugins.host.home = info.dataDir;
  await plugins.start();
  configPath = info.dataDir + '/' + appearanceFile;
  try {
    configPath = await ensureConfig();
  } catch (err) { rt.msg = `${tr('Couldn’t create the configuration file ·')} ` + err; }
  await themes.refresh();
  await loadConfig();
  await refresh();
  follow();
  const asleep = state.cards.filter(c => !unstarted(c) && statusOf(c) === 'saved').length;
  if (info.problem) rt.msg = info.problem;
  else if (state.external) rt.msg = `${tr('Neovim draft still open ·')} ` + shortcut('app.back') + ` ${tr('to reattach')}`;
  else if (asleep) rt.msg = tr('Layout restored · Suspended sessions {0} · {1} to read, {2} to reattach', asleep, shortcut('canvas.read'), shortcut('canvas.interact'));
  mobile = import('./mobile/desktop.jsx').then(({ attachMobile }) => attachMobile({
    state, snaps, statusOf, rt, invoke, refresh, tilde, registerPath, local: info.e2e,
    agents: () => agents, persist, edits: kb.edits, statuses,
    locked: c => !!(c && (reader.card?.id === c.id && rt.mode === 'read' ||
      plugins.session(c).blocked || plugins.canvas.pending(c))),
    async edit(fn) {
      if (!['normal', 'read', 'session'].includes(rt.mode) || rt.recording || rt.cmd || rt.savingLinks ||
          rt.creatingNote || rt.starting.size || shuttingDown || resumeBatch || stopping.size || themePanel.open || motionPanel.open ||
          rt.mcpBusy || rt.mobileBusy || dragLink || finder.open || mcpPanel.open || plugins.dialog.open)
        throw Error(tr('The canvas is being edited on your Mac. Try again shortly.'));
      rt.mobileBusy = true;
      try {
        if (!await refresh() || !await persist()) throw Error(tr('Your Mac can’t save the canvas right now. Try again shortly.'));
        return await fn();
      } finally {
        rt.mobileBusy = false;
        rt.last = null;
        render();
      }
    },
  }));
  mcp = import('./mcp/desktop.jsx').then(({ attachMcp }) => attachMcp({
    mountedDriver: id => plugins.officialDrivers?.get(id),
    shortcut: () => shortcut('menu.mcp',false,''),
    state, rt, invoke, snaps, files, statusOf, tilde, persist, edits: kb.edits,
    agents: () => agents, sessionRule: c => plugins.session(c),
    focusWorkspace: openWorkspace, position() { fixFocus(state); rt.last = null; fitAll(); },
    canOpen: () => menuAvailable() && rt.mode !== 'plugin',
    async approval(apply) {
      if (rt.mode !== 'normal' || rt.recording || rt.savingLinks || rt.creatingNote || rt.starting.size || themePanel.open || motionPanel.open ||
        shuttingDown || resumeBatch || stopping.size || rt.mcpBusy || rt.mobileBusy) throw 'DESKTOP_BUSY';
      rt.mcpBusy = true;
      try {
        if (!await refresh()) throw 'DESKTOP_BUSY';
        if (!await persist()) throw 'SAVE_FAILED';
        return await apply();
      } finally {
        rt.mcpBusy = false;
        render();
      }
    },
  }));
  $('mcp-button').onclick = () => {
    if (!menuAvailable() || plugins.acting || plugins.submitting) return;
    if (plugins.visible) plugins.exit();
    mcp.then(panel => panel.open());
  };
  initialized = true;
  addEventListener('focus', () => refreshAgents());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !state.sideHidden && !rt.mcpBusy && !rt.mobileBusy) refresh().then(() => render());
  });
  // WKWebView marks a covered window hidden while the user installs a CLI
  // in another app. Keep an open picker current even without a focus change.
  setInterval(() => { if (rt.mode === 'picker') refreshAgents(); }, 3000);
  motion.snap();
  if (info.pluginMenu) await startPluginMenu();
  render();
  setInterval(() => {
    if (rt.mcpBusy || rt.mobileBusy) return;
    Promise.all([refresh(), loadConfig(), plugins.tick()]).then(() => {
      if (rt.mcpBusy || rt.mobileBusy) return;
      plugins.sessionsChanged(); render();
      mobile.then(m => m.tick()).catch(() => {});
      mcp.then(panel => panel.tick()).catch(() => {});
    });
  }, 1000);
  if (info.e2e) window.__vc = { plugins, mcp, loadConfig, bindings, preferences, get keymap() { return keymap; }, state, graph, rt, snaps, statuses, term, reader, invoke, statusOf, byId, persist, refresh, ready: true };
}

start().catch(err => { $('cmdp').textContent = String(err); });
