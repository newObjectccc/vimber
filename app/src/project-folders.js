import { tr } from './i18n.js';
import { esc } from './ansi.js';

// A path can follow :add or be typed directly as :~/... or :/....
export function pathArg(value) {
  const m = /^\s*add\s+(.*)$/.exec(value) || /^\s*([~/].*)$/.exec(value);
  return m ? { prefix: value.slice(0, value.length - m[1].length), path: m[1] } : null;
}

export function parentPath(path) {
  return path.replace(/[^/]*\/?$/, '') || (path.startsWith('/') ? '/' : '~/');
}

export function folderChoices(path, { items = [], create = false, error = '' }) {
  const cut = path.lastIndexOf('/') + 1;
  const partial = path === '~' ? '' : path.slice(cut);
  const head = cut ? path.slice(0, cut) : '~/';
  // The optional last row is an action. Tab never completes or submits it.
  const canCreate = create && !error && !!path.trim();
  const preselect = items.length ? !!partial : canCreate;
  return {
    head, partial, path: path.trim(), items, error, canCreate,
    sel: preselect && !error ? 0 : -1,
    get creating() { return this.canCreate && this.sel === items.length; },
    get target() { return items[this.sel] ?? this.path; },
  };
}

export function dirsHtml(d, accept = 'Enter') {
  const { head, partial, items, sel, creating, canCreate, target } = d;
  const needle = partial.toLowerCase();
  const from = Math.max(0, Math.min(sel - 6, items.length - 12));
  const rows = items.slice(from, from + 12).map((item, i) => {
    const name = item.slice(head.length, -1), at = needle ? name.toLowerCase().indexOf(needle) : -1;
    const label = at < 0 ? esc(name)
      : esc(name.slice(0, at)) + `<b>${esc(name.slice(at, at + needle.length))}</b>` + esc(name.slice(at + needle.length));
    return `<div class="dir${from + i === sel ? ' sel' : ''}" data-i="${from + i}">${label}/</div>`;
  }).join('');
  const more = items.length > 12 ? tr('({0}{1})', sel >= 0 && !creating ? sel + 1 + ' / ' : '', items.length) : '';
  const title = !rows && canCreate ? tr('New project folder') : tr('Folders in {0}{1}', esc(head), more);
  let html = `<h3>${title}</h3>` + rows;
  if (canCreate) {
    const path = /^(~\/|\/)/.test(d.path) ? d.path : '~/' + d.path;
    html += `<button type="button" tabindex="-1" class="dir-create${creating ? ' sel' : ''}" ${d.busy ? 'disabled' : ''}>
      <strong>＋ ${tr('Create and add')}</strong><bdi>${esc(path)}</bdi>${creating ? `<kbd>${esc(accept)}</kbd>` : ''}</button>`;
  } else if (!rows && !d.error) {
    html += `<div class="none">${partial ? tr('No matching folders') : tr('No subfolders')}</div>`;
  }
  if (d.busy) html += `<div class="keys" role="status">${tr('Adding project…')}</div>`;
  else if (d.error) html += `<div class="dir-error" role="alert">${esc(d.error)}</div>`;
  else if (target && !creating) html += `<div class="keys"><em>${tr('{0} to add {1}', esc(accept), esc(target.replace(/(.)\/$/, '$1')))}</em></div>`;
  return html;
}
