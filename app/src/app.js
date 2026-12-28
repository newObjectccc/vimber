import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { W, H, STEP, OPP, freeSpot, nearest, order, bbox, previewLines, titleFrom } from './model.js';
import { plain, esc, setColors } from './ansi.js';
import { text as setText, html as setHtml, classes, previewCache, cardBody, directions, minimap, agentName, statusChip } from './canvas-dom.js';
import { agentState, asItem, singleFlight, needsAttention, resumeCandidate, sessionLabels, unstarted } from './agent-status.js';
import { agentChoice, agentMenu, missingAgent } from './agent-picker.js';
import './agent-picker.css';
import { TerminalView } from './term.js';
import { agentPasteKey } from './agent-paste.js';
import { positionZoom, zoomButton, zoomHeader } from './card-zoom.js';
import './card-zoom.css';
import { ReadView, canReadLog, wrap } from './reader.js';
import { guide, prefixGuide, READ_HELP, TOOL_HELP, KEY_HELP, VISUAL_HELP } from './keys.js';
import { createHelp, HELP_MENU } from './help.js';
import { fpsMeter } from './fps.js';
import { createMotion } from './motion.js';
import { createMotionPicker } from './motion-picker.js';
import { KEYS, TEMPLATE, ALPHAS, appearanceFile, appearancePositions, keyOf, parseValue, parseConfig, readConfigChange, themeVars, windowColor, fontChain } from './config.js';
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
import { isStation } from './plugins/linear/activity.js';
import { helpRows as linearHelp } from './plugins/linear/keys.js';
import { PluginHost } from './plugins/host.js';
import { MANAGE, createMenuSync } from './plugins/menu.js';
import { isHostCommand } from './plugins/registry.js';
import { closed } from './plugins/inbox.js';
import { drawEdges, flowBadge, flowPreview, flowSummary } from './plugins/canvas.js';
import { allCards, cardTitles, fixFocus, groupOf, isCover, isNote, members, reveal, visible } from './canvas.js';
import { createSaver } from './saver.js';
import { eyeButton, shownPaths, restoreFilter, projectScene, selection, workspaceHint } from './visibility.js';
import './visibility.css';
import { noteHtml } from './composer.js';
import { createForks } from './fork.js';
import { forkLabel } from './fork-model.js';
import { createKeyboard } from './keyboard.js';
import { isConsensus, consensusGraph, toLayout, fromLayout, pair, connected, supported, setLinked,
  delivery, connections, linkPath, noteBody, port } from './consensus.js';
import { createLinkPicker, LINK_MENU } from './link-picker.js';
import './consensus.css';

const WS_COLORS = ['#fc9867', '#a9dc76', '#ab9df2', '#78dce8', '#ffd866', '#ff6188'];
const bindings = createBindings();
const TOOLS = { i: 'agent', e: 'nvim', y: 'yazi' };
const COLOR = { markdown: 'var(--magenta)', note: 'var(--magenta)', planned: 'var(--blue)', error: 'var(--orange)', blocked: 'var(--orange)', working: 'var(--yellow)', waiting: 'var(--red)', done: 'var(--green)', idle: 'var(--dim)', interrupted: 'var(--magenta)', exited: 'var(--orange)', saved: 'var(--line)', starting: 'var(--blue)' };
const LABEL = { markdown: 'MD 共识', note: '◇ 便签', planned: '○ 待启动', error: '✕ 请求失败', blocked: '✕ 无法启动', working: '● working', waiting: '● waiting', done: '● 本轮结束', idle: '● idle', interrupted: '● interrupted', exited: '✕ 已退出', saved: '◌ 休眠', starting: '… 启动中' };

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

const term = new TerminalView($('term'), { typed, exit: onExit });
const reader = new ReadView($('reader'), invoke);
const showFps = fpsMeter($('fps'));
const previews = previewCache();
let mobile, mcp;
const mobilePanel = $('mobile-panel'), mcpPanel = $('mcp-panel');
const sideMenu = $('side-menu');
const showSideMenu = createSidebarMenu(sideMenu, () => { updatePluginMenu(); renderGuide(); });
const themePanel = $('theme-picker');
const motionPanel = $('motion-picker');
const panelOpen = () => mobilePanel.open || mcpPanel.open || sideMenu.open || themePanel.open || motionPanel.open || preferences.dialog.open;

/* ---------- lookup ---------- */
const byId = id => state.cards.find(c => c.id === id);
const cur = () => { const c = byId(state.cur); return c && c.ws === state.ws ? c : null; };
const inWs = ws => state.cards.filter(c => c.ws === ws);
const here = () => visible(state);
const scene = () => projectScene(state, ws => visible(state, ws), cards => plugins.links(cards));
const all = () => allCards(state);
const findCard = id => byId(id) || state.archive.find(c => c.id === id);
const allOrder = () => state.workspaces.flatMap(w => order(inWs(w.path)));
const wsOf = path => state.workspaces.find(w => w.path === path) || { path, name: path.split('/').pop(), color: WS_COLORS[0] };
const kindOf = c => isConsensus(c) ? '共识' : isNote(c) ? '便签' : c.agent;
const statusOf = c => isConsensus(c) ? 'markdown' : isNote(c) ? 'note' : rt.starting.has(c.id) ? 'starting' : launchErrors.has(c.id) ? 'blocked' :
  (!c.stationRun && !c.startedAt && !c.sid && !snaps.get(c.id)?.exists) ? 'planned' : plugins.statusFor(c, statuses.get(c.id) || 'saved');
const attention = c => needsAttention(statusOf(c), snaps.get(c.id)?.exitCode);
const warningOf = c => launchErrors.get(c.id) || snaps.get(c.id)?.warning;
const badge = (c, status) => {
  if (status === 'saved' && unstarted(c)) return '◌ 未启动';
  const text = details.get(c.id);
  if (text && status === 'exited') return '✕ 已退出 · ' + esc(text);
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
  inputBusy(c) { return !!(rt.recording || state.external?.ids?.includes(c.id) || rt.starting.has(c.id) || stopping.has(c.id) || shuttingDown); },
  notice(text) { rt.msg = text; render(); },
  enter() {
    clearTimeout(guideTimer); rt.guide = null;
    rt.briefReader = false; rt.configPanel = null;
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
  read(c) { openReader(c); rt.briefReader = true; },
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
    if (!await persist()) throw new Error('画布保存失败，请检查磁盘后重试');
  },
  addWorkspace: input => registerWorkspace(input),
  canvas(r) {
    const c = byId(r.card);
    if (!c) return;
    // The canvas has just been unhidden. Do not animate from a stale camera
    // while the web view is occluded or throttling animation frames.
    motion.snap();
    goto(c);
    const link = plugins.links(here()).find(x => x.run.id === r.id);
    if (link) fitCards([c, link.to]); else follow(true);
    render();
  },
  async terminal(id, copied) {
    await openSession(id);
    if (rt.view?.id === id && copied) {
      rt.msg = '草稿已复制 · 确认输入状态后按 ⌘V 发送 · 点上方流程标签回到工作台';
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
      return invoke('plugin_menu',{ ...args, entries, manager:hint('menu.plugins') });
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
  const backToBrief = plugins.panel === 'today' || rt.briefReader;
  if (rt.mode === 'session') closeSession();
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
    rt.briefReader = backToBrief;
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
    const message = '已保存画布动效 · ' + style.name;
    if (plugins.visible) plugins.notice(message);
    else { rt.msg = message; renderGuide(); }
  },
});
const motion = createMotion(document, motionPicker.availability);

let paintedBackground;
function renderBackground() {
  const v = look(), alpha = opacity(v), color = windowColor(v, alpha);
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
const preferences = createSettings({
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
    if (problems.length) rt.msg = problems[0] + (bindings.errors.length ? ' · 保留上次可用键位' : '');
    else if (oldError && rt.msg.startsWith(oldError)) rt.msg = '配置已更新';
    preferences.refresh();
    // A resize may have painted the background before init restored the
    // saved motion and theme. Apply them even for a comments-only config.
    if (firstLoad || JSON.stringify(values) !== JSON.stringify(previous) || !paintedBackground) await applyAppearance();
  })().catch(err => { rt.msg = `配置：${err}`; }).finally(() => { loadingConfig = null; });
  return loadingConfig;
}

const effective = key => appearanceList(settingData()).find(row => row.id === key).current;

/* `:set key=value`, `:set key?`, `:set key&` (back to the file's value). */
function setCommand(arg) {
  if (!arg) { rt.pop = 'set'; return; }
  const m = /^([a-z0-9_]+)\s*(?:([?&])|[=\s]\s*(.*))?$/i.exec(arg);
  const key = m && keyOf(m[1]);
  if (!m || !Object.hasOwn(KEYS, key)) { rt.msg = `E518: 未知设置: ${m ? m[1] : arg}（:set 查看全部）`; return; }
  if (m[2] === '&') delete rt.overrides[key];
  else if (m[3] === undefined) { rt.msg = `${key}=${effective(key)}`; return; }
  else {
    const { value, error } = parseValue(key, m[3]);
    if (error) { rt.msg = `${m[1]} ${error}`; return; }
    rt.overrides[key] = value;
  }
  rt.msg = `${key}=${effective(key)}`;
  applyAppearance().then(render, err => { rt.msg = String(err); render(); });
}

