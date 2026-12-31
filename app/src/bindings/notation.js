import { tr } from '../i18n.js';
import { linuxDesktop } from '../platform.js';
// A stroke is a printable character, a DOM key name or a canonical chord.
// Keep these independent of display glyphs, KeyboardEvent.code and user text.
const names = {
  space: ' ', cr: 'Enter', return: 'Enter', enter: 'Enter', esc: 'Escape', escape: 'Escape',
  tab: 'Tab', bs: 'Backspace', backspace: 'Backspace', del: 'Delete', delete: 'Delete',
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
  home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', insert: 'Insert',
  lt: '<', gt: '>', bar: '|', bslash: '\\', minus: '-', hash: '#', comma: ',',
};
const modifiers = {
  c:'C', ctrl:'C', control:'C', d:'D', cmd:'D', command:'D', meta:'D',
  a:'A', m:'A', alt:'A', option:'A', s:'S', shift:'S',
};
const short = { ' ':'Space', Enter:'CR', Escape:'Esc', Backspace:'BS', ArrowUp:'Up',
  ArrowDown:'Down', ArrowLeft:'Left', ArrowRight:'Right', '<':'lt', '>':'gt', '#':'Hash' };
const labels = { ' ':'Space', Escape:'Esc', ArrowUp:'↑', ArrowDown:'↓', ArrowLeft:'←', ArrowRight:'→' };
const glyph = { C:'⌃', D:'⌘', S:'⇧', A:'⌥' };
const physicalKeys = { Backslash:'\\', BracketLeft:'[', BracketRight:']', Semicolon:';', Comma:',',
  Period:'.', Slash:'/', Quote:"'", Backquote:'`', Minus:'-', Equal:'=', Space:' ' };
const shifted = '~!@#$%^&*()_+{}|:"<>?';
const unshifted = "`1234567890-=[]\\;',./";
const validChar = key => /^[^\s\p{C}\p{Z}]$/u.test(key);
export const isChord = key => /^[DCAS]-./.test(key);

function stroke(key, mods) {
  const chord = mods.has('D') || mods.has('A') || mods.has('C');
  if (chord) {
    if (/^[A-Z]$/.test(key)) key = key.toLowerCase();
  } else if (mods.has('S') && validChar(key)) {
    if (/^[a-z]$/i.test(key)) key = key.toUpperCase();
    else if (unshifted.includes(key)) key = shifted[unshifted.indexOf(key)];
    else throw Error(tr('Enter the character produced with Shift'));
    mods.delete('S');
  }
  const result = ['C','A','D','S'].filter(m => mods.has(m)).map(m => m + '-').join('') + key;
  return result === 'C-[' ? 'Escape' : result;
}

// Mac Option can generate a dead key or a composed character. Interpret
// modified strokes by physical key and leave ordinary text/layouts alone.
export function eventStroke(e) {
  if (e.isComposing || e.keyCode === 229) return null;
  let key = e.key;
  if (!key || ['Control','Alt','Meta','Shift','CapsLock','Fn','Process','Unidentified'].includes(key)) return null;
  const mods = new Set();
  if (e.ctrlKey) mods.add('C');
  if (e.altKey) mods.add('A');
  if (e.metaKey) mods.add('D');
  if (mods.size) {
    if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3).toLowerCase();
    else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
    else if (Object.hasOwn(physicalKeys, e.code)) key = physicalKeys[e.code];
  }
  if (key === 'Dead' || key === 'Unidentified') return null;
  if (e.shiftKey && (mods.size || !validChar(key))) mods.add('S');
  return stroke(key, mods);
}

export function sequence(text, leader = ' ') {
  const out = [];
  for (let i = 0; i < text.length;) {
    let key = String.fromCodePoint(text.codePointAt(i));
    if (key === '<') {
      const end = text.indexOf('>', i + 1);
      if (end < 0) throw Error(tr('Missing >. Use <lt> for a less-than sign.'));
      let raw = text.slice(i + 1, end);
      i = end + 1;
      if (raw.toLowerCase() === 'leader') {
        if (leader == null) throw Error(tr('The leader cannot refer to <Leader>'));
        out.push(leader);
        continue;
      }
      const mods = new Set();
      while (raw.length > 1 && raw.includes('-')) {
        const split = raw.indexOf('-'), m = raw.slice(0, split).toLowerCase();
        if (!Object.hasOwn(modifiers, m) || mods.has(modifiers[m])) throw Error(`${tr('Unknown modifier')} ` + m);
        mods.add(modifiers[m]);
        raw = raw.slice(split + 1);
      }
      const name = raw.toLowerCase().replace(/^arrow/, '');
      if (Object.hasOwn(names, name)) key = names[name];
      else if (/^f(?:[1-9]|1\d|2[0-4])$/.test(name)) key = name.toUpperCase();
      else if (validChar(raw)) key = raw;
      else throw Error(tr('Unknown key <') + raw + '>');
      if (mods.size && [...mods].some(m => m !== 'S') && shifted.includes(key)) {
        mods.add('S');
        key = unshifted[shifted.indexOf(key)];
      }
      out.push(stroke(key, mods));
    } else {
      if (!validChar(key)) throw Error(tr('Use <Space> for a space'));
      out.push(key);
      i += key.length;
    }
  }
  if (out.length < 1 || out.length > 8) throw Error(tr('Each shortcut requires 1–8 keystrokes'));
  return out;
}

export function parts(token) {
  const mods = [];
  while (isChord(token)) { mods.push(token[0]); token = token.slice(2); }
  return { mods, key: token };
}

export function notation(token) {
  const { mods, key } = parts(token);
  const body = short[key] || key;
  return mods.length || body.length > 1 && !validChar(body)
    ? '<' + [...mods, body].join('-') + '>' : body;
}

export function displayStroke(token) {
  const { mods, key } = parts(token);
  return mods.map(m => glyph[m]).join('') + (labels[key] || key);
}

export function display(keys) {
  return keys.map((token, i) => {
    const label = displayStroke(token);
    return (i && (label.length > 1 || displayStroke(keys[i-1]).length > 1) ? ' ' : '') + label;
  }).join('');
}

export function ariaKeys(keys) {
  if (!keys || keys.length !== 1) return null;
  const { mods, key } = parts(keys[0]);
  const mod = { C:'Control', D: linuxDesktop ? 'Control+Alt' : 'Meta', A:'Alt', S:'Shift' };
  const rows = mods.map(m => mod[m]);
  if (/^[A-Z]$/.test(key)) rows.push('Shift');
  return [...rows, key === ' ' ? 'Space' : key].join('+');
}

// An input adapter for the existing key handlers. No synthetic DOM events
// are sent to the terminal, the editor, or another window.
export function asKey(e, token) {
  const { key, mods } = parts(token);
  const code = /^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() :
    /^\d$/.test(key) ? 'Digit' + key : Object.keys(physicalKeys).find(code => physicalKeys[code] === key) || key;
  return { key, code, ctrlKey: mods.includes('C'), altKey: mods.includes('A'),
    metaKey: mods.includes('D'), shiftKey: mods.includes('S') || /^[A-Z]$/.test(key),
    target: e.target, repeat: e.repeat, preventDefault: () => e.preventDefault(),
    stopImmediatePropagation: () => e.stopImmediatePropagation(), stopPropagation: () => e.stopPropagation() };
}
