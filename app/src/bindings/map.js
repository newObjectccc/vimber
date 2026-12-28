import { optionalBinding, pluginEditors } from '../plugins/contributions.js';
import { catalog, notes } from './catalog.js';
import { display, displayStroke, sequence } from './notation.js';

export const keyFile = 'keymaps.conf';
export const isMap = line => line.file === keyFile && !line.included;
const countModes = new Set(['canvas','side','visual','read']);
const typing = new Set(['command','readFind','linkFind','helpFind','prompt','file','editor','cardEditor','finder','forkInput','stationInput','stationDialog',...pluginEditors,'settings','themeFind']);
const terminal = new Set(['agent','tool','external','config']);
const canRegister = new Set(['canvas.yank','canvas.preview','canvas.copyDraft','canvas.paste',
  'canvas.copyCard','canvas.copyGroup','canvas.copyProject']);
const title = '# 快捷键 · keymaps.conf';
const leaderDefault = '# mapleader <Space>                  # 默认 <Space> · 菜单前缀，改成 , 可用 ,, 打开配置';
const intro = `${title}
# 在 Neovim 用 / 搜索操作，删掉行首的 # 后改键，:w 保存，重新注释恢复默认。
# 例  map canvas.draft <Leader>j    # 先按前缀，再按 j 打开草稿
# 例  map canvas.left h <Left>      # 两个键都能向左
# 例  map canvas.flash none         # 取消绑定
# <C-x> Ctrl   <D-x> Command   <A-x> Option   <D-S-t> Command+Shift+T
# <CR> 回车   <Esc> 退出   <Tab> 制表   <Space> 空格   <lt> 小于号   <Hash> 井号
# 大小写不同，连续按键写在一起。交换键位可同时修改两行，再保存一次。
# 同模式的重复键和前缀冲突会报告行号，保留上次可用的整套键位。外观见 appearance.conf。
${leaderDefault}
`;

// Default comments are actual editable declarations. The same registry drives
// dispatch, hints, documentation, and the search dialog.
export function mapTemplate(rows, missingOnly = null) {
  const lines = missingOnly ? [] : [intro];
  if (missingOnly?.has('mapleader')) lines.push('',leaderDefault);
  let section;
  for (const row of rows) {
    if (missingOnly && !missingOnly.has(row.id)) continue;
    if (section !== row.section) lines.push('', '# ── ' + (section = row.section));
    lines.push(('# map ' + row.id.padEnd(23) + ' ' + row.value).padEnd(46) + ' # 默认 ' + row.value.padEnd(12) + ' · ' + row.label.replace(/[\r\n]/g, ' '));
  }
  if (!missingOnly) lines.push('', '# ── 输入与外部工具', ...notes.map(s => '# ' + s));
  return lines.length ? lines.join('\n') + '\n' : '';
}

