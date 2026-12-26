import { invoke } from '@tauri-apps/api/core';
import { W, H, STEP, OPP, center, nearest, order, bbox, freeSpot, deriveStatus, previewLines, titleFrom } from './model.js';
import { ansiToHtml, plain, esc, setColors } from './ansi.js';
import { TerminalView } from './term.js';
import { isNote, pair, targets, connected, supported, setLinked, delivery, connections, noteBody, port, linkMenu } from './consensus.js';
import { fpsMeter } from './fps.js';
import { KEYS, TEMPLATE, keyOf, parseValue, parseConfig, themeVars, windowColor, fontChain } from './config.js';
import './style.css';
import './consensus.css';

const WS_COLORS = ['#fc9867', '#a9dc76', '#ab9df2', '#78dce8', '#ffd866', '#ff6188'];
const ALPHAS = [.5, .3, .75, 1];
const TOOLS = { i: 'agent', e: 'nvim', y: 'yazi' };
const COLOR = { markdown: 'var(--magenta)', working: 'var(--yellow)', waiting: 'var(--red)', done: 'var(--green)', idle: '#727072', interrupted: 'var(--magenta)', exited: 'var(--orange)', saved: '#403e41', starting: 'var(--blue)' };
const LABEL = { working: '● working', waiting: '● waiting', done: '● done', idle: '● idle', interrupted: '● interrupted', exited: '✕ 已退出', saved: '◌ 休眠', starting: '… 启动中' };

const $ = id => document.getElementById(id);

/* Everything here is saved to disk. */
const state = { workspaces: [], cards: [], notes: [], archive: [], archivedNotes: [], ws: null, cur: null, curByWs: {}, cams: {}, marks: {}, alpha: 0, mini: true, sideHidden: false, folded: {}, lastView: null, lastAgent: 'claude', fps: false };
/* Everything here is forgotten on quit. */
const rt = {
  mode: 'normal', pane: 'canvas', sideKey: null, toks: [], msg: '', pop: '', search: '', flash: null,
  confirm: null, cmd: null, picker: null, view: null, dirs: null, ctrlBackslash: false,
  cam: { x: 0, y: 0, s: 1 }, back: [], fwd: [], undo: [], redo: [], last: null, starting: new Set(),
  config: {}, configRaw: '', overrides: {},
  links: null, savingLinks: false, creatingNote: false,
};
const snaps = new Map(), statuses = new Map(), nodes = new Map();
const files = new Map(); // saved Markdown previews, deliberately not in state.json
let agents = [], userHome = '', configPath = '', themed = [], blur = null, loadingConfig = null, now = Date.now(), lastSaved = '', saveChain = Promise.resolve(), saveTimer, polling = null, dirSeq = 0, dirsReady = null;

const term = new TerminalView($('term'), { key: sessionKey, typed, exit: onExit });
const showFps = fpsMeter($('fps'));

/* ---------- lookup ---------- */
const byId = id => state.cards.find(c => c.id === id) || state.notes.find(n => n.id === id);
const cur = () => { const c = byId(state.cur); return c && c.ws === state.ws ? c : null; };
const inWs = ws => [...state.cards, ...state.notes].filter(c => c.ws === ws);
const here = () => inWs(state.ws);
const allOrder = () => state.workspaces.flatMap(w => order(inWs(w.path)));
const wsOf = path => state.workspaces.find(w => w.path === path) || { path, name: path.split('/').pop(), color: WS_COLORS[0] };
const statusOf = c => isNote(c) ? 'markdown' : rt.starting.has(c.id) ? 'starting' : statuses.get(c.id) || 'saved';
const kindOf = c => isNote(c) ? 'Markdown' : c.agent;
const tilde = p => userHome && p.startsWith(userHome) ? '~' + p.slice(userHome.length) : p;

/* ---------- appearance ---------- */
/* The step picked with <Space>t is remembered; the config file overrides it. */
const look = () => ({ ...(state.alpha && { background_opacity: ALPHAS[state.alpha] }), ...rt.config, ...rt.overrides });
const opacity = () => look().background_opacity ?? ALPHAS[0];

async function applyAppearance() {
  const v = look(), root = document.documentElement.style;
  const vars = themeVars(v);
  themed.forEach(name => root.removeProperty(name));
  themed = Object.keys(vars);
  themed.forEach(name => root.setProperty(name, vars[name]));
  setColors(v);
  if (v.window_padding_width === undefined) root.removeProperty('--term-margin');
  else root.setProperty('--term-margin', `${v.window_padding_width}px`);
  root.removeProperty('--mono');
  if (v.font_family) root.setProperty('--mono', fontChain(v.font_family, getComputedStyle(document.documentElement).getPropertyValue('--mono')));
  term.appearance(v);
  const radius = v.background_blur ?? null;
  if (radius !== blur) { blur = radius; await invoke('set_blur', { radius }); }
}

function loadConfig() {
  loadingConfig ||= (async () => {
    const lines = await invoke('read_config');
    const raw = JSON.stringify(lines);
    if (raw === rt.configRaw) return;
    const previous = rt.config, { values, errors } = parseConfig(lines, previous);
    /* A saved change to a setting wins over an earlier :set. */
    for (const key of Object.keys(rt.overrides)) if (values[key] !== previous[key]) delete rt.overrides[key];
    rt.configRaw = raw; rt.config = values;
    if (errors.length) rt.msg = errors.length > 1 ? `${errors[0]}（共 ${errors.length} 处）` : errors[0];
    await applyAppearance();
  })().catch(err => { rt.msg = `配置：${err}`; }).finally(() => { loadingConfig = null; });
  return loadingConfig;
}

/* `:set key=value`, `:set key?`, `:set key&` (back to the file's value). */
function setCommand(arg) {
  if (!arg) { rt.pop = 'set'; return; }
  const m = /^([a-z0-9_]+)\s*(?:([?&])|[=\s]\s*(.*))?$/i.exec(arg);
  const key = m && keyOf(m[1]);
  if (!m || !Object.hasOwn(KEYS, key)) { rt.msg = `E518: 未知设置: ${m ? m[1] : arg}（:set 查看全部）`; return; }
  if (m[2] === '&') delete rt.overrides[key];
  else if (m[3] === undefined) { rt.msg = `${key}=${look()[key] ?? '默认'}`; return; }
  else {
    const { value, error } = parseValue(key, m[3]);
    if (error) { rt.msg = `${m[1]} ${error}`; return; }
    rt.overrides[key] = value;
  }
  rt.msg = `${key}=${look()[key] ?? '默认'}`;
  applyAppearance().then(render, err => { rt.msg = String(err); render(); });
}

const settingsTable = () => table(Object.keys(KEYS).filter(k => !/^color\d/.test(k) || look()[k]).map(k =>
  [k, String(look()[k] ?? '默认'), k in rt.overrides ? ':set' : k in rt.config ? '配置文件' : k in look() ? '<Space>t' : '']));

/* The config file in nvim; :q goes back to the canvas. */
async function editConfig() {
  Object.assign(rt, { mode: 'session', pane: 'canvas', toks: [], pop: '', msg: '', view: { id: 'config', tool: 'config' }, ctrlBackslash: false });
  const opened = rt.view;
  term.close();
  render();
  try {
    const target = await invoke('edit_config');
    if (rt.view !== opened) return;
    await term.open(target);
  } catch (err) {
    if (rt.view === opened) closeSession();
    rt.msg = String(err);
  }
  render();
}

/* ---------- camera ---------- */
const view = () => $('canvas').getBoundingClientRect();

function follow(centered) {
  const c = cur(); if (!c) return;
  const r = view(), cam = rt.cam, s = cam.s;
  if (centered) { cam.x = c.x + W / 2; cam.y = c.y + H / 2; return; }
  const mx = Math.min(90, r.width * .08), my = Math.min(60, r.height * .08);
  const left = (c.x - cam.x) * s + r.width / 2, top = (c.y - cam.y) * s + r.height / 2;
  if (left < mx) cam.x -= (mx - left) / s; else if (left + W * s > r.width - mx) cam.x += (left + W * s - r.width + mx) / s;
  if (top < my) cam.y -= (my - top) / s; else if (top + H * s > r.height - my) cam.y += (top + H * s - r.height + my) / s;
}

