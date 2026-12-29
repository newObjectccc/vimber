import { tr, localize } from '../i18n.js';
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
let title, leaderDefault, intro;
localize(() => {
  title = tr('# Shortcuts · keymaps.conf');
  leaderDefault = tr('# mapleader <Space>                  # Default <Space> · Set this to , to open settings with ,,');
  intro = `${tr('{0}\n# Search actions in Neovim with /. Remove the leading # to rebind, use :w to save, or comment again to reset.\n# Example  map canvas.draft <Leader>j    # Press the leader, then j to open a draft\n# Example  map canvas.left h <Left>      # Both keys move left\n# Example  map canvas.flash none         # Unbind\n# <C-x> Ctrl   <D-x> Command   <A-x> Option   <D-S-t> Command+Shift+T\n# <CR> Enter   <Esc> Escape   <Tab> Tab   <Space> Space   <lt> Less than   <Hash> Number sign\n# Case matters. Join consecutive keys. To swap bindings, edit both lines before saving.\n# Duplicate keys and prefix conflicts in a mode show line numbers and preserve the last working keymap. See appearance.conf for appearance.\n{1}', title, leaderDefault)}
  `;
});

// Default comments are actual editable declarations. The same registry drives
// dispatch, hints, documentation, and the search dialog.
export function mapTemplate(rows, missingOnly = null) {
  const lines = missingOnly ? [] : [intro];
  if (missingOnly?.has('mapleader')) lines.push('',leaderDefault);
  let section;
  for (const row of rows) {
    if (missingOnly && !missingOnly.has(row.id)) continue;
    if (section !== row.section) lines.push('', '# ── ' + (section = row.section));
    lines.push(('# map ' + row.id.padEnd(23) + ' ' + row.value).padEnd(46) + ` ${tr('# Default')} ` + row.value.padEnd(12) + ' · ' + row.label.replace(/[\r\n]/g, ' '));
  }
  if (!missingOnly) lines.push('', tr('# ── Input and external tools'), ...notes.map(s => '# ' + s));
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
      if (text[0] !== '#') errors.push(at(line) + tr('Use map action keys or mapleader key'));
      continue;
    }
    const id = m[2] || m[3];
    if (m[1]) {
      if (!positions.has(id)) positions.set(id, line.line);
      continue;
    }
    if (inputs.has(id)) { errors.push(at(line) + id + ` ${tr('Duplicate, already set on line')} ` + positions.get(id) + ` ${tr('in this file')}`); continue; }
    inputs.set(id, { ...line, value: m[4].replace(/\s+#(?:\s.*)?$/, '').trim() });
    positions.set(id, line.line);
  }
  return { inputs, positions, errors };
}

const at = line => (line?.line ? tr('{0} line {1}', keyFile, line.line) : keyFile) + ' · ';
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
    throw Error(tr('Esc is reserved for canceling this action'));
  if (row.scopes.some(m => countModes.has(m)) && (/^[1-9]$/.test(first) || first === '0' && row.scopes.includes('visual')))
    throw Error(tr('A leading digit is a count. Start with another key.'));
  if (row.scopes.some(m => terminal.has(m) || typing.has(m))) {
    const original = row.defaults.some(d => d.length === keys.length && d.every((k,i) => k === keys[i]));
    if (!original && !/^(C-|D-|A-|F\d+$|S-(?:Tab|Enter)|Escape$|Arrow|Page|Home$|End$)/.test(first))
      throw Error(tr('Use a chord or function key to keep text input available'));
    if (keys.length > 1 && keys.some(k => !/^(C-|A-|D-|F\d+$)/.test(k)))
      throw Error(tr('Use a chord or function key for each step in an input field'));
  }
  if (keys.some(k => /^(D-(?:q|h|m|w|tab)|C-D-[qf])$/i.test(k))) throw Error(tr('The system or window already uses this shortcut. Choose another.'));
  if (row.id === 'confirm.yes' && keys.some(k => k === 'Enter' || k === ' '))
    throw Error(tr('Choose a dedicated key to avoid accidental confirmation'));
}

export function compile(rows, parsed = parseMaps([])) {
  const { inputs, positions } = parsed;
  const errors = [...parsed.errors], byId = new Map(), modes = new Map(), defaults = new Map();
  let leader = ' ';
  const custom = inputs.get('mapleader');
  try {
    if (custom) {
      const seq = sequence(custom.value, null);
      if (seq.length !== 1 || seq[0] === 'Escape') throw Error(tr('Use a single key other than Esc for the leader'));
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
    if (id !== 'mapleader' && !byId.has(id) && !/^(?:plugin|agent)\.\S+$/.test(id) && !optionalBinding(id)) errors.push(at(line) + `${tr('Unknown action')} ` + id);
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
          const reason = other.keys.length === keys.length ? tr('Duplicate') : tr('Prefix conflict');
          conflicts.add(at(a.input || custom) + a.id + ` ${tr('with')} ` + b.label + tr('(') + b.id + tr(')') + reason +
            ' · ' + display(keys) + ' / ' + display(other.keys));
        } else branch.entry = entry;
      }
    }
  }
  const lookup = (mode, keys) => before(modes.get(mode), keys);
  const label = (id, all = false, empty = tr('Unbound')) => {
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
    ? [['a-z',tr('Named register')],['+',tr('System clipboard')]]
    : result.arg === 'mark' ? [['a-z',tr('Project mark')],['A-Z',tr('Cross-project mark')]]
    : result.arg === 'record' ? [['a-z',tr('Record macro')]] : [['a-z',tr('Run macro')],[display(result.keys),tr('Replay previous macro')]] };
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