export function parseMaps(lines) {
  const positions = new Map(), inputs = new Map(), errors = [];
  for (const line of lines) {
    if (!isMap(line)) continue;
    const text = line.text.trim();
    if (line.error) { errors.push(at(line) + line.error); continue; }
    if (!text) continue;
    const m = /^(#\s*)?(?:map\s+([^\s]+)|(mapleader))\s+(.+?)\s*$/.exec(text);
    if (!m) {
      if (text[0] !== '#') errors.push(at(line) + '请用 map 操作名 键位 或 mapleader 前缀');
      continue;
    }
    const id = m[2] || m[3];
    if (m[1]) {
      if (!positions.has(id)) positions.set(id, line.line);
      continue;
    }
    if (inputs.has(id)) { errors.push(at(line) + id + ' 重复，已在第 ' + positions.get(id) + ' 行设置'); continue; }
    inputs.set(id, { ...line, value: m[4].replace(/\s+#(?:\s.*)?$/, '').trim() });
    positions.set(id, line.line);
  }
  return { inputs, positions, errors };
}

const at = line => keyFile + (line?.line ? ' 第 ' + line.line + ' 行' : '') + ' · ';
const alternatives = (text, leader) => text === 'none' ? [] : text.split(/\s+/).map(t => sequence(t, leader));
const node = () => ({ next:new Map(), rows:[] });
const before = (entries, strokes) => {
  let branch = entries;
  for (const key of strokes) branch = branch?.next.get(key);
  return branch;
};
const spec = (row, keys) => ({ row, keys });

function check(row, keys) {
  const first = keys[0];
  if (keys.includes('Escape') && (keys.length > 1 || !row.defaults.some(d => d[0] === 'Escape')))
    throw Error('Esc 用于取消，不能分配给此操作');
  if (row.scopes.some(m => countModes.has(m)) && (/^[1-9]$/.test(first) || first === '0' && row.scopes.includes('visual')))
    throw Error('首位数字是次数，请换一个起始键');
  if (row.scopes.some(m => terminal.has(m) || typing.has(m))) {
    const original = row.defaults.some(d => d.length === keys.length && d.every((k,i) => k === keys[i]));
    if (!original && !/^(C-|D-|A-|F\d+$|S-(?:Tab|Enter)|Escape$|Arrow|Page|Home$|End$)/.test(first))
      throw Error('输入区请用组合键或功能键，保留正常打字');
    if (keys.length > 1 && keys.some(k => !/^(C-|A-|D-|F\d+$)/.test(k)))
      throw Error('输入区的每一步都要用组合键或功能键');
  }
  if (keys.some(k => /^(D-(?:q|h|m|w|tab)|C-D-[qf])$/i.test(k))) throw Error('系统或窗口已占用，换一个组合键');
  if (row.id === 'confirm.yes' && keys.some(k => k === 'Enter' || k === ' '))
    throw Error('请使用独立确认键，避免误触确认');
}

export function compile(rows, parsed = parseMaps([])) {
  const { inputs, positions } = parsed;
  const errors = [...parsed.errors], byId = new Map(), modes = new Map(), defaults = new Map();
  let leader = ' ';
  const custom = inputs.get('mapleader');
  try {
    if (custom) {
      const seq = sequence(custom.value, null);
      if (seq.length !== 1 || seq[0] === 'Escape') throw Error('菜单前缀需要单个非 Esc 按键');
      leader = seq[0];
    }
  } catch (e) { errors.push(at(custom) + e.message); }
  const definitions = rows.map(def => {
    const input = inputs.get(def.id);
    const row = { ...def, input, line:positions.get(def.id), defaults:alternatives(def.value, ' ') };
    row.current = input?.value ?? def.value;
    try {
      row.keys = alternatives(row.current, leader);
      for (const k of row.keys) check(row,k);
    } catch (e) { errors.push(at(input || custom) + def.id + ' · ' + e.message); row.keys = []; }
    byId.set(def.id, row);
    return row;
  });
  for (const [id, line] of inputs) {
    // Optional plugins or discovered CLIs can disappear and return later.
    if (id !== 'mapleader' && !byId.has(id) && !/^(?:plugin|agent)\.\S+$/.test(id) && !optionalBinding(id)) errors.push(at(line) + '未知操作 ' + id);
  }
  const conflicts = new Set();
  for (const row of definitions) {
    for (const mode of row.scopes) {
      if (!modes.has(mode)) { modes.set(mode,node()); defaults.set(mode,new Map()); }
      for (const seq of row.defaults) defaults.get(mode).set(display(seq), row);
      for (const keys of row.keys) {
        const entry = spec(row, keys);
        let branch = modes.get(mode);
        for (const key of keys) {
          if (branch.entry) break;
          branch.rows.push(entry);
          if (!branch.next.has(key)) branch.next.set(key,node());
          branch = branch.next.get(key);
        }
        const other = branch.entry || branch.rows[0];
        if (other) {
          const a = row.input ? row : other.row, b = row.input ? other.row : row;
          const reason = other.keys.length === keys.length ? '重复' : '前缀冲突';
          conflicts.add(at(a.input || custom) + a.id + ' 与 ' + b.label + '（' + b.id + '）' + reason +
            ' · ' + display(keys) + ' / ' + display(other.keys));
        } else branch.entry = entry;
      }
    }
  }
  const lookup = (mode, keys) => before(modes.get(mode), keys);
  const label = (id, all = false, empty = '未绑定') => {
    const row = byId.get(id);
    return row?.keys.length ? (all ? row.keys : row.keys.slice(0,1)).map(display).join(' / ') : empty;
  };
  return { rows:definitions, leader, lookup, byId, label, positions, inputs, errors:[...errors,...conflicts],
    original: (mode,key) => defaults.get(mode)?.get(key) };
}

// No remapping recursion. A match returns an action, not a string to feed
// into the user keymap. Counts and register arguments are never remapped.
export function resolve(map, mode, buffer, recording = false) {
  let i = 0, register = '';
  if (countModes.has(mode)) {
    while (i < buffer.length && /^\d$/.test(buffer[i]) && (i || buffer[i] !== '0' || mode === 'visual')) i++;
    if (i === buffer.length) return { wait:true, count:true };
  }
  const count = buffer.slice(0,i);
  for (;;) {
    let branch = map.lookup(mode,[]);
    while (branch && i < buffer.length && !branch.entry) branch = branch.next.get(buffer[i++]);
    const allowed = entry => !register || canRegister.has(entry.row.id);
    if (!branch) return null;
    if (!branch.entry) {
      const options = branch.rows.filter(allowed);
      return options.length ? { wait:true, options } : null;
    }
    const { row, keys } = branch.entry;
    if (!allowed(branch.entry)) return null;
    const base = row.defaults[0] || [];
    if (!row.arg || row.arg === 'record' && recording)
      return { row, keys, count, send:[...register,...base] };
    if (i === buffer.length) return { wait:true, arg:row.arg, keys };
    let arg = buffer[i++];
    if (row.arg === 'register') {
      if (!/^[a-z+]$/.test(arg)) return null;
      register = '"' + arg;
      continue;
    }
    if (row.arg === 'macro' && arg === keys[0]) {
      const tail = buffer.slice(i - 1);
      if (tail.every((k,j) => keys[j] === k)) {
        if (tail.length < keys.length) return { wait:true, arg:row.arg, keys };
        arg = '@';
      }
    }
    if (!(row.arg === 'mark' ? /^[A-Za-z]$/ : row.arg === 'macro' ? /^[a-z@]$/ : /^[a-z]$/).test(arg)) return null;
    return { row, keys, count, send:[...base,arg] };
  }
}

export function suggestions(result, buffer) {
  const title = display(buffer);
  if (result.arg) return { title, rows:result.arg === 'register'
    ? [['a-z','命名寄存器'],['+','系统剪贴板']]
    : result.arg === 'mark' ? [['a-z','当前项目标记'],['A-Z','跨项目标记']]
    : result.arg === 'record' ? [['a-z','录制宏']] : [['a-z','运行宏'],[display(result.keys),'回放上次宏']] };
  if (!result.options) return null;
  const rows = [];
  const seen = new Set();
  for (const { row,keys } of result.options) {
    let n = Math.min(buffer.length,keys.length-1);
    while (n && !keys.slice(0,n).every((k,j) => buffer[buffer.length-n+j] === k)) n--;
    const key = display(keys.slice(n));
    if (!seen.has(key)) rows.push([key,row.label]);
    seen.add(key);
  }
  return { title, rows };
}

export function defaultMap() { return compile(catalog()); }
export function menuTitle(map) { return displayStroke(map.leader); }