function homeCam() {
  if (!here().length) return { x: 0, y: 0, s: 1 };
  const b = bbox(here());
  return { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2, s: 1 };
}

function fitAll() {
  if (!here().length) return;
  const b = bbox(here()), r = view();
  rt.cam = { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2, s: Math.min(1, r.width / (b.x2 - b.x1 + 120), r.height / (b.y2 - b.y1 + 140)) };
}

function setScale(s) {
  rt.cam.s = s;
  if (!here().length) return;
  const b = bbox(here()), r = view();
  if (s < .75 && (b.x2 - b.x1) * s < r.width && (b.y2 - b.y1) * s < r.height) { rt.cam.x = (b.x1 + b.x2) / 2; rt.cam.y = (b.y1 + b.y2) / 2; } else follow(true);
}

/* ---------- workspaces and cursor ---------- */
function openWorkspace(ws) {
  if (ws === state.ws) return;
  if (state.ws) { state.cams[state.ws] = rt.cam; state.curByWs[state.ws] = state.cur; }
  state.ws = ws; rt.last = null;
  const kept = byId(state.curByWs[ws]);
  state.cur = kept && kept.ws === ws ? kept.id : order(here())[0]?.id ?? null;
  rt.cam = state.cams[ws] ? { ...state.cams[ws] } : homeCam();
  follow();
}

function cycleWs(n) {
  const list = state.workspaces;
  if (!list.length) return;
  const i = list.findIndex(w => w.path === state.ws);
  openWorkspace(list[((i + n) % list.length + list.length) % list.length].path);
  if (rt.pane === 'side') rt.sideKey = state.cur || 'ws:' + state.ws;
}

function goto(c) { openWorkspace(c.ws); rt.last = null; state.cur = c.id; follow(); }

/* Reversing the last step returns to where it started, so l then h is a no-op. */
function stepFrom(id, dir) {
  const m = rt.last;
  if (m && m.to === id && dir === OPP[m.dir] && byId(m.from)) return m.from;
  return nearest(here(), id, dir);
}

function move(dir, n) {
  for (let i = 0; i < n; i++) {
    const next = stepFrom(state.cur, dir);
    if (!next) { if (!i) rt.msg = `${dir} 方向没有卡片（w / b 遍历，s 直达）`; break; }
    rt.last = { from: state.cur, to: next, dir };
    state.cur = next;
  }
  follow();
}

function jump(id) {
  const c = byId(id);
  if (!c || id === state.cur) return;
  rt.back.push(state.cur); rt.fwd = [];
  goto(c);
}

function hop(from, to) {
  while (from.length) {
    const c = byId(from.pop());
    if (c && c.id !== state.cur) { to.push(state.cur); goto(c); return; }
  }
  rt.msg = '跳转列表到头了';
}

function cycle(dir, n, pred, none, list = order(here())) {
  let i = list.findIndex(c => c.id === state.cur), found = null;
  if (i < 0) i = dir > 0 ? -1 : 0;
  for (let k = 0; k < n; k++) {
    for (let t = 1; t <= list.length; t++) {
      const j = ((i + dir * t) % list.length + list.length) % list.length;
      if (pred(list[j])) { i = j; found = list[j]; break; }
    }
  }
  if (found && found.id !== state.cur) jump(found.id); else rt.msg = none;
}

const matches = (c, pat) => [c.title, wsOf(c.ws).name, kindOf(c), c.branch || '', statusOf(c), ...(files.get(c.id)?.lines || []), ...(c.preview || []).map(plain)]
  .join(' ').toLowerCase().includes(pat.toLowerCase());

function relLabels() {
  const out = {};
  if (!cur()) return out;
  const queue = [[state.cur, '']], seen = new Set([state.cur]), list = here();
  while (queue.length) {
    const [id, path] = queue.shift();
    if (path.length >= 3) continue;
    for (const d of 'hjkl') {
      const next = path ? nearest(list, id, d) : stepFrom(id, d);
      if (!next || seen.has(next)) continue;
      seen.add(next);
      const p = path + d;
      out[next] = p.replace(/(.)\1+/g, (run, ch) => run.length + ch);
      queue.push([next, p]);
    }
  }
  return out;
}

/* ---------- processes ---------- */
function refresh() {
  polling ||= (async () => {
    const items = state.cards.map(c => ({ id: c.id, agent: c.agent, cwd: c.ws, sid: c.sid || null, startedAt: c.startedAt || 0 }));
    const notes = state.notes.map(({ id, ws }) => ({ id, ws }));
    const result = await invoke('poll_sessions', { items, notes });
    now = result.now;
    result.items.forEach((s, i) => apply(s, items[i]));
    for (const info of result.notes || []) {
      const note = byId(info.id);
      if (!isNote(note)) continue;
      files.set(note.id, info);
      if (!info.error) note.title = info.title || '未命名共识';
    }
  })().catch(err => { rt.msg = String(err); }).finally(() => { polling = null; });
  return polling;
}

function apply(s, asked) {
  const c = byId(s.id);
  // Drop answers about a process that has since been restarted.
  if (!c || (c.startedAt || 0) !== asked.startedAt) return;
  snaps.set(c.id, s);
  const status = deriveStatus(c, s, now, plain(s.screen), c);
  statuses.set(c.id, status);
  c.branch = s.branch || null;
  if (!s.exists) return;
  if (s.sid) c.sid = s.sid;
  const lines = previewLines(s.screen, 12, plain);
  if (lines.length) c.preview = lines;
  c.lastStatus = status;
  if (s.prompt) {
    c.prompted = true;
    if (!c.named) { c.title = titleFrom(s.prompt) || c.title; c.named = true; }
  }
}

/* Never touches a live process unless `restart` is set. */
async function startAgent(c, restart = false) {
  if (rt.starting.has(c.id)) return;
  rt.starting.add(c.id); render();
  try {
    const res = await invoke('spawn_agent', { id: c.id, agent: c.agent, cwd: c.ws, sid: c.sid || null, restart });
    if (!res.running) {
      Object.assign(c, { sid: res.sid, startedAt: Date.now(), answeredAt: 0, interruptedAt: 0, lastStatus: 'idle' });
      statuses.set(c.id, 'idle');
    }
  } finally {
    rt.starting.delete(c.id);
  }
}

async function stopCard(id) {
  await invoke('kill_card', { id });
  snaps.delete(id); statuses.set(id, 'saved');
}

/* ---------- session view ---------- */
async function openSession(id, tool = 'agent', from = null) {
  const c = byId(id);
  if (!c) return;
  if (isNote(c)) { tool = 'markdown'; from = null; }
  goto(c);
  Object.assign(rt, { mode: 'session', pane: 'canvas', toks: [], pop: '', msg: '', view: { id, tool, from }, ctrlBackslash: false });
  state.lastView = { id, tool };
  const opened = rt.view;
  term.close();
  render();
  try {
    let target = `vc-${id}`;
    if (isNote(c)) target = await invoke('edit_consensus', { note: { id, ws: c.ws } });
    else if (tool === 'agent') await startAgent(c);
    else target = await invoke('spawn_tool', { id, tool, cwd: c.ws });
    if (rt.view !== opened) return;
    render();
    await term.open(target);
  } catch (err) {
    if (rt.view === opened) closeSession();
    rt.msg = String(err);
  }
  render();
}

function closeSession() {
  const note = rt.view?.tool === 'markdown';
  term.close();
  rt.mode = 'normal'; rt.view = null; rt.ctrlBackslash = false;
  document.activeElement?.blur();
  follow();
  render();
  if (note) refresh().then(render);
}

function reopenLast() {
  const v = state.lastView;
  if (!v) rt.msg = '还没有打开过任何会话';
  else if (!byId(v.id)) rt.msg = '那个会话已经收起了，到左侧历史里打开';
  else { jump(v.id); return openSession(v.id, v.tool); }
  render();
}

/* The tmux session behind the view ended (nvim :q, yazi q, or a kill). */
function onExit(target) {
  const v = rt.view;
  if (!v || !target.startsWith(`vc-${v.id}`)) return;
  if (v.tool !== 'agent' && v.from) openSession(v.id, v.from);
  else closeSession();
}