function settingsTable() {
  const data = settingData();
  return table([['设置','当前值','默认值','来源'], ...[...appearanceList(data), ...schemeList(data)].map(r =>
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
    const targetLine = file === keyFile ? bindings.editorTarget(item?.id) : {};
    const { extra = '', extraRow } = targetLine;
    if (item?.id) row = file === keyFile ? targetLine.row : positions.get(item.id);
    const [target,located] = await invoke('edit_config',{
      file, row:row || null, extra, extraRow:extraRow || null, theme:themes.editor(),
    });
    if (rt.view !== opened) return;
    await term.open(target);
    if (extra) await loadConfig();
    if (rt.view !== opened) return;
    if (extraRow) row = bindings.positions.get(item.id);
    opened.row = row;
    if (row && !located) rt.msg = `保留当前编辑位置 · 查看 ${file} 第 ${row} 行可用 :${row}`;
    else if (item?.code && !row) rt.msg = '保留已有内容 · 可在文件末尾添加 ' + item.code;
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
    rt.msg = `只看 ${wsOf(focus).name} · 画布跟随侧栏选择 · :showall 全显`;
  } else {
    rt.msg = paths.length ? `已显示 ${paths.length} / ${state.workspaces.length} 个项目 · 当前编辑 ${wsOf(focus).name}`
      : '项目已隐藏，后台会话继续运行 · :showall 恢复';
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
    if (!next) { if (!i) rt.msg = `${dir} 方向没有卡片（${shortcut('canvas.next')} / ${shortcut('canvas.previous')} 遍历，${shortcut('canvas.flash')} 直达）`; break; }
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
  rt.msg = '跳转列表到头了';
}

function cycle(dir, n, pred, none, list = order(here()), expand = false) {
  let i = list.findIndex(c => c.id === state.cur), found = null;
  if (i < 0) i = dir > 0 ? -1 : 0;
  for (let k = 0; k < n; k++) {
    for (let t = 1; t <= list.length; t++) {
      const j = ((i + dir * t) % list.length + list.length) % list.length;
      if (pred(list[j])) { i = j; found = list[j]; break; }
    }
  }
  if (found && (found.id !== state.cur || (expand && isCover(state,found)))) jump(found.id, expand); else rt.msg = none;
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
      if (!info.error) note.title = info.title || '未命名共识';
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
  snaps.set(c.id, s);
  const { status, detail, inputMode } = agentState(c, s, now, plain(s.screen), c);
  if (inputMode) s.inputMode = inputMode;
  statuses.set(c.id, status);
  details.set(c.id, detail);
  c.branch = s.branch || null;
  if (!c.sid && s.sid) { c.sid = s.sid; persist(); }
  reader.sync(s);
  if (!s.exists) return;
  if (!s.dead) launchErrors.delete(c.id);
  if (c.planned && c.deliveryPending) { delete c.planned; c.startedAt ||= Date.now(); }
  if (previous?.screen !== s.screen || !c.preview) {
    const lines = previewLines(s.screen, 12, plain);
    if (lines.length) c.preview = lines;
  }
  c.lastStatus = status;
  if (s.prompt) {
    c.prompted = true;
    if (!c.named) { c.title = titleFrom(s.prompt) || c.title; c.named = true; }
  }
}

/* Never touches a live process unless `restart` is set. */
function startAgent(c, restart = false) {
  if (shuttingDown) return Promise.reject('正在停止进程，完成后再试');
  if (stopping.has(c.id)) return stopping.get(c.id).then(() => startAgent(c, restart));
  return singleFlight(rt.starting, c.id, async () => {
    render();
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
    rt.msg = '已停止 tmux 终端 · 工作台自动流程不受影响 · :resume all 接回本项目';
  } finally {
    shuttingDown = false;
    render();
  }
}

/* ---------- read-only view ---------- */
function readList() {
  return reader.archived ? state.archive.filter(c => c.ws === state.ws) : order(inWs(state.ws));
}

function openReader(c, archived = false, log) {
  if (!archived) {
    if (isCover(state,c)) groupOf(state,c).folded = false;
    goto(c);
  }
  Object.assign(rt, { mode: 'read', pane: 'canvas', toks: [], pop: '', msg: '', cmd: null });
  reader.open(c, snaps.get(c.id), archived, log, flowSummary(plugins.bindings.get(c.id)));
  render();
  if (reader.follow) reader.bottom();
}

function leaveReader(back = false) {
  reader.close();
  if (rt.briefReader && back && plugins.spec?.enabled) {
    plugins.panel = 'today'; plugins.enter(); return;
  }
  rt.briefReader = false;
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
    rt.briefReader = false;
    const archived = reader.archived;
    reader.close();
    if (archived) kb.reopen(c.id);
    return openSession(c.id);
  }
  if (k === 'h' || k === 'l') {
    const list = readList();
    if (list.length > 1) {
      const index = wrap(list.indexOf(c) + (k === 'h' ? -n : n), list.length);
      openReader(list[index], reader.archived);
      if (list[index] !== c) motion.changePage(k === 'h' ? -1 : 1);
      return;
    }
    rt.msg = '当前列表只有一个会话';
  } else if (k === 'Tab' && canReadLog(c)) {
    openReader(c, reader.archived, !reader.log);
    return motion.changePage(0);
  } else if (scrolling || k === 'gg' || k === 'G') {
    const from = reader.body.scrollTop;
    reader.scroll(k, n);
    if (scrolling) motion.scroll(from);
  } else if (k === '/') {
    reader.beginFind();
    return openCmd('/');
  } else if (k === 'n' || k === 'N') {
    if (!reader.query) rt.msg = '先用 / 搜索当前内容';
    else reader.next(k === 'n' ? n : -n);
  } else rt.msg = '只读浏览 · i 进入交互，q 回画布';
  renderGuide();
}

function renderReader() {
  const c = reader.card, list = readList(), status = statusOf(c);
  setText($('readTitle'), titleOf(c));
  setText($('readAgent'), kindOf(c));
  setHtml($('readStatus'), reader.archived ? '已收起' : badge(c, status));
  classes($('readStatus'), 's-' + (reader.archived ? 'saved' : status));
  setText($('readIndex'), `${reader.archived ? '历史' : '卡片'} ${list.indexOf(c) + 1} / ${list.length}`);
}

/* ---------- session view ---------- */
function explainBlockedSession(c) {
  const { blocked } = plugins.session(c);
  if (!blocked) return false;
  const binding = plugins.bindings.get(c.id);
  if (binding) plugins.showRun(binding.run.id, true);
  else plugins.manage();
  plugins.notice(blocked, true);
  return true;
}

function zoomCard(c) {
  if (rt.recording) { rt.msg = '先按 ' + shortcut('canvas.record') + ' 结束录制，再放大卡片'; return render(); }
  if (!c || isCover(state, c)) {
    rt.msg = c ? '先按 ' + shortcut('canvas.read') + ' 展开分组，再放大卡片' : '先选中一张卡片';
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
    kb.edit([c], false, undefined, { inCard: true });
    return render();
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
  render();
  try {
    let target = `vc-${id}`;
    if (isConsensus(c)) target = await invoke('edit_consensus', { note: { id, ws: c.ws }, theme: themes.editor() });
    else if (tool === 'agent') await startAgent(c);
    else {
      target = await invoke('spawn_tool', { id, tool, cwd: c.cwd || c.ws, theme: tool === 'nvim' ? themes.editor() : null });
      c.toolOpened = true;
    }
    if (rt.view !== opened) return;
    render();
    await term.open(target, tool);
  } catch (err) {
    if (rt.view !== opened) return;
    closeSession();
    rt.msg = String(err);
  }
  render();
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

function closeSession() {
  const inCard = rt.view?.inCard;
  const note = rt.view?.tool === 'markdown';
  const panel = rt.view?.tool === 'config' && rt.configPanel;
  rt.configPanel = null;
  term.close();
  rt.mode = 'normal'; rt.view = null; rt.ctrlBackslash = false; rt.help = false;
  document.activeElement?.blur();
  if (panel && (panel === 'manager' || plugins.spec?.enabled)) {
    plugins.panel = panel; plugins.enter(); return;
  }
  if (!inCard) follow();
  render();
  if (note) refresh().then(render);
}

$('tabs').addEventListener('click', e => {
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
  if (!v) rt.msg = '还没有打开过任何会话';
  else if (!byId(v.id)) rt.msg = '那个会话已经收起了，到左侧历史里打开';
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
let agentScan = null, reloadingPath = false, agentWarning = null;
function refreshAgents(reload = false) {
  if (agentScan) {
    if (reload && !reloadingPath) return agentScan.then(() => refreshAgents(true));
    return agentScan;
  }
  reloadingPath = reload;
  if (reload && rt.picker) { rt.picker.notice = ''; render(); }
  agentScan = invoke('refresh_agents', { reload }).then(([list, warning]) => {
    agents = list;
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
      p.notice = `${p.selected} 已不可用，请重新选择`;
      p.missing = p.selected;
      p.selected = '';
    } else if (!p.selected && !p.notice) p.selected = agentChoice(list, p.plan, state.lastAgent);
  }).catch(err => { agentWarning = '检测失败，已保留上次列表 · ' + err; }).finally(() => {
    agentScan = null;
    reloadingPath = false;
    if (rt.mode === 'picker') render();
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
  if (ws !== state.ws) rt.msg = '当前项目已变化，请重新选择';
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
  if (!input) throw new Error('请输入项目目录');
  const path = await invoke('resolve_dir', { input });
  registerPath(path);
  if (!state.ws) openWorkspace(path);
  render();
  return path;
}

async function addWorkspace(input) {
  try {
    const path = await registerWorkspace(input);
    rt.pane = 'canvas'; openWorkspace(path);
    rt.msg = `项目 ${tilde(path)}（o 新建会话）`;
  } catch (err) { rt.msg = String(err); }
  render();
}

function removeWorkspace() {
  if (!state.ws) return;
  if (here().length) { rt.msg = '先把该项目的卡片收起（dd）再移除'; return; }
  const gone = state.ws;
  if (state.archive.some(c => c.ws === gone && (c.toolOpened || (snaps.get(c.id)?.exists && !snaps.get(c.id).dead)))) {
    rt.msg = '侧栏还有运行中的会话 · 请先用 :stop 停止'; return;
  }
  kb.clearHistory();
  state.workspaces = state.workspaces.filter(w => w.path !== gone);
  const paths = state.shownWorkspaces?.filter(ws => ws !== gone);
  openWorkspace(paths ? paths[0] ?? null : state.workspaces[0]?.path ?? null, paths);
  rt.msg = `已从侧栏移除 ${tilde(gone)}（目录没有改动，历史记录在重新 :add 后出现）`;
}

/* ---------- shared Markdown ---------- */
async function newNote(title = '') {
  if (!state.ws) { rt.msg = workspaceHint(state); return render(); }
  if (rt.creatingNote) return;
  const ws = state.ws, base = cur();
  const origin = base ? { x: base.x - W - 80, y: base.y } : { x: rt.cam.x - W / 2, y: rt.cam.y - H / 2 };
  rt.creatingNote = true; rt.msg = '正在创建共识 Markdown…';
  try {
    const info = await invoke('create_consensus', { ws, title });
    const note = { id: info.id, kind: 'markdown', ws, title: info.title || '未命名共识',
      ...freeSpot(inWs(ws), origin.x, origin.y, 1) };
    files.set(note.id, info);
    state.cards.push(note);
    if (state.ws !== ws || rt.mode !== 'normal') {
      rt.msg = '已在 ' + wsOf(ws).name + ' 创建共识，选中后按 e 编辑';
      return;
    }
    goto(note);
    if (base) fitAll();
    if (!await persist()) { rt.msg = '画布保存失败，原文件保留在 ' + info.path; return; }
    if (cur() === note && rt.mode === 'normal') await openSession(note.id);
  } catch (err) { rt.msg = String(err); }
  finally { rt.creatingNote = false; render(); }
}

function showPath(note) {
  if (!isConsensus(note)) { rt.msg = '先选中一张共识卡'; return render(); }
  const path = files.get(note.id)?.path;
  if (!path) { rt.msg = '正在读取文件位置，请稍后重试'; return render(); }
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
  if (isCover(state, source)) { rt.msg = '先按 ' + shortcut('canvas.read') + ' 展开分组，再选择具体卡片'; return render(); }
  if (!source || isNote(source)) { rt.msg = '先选中一张会话卡或共识卡'; return render(); }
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
  if (!linked && !supported(card)) { rt.msg = '此 CLI 暂不支持共识'; return render(); }
  // A drag can start on a second visible project. Bind undo and focus to
  // that project only once the pointer has landed on a valid target.
  if (a.ws !== state.ws) { rt.pane = 'canvas'; goto(a); }
  const saved = await kb.changeLinks(linked ? '断开共识' : '连接共识', () => setLinked(graph, card, note, !linked));
  if (!saved) return;
  const status = delivery(card, note, files.get(note.id), snaps.get(card.id));
  rt.msg = linked ? '已断开 · 后续提问不再附加，历史内容仍保留'
    : '已连接「' + note.title + '」和「' + card.title + '」 · ' + status;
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
  $('cmdp').textContent = edge ? (edge.linked ? '松开断开连线 · 历史内容仍保留' : '松开连接 · 下次提问附加已保存的共识') : '拖到' + (isConsensus(d.source) ? '会话卡' : '共识卡') + ' · Esc 取消';
});
$('world').addEventListener('pointerup', e => {
  if (!dragLink || e.pointerId !== dragLink.pid) return;
  const { source, moved } = finishDrag(), target = pointerCard(e);
  if (!moved) return showLinks(source);
  if (pair(source, target)) return toggleLink(source, target);
  rt.msg = target && source.ws !== target.ws
    ? '未改变连线 · 共识和会话需要在同一项目内'
    : '未改变连线 · 请在共识卡和会话卡之间拖动';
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
  showSideMenu.open(button, '会话状态', '仅筛选左栏 · 含已收起的会话', statusOptions(sideModel), key => {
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
  if (actions.length && !row.c.kind && plugins.codediff) {
    actions.splice(2, 0, { key:'g', command:'codediff', label:'查看代码改动', icon:'diff' });
  }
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
  else if (action === 'codediff') plugins.open(plugins.codediff);
  else kb.command(action);
}

function openRowMenu(row, el) {
  const actions = actionsFor(row);
  if (!actions.length || !menuAvailable() || plugins.acting || plugins.submitting) return;
  clearTimeout(guideTimer);
  rt.guide = null;
  rt.toks = [];
  const detail = kindOf(row.c) + (row.type === 'old' ? ' · 已收起' : ' · 画布中');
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
  input.placeholder = rt.mode === 'read' ? '在当前内容中搜索' : kind === '/' ? '搜索会话' : '输入命令';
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
/* The path being typed: after `add`, or on its own. */
function pathArg(v) {
  const m = /^add\s+(.*)$/.exec(v);
  if (m) return { prefix: v.slice(0, v.length - m[1].length), path: m[1] };
  return /^[~/]/.test(v) ? { prefix: '', path: v } : null;
}

async function listDirs() {
  const seq = ++dirSeq, arg = rt.cmd === ':' && pathArg($('cmdi').value);
  if (!arg) { rt.dirs = null; return; }
  const items = await invoke('complete_dir', { input: arg.path });
  if (seq !== dirSeq) return;
  const cut = arg.path.lastIndexOf('/') + 1;
  const partial = arg.path === '~' ? '' : arg.path.slice(cut);
  rt.dirs = { head: cut ? arg.path.slice(0, cut) : '~/', partial, items, sel: partial && items.length ? 0 : -1 };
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

function parentPath(path) {
  return path.replace(/[^/]*\/?$/, '') || (path.startsWith('/') ? '/' : '~/');
}

function dirsHtml() {
  const { head, partial, items, sel } = rt.dirs;
  const needle = partial.toLowerCase(), path = pathArg($('cmdi').value)?.path ?? '';
  const from = Math.max(0, Math.min(sel - 6, items.length - 12));
  const rows = items.slice(from, from + 12).map((item, i) => {
    const name = item.slice(head.length, -1), at = needle ? name.toLowerCase().indexOf(needle) : -1;
    const label = at < 0 ? esc(name)
      : esc(name.slice(0, at)) + `<b>${esc(name.slice(at, at + needle.length))}</b>` + esc(name.slice(at + needle.length));
    return `<div class="dir${from + i === sel ? ' sel' : ''}" data-i="${from + i}">${label}/</div>`;
  }).join('');
  const target = sel >= 0 ? items[sel] : path === '~' || path.endsWith('/') ? path : '';
  const more = items.length > 12 ? `（${sel >= 0 ? sel + 1 + ' / ' : ''}${items.length}）` : '';
  return `<h3>${esc(head)} 下的文件夹${more}</h3>`
    + (rows || `<div class="none">${partial ? '没有匹配的文件夹' : '没有子文件夹'}</div>`)
    + (target ? `<div class="keys"><em>Enter 添加 ${esc(target.replace(/(.)\/$/, '$1'))}</em></div>` : '');
}

function runCommand(v) {
  const help = /^help(?:\s+(.+))?$/.exec(v);
  if (help) return toggleHelp(help[1]);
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
      plugins.notice(`找不到命令 :${v}，按 ? 查看可用命令`, true); return;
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
  else if (v === 'w') persist().then(ok => { if (ok) rt.msg = '已保存'; render(); });
  else if (v === 'noh') rt.search = '';
  else if (v === 'fps') state.fps = !state.fps;
  else if ((m = v.match(/^set(?:\s+(.*))?$/))) setCommand(m[1]?.trim());
  else if ((m = v.match(/^add\s+(.+)$/) || v.match(/^([~/].*)$/))) addWorkspace(m[1]);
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
    if (target) { rt.pane = 'canvas'; jump(target.id, true); } else rt.msg = `找不到会话：${m[1]}`;
  }
  else if (v === 'shutdown') confirm('停止所有 tmux 终端？未保存的内容会丢失。工作台自动流程会继续，请在流程页单独停止', shutdown);
  else if (v === 'resume all') {
    if (resumeBatch) { rt.msg = '正在接回会话 · i 查看进度 · :shutdown 停止所有终端'; return; }
    const candidates = inWs(state.ws).filter(x => resumeCandidate(statusOf(x)));
    const asleep = candidates.filter(x => !plugins.session(x).blocked && (!plugins.bindings.has(x.id) || x.startedAt || x.sid));
    const skipped = candidates.length - asleep.length;
    const note = skipped ? ` · 跳过 ${skipped} 个未启动或需要核对的工作台会话` : '';
    if (!asleep.length) rt.msg = '没有需要恢复的会话' + note;
    else confirm(`恢复 ${wsOf(state.ws).name} 里的 ${asleep.length} 个会话？${note}`, async () => {
      const failures = [];
      resumeBatch = asleep;
      for (const x of asleep) {
        if (resumeBatch !== asleep || shuttingDown) return;
        if (!byId(x.id) || !resumeCandidate(statusOf(x))) continue;
        try { await startAgent(x); } catch (err) { failures.push(String(err)); }
      }
      if (resumeBatch !== asleep) return;
      resumeBatch = null;
      rt.msg = failures.length ? `${failures.length} 个未恢复 · ${failures[0]}` : '已启动恢复，按 ' + shortcut('canvas.interact') + ' 查看会话' + note;
      render();
    }, { background: true }); // i can join an in-flight launch. :shutdown can cancel the queue.
  }
  else if (!c && /^(rename|resume|restart|kill)\b/.test(v)) rt.msg = '先选中一个会话';
  else if (c && ['resume','restart','kill'].includes(v) && explainBlockedSession(c)) return;
  else if (v === 'resume') {
    if (c.planned && c.fork?.method === 'draft') return kb.send([c]);
    if (statusOf(c) !== 'planned' && !resumeCandidate(statusOf(c))) rt.msg = '这个会话已经在运行';
    else startAgent(c).then(render, err => { rt.msg = String(err); render(); });
  }
  else if (v === 'restart') confirm(`重启「${c.title}」？进行中的任务会停止，已保存的对话可接回`, () => restart(c.id));
  else if (v) rt.msg = `E492: 不是命令: ${v}`;
}

async function commandKey(e) {
  e.stopPropagation();
  if (e.isComposing || e.keyCode === 229) return;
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
  await dirsReady;
  if (rt.mode !== 'cmd') return;
  const d = rt.dirs;
  if (action === 'run') {
    const kind = rt.cmd, text = $('cmdi').value, picked = d?.items[d.sel];
    closeCmd(); rt.msg = '';
    if (kind === '/') {
      rt.search = text;
      if (text) cycle(1, 1, c => matches(c, text), `没有匹配 /${text}`, order(inWs(state.ws)), true);
    } else if (picked) addWorkspace(picked);
    else runCommand(text.trim());
    return render();
  }
  if (!d) return;
  const n = d.items.length;
  if (action === 'up') return typePath(parentPath(pathArg($('cmdi').value).path));
  if (!n) return;
  if (action === 'into') {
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
  const row = e.target.closest('.dir');
  if (row && rt.dirs) typePath(rt.dirs.items[row.dataset.i]);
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
    rt.msg = `背景不透明度 ${Math.round(ALPHAS[state.alpha] * 100)}%${fixed ? '（重启后以配置文件为准）' : ''}`;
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
  const binding = plugins.bindings.get(c.id);
  if (binding && !closed(binding.run)) {
    rt.msg = '这张卡片正在执行流程，请先在工作台完成或停止流程';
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
    if (b !== 'a' && b !== 'd') return 'bad';
    rt.pane = 'canvas';
    const owed = b === 'a' ? attention : c => statusOf(c) === 'done' || (statusOf(c) === 'saved' && c.lastStatus === 'done');
    const list = state.workspaces.flatMap(w => [...order(inWs(w.path)), ...state.archive.filter(c => c.ws === w.path && snaps.get(c.id)?.exists)]);
    return cycle(a === ']' ? 1 : -1, n, owed, b === 'a' ? '没有其他待处理的会话' : '没有其他已完成的会话', list, true);
  }
  if (a === "'") {
    if (!b) return 'wait';
    const id = state.marks[/[A-Z]/.test(b) ? b : state.ws + ':' + b];
    if (!findCard(id)) { rt.msg = `E20: 标记 ${b} 未设置`; return; }
    rt.pane = 'canvas';
    return jump(id, true);
  }
  if (a === '{' || a === '}') return cycleWs(a === '}' ? n : -n);
  if (rt.pane === 'side') return sideKeys(a, b, n);
  if (a === 'o' || a === 'O') return pick((a === 'o' ? 1 : -1) * (H + STEP));
  if (!cur()) return 'bad';
  if (a === 'Z') return zoomCard(cur());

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
    state.marks[/[A-Z]/.test(b) ? b : state.ws + ':' + b] = state.cur; rt.msg = `标记 ${b} → ${cur().title}`; return;
  }

  if (a === 'w' || a === 'b') {
    cycle(a === 'w' ? 1 : -1, n, () => true, '只有一个会话');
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
    if (!rt.search) { rt.msg = '先用 ' + shortcut('canvas.search') + ' 搜索'; return; }
    return cycle(a === 'n' ? 1 : -1, n, x => matches(x, rt.search), `没有其他匹配 /${rt.search}`, order(inWs(state.ws)), true);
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
    } else rt.msg = '已取消';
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
    if (result === 'bad') rt.msg = `未绑定的按键：${rt.toks.join('').replace(' ', '<leader>')}（? 查看帮助）`;
    rt.toks = [];
  } else suggestKeys();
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
  if (plugins.visible) {
    // Git confirmation, plugin searches and Vim drafts own their text keys.
    if (plugins.dialog.open) return plugins.panel === 'codediff' ? 'gitDialog' : 'stationDialog';
    if (plugins.linear.edit) return 'linearEditor';
    if (input && (plugins.panel === 'codediff' || plugins.linear.visible)) return 'pluginSearch';
    if (input) return 'stationInput';
    return ['today','inbox','handoff'].includes(plugins.panel) ? plugins.panel : 'plugin';
  }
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
  if (plugins.linear.edit) return plugins.linear.action('exit');
  if (plugins.visible) return plugins.exit();
  if (state.external) kb.dialogs.resumeExternal(); else reopenLast();
}

function terminalAction(row) {
  const { id, tool } = rt.view;
  const file = configFiles.find(f => f.id === row.id)?.file;
  if (file) return file === rt.view.file ? term.focus() : editConfig(file);
  if (row.id === 'terminal.newline') return term.send('\n');
  if (row.id === 'terminal.back') return closeSession();
  if (row.id === 'terminal.restart') {
    closeSession();
    confirm('重启当前 agent？进行中的任务会停止，已保存的对话可接回', () => restart(id));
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
  if (next) return next !== tool ? openSession(id,next,tool,rt.view.inCard) : term.focus();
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
  // Pass local gestures (including multi-stroke diff motions) only to
  // the foreground view. Never replay an unbound key into the host menu.
  if (scope === 'gitDialog') return plugins.diff?.dialogKey(e);
  if (scope === 'linearEditor') return plugins.linear.key(e);
  if (scope === 'plugin' || scope === 'pluginSearch') {
    if (plugins.panel === 'codediff') return plugins.diff?.key(e);
    if (plugins.linear.visible) return plugins.linear.key(e);
  }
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
    rt.msg = '未绑定的按键 · ' + display([token]) + '（' + shortcut('app.settings') + ' 查找设置）';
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
  if (rt.mobileBusy && (rt.mode === 'normal' || e.metaKey)) return take(e);
  if (rt.savingLinks || rt.creatingNote || rt.mode === 'busy' || rt.links?.composing || rt.help?.composing) return;
  if (dragLink) { if (e.key === 'Escape') { take(e); finishDrag(); render(); } return; }
  const scope = keyScope(e.target);
  if (themePanel.open) {
    if (themes.saving) return take(e);
    if (e.target.closest?.('button') && !e.ctrlKey && !e.altKey && !e.metaKey && ['Enter',' '].includes(e.key)) return;
  }
  if (motionPanel.open) {
    if (motionPicker.saving) return take(e);
    if (e.target.closest?.('button:not([data-style])') && !e.ctrlKey && !e.altKey && !e.metaKey && ['Enter',' '].includes(e.key)) return;
  }
  if (configRegistry !== plugins.registry) updateBindings();
  // The project picker moves focus between buttons; keep its selection
  // and Enter handling together, including the repeat guard.
  if (plugins.visible && e.target.tagName === 'BUTTON' && !bindings.pending && !e.metaKey && !e.ctrlKey &&
      ['Enter',' '].includes(e.key) && !(plugins.linear.visible && plugins.linear.picking && e.key === 'Enter')) return;
  let result = bindings.accept(scope,e,!!rt.recording);
  if (!result) return;
  if (result.replay) {
    resetKeys();
    term.send('\x1c');
    renderGuide();
    result = result.result;
    if (!result) return;
  }
  if (result.unbound) return unmapped(scope,result.unbound,e);
  if (result.wait) { take(e); waitForKey(scope,result); return; }
  resetKeys();
  if (result.cancel) {
    take(e);
    if (result.invalid && ['canvas','side'].includes(scope)) rt.msg = '未绑定的按键 · ' + display(result.invalid);
    return render();
  }
  const { row, count, send } = result;
  const id = row.id;
  if (['canvas.zoom','canvas.interact','canvas.nvim','canvas.yazi','canvas.draft','canvas.append','app.back',
       'help.search','helpFind.locate','helpFind.cancel','popup.close','app.help','app.hint','motion.apply','motion.cancel'].includes(id))
    heldOpener = e.code || e.key;
  if (e.repeat && (['confirm','picker','actions','settings','review','fork','loading','links','linkFind','theme','themeFind','motion'].includes(scope) && !/\.(?:down|up|pageDown|pageUp)$/.test(id)
    || /^side\.(?:menu|sessions|filter|rename|copy|archive|stop|delete)$/.test(id) || /^(?:app\.|config\.|menu\.|agent\.|plugin\.|terminal\.restart)/.test(id)))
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
  if (scope === 'linkFind' && id !== 'app.help') return linkPicker.key(send[0]);
  if (scope === 'actions') return showSideMenu.keydown(asKey(e,send[0]));
  if (id === 'app.settings') return preferences.show();
  if (id === 'app.codediff') {
    if (plugins.codediff && canVisitSession() && !reader.finding) plugins.open(plugins.codediff);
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
    // In code view Esc focuses the files, while q leaves the whole review.
    if (id === 'station.back' && plugins.panel === 'codediff' && result.keys[0] === 'q') return plugins.exit();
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
  if (!rt.help && (rt.cmd ? e.target === $('cmdi') : $('station').contains(e.target) || $('term').contains(e.target) || $('readScroll').contains(e.target))) return;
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
  if (!rt.help && !rt.savingLinks && !rt.creatingNote && link && (rt.mode === 'normal' || rt.mode === 'session')) plugins.showRun(link.dataset.flow, true);
});
addEventListener('resize', () => { follow(); render(); });
// A growing footer or a font change can move the selection off screen even
// at a fixed window size. Leave manual scrolling alone on ordinary polls.
const sidebarResize = new ResizeObserver(() => {
  if (state.sideHidden) return;
  sidebar.resize();
  resources.resize();
});
sidebarResize.observe($('side'));
sidebarResize.observe($('memory-list'));
sidebarResize.observe($('resources').firstElementChild);

/* ---------- rendering ---------- */
const CANVAS_HELP = [
  ['Space d  :md [标题]', '新建共识 Markdown，直接进 nvim · e 再编辑 · :mdpath 查看位置'],
  ['Space l  gl  :link', '管理连线 · j k 选目标 · Space 切换 · Esc 返回，也可拖动卡片上的连线按钮'],
  ['Z  :zoom', '在画布上放大卡片 · 直接操作原终端或编辑正文 · ⌘; 收起'],
  ['连线 /  ⌃n ⌃p  Enter', '按标题或 Agent 搜索 · 选择结果并切换连线 · Esc 退出搜索'],
  ['共识生效范围', '同一工作区，已连线的会话下次提问时读取已保存内容。断开不清除历史'],
  ['⌃h   ⌃l', '项目栏 / 画布 · Space e 显示或隐藏侧栏'],
  ['侧栏 j k   h l   za', '选择 · 折叠 / 展开 · 切换折叠'],
  ['侧栏 t / f', '只看会话 / 按状态筛选 · 仅影响左栏，含已收起的会话'],
  ['侧栏 ⌃d ⌃u   gg G', '下 / 上半页 · 跳到首行 / 末行'],
  ['侧栏 x / X', '切换项目显隐 / 只看该项目 · 点击眼睛或按住 ⌥ 点击'],
  [':showall  :only  :hideall', '全显 / 只看当前并跟随侧栏选择 / 全部隐藏。手动显隐退出跟随，后台会话和连线保留'],
  ['侧栏 Enter   i   l', '只读 · 进入交互 · 回画布或放回历史卡片'],
  ['侧栏 m   r   c   d', '更多操作 · 重命名 · 复制对话并选择分叉位置 · 删除本地卡片（需确认）'],
  ['侧栏 a   s', '收起卡片并保留进程 · 停止进程（需确认）'],
  [':add ~/路径   :rm', '添加 / 移除项目'],
  ['Tab   ⌃w   ⌃n ⌃p   Enter', '进入目录 · 上一级 · 选择 · 添加'],
  ['{ }   gT gt', '上一个 / 下一个项目'],
  ['h j k l   w b   0 $   gg G', '按方向移动（可加次数）· 阅读顺序 · 行首尾 · 首尾'],
  [']a [a   ]d [d', '跨项目跳到待处理（含失败）/ 本轮已结束的卡片'],
  ['s   /   n N', '字母直达 · 查找卡片 · 下一个 / 上一个匹配'],
  ["m{a}   '{a}   ⌃o ⌃i", '标记 · 跳回（大写跨项目）· 跳转历史'],
  ['o O   Space n', '在下方 / 上方新建会话'],
  ['选择 Agent   ↑ ↓ Enter   Ctrl+R', '选择本机 CLI / 重新读取 PATH 并检测'],
  ['Enter   i a   e   -', '只读查看 · 进交互 · nvim · yazi'],
  ['单击 / 双击会话卡', '选中 / 只读查看'],
  ['zi zo zz za', '放大 / 缩小 / 居中 / 看全部'],
  ['H J K L   dd   u ⌃r', '移动 · 收起且保留进程 · 撤销 / 重做本地编辑'],
];
const COMMAND_HELP = [
  [':help [关键词]', '打开帮助，直接搜索快捷键、命令或说明'],
  [':mcp', '配置本机客户端、审阅 AI 提案、核对权限和最近调用'],
  [':copy   :fork [pi,claude]   :origin', '复制对话并打开分叉选项 / 预选分叉目标 / 查看原始分叉快照'],
  [':new codex 标题   :rename', '新建 / 改名'],
  [':resume [all]   :restart   :kill', '接回 / 重启 / 停止进程'],
  [':ls   :b 3   :w   :noh', '列表 / 跳转 / 保存布局 / 清除搜索'],
  [':shutdown', '停止 tmux 进程。工作台自动流程请单独停止'],
  ['Space C   :colorscheme   :colo', '主题 · j k 预览 / Enter 应用 / Esc 还原'],
  ['Space t   Space m   :fps', '透明度 / 小地图 / 帧率显示'],
  [':settings / :keys', '查找外观与快捷键 / 只查快捷键 · 可跟关键词'],
  [':appearance / :keymaps', '在 Neovim 打开 appearance.conf / keymaps.conf'],
  ['Space ,', '用 nvim 编辑配置，保存生效'],
  [':set opacity=0.7   :set   :set blur&', '临时改外观 / 查看设置 / 恢复配置值'],
  [':motion', '画布动效 · 预览并选择流光、轻弹或叠影'],
  [':set motion=off   :set motion=auto', '关闭过渡 / 跟随系统减弱动态效果设置'],
];
const table = rows => '<table>' + rows.map(r => '<tr>' + r.map(x => `<td>${esc(x)}</td>`).join('') + '</tr>').join('') + '</table>';

function helpGroups() {
  if (keymap.inputs.size) {
    const { scope } = rt.help;
    const commands = COMMAND_HELP.filter(([key]) => key.startsWith(':'));
    const rows = keymap.rows.filter(r => r.scopes.includes(scope));
    const active = rows.map(r => [bindingText(r),r.label]);
    if (plugins.linear.visible) active.push(...linearHelp);
    if (plugins.panel === 'codediff' && plugins.diff) active.push(...plugins.diff.help());
    return [
      ['当前模式 · ' + currentGuide(false).name, [[shortcut('app.settings'),'查找全部设置与默认值'],...active]],
      ['命令与外观', commands],
      ['其他模式', keymap.rows.filter(r => !r.scopes.includes(scope)).map(r => [bindingText(r),r.section + ' · ' + r.label])],
      ['外部程序与输入', notes.map(note => [note])],
    ];
  }
  const groups = [['画布与项目栏', CANVAS_HELP], ['只读浏览', READ_HELP], ['终端与工具', TOOL_HELP], ['命令与外观', COMMAND_HELP]];
  const first = rt.mode === 'read' ? 1 : rt.mode === 'session' ? 2 : rt.cmd ? 3 : 0;
  groups.unshift(...groups.splice(first, 1));
  if (rt.mode === 'dialog') groups.unshift(['编辑与分发', KEY_HELP]);
  else groups.splice(1, 0, ['编辑与分发', KEY_HELP]);
  if (rt.mode === 'visual') groups.unshift(['选区操作', VISUAL_HELP]);
  const extensionKeys = [...plugins.registry.active.map(p => [':' + p.command + '  ' + (p.keys.open || ''), p.view.title]),
    [':plugins  Space P', '插件管理 · 创建派生插件或重新加载'],
    ['Space C  :colorscheme', '预览和选择主题 · 跟随系统'],
    ['Space t  Space e', '切换窗口透明度 · 显示或隐藏侧栏'],
    ['Space ,  :set', '编辑外观配置 · 查看或试用设置'],
    ['⌘;  Esc', '回到画布 · 返回上一层'],
    ...(plugins.registry.active.some(isStation) ? linearHelp : []),
    ...(plugins.registry.active.some(p => ['dailyBrief', 'taskList'].includes(p.view.kind)) ? [
    ['今天  j k  Enter  l', '选择 · 进入下一步 · 看原文或查看会话'],
    ['今天  ⌘V', '从剪贴板粘贴文字，先预览再加入今天'],
    ['今天  g  a  s  /', '整理今天 · 粘贴需求 · 稍后再看 · 搜索全部资料'],
    ['全部资料  j k  /  Enter  ⌘↵', '选择 · 搜索 · 定位 · 预览派发']] : [])];
  if (plugins.codediff) extensionKeys.splice(1, 0, ['⇧⌘G', '查看当前会话的改动 · 画布、阅读或终端']);
  groups.splice(plugins.visible ? 0 : 1, 0, ['插件与工作台', extensionKeys]);
  if (plugins.panel === 'codediff' && plugins.diff) groups.unshift(['Codediff · 代码审阅', plugins.diff.help()]);
  groups[0][1] = [['⌘,', '查找所有设置和快捷键 · Enter 编辑 · Tab 分类'], ['⌘K', '跨项目搜索会话 · Enter 只读查看 · ⌘Enter 画布定位'], ...groups[0][1]];
  const { name, keys } = currentGuide(false);
  if (name !== 'NORMAL' && name !== 'READ') groups.unshift(['当前模式 · ' + name, keys]);
  return groups;
}

function renderSideHeader(el, head) {
  const { w, ws, waiting, folded } = head, on = !plugins.visible && ws === state.ws;
  const shown = shownPaths(state).includes(ws);
  classes(el, `row ws${on ? ' on' : ''}${shown ? '' : ' layer-off'}`);
  if (el.title !== tilde(w.path)) el.title = tilde(w.path);
  const badge = waiting && !(sideModel.filtered && waiting === head.count);
  const countLabel = sideModel.filtered ? '匹配的会话，含已收起' : '画布中的卡片';
  setHtml(el, `<button class="project-fold" title="${folded ? '展开' : '折叠'}项目列表 · za" aria-expanded="${!folded}">${folded ? '▸' : '▾'}</button><span class="t workspace-name" style="--ws-color:${esc(w.color)}">${esc(w.name)}</span>`
    + (badge ? `<span class="s-waiting" title="待处理">● ${waiting}</span>` : '') + `<span class="a" title="${countLabel}">${head.count}</span>${eyeButton(esc(w.name), shown)}`);
}

function renderSideCard(el, row) {
  const c = row.c, old = row.type === 'old', status = statusOf(c);
  const title = titleOf(c);
  if (el.title !== title) el.title = title;
  el.classList.toggle('old', old);
  el.classList.add('row');
  if (isConsensus(c)) {
    setHtml(el, `<span class="md-tag">${old ? '○ MD' : 'MD'}</span><span class="t">${esc(title)}</span><span class="a">${old ? age(c.archivedAt) : '共识'}</span>`);
    return;
  }
  el.dataset.sideCard = c.id;
  const label = isNote(c) ? '便签' : status === 'saved' && unstarted(c) ? '未启动' : sessionLabels[status];
  setHtml(el, `<span class="s-${status}" title="${label}">${isNote(c) ? '◇' : ['saved', 'planned'].includes(status) ? '◌' : '●'}</span>`
    + `<span class="t">${esc(title)}</span>${c.deliveryPending ? '<em>核对</em>' : c.draft ? '<em>稿</em>' : ''}`
    + (old ? `<span class="a">收起 · ${esc(['note','planned','saved'].includes(status) ? age(c.archivedAt) : label)}</span>`
      : isNote(c) ? '<span class="a">便签</span>' : agentName(c)) + menuButton(title));
}

function renderSide(navigating) {
  classes($('side'), rt.pane === 'side' && rt.mode !== 'session' ? 'active' : '');
  if (navigating) return;
  const paths = shownPaths(state), entries = plugins.rows();
  const previous = sideModel.rows[sideIndex()];
  sideModel = sidebarModel(state, entries, sideHost, sideFilter);
  if (rt.pane === 'side') rt.sideKey = sidebarCursor(sideModel, rt.sideKey, previous?.ws ?? state.ws);
  const heading = state.workspaces.length ? `<div class="project-toolbar"><b title="画布显示的项目 / 全部项目">项目 <small>${paths.length} / ${state.workspaces.length}</small></b>
    <button data-projects="all" title="显示全部项目 · :showall">全显</button>
    <button data-projects="only" title="只看当前项目 · :only · 画布跟随侧栏选择"
      aria-pressed="${!!state.ws && !state.shownWorkspaces}" ${state.ws || selectedSideRow()?.ws ? '' : 'disabled'}>只看当前</button></div>` : '';
  const hint = state.workspaces.length ? '' : '<div class="row hint">:add ~/项目目录</div>';
  sidebar.update(sideModel, plugins.manageEntry() + entries.map(r => plugins.sidebar(r, false)).join('') + heading + hint,
    heading ? filterBar(sideModel) : '', heading ? emptyFilter(sideModel) : '');
  updateCounts(sidebar.filters, sideModel.counts);
  if (sideMenu.open) updateCounts(sideMenu, sideModel.counts);
}

function age(at) {
  const min = Math.floor((Date.now() - (at || Date.now())) / 60000);
  return min < 1 ? '刚刚' : min < 60 ? `${min} 分钟前` : min < 1440 ? `${Math.floor(min / 60)} 小时前` : `${Math.floor(min / 1440)} 天前`;
}

function cardContent(card, status, folded) {
  if (folded) {
    const group = members(state, card);
    return '<div class="body stack">' + group.slice(0, 5).map(c =>
      `<div><span class="s-${statusOf(c)}">●</span> ${esc(titleOf(c))}${c.draft ? ' · 草稿' : ''}</div>`).join('')
      + (group.length > 5 ? `<div class="dim">还有 ${group.length-5} 张</div>` : '') + '</div>';
  }
  if (isNote(card)) {
    const source = card.body || '';
    const body = !card.named && /^\s*#+\s/.test(source) && source.trim().includes('\n')
      ? source.replace(/^\s*#+[^\n]*\n/, '') : source;
    return `<div class="body markdown">${noteHtml(body) || '<span class="dim">' + esc(shortcut('canvas.draft')) + ' 写便签</span>'}</div>`;
  }
  const draft = card.draft?.trim();
  const preview = previews.get(card);
  const text = card.deliveryPending ? '请按 ' + shortcut('canvas.interact') + ' 核对原终端 · :checked 解除' : draft;
  const badge = text ? `<div class="draft-preview"><b>${card.deliveryPending ? '待核对' : '草稿'}</b> ${esc(text.slice(0, 500))}</div>` : '';
  const origin = card.fork && !preview
    ? `<div class="fork-empty"><b>${esc(card.fork.messages)} 条历史 · ${card.fork.branch ? '独立工作树' : '共享目录'}</b>
      <span>${esc(shortcut('canvas.read'))} 看历史 · ${esc(shortcut('project.parent'))} 回原卡 · :origin 快照</span><span>${esc(draft ? shortcut('menu.send') + ' 预览发送' : shortcut('canvas.interact') + ' 接手 · ' + shortcut('canvas.draft') + ' 写草稿')}</span></div>` : '';
  const fallback = origin || (!preview && flowPreview(plugins.bindings.get(card.id)));
  const empty = fallback || (status === 'planned' && !badge ? '<span class="dim">' + esc(shortcut('canvas.draft')) + ' 写草稿 · ' + esc(shortcut('canvas.interact')) + ' 启动会话</span>' : '');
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
    const name = esc(w.name), detail = (count ? count + ' 张' : '空项目') + (state.ws === ws ? ' · 当前' : '');
    return `<button data-layer="${esc(ws)}" title="${esc(tilde(ws))}" aria-label="选择项目 ${name} · ${detail}" aria-pressed="${state.ws === ws}" style="left:${x}px;top:${y}px;--pc:${w.color};--label-scale:${labelScale}"><b>${name}</b>${detail}</button>`;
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
    drawEdges(world, board.links);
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
    const binding = plugins.bindings.get(card.id);
    const group = groupOf(state, card), folded = isCover(state, card);
    const stack = folded ? members(state, card) : [];
    const waiting = stack.filter(attention).length;
    const status = waiting ? 'waiting' : statusOf(card);
    classes(el, `card ${status}` + (card.id === state.cur ? ' cur' : '') + (rt.search && matches(card, rt.search) ? ' hit' : '')
      + (selected.has(card) ? ' picked' : '') + (folded ? ' folded' : '') + (card.deliveryPending ? ' needs-check' : '')
      + (binding && !folded ? ' linked' : '') + (card.id === hot ? ' link-target' : ''));
    const title = folded ? group.name : titleOf(originals.get(card.id));
    const session = !folded && !isNote(card) && !isConsensus(card);
    const label = title + (session ? ' · ' + card.agent : '') + ' · ' + LABEL[status];
    if (el.label !== label) { el.label = label; el.setAttribute('aria-label', label); }
    motion.position(el, card);
    const marks = Object.keys(state.marks).filter(m => state.marks[m] === card.id).map(m => m.split(':').pop());
    const before = status === 'saved' && ['working', 'waiting'].includes(card.lastStatus) ? ` · 停止前 ${card.lastStatus}` : '';
    const issue = warningOf(card);
    const family = card.fork && !folded
      ? `<button tabindex="-1" class="fork-lineage" data-origin="${esc(card.id)}" title="查看分叉快照 · :origin">${esc(forkLabel(card.fork))}</button>`
      : '';
    const offspring = children.get(card.id);
    const lineage = (family ? ' · ' + family : '') + (offspring ? ` · ${offspring} 个分叉  ]f` : '');
    const badges = (marks.length ? `<span class="mk">'${esc(marks.join(" '"))}</span>` : '')
      + (flashOf[card.id] ? `<span class="flash">${flashOf[card.id]}</span>` : '')
      + (selected.has(card) ? '<span class="checkmark">✓</span>' : '');
    const count = counts.get(card.id) || 0;
    const html = (!folded && isConsensus(card) ? noteBody(card, files.get(card.id), count, title)
      : `<div class="head card-head${session ? ' session-head' : ''}"><span class="title">${folded ? '▸ ' : ''}${esc(title)}</span>`
      + `<span class="st s-${status}">${folded ? stack.length + ' 张' + (waiting ? ' · ' + waiting + ' 待处理' : '') : statusChip(status, badge(card, status))}</span>`
      + (folded ? `<div class="meta">${esc(shortcut('canvas.read'))} 展开 · ${esc(shortcut('canvas.group'))} 选中整组</div>`
        : `<div class="meta">${isNote(card) ? 'Markdown' : agentName(card)}${lineage}${group ? ' · <span class="group-tag">' + esc(group.name) + '</span>' : ''}${card.branch ? ' · ' + esc(card.branch) : ''}${before}${projectsWithNotes.has(card.ws) && supported(card) ? port(count) : ''}</div>`)
      + '</div>'
      + (family ? `<div class="fork-map">${family}</div>` : '')
      + (issue ? `<div class="agent-warning">${esc(issue)}</div>` : '')
      + cardContent(originals.get(card.id), status, folded)
      + (folded ? '' : flowBadge(binding)));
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
  minimap(mini, list, state.cur, cam, r, c => COLOR[statusOf(c)], navigating);
}

function renderWinbar() {
  const list = inWs(state.ws), by = s => list.filter(c => statusOf(c) === s).length;
  const drafts = list.filter(c => unstarted(c) && statusOf(c) === 'saved').length;
  const sleeping = by('saved') - drafts;
  const w = state.ws && wsOf(state.ws);
  const docs = by('markdown');
  const html = w ? `<b class="workspace-name" style="--ws-color:${esc(w.color)}">${esc(w.name)}</b> <span class="dim ws-path">${esc(tilde(w.path))}</span>　${list.length} 张卡片`
    + ` <button class="new-note" title="新建共识 Markdown · ${esc(shortcut('menu.consensus'))}">＋ 共识${docs ? ' ' + docs : ''}</button>`
    + ['planned', 'waiting', 'error', 'blocked', 'working', 'done', 'interrupted', 'idle', 'exited'].filter(by).map(s => `　<span class="s-${s}">● ${by(s)} ${s}</span>`).join('')
    + (sleeping ? `　<span class="s-saved">◌ ${sleeping} 休眠 · :resume all</span>` : '')
    + (drafts ? `　<span class="s-saved">◌ ${drafts} 未启动 · Enter 查看</span>` : '') : '';
  setHtml($('winbar'), html);
}

function tabsHtml() {
  if (rt.view.tool === 'draft') {
    return '<span class="path">Neovim · 草稿</span><span class="dim">:wq 写回草稿 · :q! 放弃未保存修改</span><span class="spacer"></span><span class="tab">' + esc(shortcut('app.back')) + ' 暂离</span>';
  }
  if (rt.view.tool === 'config') {
    return fileTabs(rt.view);
  }
  const c = byId(rt.view.id), w = wsOf(c.ws);
  if (rt.view.inCard) {
    const tool = rt.view.tool;
    const label = tool === 'agent' ? c.agent : tool === 'markdown' ? '共识 · nvim' : tool;
    const status = statusOf(c);
    return zoomHeader(titleOf(c), label, tool === 'markdown' ? ':w 保存 · :wq 返回'
      : tool === 'agent' ? `<span class="st s-${status}">${badge(c, status)}</span>` : '');
  }
  if (isConsensus(c)) {
    const file = files.get(c.id);
    return '<span class="md-tag">MD</span><span class="path">' + esc(titleOf(c)) +
      '</span><span class="dim">' + esc(w.name) + ' · 共识 · 已连 ' + connected(graph, c).length +
      ' 个会话</span><span class="spacer"></span><span class="tab">' + (file?.error ? '文件不可读' : ':w 保存') +
      '</span><span class="tab">:wq 返回</span><span class="tab">' + esc(shortcut('app.back')) + ' 画布</span>';
  }
  const status = statusOf(c);
  const linked = connected(graph, c);
  const states = linked.map(n => delivery(c, n, files.get(n.id), snaps.get(c.id)));
  const receipt = states.find(label => !label.startsWith('已提供')) || states.find(label => label.includes('节选')) || states[0];
  return `<span class="path workspace-name" style="--ws-color:${esc(w.color)}">${esc(titleOf(c))}</span><span class="dim">${esc(w.name)}${c.branch ? ' · ' + esc(c.branch) : ''}</span><span class="st s-${status}">${badge(c, status)}</span><span class="spacer"></span>`
    + (linked.length ? `<span class="session-notes">共识 ${linked.length} · ${receipt}</span>` : '')
    + flowBadge(plugins.bindings.get(c.id))
    + [['agent', c.agent], ['nvim', 'nvim'], ['yazi', 'yazi']].map(([id, label]) => `<span class="tab${id === rt.view.tool ? ' on' : ''}">${esc(shortcut('terminal.' + id) + ' ' + label)}</span>`).join('')
    + '<span class="tab">' + esc(shortcut('app.back')) + ' 画布</span>';
}

function guideContext() {
  const row = selectedSideRow();
  const card = reader.card || (row ? row.c : cur());
  return {
    agent: rt.view?.tool === 'agent' ? byId(rt.view.id)?.agent : card?.agent,
    inputMode: rt.view && snaps.get(rt.view.id)?.inputMode,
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
      ? [['↑ ↓','预览'], ['Enter','应用'], ['Esc','取消']]
      : [['j k','预览'], ['/','搜索'], ['Enter','应用'], ['Esc','取消']],
  };
  if (sideMenu.open && sideMenu.querySelector('[role=menuitemradio]')) return {
    name: 'FILTER', color: 'blue',
    keys: [['j k / ↑ ↓', '选择状态'], ['Enter', '筛选'], ['Home', '全部状态'], ['Esc', '取消']],
  };
  if (sideMenu.open) return {
    name: 'MENU', color: 'blue',
    keys: [['j k / ↑ ↓', '选择'], ['Enter', '执行'], ['字母', '直接操作'], ['Esc', '取消']],
  };
  if (plugins.visible && !help && !rt.cmd) {
    if (plugins.panel === 'codediff' && plugins.diff) return plugins.diff.guide();
    if (plugins.linear.visible) return plugins.linear.guide();
    const keys = plugins.panel === 'today' ? [['j k', '选择'], ['Enter', '下一步'], ['l', '原文'], ['/', '搜索'], ['g','AI 整理'], ...(plugins.demo ? [] : [['⌘V','粘贴']])] :
      plugins.panel === 'handoff' ? [['⌘↵','预览']] :
      plugins.panel === 'inbox' ? [['j k', '选择'], ['/', '搜索'], ['Enter', '定位'], ['⌘↵', '预览'], ['a', '添加']] : [];
    return { name: plugins.panel === 'flow' ? 'FLOW' : 'PLUGIN', color: 'blue', keys: [...keys, ['Space','菜单'], ['Esc', '返回'], ['?', '帮助']] };
  }
  const hints = guide({ ...rt, help }, guideContext());
  const spec = plugins.codediff;
  if (spec && !rt.toks.length && !rt.cmd && plugins.host.currentSession()) {
    const key = ['NORMAL','SIDEBAR'].includes(hints.name) ? spec.keys.open?.replace('<Space>', 'Space ') :
      ['READ','AGENT','NVIM','YAZI'].includes(hints.name) && rt.view?.tool !== 'markdown' ? keyHint('app.codediff','⇧⌘G') : '';
    if (key) hints.keys.splice(3, 0, [key,'代码改动']);
  }
  return hints;
}

function renderGuide(cursorOnly = false) {
  const c = reader.card || (rt.pane === 'side' ? findCard(rt.sideKey) : cur());
  const { name, color, keys:labels } = currentGuide();
  const keys = keymap.inputs.size && rt.bindingHints
    ? [...rt.bindingHints.rows.slice(0,6),['Esc','取消']]
    : guideLabels(keyScope(document.activeElement,true), labels);
  setText($('mode'), name);
  $('mode').style.background = `var(--${color})`;
  $('mode').style.color = `var(--on-${color},var(--ink))`;
  const reviewing = rt.view?.tool === 'agent' && c?.agent === 'codex' &&
    /Hooks need review|UserPromptSubmit hooks/.test(plain(snaps.get(c.id)?.screen || ''));
  const where = reviewing ? '共识需要信任 vc-consensus.sh · 请核对 Review hooks，或稍后用 /hooks 设置'
    : c ? `${wsOf(c.ws).name}  ${kindOf(c)} · ${titleOf(c)} [${c.archivedAt ? '已收起' : statusOf(c)}]` : '';
  const scheme = themes.selected();
  $('theme-button').title = ['主题', scheme.name, shortcut('menu.theme',false,''), shortcut('app.theme',false,'')].filter(Boolean).join(' · ');
  $('settings-open').disabled = !preferences.dialog.open && !canPickTheme();
  $('theme-button').disabled = !canPickTheme();
  setText($('where'), themePanel.open ? '预览 · ' + scheme.name : sideMenu.open ? sideMenu.getAttribute('aria-label') : rt.help ? '按键帮助' : rt.mode === 'confirm' ? rt.confirm.title
    : plugins.visible ? (plugins.panel === 'manager' ? '插件管理' : plugins.spec?.view.title || '工作台') + ' · ' + plugins.help()
    : rt.msg || (rt.mode === 'busy' ? '正在处理…' : rt.view?.tool === 'config' ? tilde(configLocation()) + (rt.view.row ? ' · 第 ' + rt.view.row + ' 行' : '') + ' · :w 保存生效' : where));
  $('where').classList.toggle('message', !!rt.msg && !rt.help);
  if ($('where').title !== $('where').textContent) $('where').title = $('where').textContent;
  setText($('showcmd'), (rt.recording ? '● REC @' + rt.recording.name + '  ' : '')
    + (rt.visual ? '已选 ' + kb.selected().length + ' 张　' : '') + display(rt.toks));
  const { pending } = switcher.refresh(cursorOnly === true);
  const showNext = pending && rt.mode === 'normal' && !sideMenu.open && !rt.help && !rt.pop && !rt.cmd && !keys.some(([key]) => key === shortcut('project.pending'));
  setText($('waitn'), showNext ? shortcut('project.pending') + ' 下一个待处理' : '');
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
  const navigating = reason === 'navigate' && list.length === nodes.size && list.length > 0 &&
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
  if (reading) renderReader();
  else if (!full && !plugins.visible) {
    const size = view();
    // The sidebar, the window and the saved window size can all change
    // independently. Reuse this frame's projection until the user pans or zooms.
    if (board.groups.length > 1 && rt.cam.fit && size.width && size.height) fitCards(board.points, size, true);
    if (!navigating) renderWinbar();
    renderCards(board, size, navigating);
    renderMini(list, size, navigating);
    if (inCard) positionZoom($('session'), byId(rt.view.id), rt.cam, size);
    if (rt.mode === 'dialog' && $('kb-layer').classList.contains('card-editor')) {
      positionZoom($('kb-layer'), cur(), rt.cam, size, true);
    }
  }
  if (rt.mode === 'dialog') kb.dialogs.updateStatus();

  const empty = $('empty');
  empty.style.display = !session && !reading && !plugins.visible && !list.length ? 'block' : 'none';
  const hint = !state.workspaces.length ? '输入 :add ~/项目目录 添加第一个项目（边输边列出文件夹）'
    : !state.ws ? '<b>项目已全部隐藏</b><p>会话仍在后台运行，可在左栏点击眼睛恢复。</p><button data-projects="all">显示全部项目　:showall</button>'
    : esc(`${shortcut('canvas.new')} 新建会话　${shortcut('menu.plan')} 先写草稿　${shortcut('menu.note')} 新建便签　${shortcut('menu.consensus')} 新建共识　${shortcut('app.hint')} 查看按键`);
  setHtml(empty, hint);
  renderGuide(navigating);

  const pop = $('pop');
  const sideAction = rt.mode === 'confirm' && !rt.help && rt.pane === 'side' && rt.confirm.action;
  let html = '';
  if (rt.help) html = HELP_MENU;
  else if (rt.links) html = LINK_MENU;
  else if (rt.pop === 'mdpath') html = '<h3>共识文件位置</h3><input id="md-path" readonly aria-label="共识文件位置" value="' +
    esc(files.get(state.cur)?.path || '') + '"><div class="keys">⌘C 复制完整路径　' + esc(shortcut('path.cancel')) + ' 返回</div>';
  else if (rt.mode === 'picker') html = agentMenu(agents.map(a => ({
    ...a,key:shortcut('agent.' + encodeURIComponent(a.id),false,'')
  })), rt.picker,
    state.cards.length || state.archive.length ? state.lastAgent : null, reloadingPath, agentWarning);
  else if (rt.mode === 'confirm') html = '<h3>确认操作</h3><p>' + esc(rt.confirm.title) + '</p>'
    + (sideAction ? `<div class="confirm-actions"><button data-confirm="n">取消 <kbd>${esc(keyHint('confirm.no','Esc'))}</kbd></button><button data-confirm="y">${esc(sideAction)} <kbd>${esc(shortcut('confirm.yes'))}</kbd></button></div>`
      : '<div class="hint">' + esc(shortcut('confirm.yes')) + ' 确认　' + esc(keyHint('confirm.no','n 或 Esc',true)) + ' 取消</div>');
  else if (rt.dirs) html = dirsHtml();
  else if (rt.guide) html = `<h3>${esc(rt.guide.title)}　<span class="dim">下一键 · Esc 取消</span></h3>` + table(rt.guide.rows);
  else if (rt.pop === 'ls') html = '<h3>:ls（:b 编号 跳转）</h3>' + table(allOrder().map((x, i) => [String(i + 1) + (x.id === state.cur ? ' %a' : ''), wsOf(x.ws).name, kindOf(x), titleOf(x), statusOf(x)]));
  else if (rt.pop === 'set') html = '<h3>:set</h3>' + settingsTable();
  pop.style.display = html ? 'block' : 'none';
  classes(pop, rt.help ? 'help' : rt.links ? 'md-links' : rt.mode === 'picker' ? 'agent-picker' : rt.dirs ? 'dirs' : rt.guide ? 'guide' : sideAction ? 'confirm side-confirm' : rt.mode === 'confirm' ? 'confirm' : rt.pop);
  /* Rebuilding unchanged rows would swallow a click in progress. */
  if (pop.html !== html) {
    pop.innerHTML = html; pop.html = html; pop.scrollTop = 0;
    pop.querySelector('.agent-option.sel')?.scrollIntoView({ block: 'nearest' });
  }
  if (rt.help) rt.help.paint(helpGroups());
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
  rt.msg = `保存失败：${err} · :w 重试`;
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
  if (info.state) Object.assign(state, fromLayout(info.state));
  restoreFilter(state);
  fixFocus(state);

  if (shownPaths(state).length > 1) rt.cam = { ...rt.cam, fit: true, ...state.boardCam };
  else if (state.ws) rt.cam = state.cams[state.ws] ? { ...state.cams[state.ws] } : homeCam();
  plugins.host.home = info.dataDir;
  await plugins.start();
  configPath = info.dataDir + '/' + appearanceFile;
  try {
    configPath = await ensureConfig();
  } catch (err) { rt.msg = '无法创建配置文件 · ' + err; }
  await themes.refresh();
  await loadConfig();
  await refresh();
  follow();
  const asleep = state.cards.filter(c => !unstarted(c) && statusOf(c) === 'saved').length;
  if (info.problem) rt.msg = info.problem;
  else if (state.external) rt.msg = '有未接回的 Neovim 草稿 · ' + shortcut('app.back') + ' 接回';
  else if (asleep) rt.msg = `已恢复布局 · ${asleep} 个会话休眠 · ${shortcut('canvas.read')} 只读，${shortcut('canvas.interact')} 接回对话`;
  mobile = import('./mobile/desktop.jsx').then(({ attachMobile }) => attachMobile({
    state, snaps, statusOf, rt, invoke, refresh, tilde, registerPath, local: info.e2e,
    agents: () => agents, persist, edits: kb.edits, statuses,
    locked: c => !!(c && (reader.card?.id === c.id && rt.mode === 'read' ||
      plugins.session(c).blocked || plugins.bindings.has(c.id) && !closed(plugins.bindings.get(c.id).run))),
    async edit(fn) {
      if (!['normal', 'read', 'session'].includes(rt.mode) || rt.recording || rt.cmd || rt.savingLinks ||
          rt.creatingNote || rt.starting.size || shuttingDown || resumeBatch || stopping.size || themePanel.open || motionPanel.open ||
          rt.mcpBusy || rt.mobileBusy || dragLink || finder.open || mcpPanel.open || plugins.dialog.open)
        throw Error('Mac 正在编辑画布，请稍后重试');
      rt.mobileBusy = true;
      try {
        if (!await refresh() || !await persist()) throw Error('Mac 暂时不能保存画布，请稍后重试');
        return await fn();
      } finally {
        rt.mobileBusy = false;
        rt.last = null;
        render();
      }
    },
  }));
  mcp = import('./mcp/desktop.jsx').then(({ attachMcp }) => attachMcp({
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
      plugins.updateDay(); render();
      mobile.then(m => m.tick()).catch(() => {});
      mcp.then(panel => panel.tick()).catch(() => {});
    });
  }, 1000);
  if (info.e2e) window.__vc = { plugins, mcp, loadConfig, bindings, preferences, get keymap() { return keymap; }, state, graph, rt, snaps, statuses, term, reader, invoke, statusOf, byId, persist, refresh, ready: true };
}

start().catch(err => { $('cmdp').textContent = String(err); });
