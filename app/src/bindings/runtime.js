import { tr, language } from '../i18n.js';
import { catalog } from './catalog.js';
import { compile, defaultMap, isMap, keyFile, mapTemplate, parseMaps, resolve, suggestions } from './map.js';
import { display, displayStroke, eventStroke } from './notation.js';
import { commandAlias, keyLabel, linuxDesktop } from '../platform.js';

// Live ES binding shared by host-owned labels. Replacing the whole map keeps
// help, prefix suggestions and event dispatch on the same successful revision.
export let keymap = defaultMap();
export const shortcut = (id, all = false, empty = tr('Unbound')) => keyLabel(keymap.label(id,all,empty));
export function keyHint(id, fallback, all = false) {
  const row = keymap.byId.get(id);
  return row && (row.input || keymap.inputs.has('mapleader') && row.value.includes('<Leader>')) ? shortcut(id,all) : keyLabel(fallback);
}
export const originalLabel = (scope, label) => {
  const row = keymap.original(scope,label);
  return row ? keyHint(row.id, label) : keyLabel(label);
};

export function createBindings() {
  let last, parsed = parseMaps([]), lastGood = parsed;
  let registry = [], errors = [], pending = null;
  function update(lines,agents,plugins) {
    const keys = lines.filter(isMap);
    const raw = JSON.stringify([language, keys, agents.map(a => [a.id,a.key]),plugins.map(p => [p.id,p.keys.open,p.view.kind,p.view.title])]);
    if (raw === last) return false;
    last = raw;
    registry = catalog(agents,plugins);
    parsed = parseMaps(keys);
    const next = compile(registry,parsed);
    errors = next.errors;
    if (!errors.length) { keymap = next; lastGood = parsed; }
    else {
      // Keep still-installed plugin and agent names current even after a typo.
      const previous = compile(registry,lastGood);
      if (!previous.errors.length) keymap = previous;
    }
    pending = null;
    return true;
  }
  function supplement() {
    if (!parsed.positions.size) return mapTemplate(registry);
    const missing = new Set(registry.map(d => d.id).filter(id => !parsed.positions.has(id)));
    if (!parsed.positions.has('mapleader')) missing.add('mapleader');
    return mapTemplate(registry, missing);
  }
  // Newly discovered actions may be absent in last version's template. The
  // native editor adds this relative line to the real file length on append.
  function editorTarget(id) {
    const extra = supplement();
    const row = parsed.positions.get(id);
    const extraRow = id && !row && extra ? parseMaps(extra.split('\n').map((text,i) =>
      ({ file:keyFile, text, line:i + 1 }))).positions.get(id) : undefined;
    return { row, extra, extraRow };
  }
  function accept(scope,e,recording = false) {
    if (pending?.scope !== scope) pending = null;
    let token = eventStroke(e);
    const navigation = ['canvas','side','read','visual','today','inbox','handoff','plugin'].includes(scope);
    if (!token && navigation && !e.isComposing && (e.keyCode === 229 || e.key === 'Process')) {
      if (/^Key[A-Z]$/.test(e.code)) token = e.shiftKey ? e.code.slice(3) : e.code.slice(3).toLowerCase();
      else if (e.code === 'Comma' && !e.shiftKey) token = ',';
      else if (e.code === 'Space') token = ' ';
    }
    if (!token) return null;
    const before = pending?.buffer || [];
    pending = null;
    if (before.length && token === 'Escape') return { cancel:true };
    const buffer = [...before,token];
    let result = resolve(keymap,scope,buffer,recording);
    // Explicit Ctrl+Alt maps win. Unhandled keys still reach the terminal
    // as their original DOM events, without injecting synthetic text.
    const alias = !result && commandAlias(e) && token.startsWith('C-A-')
      ? token.replace(/^C-A-/, 'D-') : null;
    if (alias) {
      result = resolve(keymap,scope,[...before,alias],recording);
      if (result) buffer[buffer.length - 1] = token = alias;
    }
    // Some Chinese layouts report a full-width comma or space even outside
    // text fields. An explicit binding for that character still wins.
    if (!result && navigation && (token === tr(', ') || token === '　')) {
      buffer[buffer.length - 1] = token === tr(', ') ? ',' : ' ';
      result = resolve(keymap,scope,buffer,recording);
    }
    if (result?.count && buffer.length > 3) buffer.pop();
    if (!result && before.length) {
      // A global chord can interrupt a partial motion. An unmatched ordinary
      // suffix must not turn into a different (possibly destructive) command.
      const solo = resolve(keymap,scope,[token]) || (alias && resolve(keymap,scope,[alias]));
      if (solo?.row?.id.startsWith('app.')) result = solo;
      else if (scope === 'agent' && before.length === 1 && before[0] === 'C-\\')
        return { replay:true, token, result:solo?.row ? solo : null };
      else return { cancel:true, invalid:buffer };
    }
    if (result?.wait) {
      pending = { scope, buffer };
      return { ...result, buffer, guide:suggestions(result,buffer) };
    }
    return result || { unbound:token };
  }
  return {
    update, accept, supplement, editorTarget, cancel:() => { pending = null; },
    get pending() { return pending; }, get errors() { return errors; },
    get positions() { return parsed.positions; }, get inputs() { return parsed.inputs; },
  };
}

// These are display groups, not keys like "hjkl" in the user's configuration.
// Preserve untouched guides (including external programs' native bindings).
export function guideLabels(scope, hints) {
  const labels = customizedLabels(scope, hints);
  return linuxDesktop ? labels.map(([key, title]) => [keyLabel(key), keyLabel(title)]) : labels;
}

function customizedLabels(scope, hints) {
  if (!keymap.inputs.size) return hints;
  const one = part => {
    if (part === 'Space' && ['canvas','side','today','inbox','handoff','plugin'].includes(scope))
      return displayStroke(keymap.leader);
    const normalized = part.replace(/^Ctrl\+([a-z])$/i,(_,letter) => '⌃' + letter.toLowerCase()).replace(/⌘([A-Z])$/,(_,letter) => '⌘' + letter.toLowerCase()).replace('↵','Enter');
    const action = keymap.original(scope,normalized);
    if (!action) return part;
    return action.input || keymap.inputs.has('mapleader') && action.value.includes('<Leader>') ? shortcut(action.id) : part;
  };
  return hints.map(([label,text]) => {
    const single = one(label);
    if (single !== label || keymap.original(scope,label)) return [single,text];
    if (['hjkl','HJKL','jk','hl'].includes(label)) {
      const group = [...label].map(one);
      return [group.join('') === label ? label : group.join(' '),text];
    }
    return [[...new Set(label.split(' ').map(one))].join(' '),text];
  });
}

export const bindingText = (row, factory = false) =>
  keyLabel((factory ? row.defaults : row.keys).map(display).join(' / ')) || tr('Unbound');