function sessionKey(e) {
  const v = rt.view;
  if (v?.tool !== 'agent') return false;
  if (e.ctrlKey && e.code === 'Backslash') { rt.ctrlBackslash = true; return true; }
  if (rt.ctrlBackslash && e.key !== 'Control') {
    rt.ctrlBackslash = false;
    if (e.ctrlKey && e.code === 'KeyN') { closeSession(); return true; }
    term.send('\x1c');
  }
  return false;
}

function typed(key) {
  const c = rt.view?.tool === 'agent' && byId(rt.view.id);
  if (!c) return;
  const status = statusOf(c);
  if (key === 'Escape' && status === 'working') c.interruptedAt = Date.now();
  else if (status === 'waiting' && /^(Enter|Escape|[0-9yn])$/.test(key)) c.answeredAt = Date.now();
  else if (key === 'Enter') c.prompted = true;
}

async function restart(id) {
  const c = byId(id);
  if (!c) return;
  term.close();
  try { await startAgent(c, true); await openSession(id, 'agent'); } catch (err) { rt.msg = String(err); render(); }
}

/* ---------- cards ---------- */
function record(entry) { rt.undo.push({ ws: state.ws, ...entry }); rt.redo = []; }

function history(from, to, kind) {
  const entry = from.pop();
  if (!entry) { rt.msg = `没有可${kind}的操作（发给 agent 的内容无法撤销）`; return; }
  openWorkspace(entry.ws);
  const result = entry[kind === '撤销' ? 'undo' : 'redo']();
  // Link changes commit synchronously from the user's point of view. A
  // rejected write must leave the operation on the original undo stack.
  if (result?.then) result.then(ok => (ok ? to : from).push(entry));
  else to.push(entry);
  rt.last = null; follow();
}

function createCard(agent, title, dy) {
  const base = cur();
  const spot = base ? freeSpot(here(), base.x, base.y + dy, dy) : freeSpot(here(), rt.cam.x - W / 2, rt.cam.y - H / 2, 1);
  const card = { id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), ws: state.ws, agent, title: title || `新会话 · ${agent}`, named: !!title, ...spot, preview: [], sid: null, startedAt: 0 };
  state.cards.push(card);
  state.cur = card.id; state.lastAgent = agent; rt.last = null;
  follow();
  return card;
}

async function archive(c) {
  const [open, closed] = isNote(c) ? [state.notes, state.archivedNotes] : [state.cards, state.archive];
  const index = open.indexOf(c), anchor = center(c), linked = connected(state, c);
  const apply = async closing => {
    const [from, to] = closing ? [open, closed] : [closed, open];
    const pos = from.indexOf(c);
    if (pos < 0) return true;
    const prev = { cur: state.cur, cam: { ...rt.cam }, archivedAt: c.archivedAt };
    const edges = closing ? connected(state, c) : linked;
    const rollback = (isNote(c) ? edges : [c]).map(linkSnapshot);
    rt.savingLinks = true;
    if (closing) {
      for (const other of edges) setLinked(state, c, other, false);
      open.splice(pos, 1);
      closed.unshift(Object.assign(c, { archivedAt: Date.now() }));
      if (state.cur === c.id) {
        const d = x => Math.hypot(center(x).x - anchor.x, center(x).y - anchor.y);
        state.cur = here().sort((a, b) => d(a) - d(b))[0]?.id ?? null;
      }
      follow();
    } else {
      closed.splice(pos, 1); open.splice(index, 0, c);
      for (const other of linked) setLinked(state, c, other, true);
      goto(c);
    }
    rt.msg = '正在保存画布…'; render();
    const saved = await persist();
    if (!saved) {
      to.splice(to.indexOf(c), 1); from.splice(pos, 0, c);
      rollback.forEach(restore => restore());
      state.cur = prev.cur; rt.cam = prev.cam; c.archivedAt = prev.archivedAt;
      rt.msg = '保存失败，卡片和连线已恢复，请重试';
    } else if (closing) {
      rt.msg = `收起了「${c.title}」（u 放回，左侧历史里也能再打开）`;
      if (!isNote(c)) await stopCard(c.id).catch(err => { rt.msg = String(err); });
    } else rt.msg = '卡片和原来的连线已恢复';
    rt.savingLinks = false; render();
    return saved;
  };
  if (await apply(true)) record({ undo: () => apply(false), redo: () => apply(true) });
}

/* Back onto the canvas without starting anything. */
function reopen(id) {
  const c = [...state.archive, ...state.archivedNotes].find(x => x.id === id);
  if (!c) return;
  openWorkspace(c.ws);
  const base = cur() || { x: rt.cam.x - W / 2, y: rt.cam.y - H / 2 };
  Object.assign(c, freeSpot(here(), base.x, base.y + H + STEP, 1));
  const [open, closed] = isNote(c) ? [state.notes, state.archivedNotes] : [state.cards, state.archive];
  closed.splice(closed.indexOf(c), 1);
  open.push(c);
  if (!isNote(c)) statuses.set(c.id, 'saved');
  state.cur = c.id; rt.pane = 'canvas'; rt.last = null; follow();
  rt.msg = isNote(c) ? '共识已放回 · e 编辑 · Space l 重新连线' : `「${c.title}」放回了画布，按 i 接回对话`;
}

function shift(dir, n) {
  const c = cur();
  const dx = { h: -1, l: 1 }[dir] || 0, dy = { k: -1, j: 1 }[dir] || 0;
  const apply = f => { c.x += dx * STEP * n * f; c.y += dy * STEP * n * f; };
  apply(1); record({ undo: () => apply(-1), redo: () => apply(1) }); rt.last = null; follow();
}

function confirm(title, run) { rt.mode = 'confirm'; rt.confirm = { title, run }; }

/* ---------- shared Markdown ---------- */
async function newNote(title = '') {
  if (!state.ws) { rt.msg = '先用 :add 添加一个项目目录'; return render(); }
  if (rt.creatingNote) return;
  const ws = state.ws, base = cur();
  const origin = base ? { x: base.x - W - 80, y: base.y } : { x: rt.cam.x - W / 2, y: rt.cam.y - H / 2 };
  rt.creatingNote = true; rt.msg = '正在创建共识 Markdown…';
  try {
    const info = await invoke('create_consensus', { ws, title });
    const note = { id: info.id, kind: 'markdown', ws, title: info.title || '未命名共识',
      ...freeSpot(inWs(ws), origin.x, origin.y, 1) };
    files.set(note.id, info);
    state.notes.push(note);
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
  if (!isNote(note)) { rt.msg = '先选中一张共识卡'; return render(); }
  const path = files.get(note.id)?.path;
  if (!path) { rt.msg = '正在读取文件位置，请稍后重试'; return render(); }
  rt.pop = 'mdpath'; rt.msg = tilde(path); rt.toks = [];
  render();
  $('md-path').focus();
  $('md-path').select();
}

function showLinks(source, detachOnly = false) {
  if (!source) { rt.msg = '先选中一张会话卡或共识卡'; return render(); }
  goto(source);
  const list = targets(state, source, detachOnly);
  rt.links = { source, detachOnly, index: Math.max(0, list.findIndex(x => pair(x, source).linked)) };
  Object.assign(rt, { pane: 'canvas', mode: 'links', toks: [], pop: '', msg: '' });
  render();
}

function closeLinks() {
  rt.mode = 'normal'; rt.links = null; render();
}

function linkSnapshot(card) {
  const { consensus, linkVersion } = card;
  return () => Object.assign(card, { consensus, linkVersion });
}

async function toggleLink(a, b, restore) {
  const edge = pair(a, b);
  if (!edge || rt.savingLinks) return false;
  const { card, note, linked } = edge;
  if (restore === linked) return true;
  if (!linked && !supported(card)) { rt.msg = '此 CLI 暂不支持共识'; return render(); }
  const rollback = linkSnapshot(card);
  if (!setLinked(state, card, note, !linked)) return false;
  rt.savingLinks = true;
  rt.msg = '正在保存连线…'; render();
  const saved = await persist();
  if (saved) {
    const status = delivery(card, note, files.get(note.id), snaps.get(card.id));
    rt.msg = linked ? '已断开 · 后续提问不再附加，历史内容仍保留'
      : '已连接「' + note.title + '」和「' + card.title + '」 · ' + status;
    if (restore === undefined) record({
      undo: () => toggleLink(note, card, linked),
      redo: () => toggleLink(note, card, !linked),
    });
  } else {
    rollback();
    rt.msg = '连线保存失败，原来的关系未改变，请重试';
  }
  rt.savingLinks = false; render();
  return saved;
}

function linkKey(k) {
  const m = rt.links, list = targets(state, m.source, m.detachOnly);
  if (k === 'Escape' || k === 'q') return closeLinks();
  if (!list.length) return;
  if (k === 'j' || k === 'ArrowDown' || k === 'Tab') m.index = (m.index + 1) % list.length;
  if (k === 'k' || k === 'ArrowUp') m.index = (m.index + list.length - 1) % list.length;
  if (k === ' ' || k === 'Enter') return toggleLink(m.source, list[m.index]);
  render();
}

$('pop').addEventListener('click', e => {
  if (!rt.links) return;
  if (e.target.closest('.links-close')) return closeLinks();
  const row = e.target.closest('.link-row');
  if (!row) return;
  rt.links.index = Number(row.dataset.row);
  linkKey('Enter');
});

$('winbar').addEventListener('click', e => {
  if (rt.mode === 'normal' && !rt.savingLinks && e.target.closest('.new-note')) {
    rt.pop = ''; rt.toks = []; newNote();
  }
});

// Drag is optional. The same command is available from either endpoint.
let dragLink = null;
function pointerCard(e) {
  return byId(document.elementFromPoint(e.clientX, e.clientY)?.closest('.card')?.dataset.id);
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
  if (rt.mode !== 'normal' || e.button !== 0 || dragLink || rt.creatingNote || rt.savingLinks) return;
  const source = byId(e.target.closest('.card')?.dataset.id);
  if (!source) return;
  rt.pop = ''; rt.toks = [];
  if (e.target.closest('.md-port')) {
    const r = e.target.closest('.md-port').getBoundingClientRect();
    dragLink = { source, x: r.left + r.width / 2, y: r.top + r.height / 2, clientX: e.clientX, clientY: e.clientY, pid: e.pointerId };
    $('world').setPointerCapture(e.pointerId);
    e.preventDefault();
  } else if (e.target.closest('.md-edit')) openSession(source.id);
  else if (e.target.closest('.md-location')) { goto(source); showPath(source); }
  else if (isNote(source) || state.notes.some(n => n.ws === source.ws)) {
    rt.pane = 'canvas'; jump(source.id); render();
  }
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
  $('cmdp').textContent = edge ? (edge.linked ? '松开断开连线 · 历史内容仍保留' : '松开连接 · 下次提问附加已保存的共识') : '拖到' + (isNote(d.source) ? '会话卡' : '共识卡') + ' · Esc 取消';
});
$('world').addEventListener('pointerup', e => {
  if (!dragLink || e.pointerId !== dragLink.pid) return;
  const { source, moved } = finishDrag(), target = pointerCard(e);
  if (!moved) return showLinks(source);
  if (pair(source, target)) return toggleLink(source, target);
  rt.msg = '未改变连线 · 请在共识卡和会话卡之间拖动';
  render();
});
$('world').addEventListener('lostpointercapture', () => { if (dragLink) { finishDrag(); render(); } });
$('world').addEventListener('dblclick', e => {
  if (rt.mode !== 'normal' || rt.savingLinks || rt.creatingNote || e.target.closest('button')) return;
  const note = byId(e.target.closest('.card')?.dataset.id);
  if (isNote(note)) openSession(note.id);
});

/* ---------- agent picker ---------- */
function pick(dy) {
  if (!state.ws) { rt.msg = '先用 :add 添加一个项目目录'; return; }
  rt.mode = 'picker'; rt.picker = { dy };
}

function pickerKey(k) {
  if (k === 'Escape' || k === 'q') { rt.mode = 'normal'; rt.picker = null; return render(); }
  const agent = k === 'Enter' ? agents.find(a => a.id === state.lastAgent) : agents.find(a => a.key === k);
  if (!agent) return;
  const { dy } = rt.picker;
  rt.mode = 'normal'; rt.picker = null;
  if (!agent.available) { rt.msg = `PATH 里找不到 ${agent.id}`; return render(); }
  openSession(createCard(agent.id, null, dy).id);
}

/* ---------- workspaces ---------- */
async function addWorkspace(input) {
  try {
    const path = await invoke('resolve_dir', { input });
    if (!state.workspaces.some(w => w.path === path)) {
      const name = path === userHome ? '~' : path.split('/').pop();
      state.workspaces.push({ path, name, color: WS_COLORS[state.workspaces.length % WS_COLORS.length] });
    }
    rt.pane = 'canvas'; openWorkspace(path);
    rt.msg = `workspace ${tilde(path)}（o 新建会话）`;
  } catch (err) { rt.msg = String(err); }
  render();
}

function removeWorkspace() {
  if (!state.ws) return;
  if (here().length) { rt.msg = '先把这个 workspace 里的会话和共识收起（dd）再移除'; return; }
  const gone = state.ws;
  state.workspaces = state.workspaces.filter(w => w.path !== gone);
  state.ws = null; state.cur = null;
  if (state.workspaces[0]) openWorkspace(state.workspaces[0].path);
  rt.msg = `已从侧栏移除 ${tilde(gone)}（目录没有改动，历史记录在重新 :add 后出现）`;
}

/* ---------- sidebar ---------- */
function sideRows() {
  const rows = [];
  for (const w of state.workspaces) {
    rows.push({ key: 'ws:' + w.path, ws: w.path, type: 'ws' });
    if (state.folded[w.path]) continue;
    for (const c of order(inWs(w.path))) rows.push({ key: c.id, ws: w.path, type: 'open', c });
    for (const c of [...state.archive, ...state.archivedNotes].filter(x => x.ws === w.path)) rows.push({ key: c.id, ws: w.path, type: 'old', c });
  }
  return rows;
}

const sideIndex = rows => {
  const i = rows.findIndex(r => r.key === rt.sideKey);
  return i >= 0 ? i : Math.max(0, rows.findIndex(r => r.key === 'ws:' + state.ws));
};

/* The canvas follows whatever the sidebar cursor is on. */
function sideTo(i) {
  const rows = sideRows(), row = rows[Math.max(0, Math.min(rows.length - 1, i))];
  if (!row) return;
  rt.sideKey = row.key;
  openWorkspace(row.ws);
  if (row.type === 'open') { state.cur = row.c.id; rt.last = null; follow(); }
}

function focusSide() { state.sideHidden = false; rt.pane = 'side'; rt.sideKey = state.cur || 'ws:' + state.ws; }

function sideKeys(a, b, n) {
  const rows = sideRows(), i = sideIndex(rows), row = rows[i];
  if (!row) return 'bad';
  if (a === 'j') return sideTo(i + n);
  if (a === 'k') return sideTo(i - n);
  if (a === 'G') return sideTo(rows.length - 1);
  if (a === 'z') {
    if (!b) return 'wait';
    if (b !== 'a') return 'bad';
    state.folded[row.ws] = !state.folded[row.ws]; rt.sideKey = 'ws:' + row.ws; return;
  }
  if (a === 'h') { if (row.type === 'ws') state.folded[row.ws] = true; else rt.sideKey = 'ws:' + row.ws; return; }
  if (a === 'l' || a === 'Enter') {
    if (row.type === 'ws' && state.folded[row.ws]) { state.folded[row.ws] = false; return; }
    if (row.type === 'old') return reopen(row.c.id);
    rt.pane = 'canvas';
    if (a === 'Enter' && row.type === 'open') openSession(row.c.id);
    return;
  }
  if (a === 'o') { openWorkspace(row.ws); rt.pane = 'canvas'; return pick(H + STEP); }
  if (a === 'q') { rt.pane = 'canvas'; return; }
  return 'bad';
}

/* ---------- command line ---------- */
function openCmd(kind) {
  rt.mode = 'cmd'; rt.cmd = kind; rt.dirs = null;
  render();
  const input = $('cmdi');
  input.value = ''; input.style.display = 'block'; input.focus();
}

function closeCmd() {
  const input = $('cmdi');
  input.blur(); input.style.display = 'none';
  rt.mode = 'normal'; rt.cmd = null; rt.dirs = null; dirSeq++;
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
    + `<div class="keys">${target ? `<em>Enter 添加 ${esc(target.replace(/(.)\/$/, '$1'))}</em>　` : ''}Tab 进入 · ⌃w 上一级 · ⌃n ⌃p 选择</div>`;
}

function runCommand(v) {
  let m;
  const c = cur();
  if (v === 'ls') rt.pop = 'ls';
  else if (v === 'help') rt.pop = 'help';
  else if (v === 'q') rt.pop = '';
  else if (v === 'w') { persist(); rt.msg = '已保存'; }
  else if (v === 'noh') rt.search = '';
  else if (v === 'fps') state.fps = !state.fps;
  else if (v === 'md' || v.startsWith('md ')) newNote(v.slice(2).trim());
  else if (v === 'link' || v === 'unlink') showLinks(c, v === 'unlink');
  else if (v === 'mdpath') showPath(c);
  else if ((m = v.match(/^set(?:\s+(.*))?$/))) setCommand(m[1]?.trim());
  else if ((m = v.match(/^add\s+(.+)$/) || v.match(/^([~/].*)$/))) addWorkspace(m[1]);
  else if (v === 'rm') removeWorkspace();
  else if ((m = v.match(/^new(?:\s+(\S+))?(?:\s+(.+))?$/))) {
    if (!state.ws) rt.msg = '先用 :add 添加一个项目目录';
    else if (!m[1]) pick(H + STEP);
    else if (!agents.some(a => a.id === m[1])) rt.msg = `未知的 agent：${m[1]}（${agents.map(a => a.id).join(' ')}）`;
    else openSession(createCard(m[1], m[2], H + STEP).id);
  }
  else if ((m = v.match(/^b\s+(.+)$/))) {
    const list = allOrder();
    const target = /^\d+$/.test(m[1]) ? list[m[1] - 1] : list.find(x => matches(x, m[1]));
    if (target) { rt.pane = 'canvas'; jump(target.id); } else rt.msg = `找不到会话：${m[1]}`;
  }
  else if (v === 'shutdown') confirm('停掉全部进程（含 nvim）？未保存的编辑可能丢失，对话记录保留', async () => {
    await invoke('kill_server');
    state.cards.forEach(x => { snaps.delete(x.id); statuses.set(x.id, 'saved'); });
    rt.msg = '已停掉所有进程：i 进入即接回对话，:resume all 恢复本 workspace';
    render();
  });
  else if (v === 'resume all') {
    const asleep = here().filter(x => ['saved', 'exited'].includes(statusOf(x)));
    if (!asleep.length) rt.msg = '没有需要恢复的会话';
    else confirm(`恢复 ${wsOf(state.ws).name} 里的 ${asleep.length} 个会话？`, async () => {
      for (const x of asleep) await startAgent(x, statusOf(x) === 'exited').catch(err => { rt.msg = String(err); });
      render();
    });
  }
  else if (!c && /^(rename|resume|restart|kill)\b/.test(v)) rt.msg = '先选中一个会话';
  else if (isNote(c) && /^(rename|resume|restart|kill)\b/.test(v)) rt.msg = '共识卡用 e 编辑，首行是标题，dd 收起';
  else if ((m = v.match(/^rename\s+(.+)$/))) { c.title = m[1]; c.named = true; }
  else if (v === 'resume') {
    if (!['saved', 'exited'].includes(statusOf(c))) rt.msg = '这个会话已经在运行';
    else startAgent(c, statusOf(c) === 'exited').then(render, err => { rt.msg = String(err); render(); });
  }
  else if (v === 'restart') confirm(`重启「${c.title}」的进程（接回同一段对话）？`, () => restart(c.id));
  else if (v === 'kill') confirm(`停掉「${c.title}」的进程？卡片和记录保留`, () => stopCard(c.id).then(render));
  else if (v) rt.msg = `E492: 不是命令: ${v}`;
}

$('cmdi').addEventListener('keydown', async e => {
  e.stopPropagation();
  if (e.isComposing || e.keyCode === 229) return;
  const v = $('cmdi').value;
  if (e.key === 'Escape' || (e.key === 'Backspace' && !v) || (e.ctrlKey && e.key === '[')) {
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
      if (text) cycle(1, 1, c => matches(c, text), `没有匹配 /${text}`);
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
});
$('cmdi').addEventListener('input', cmdInput);
$('pop').addEventListener('click', e => {
  const row = e.target.closest('.dir');
  if (row && rt.dirs) typePath(rt.dirs.items[row.dataset.i]);
});
$('fps').addEventListener('click', () => { state.fps = !state.fps; render(); });

/* ---------- normal mode keys ---------- */
function leader(k) {
  rt.pop = '';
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
  else if (k === 'x' && c) askArchive(c);
  else if (k === 'e') { if (state.sideHidden) focusSide(); else { state.sideHidden = true; rt.pane = 'canvas'; } }
  else if (k === '?' || k === 'h') rt.pop = 'help';
  else return 'bad';
}

function askArchive(c) {
  const count = connected(state, c).length;
  const links = count ? ' 并断开 ' + count + ' 条连线' : '';
  if (isNote(c)) return confirm('收起「' + c.title + '」' + links + '？保留原文件和已打开的编辑器', () => archive(c));
  const status = statusOf(c);
  const warn = status === 'working' || status === 'waiting' ? `（它正在 ${status}，进程会停止）` : '';
  confirm(`收起「${c.title}」${links}？${warn}记录保留在左侧历史`, () => archive(c));
}

function parse(toks) {
  const t = [...toks];
  let count = '';
  while (t.length && /^\d$/.test(t[0]) && (count || t[0] !== '0')) count += t.shift();
  if (!t.length) return 'wait';
  const n = Math.min(+count || 1, 99), [a, b] = t;

  if (a === ' ') { if (b === undefined) { rt.pop = 'leader'; return 'wait'; } return leader(b); }
  if (a === ':') return openCmd(':');
  if (a === '?') { rt.pop = 'help'; return; }
  if (a === 'g') {
    if (!b) return 'wait';
    if (b === 'l') return showLinks(cur());
    if (b === 't' || b === 'T') return cycleWs(b === 't' ? n : -n);
    if (b !== 'g') return 'bad';
    if (rt.pane === 'side') return sideTo(0);
    return cur() ? jump(order(here())[0].id) : 'bad';
  }
  if (a === '[' || a === ']') {
    if (!b) return 'wait';
    const want = { a: ['waiting'], d: ['done'] }[b];
    if (!want) return 'bad';
    rt.pane = 'canvas';
    const owed = c => want.includes(statusOf(c)) || (statusOf(c) === 'saved' && want.includes(c.lastStatus));
    return cycle(a === ']' ? 1 : -1, n, owed, `没有其他 ${want[0]} 的会话`, allOrder());
  }
  if (a === "'") {
    if (!b) return 'wait';
    const id = state.marks[/[A-Z]/.test(b) ? b : state.ws + ':' + b];
    if (!byId(id)) { rt.msg = `E20: 标记 ${b} 未设置`; return; }
    rt.pane = 'canvas';
    return jump(id);
  }
  if (a === '{' || a === '}') return cycleWs(a === '}' ? n : -n);
  if (rt.pane === 'side') return sideKeys(a, b, n);
  if (a === 'u') return history(rt.undo, rt.redo, '撤销');
  if (a === 'o' || a === 'O') return pick((a === 'o' ? 1 : -1) * (H + STEP));
  if (!cur()) return 'bad';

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
  if (a === 'd') {
    if (!b) return 'wait';
    return b === 'd' ? askArchive(cur()) : 'bad';
  }
  if (a === 'm') {
    if (!b) return 'wait';
    if (!/^[a-zA-Z]$/.test(b)) return 'bad';
    state.marks[/[A-Z]/.test(b) ? b : state.ws + ':' + b] = state.cur; rt.msg = `标记 ${b} → ${cur().title}`; return;
  }

  if ('hjkl'.includes(a)) return move(a, n);
  if ('HJKL'.includes(a)) return shift(a.toLowerCase(), n);
  if (a === 'w' || a === 'b') return cycle(a === 'w' ? 1 : -1, n, () => true, '只有一个会话');
  if (a === '0' || a === '$') {
    const row = here().filter(x => Math.abs(x.y - cur().y) < H * .75).sort((x, y) => x.x - y.x);
    return jump(row[a === '0' ? 0 : row.length - 1].id);
  }
  if (a === 'G') { const list = order(here()); return jump(list[count ? Math.min(n, list.length) - 1 : list.length - 1].id); }
  if (a === 'n' || a === 'N') {
    if (!rt.search) { rt.msg = '先用 / 搜索'; return; }
    return cycle(a === 'n' ? 1 : -1, n, x => matches(x, rt.search), `没有其他匹配 /${rt.search}`);
  }
  if (a === 'i' || a === 'a' || a === 'Enter') { openSession(state.cur); return; }
  if (a === 'e') { openSession(state.cur, 'nvim'); return; }
  if (a === '-') {
    if (isNote(cur())) rt.msg = '共识卡用 e 编辑 · :mdpath 查看位置';
    else openSession(state.cur, 'yazi');
    return;
  }
  if (a === 's') {
    const r = view(), { x, y, s } = rt.cam, letters = 'asdfghjklqwertyuiopzxcvbnm';
    const seen = order(here()).filter(k => Math.abs(k.x + W / 2 - x) * s < r.width / 2 + W * s / 2 && Math.abs(k.y + H / 2 - y) * s < r.height / 2 + H * s / 2);
    rt.flash = Object.fromEntries(seen.slice(0, letters.length).map((k, i) => [letters[i], k.id]));
    rt.mode = 'flash'; return;
  }
  return 'bad';
}

function handle(k) {
  if (dragLink) { if (k === 'Escape') { finishDrag(); render(); } return; }
  if (rt.mode === 'links') return linkKey(k);
  if (rt.savingLinks || rt.creatingNote) return;
  if (rt.mode === 'picker') return pickerKey(k);
  if (rt.mode === 'confirm') {
    const { run } = rt.confirm;
    rt.confirm = null; rt.mode = 'normal';
    if (k === 'y') run(); else rt.msg = '已取消';
    return render();
  }
  if (rt.mode === 'flash') {
    const id = rt.flash[k];
    rt.flash = null; rt.mode = 'normal';
    if (id) jump(id);
    return render();
  }
  if (rt.pop === 'help' || rt.pop === 'set' || rt.pop === 'mdpath') { rt.pop = ''; rt.msg = ''; return render(); }
  if (rt.pop === 'ls') { rt.pop = ''; if (k === 'Escape' || k === 'q') return render(); }
  rt.msg = '';
  if (k === 'Escape') {
    if (rt.toks.length) { rt.toks = []; rt.pop = ''; }
    else if (rt.pane === 'side') rt.pane = 'canvas';
    else rt.search = '';
    return render();
  }
  if (k.startsWith('C-')) {
    rt.toks = []; rt.pop = '';
    const half = view().height / 2 / rt.cam.s;
    if (k === 'C-h') focusSide();
    else if (k === 'C-l') rt.pane = 'canvas';
    else if (k === 'C-o') { rt.pane = 'canvas'; hop(rt.back, rt.fwd); }
    else if (k === 'C-i') hop(rt.fwd, rt.back);
    else if (k === 'C-r') history(rt.redo, rt.undo, '重做');
    else if (k === 'C-d' || k === 'C-u') rt.cam.y += (k === 'C-d' ? 1 : -1) * half;
    return render();
  }
  rt.toks.push(k);
  const result = parse(rt.toks);
  if (result !== 'wait') {
    if (result === 'bad') rt.msg = `未绑定的按键：${rt.toks.join('').replace(' ', '<leader>')}（? 查看帮助）`;
    rt.toks = [];
    if (rt.pop === 'leader') rt.pop = '';
  }
  render();
}

addEventListener('keydown', e => {
  if (rt.mode === 'session' || rt.mode === 'cmd' || e.metaKey) return;
  let k = e.key;
  if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(k) || /^F\d+$/.test(k)) return;
  if ((k === 'Process' || e.keyCode === 229) && /^Key[A-Z]$/.test(e.code)) k = e.shiftKey ? e.code.slice(3) : e.code.slice(3).toLowerCase();
  if (e.ctrlKey) k = k === '[' ? 'Escape' : 'C-' + k.toLowerCase();
  e.preventDefault();
  handle(k);
});

/* ⌘ chords never reach a terminal program, so they are safe to claim for switching. */
addEventListener('keydown', e => {
  if (!e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
  const k = e.code === 'Semicolon' ? ';' : /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key;
  if (rt.mode === 'session') {
    const { id, tool } = rt.view;
    if (k === ';') closeSession();
    else if (TOOLS[k] && tool !== 'config' && tool !== 'markdown') { if (TOOLS[k] !== tool) openSession(id, TOOLS[k], tool); else term.focus(); }
    else if (k === 'u' && term.target) invoke('scroll_up', { target: term.target }).catch(() => {});
    else if (k === 'r' && tool === 'agent') restart(id);
    else return;
  } else if (rt.mode === 'normal' && !rt.savingLinks && !rt.creatingNote && k === ';') reopenLast();
  else return;
  e.preventDefault(); e.stopPropagation();
}, true);

/* Keyboard first: a click outside the terminal must not steal focus from it. */
addEventListener('mousedown', e => { if (!$('term').contains(e.target)) e.preventDefault(); });
addEventListener('resize', () => { follow(); render(); });

/* ---------- rendering ---------- */
const HELP = [
  ['<Space>d  :md [标题]', '新建共识 Markdown，直接进 nvim · e 再编辑 · :mdpath 查看位置'],
  ['<Space>l  gl  :link', '管理连线 · j k 选目标 · Space 切换 · Esc 返回，也可拖动卡片上的连线按钮'],
  ['共识生效范围', '同一工作区，已连线的会话下次提问时读取已保存内容；断开不清除历史'],
  ['<C-h> <C-l>', '左侧 workspace 栏 / 画布'], ['侧栏 j k gg G', '移动，右侧画布跟着换'], ['侧栏 l Enter h za o q', '打开 · 进会话 · 折叠 · 新会话 · 回画布'], ['<Space>e', '收起 / 展开侧栏'],
  [':add ~/path  :rm', '添加 / 移除 workspace'], ['输路径时 Tab ⌃w ⌃n ⌃p Enter', '进入文件夹 · 上一级 · 选择 · 添加'], ['{ }  gT gt', '上一个 / 下一个 workspace'], ['h j k l', '切换卡片（可加次数：2l）'], ['w b / 0 $ / gg G', '阅读顺序 / 行首行尾 / 首尾'],
  [']a [a / ]d [d', '下一个等你回应 / 已完成的会话（跨 workspace）'], ['s', '每张卡片出现字母，按一下直达'], ['/ n N', '搜索标题和屏幕内容'], ["m{a} '{a}", '标记 / 跳回（大写跨 workspace）'], ['<C-o> <C-i>', '跳转列表后退 / 前进'],
  ['o O  <Space>n', '在下方 / 上方新建会话'], ['i a Enter', '进会话（休眠的自动接回）'], ['e  -', '进会话目录的 nvim / yazi'], ['⌘i ⌘e ⌘y', '会话内 agent / nvim / yazi 互切'], ['⌘;', '回画布；画布上再按回到刚才的视图'], ['<C-\\><C-n>', 'agent 里回画布'],
  ['⌘u', '会话内向上翻历史（vi 按键，q 退出）'], ['⌘r', '重启 agent 进程（接回同一对话）'], ['⇧Enter', 'agent 里换行'],
  ['zi zo zz za', '放大 / 缩小 / 居中 / 看全部'], ['H J K L', '移动卡片（可加次数）'], ['dd', '收起（停进程，记录留在侧栏）'], ['u <C-r>', '撤销 / 重做移动和收起'],
  [':new codex 标题  :rename', '新建 / 改名'], [':resume [all]  :restart  :kill', '接回 / 重启 / 停掉进程'], [':ls  :b 3', '列表 / 跳转'], [':shutdown', '停掉所有托管进程（等同关机）'], ['<Space>t <Space>m', '透明度 / 小地图'], [':fps', '帧率显示开关（状态栏 FPS 按钮同效）'],
  ['<Space>,', '用 nvim 编辑外观配置（保存即生效）'], [':set opacity=0.7  :set  :set blur&', '临时改外观 · 查看当前值 · 恢复配置值'],
];
const table = rows => '<table>' + rows.map(r => '<tr>' + r.map(x => `<td>${esc(x)}</td>`).join('') + '</tr>').join('') + '</table>';

function renderSide() {
  const side = $('side'), rows = sideRows(), at = rows[sideIndex(rows)], active = rt.pane === 'side' && rt.mode !== 'session';
  side.className = active ? 'active' : '';
  side.innerHTML = rows.map(r => {
    const w = wsOf(r.ws), on = r.ws === state.ws, sel = active && r === at ? ' sel' : '';
    if (r.type === 'ws') {
      const sessions = state.cards.filter(c => c.ws === r.ws);
      const waiting = sessions.filter(c => statusOf(c) === 'waiting').length;
      return `<div class="row ws${sel || (on ? ' on' : '')}">${state.folded[r.ws] ? '▸' : '▾'}<span class="t" style="color:${w.color}">${esc(w.name)}</span>`
        + (waiting ? `<span class="s-waiting">● ${waiting}</span>` : '') + `<span class="a">${sessions.length}</span></div>`;
    }
    const c = r.c, old = r.type === 'old', status = statusOf(c);
    if (isNote(c)) return `<div class="row${old ? ' old' : ''}${sel || (!old && on && c.id === state.cur ? ' on' : '')}"><span class="md-tag">${old ? '○ MD' : 'MD'}</span><span class="t">${esc(c.title)}</span><span class="a">${old ? age(c.archivedAt) : '共识'}</span></div>`;
    return `<div class="row${old ? ' old' : ''}${sel || (!old && on && c.id === state.cur ? ' on' : '')}"><span class="${old ? '' : 's-' + status}">${old ? '○' : status === 'saved' ? '◌' : '●'}</span>`
      + `<span class="t">${esc(c.title)}</span><span class="a">${esc(old ? age(c.archivedAt) : c.agent)}</span></div>`;
  }).join('') || '<div class="row hint">:add ~/项目目录</div>';
  side.querySelector(active ? '.row.sel' : '.row.on:not(.ws)')?.scrollIntoView({ block: 'nearest' });
}

function age(at) {
  const min = Math.floor((Date.now() - (at || Date.now())) / 60000);
  return min < 1 ? '刚刚' : min < 60 ? `${min} 分钟前` : min < 1440 ? `${Math.floor(min / 60)} 小时前` : `${Math.floor(min / 1440)} 天前`;
}

function renderCards() {
  const world = $('world'), cam = rt.cam, r = view(), list = here();
  if (dragLink?.moved) return;
  world.className = cam.s < .75 ? 'lod-map' : 'lod-read';
  const { paths, counts, hasNotes } = connections(list, state.cur);
  world.classList.toggle('with-notes', hasNotes);
  if ($('edges').html !== paths) { $('edges').innerHTML = paths; $('edges').html = paths; }
  let hot;
  if (rt.links) {
    const m = rt.links, list = targets(state, m.source, m.detachOnly);
    m.index = Math.max(0, Math.min(m.index, list.length - 1));
    hot = list[m.index]?.id;
  }
  world.style.transform = `translate(${r.width / 2 - cam.x * cam.s}px,${r.height / 2 - cam.y * cam.s}px) scale(${cam.s})`;
  const alive = new Set(list.map(c => c.id));
  for (const [id, el] of nodes) if (!alive.has(id)) { el.remove(); nodes.delete(id); }
  const rel = relLabels();
  const flashOf = Object.fromEntries(Object.entries(rt.flash || {}).map(([k, id]) => [id, k]));
  for (const card of list) {
    let el = nodes.get(card.id);
    if (!el) { el = document.createElement('div'); el.dataset.id = card.id; nodes.set(card.id, el); world.appendChild(el); }
    const status = statusOf(card);
    el.className = `card ${status}` + (card.id === state.cur ? ' cur' : '') + (rt.search && matches(card, rt.search) ? ' hit' : '');
    el.classList.toggle('link-target', card.id === hot);
    el.style.left = card.x + 'px'; el.style.top = card.y + 'px';
    el.style.setProperty('--pc', wsOf(card.ws).color);
    const marks = Object.keys(state.marks).filter(m => state.marks[m] === card.id).map(m => m.split(':').pop());
    const before = status === 'saved' && ['working', 'waiting'].includes(card.lastStatus) ? ` · 停止前 ${card.lastStatus}` : '';
    const badges = (rel[card.id] ? `<span class="rel">${rel[card.id]}</span>` : '')
      + (marks.length ? `<span class="mk">'${esc(marks.join(" '"))}</span>` : '')
      + (flashOf[card.id] ? `<span class="flash">${flashOf[card.id]}</span>` : '');
    const count = counts.get(card.id) || 0;
    const html = badges + (isNote(card) ? noteBody(card, files.get(card.id), count)
      : `<div class="head"><span class="title">${esc(card.title)}</span><span class="st s-${status}">${LABEL[status]}</span></div>`
      + `<div class="meta">${esc(card.agent)}${card.branch ? ' · ' + esc(card.branch) : ''}${before}${hasNotes && supported(card) ? port(count) : ''}</div>`
      + `<div class="body">${(card.preview || []).map(l => `<div class="ln">${ansiToHtml(l) || ' '}</div>`).join('')}</div>`);
    if (el.html !== html) { el.innerHTML = html; el.html = html; }
  }
}

function renderMini() {
  const mini = $('mini'), list = here(), cam = rt.cam, r = view();
  const shown = state.mini && list.length && rt.mode !== 'session';
  mini.style.display = shown ? 'block' : 'none';
  if (!shown) return;
  const b = bbox(list), vw = r.width / cam.s, vh = r.height / cam.s;
  mini.setAttribute('viewBox', `${b.x1 - 200} ${b.y1 - 200} ${b.x2 - b.x1 + 400} ${b.y2 - b.y1 + 400}`);
  mini.innerHTML = list.map(c => `<rect x="${c.x}" y="${c.y}" width="${W}" height="${H}" rx="30" style="fill:${COLOR[statusOf(c)]}" opacity="${c.id === state.cur ? 1 : .55}" ${c.id === state.cur ? 'stroke="#fff" stroke-width="30"' : ''}/>`).join('')
    + `<rect x="${cam.x - vw / 2}" y="${cam.y - vh / 2}" width="${vw}" height="${vh}" fill="none" style="stroke:var(--blue)" stroke-width="14"/>`;
}

function renderWinbar() {
  const list = state.cards.filter(c => c.ws === state.ws), by = s => list.filter(c => statusOf(c) === s).length;
  const docs = state.notes.filter(n => n.ws === state.ws).length;
  const w = state.ws && wsOf(state.ws);
  const html = w ? `<b style="color:${w.color}">${esc(w.name)}</b> <span class="dim ws-path">${esc(tilde(w.path))}</span>　${list.length} 个会话`
    + ` <button class="new-note" title="新建共识 Markdown · Space d">＋ 共识${docs ? ' ' + docs : ''}</button>`
    + ['waiting', 'working', 'done', 'interrupted', 'idle', 'exited'].filter(by).map(s => `　<span class="s-${s}">● ${by(s)} ${s}</span>`).join('')
    + (by('saved') ? `　<span class="s-saved">◌ ${by('saved')} 休眠 · :resume all</span>` : '') : '';
  if ($('winbar').html !== html) { $('winbar').innerHTML = html; $('winbar').html = html; }
}

function renderTabs() {
  if (rt.view.tool === 'config') {
    $('tabs').innerHTML = `<span class="path">${esc(tilde(configPath))}</span><span class="dim">保存即生效</span><span class="spacer"></span><span class="tab">⌘; 画布</span>`;
    return;
  }
  const c = byId(rt.view.id), w = wsOf(c.ws);
  if (isNote(c)) {
    const file = files.get(c.id);
    $('tabs').innerHTML = '<span class="md-tag">MD</span><span class="path">' + esc(c.title) +
      '</span><span class="dim">' + esc(w.name) + ' · 共识 · 已连 ' + connected(state, c).length +
      ' 个会话</span><span class="spacer"></span><span class="tab">' + (file?.error ? '文件不可读' : ':w 保存') +
      '</span><span class="tab">:wq 返回</span><span class="tab">⌘; 画布</span>';
    return;
  }
  const waiting = state.cards.filter(x => x.id !== c.id && statusOf(x) === 'waiting').length;
  const status = statusOf(c);
  const linked = connected(state, c);
  const states = linked.map(n => delivery(c, n, files.get(n.id), snaps.get(c.id)));
  const receipt = states.find(label => !label.startsWith('已提供')) || states.find(label => label.includes('节选')) || states[0];
  $('tabs').innerHTML = `<span class="path" style="color:${w.color}">${esc(c.title)}</span><span class="dim">${esc(w.name)}${c.branch ? ' · ' + esc(c.branch) : ''}</span><span class="st s-${status}">${LABEL[status]}</span><span class="spacer"></span>`
    + (linked.length ? `<span class="session-notes">共识 ${linked.length} · ${receipt}</span>` : '')
    + [['agent', '⌘i ' + c.agent], ['nvim', '⌘e nvim'], ['yazi', '⌘y yazi']].map(([id, label]) => `<span class="tab${id === rt.view.tool ? ' on' : ''}">${esc(label)}</span>`).join('')
    + (waiting ? `<span class="s-waiting">${waiting} waiting</span>` : '') + '<span class="tab">⌘; 画布</span>';
}

function render() {
  const session = rt.mode === 'session';
  $('win').classList.toggle('noside', state.sideHidden);
  $('win').classList.toggle('session', session);
  $('win').style.background = windowColor(look(), opacity());
  renderSide();
  if (session) renderTabs();
  else { renderWinbar(); renderCards(); }
  renderMini();

  const empty = $('empty');
  empty.style.display = !session && !here().length ? 'block' : 'none';
  empty.textContent = !state.workspaces.length ? '输入 :add ~/项目目录 添加第一个 workspace（边输边列出文件夹）' : 'o 新建会话　·　Space d 新建共识 Markdown';

  const c = cur();
  const reviewing = rt.view?.tool === 'agent' && c?.agent === 'codex' &&
    /Hooks need review|UserPromptSubmit hooks/.test(plain(snaps.get(c.id)?.screen || ''));
  const inSide = rt.mode === 'normal' && rt.pane === 'side';
  const mode = session ? (rt.view.tool === 'markdown' ? 'NVIM' : rt.view.tool.toUpperCase()) : inSide ? 'SIDEBAR' : { normal: 'NORMAL', cmd: 'COMMAND', confirm: 'CONFIRM', flash: 'FLASH', picker: 'NEW', links: 'LINK' }[rt.mode];
  $('mode').textContent = mode;
  $('mode').style.background = `var(--${{ session: 'green', cmd: 'yellow', confirm: 'red', flash: 'yellow', picker: 'magenta' }[rt.mode] || 'blue'})`;
  $('where').textContent = isNote(c) ? `${wsOf(c.ws).name}  共识 · ${c.title}  [${connected(state, c).length} 个会话]`
    : c ? `${wsOf(c.ws).name}  ${c.agent} · ${c.title} [${statusOf(c)}]` : '';
  $('showcmd').textContent = rt.toks.join('').replace(' ', '<Space>');
  const waiting = state.cards.filter(x => statusOf(x) === 'waiting').length;
  $('waitn').innerHTML = waiting ? `<span class="s-waiting">${waiting} waiting</span> ]a` : '<span class="s-done">无人等待</span>';

  $('cmdp').textContent = rt.mode === 'cmd' ? rt.cmd
    : rt.mode === 'confirm' ? `${rt.confirm.title} [y/N]`
    : rt.mode === 'flash' ? '按卡片上的字母跳转'
    : rt.mode === 'picker' ? '按字母选择 agent，Enter 默认，Esc 取消'
    : rt.msg || (rt.mode === 'links' ? '连线仅在当前工作区生效 · Space 切换连线 · Esc 返回'
      : rt.view?.tool === 'markdown' ? ':w 保存供下次提问使用 · :wq 退出 · ⌘; 暂回画布（保留缓冲区）'
      : reviewing ? '画布共识使用 vc-consensus.sh · 请在 Review hooks 核对后单独信任，或跳过后用 /hooks 设置 · ⌘; 回画布'
      : session ? '⌘; 回画布 · ⌘i agent · ⌘e nvim · ⌘y yazi · ⌘u 翻历史'
      : inSide ? 'j k 选择 · l 打开 · Enter 进会话 · h 折叠 · o 新会话 · <C-l> 回画布'
      : isNote(c) ? 'e 编辑 · Space l 连线 · 拖动「连接会话」到会话卡 · :mdpath 位置 · dd 收起'
      : '? 帮助 · i 会话 · e nvim · - yazi · o 新建 · Space d 新共识 · Space l 连线');

  const pop = $('pop');
  let html = '';
  if (rt.links) html = linkMenu(state, rt.links.source, rt.links.index, files, snaps, rt.savingLinks, rt.links.detachOnly);
  else if (rt.pop === 'mdpath') html = '<h3>共识文件位置</h3><input id="md-path" readonly aria-label="共识文件位置" value="' +
    esc(files.get(c?.id)?.path || '') + '"><div class="keys">⌘C 复制完整路径　Esc 返回</div>';
  else if (rt.mode === 'picker') html = '<h3>新会话</h3>' + table(agents.map(a => [a.key, a.id + (a.id === state.lastAgent ? '  ⏎' : ''), a.available ? '' : '未安装']));
  else if (rt.dirs) html = dirsHtml();
  else if (rt.pop === 'leader') html = '<h3>&lt;Space&gt;</h3>' + table([['e', 'workspace 栏'], ['f', '搜索'], ['b', '会话列表'], ['n', '新会话'], ['d', '新建共识 Markdown'], ['l', '连接 / 断开共识'], ['t', '透明度'], [',', '外观配置'], ['m', '小地图'], ['x', '收起当前'], ['?', '帮助']]);
  else if (rt.pop === 'ls') html = '<h3>:ls（:b 编号 跳转）</h3>' + table(allOrder().map((x, i) => [String(i + 1) + (x.id === state.cur ? ' %a' : ''), wsOf(x.ws).name, kindOf(x), x.title, statusOf(x)]));
  else if (rt.pop === 'help') html = '<h3>按键（任意键关闭）</h3>' + table(HELP);
  else if (rt.pop === 'set') html = '<h3>:set（任意键关闭）</h3>' + settingsTable();
  pop.style.display = html ? 'block' : 'none';
  pop.className = rt.links ? 'md-links' : rt.dirs ? 'dirs' : '';
  /* Rebuilding unchanged rows would swallow a click in progress. */
  if (pop.html !== html) { pop.innerHTML = html; pop.html = html; pop.querySelector('.link-row.sel')?.scrollIntoView({ block: 'nearest' }); }
  showFps(!!state.fps);

  clearTimeout(saveTimer);
  if (!rt.savingLinks) saveTimer = setTimeout(persist, 150);
}

function persist() {
  if (state.ws) state.cams[state.ws] = { ...rt.cam };
  const data = JSON.stringify(state);
  if (data === lastSaved) return saveChain;
  lastSaved = data;
  // Saves run one at a time so an older snapshot can never overwrite a newer one.
  saveChain = saveChain.then(() => invoke('save_state', { state: JSON.parse(data) })).then(() => true).catch(err => {
    if (lastSaved === data) lastSaved = '';
    rt.msg = `保存失败：${err}`;
    return false;
  });
  return saveChain;
}

/* ---------- start ---------- */
async function start() {
  /* xterm caches glyph widths, so these must be in before a terminal opens. A missing face is fine. */
  await Promise.all(['"VC Narrow"', '"VC Narrow Nerd"'].map(f => document.fonts.load(`13px ${f}`, '…').catch(() => {})));
  const info = await invoke('init');
  agents = info.agents; userHome = info.userHome;
  if (info.state) Object.assign(state, info.state);
  configPath = await invoke('create_config', { text: TEMPLATE });
  await loadConfig();
  if (state.ws) rt.cam = state.cams[state.ws] ? { ...state.cams[state.ws] } : homeCam();
  await refresh();
  follow();
  const asleep = state.cards.filter(c => statusOf(c) === 'saved').length;
  if (info.problem) rt.msg = info.problem;
  else if (asleep) rt.msg = `已恢复布局和记录；${asleep} 个会话没有进程：i 进入即接回对话，:resume all 恢复本 workspace`;
  render();
  setInterval(() => Promise.all([refresh(), loadConfig()]).then(render), 1000);
  if (info.e2e) window.__vc = { loadConfig, state, rt, snaps, statuses, term, invoke, statusOf, byId, ready: true };
}

start().catch(err => { $('cmdp').textContent = String(err); });
