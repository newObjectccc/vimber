import { tr, localize, language } from '../i18n.js';
import { esc } from '../ansi.js';
import { appearanceFile, defaultValue, effectiveValue, settings } from '../config.js';
import { motionStyle, motionStyles } from '../motion-style.js';
import { icon } from '../plugins/ui.js';
import { keyFile } from './map.js';
import { displayStroke } from './notation.js';
import { bindingText, keymap, shortcut } from './runtime.js';
import './panel.css';

export let files;
localize(() => {
  files = [
    { file:appearanceFile, id:'config.appearance', name:tr('Appearance') },
    { file:keyFile, id:'config.keys', name:tr('Shortcuts') },
    { file:'config', id:'config.legacy', name:tr('Legacy config') },
  ];
});

export function fileTabs(view) {
  return files.map(({file,id,name}) =>
    `<button class="tab config-tab${view.file === file ? ' on' : ''}" data-file="${file}" aria-pressed="${view.file === file}" title="${name} · ${file}"><kbd>${esc(shortcut(id,false,''))}</kbd> ${file}<span> · ${name}</span></button>`).join('') +
    `<span class="spacer"></span><button class="tab config-tab" data-settings>${tr('{0} Find', esc(shortcut('app.settings',false,'')))}</button><button class="tab config-tab" data-back>${tr('{0} Canvas', esc(shortcut('app.back',false,'')))}</button>`;
}

export function appearanceList({ positions, sources, values, overrides, theme }) {
  return settings.map(field => {
    const { id, label, section, value, aliases, detail } = field;
    const site = sources[id];
    const current = effectiveValue(field,values), factory = defaultValue(field);
    const palette = theme && theme.id !== 'config' && (id in theme.values ||
      (site && (section === tr('Colors') || section === tr('Terminal palette'))));
    const source = id in overrides ? tr('Temporary') : palette ? `${tr('Theme ·')} ` + theme.name : site ? site.file + ' · ' + site.line :
      id === 'background_opacity' && id in values ? tr('Saved preset') :
      id === 'cursor_text_color' && values.background ? tr('Match background') : tr('Built-in');
    const note = palette && !(id in overrides) ? detail + tr('. Use :colo config after editing the file to apply your colors.') : detail;
    return { id, label, section, current, factory, detail:note, source, changed:source !== tr('Built-in'),
      terms:[...aliases, value, detail, id === 'background_opacity' ? tr('opacity transparency transparent') :
        id === 'sidebar_width' ? tr('project sidebar menu width') :
        id === 'gpu_acceleration' ? tr('graphics card hardware renderer performance WebGL') : ''],
      file:appearanceFile, line:positions.get(id), code:id + ' ' + (values[id] ?? value) };
  });
}

// Layout preferences are edited in their respective pickers, never in the
// user's open Neovim buffers.
export function schemeList({ schemes, motionId }) {
  const { current, defaults, name } = schemes;
  const format = v => typeof v === 'boolean' ? v ? tr('On') : tr('Close') : name(v);
  const themes = [
    ['fixed',tr('Fixed theme'),tr('Used when system matching is off. Use :colo config to apply colors from the file.')],
    ['system',tr('Follow system'),tr('Switch light and dark themes with system appearance.')],
    ['light',tr('Light theme'),tr('Enable Follow system and choose a light scheme.')],
    ['dark',tr('Dark theme'),tr('Enable Follow system and choose a dark scheme.')],
    ['nvim',tr('Match Neovim theme'),tr('Only affects newly opened editors. Install the same scheme locally first.')],
  ].map(([key,label,detail]) => ({
    id:key === 'fixed' ? 'colorscheme' : 'appearance.' + key, label, detail, section:tr('Theme'),
    source:tr('Theme picker'), current:format(current[key]), factory:format(defaults[key]),
    changed:current[key] !== defaults[key], file:'state.json', code:':colorscheme',
    terms:[tr('Theme'), String(current[key]), String(defaults[key])], picker:'theme',
  }));
  const style = motionStyle(motionId);
  return [{
    id:'language', label:tr('Language'), section:tr('Appearance'), source:tr('Settings'),
    current:language === 'zh-CN' ? '简体中文' : 'English', factory:'English', changed:language !== 'en',
    file:'state.json', code:':language en / :language zh-CN', picker:'language',
    detail:tr('Choose the language for Vimber and its official plugins. Pocket has its own setting.'),
    terms:['English','中文','简体中文','语言','en','zh-CN'],
  }, ...themes, {
    id:'canvas.motion', label:tr('Canvas motion'), section:tr('Appearance'), source:tr('Motion picker'), file:'state.json',
    current:style.name, factory:motionStyle().name, changed:style !== motionStyle(),
    code:':motion', picker:'motion', detail:tr('Preview movement and focus highlights. Apply to remember your choice. Static indicators remain when transitions are off.'),
    terms:[tr('Animation'),tr('Move'),tr('Highlight'),tr('Halo'),...motionStyles.flatMap(s => [s.name,s.id])],
  }];
}

function keyList({ bindings }) {
  const position = id => bindings.positions.get(id);
  const entries = keymap.rows.map(row => {
    const { id, label, section, current, value } = row;
    const keys = bindingText(row), factory = bindingText(row,true);
    const changed = !!row.input || keys !== factory;
    return { id, label, section, current:keys, factory, changed,
      source:row.input ? tr('Custom') : changed ? tr('Uses leader') : tr('Built-in'),
      keys:[...keys.split(' / '), ...factory.split(' / '), ...current.split(' '), ...value.split(' ')],
      terms:[current,value,...row.scopes], file:keyFile, line:position(id),
      code:'map ' + id + ' ' + current, detail:tr('Remove the leading # and edit the shortcut. Save with :w. Separate bindings with spaces, or use none to unbind.') };
  });
  const leader = keymap.inputs.get('mapleader');
  entries.unshift({ id:'mapleader', label:tr('Leader key'), section:tr('Leader menu'), current:displayStroke(keymap.leader),
    factory:'Space', changed:!!leader, source:leader ? tr('Custom') : tr('Built-in'), terms:['leader','<Space>'],
    file:keyFile, line:position('mapleader'), code:'mapleader ' + (leader?.value || '<Space>'),
    detail:tr('Changing this updates every shortcut that uses <Leader>.') });
  return entries;
}

const normalize = s => s.toLowerCase().replace(/command\+?|cmd\+?/g,'⌘').replace(/ctrl\+?/g,'⌃').replace(/\s/g,'');
let choices;
localize(() => {
  choices = [['all',tr('All')], [keyFile,tr('Shortcuts')], [appearanceFile,tr('Appearance')], ['changed',tr('Modified')]];
});
const col = value => /^#[a-f0-9]{6}$/.test(value) ? `<i style="background:${value}"></i>${value}` : esc(value);

// This view only reads current values. Neovim owns all edits and unsaved
// buffers, so a search result can never overwrite an edit on disk.
export function createSettings(host) {
  const dialog = document.createElement('dialog');
  dialog.id = 'vc-settings';
  dialog.innerHTML = `<header><strong></strong><input type="search" autocomplete="off" spellcheck="false"
    role="combobox" aria-expanded="true" aria-controls="setting-list">
    <label class="settings-language"><span></span><select data-language dir="ltr">
      <option lang="en" value="en">English</option><option lang="zh-CN" value="zh-CN">简体中文</option>
    </select></label>
    <button data-motion aria-haspopup="dialog" aria-controls="motion-picker"></button>
    <button data-close>×</button></header>
    <nav></nav><button class="settings-error" role="alert" hidden></button>
    <div class="settings-columns"></div>
    <div id="setting-list" role="listbox"></div>
    <footer><div class="settings-detail"></div><div class="settings-command"><code></code><button data-open></button></div></footer>`;
  document.body.append(dialog);
  const button = document.createElement('button');
  button.id = 'settings-open';
  button.setAttribute('aria-haspopup','dialog');
  button.tabIndex = -1;
  $('fps').before(button);
  function $(id) { return document.getElementById(id); }
  const find = selector => dialog.querySelector(selector);
  const code = find('footer code');
  const input = find('input'), list = find('#setting-list'), warning = find('.settings-error');
  const picker = find('[data-language]');
  picker.onchange = () => host.chooseLanguage(picker.value);
  localize(() => {
    picker.value = language;
    find('.settings-language span').textContent = tr('Language');
    dialog.setAttribute('aria-label',tr('Settings and shortcuts'));
    find('header strong').textContent = tr('Settings and shortcuts');
    input.setAttribute('aria-label',tr('Find settings'));
    input.placeholder = tr('Search names, keys or files');
    find('[data-motion]').innerHTML = tr('{0} Canvas motion', icon('spark',15));
    find('[data-close]').setAttribute('aria-label',tr('Close'));
    find('[data-close]').title = tr('Close');
    list.setAttribute('aria-label',tr('Matching settings'));
    find('.settings-columns').innerHTML = [tr('Action / setting'),tr('Current value'),tr('Default value')]
      .map(label => '<span>' + esc(label) + '</span>').join('');
  });
  let entries, filtered, index, group, previous;
  function select(next, scroll = true) {
    list.children[index]?.setAttribute('aria-selected','false');
    index = Math.max(0,Math.min(filtered.length - 1,next));
    const item = filtered[index], el = list.children[index];
    find('[data-open]').disabled = !item;
    find('[data-open]').textContent = (shortcut('settings.open',false,'') + (item?.picker === 'language' ? ' ' + tr('Choose language') : item?.picker === 'motion' ? ` ${tr('Preview motion')}` : item?.picker ? ` ${tr('Choose theme')}` : ` ${tr('Edit')}`)).trim();
    if (!item) {
      find('.settings-detail').textContent = `${tr('Try “opacity”, cc or canvas.draft. Press')} ` + shortcut('settings.next') + ` ${tr('to switch categories.')}`;
      code.textContent = '';
      input.removeAttribute('aria-activedescendant');
      return;
    }
    el.setAttribute('aria-selected','true');
    input.setAttribute('aria-activedescendant', el.id);
    if (scroll) el.scrollIntoView({block:'nearest'});
    const file = item.file + (item.line ? ' · ' + item.line : '');
    const source = item.source === file ? tr('Saved') : item.source === tr('Built-in') ? tr('Built-in default') : item.source;
    find('.settings-detail').textContent = file + '　' + source + '　' + item.detail;
    code.textContent = item.code;
    code.title = item.code;
  }
  function paint(keepId) {
    const text = input.value.trim(), query = normalize(text);
    const q = text.split(/\s+/).map(normalize).filter(Boolean);
    const matches = entries.filter(r => q.every(term => r.search.includes(term)));
    if (query) {
      // Preserve case for Vim motions (J and j). Rank bindings above incidental
      // matches in descriptions, filenames and action ids.
      for (const r of matches) {
        r.rank = normalize(r.id) === query || normalize(r.label) === query ? 0 :
          r.keys?.includes(text) ? 1 : r.keys?.some(k => normalize(k) === query) ? 2 :
          normalize(r.id).startsWith(query) || r.label.includes(text) ? 3 : 4;
      }
      matches.sort((a,b) => a.rank - b.rank);
    }
    const groups = [matches, matches.filter(r => r.file === keyFile), matches.filter(r => r.file === appearanceFile || r.picker), matches.filter(r => r.changed)];
    find('nav').innerHTML = choices.map(([,label],i) => `<button data-group="${i}" aria-pressed="${group === i}">${label} <small>${groups[i].length}</small></button>`).join('') +
      `<span>${tr('{0} Switch', esc(shortcut('settings.next')))}</span>`;
    filtered = groups[group];
    list.innerHTML = filtered.map((r,i) =>
      `<div role="option" aria-selected="false" class="settings-row" id="setting-${i}" data-index="${i}">
        <div><b>${esc(r.label)}</b><small>${esc(r.section)} · ${esc(r.id)}</small></div>
        <code class="${r.changed ? 'changed' : ''}" title="${esc(r.current)}">${col(r.current)}</code>
        <code title="${esc(r.factory)}">${col(r.factory)}</code>
      </div>`).join('') || `<p>${tr('No matching settings')}</p>`;
    index = -1;
    select(keepId ? filtered.findIndex(r => r.id === keepId) : 0);
  }
  function refresh() {
    const data = host.read();
    const error = data.errors[0];
    button.textContent = error ? `${tr('Settings ·')} ` + data.errors.length + ` ${tr('issues')}` : tr('Settings');
    button.classList.toggle('problem', !!error);
    button.title = error || (shortcut('app.settings') + ` ${tr('Find settings and shortcuts')}`);
    if (!dialog.open) return;
    find('[data-motion]').title = `${tr('Current ·')} ` + motionStyle(data.motionId).name + ' · :motion';
    const id = filtered?.[index]?.id;
    warning.hidden = !error;
    warning.textContent = error || '';
    warning.title = data.errors.join('\n');
    entries = [...appearanceList(data), ...schemeList(data), ...keyList(data)].map(r => ({
      ...r, search:[r.id,r.label,r.section,r.current,r.factory,r.file,r.source,...r.terms].map(normalize).join(' '),
    }));
    paint(id);
  }
  function show(file = 'all', query = '') {
    if (dialog.open || !host.available()) return;
    host.prepare();
    previous = document.activeElement;
    input.value = query;
    group = Math.max(0,choices.findIndex(([key]) => key === file));
    dialog.showModal();
    refresh();
    input.focus();
    input.select();
  }
  function close(restore = true) {
    dialog.close();
    list.replaceChildren();
    filtered = entries = null;
    if (restore) { previous?.focus({preventScroll:true}); host.restore(); }
    previous = null;
  }
  function edit(item) {
    if (!item) return;
    if (item.picker === 'language') return picker.focus();
    close(false);
    if (item.picker === 'motion') return host.pickMotion();
    if (item.picker === 'theme') return host.pickTheme();
    host.edit(item.file,item.line,item);
  }
  function key(id) {
    if (id === 'settings.close') return close();
    if (id === 'settings.open') return edit(filtered[index]);
    if (id === 'settings.previous' || id === 'settings.next') {
      group = (group + choices.length + (id === 'settings.next' ? 1 : -1)) % choices.length;
      paint();
    } else {
      const step = id.includes('page') ? Math.max(1,Math.floor(list.clientHeight / (list.firstElementChild?.offsetHeight || 50)) - 1) : 1;
      select(index + (id.toLowerCase().endsWith('down') ? step : -step));
    }
    input.focus();
  }
  input.addEventListener('input',() => paint());
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('click',e => {
    if (e.target.closest('.settings-language')) return;
    const target = e.target.closest('[data-index],button');
    if (!target) {
      const rect = dialog.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) close();
      return;
    }
    if (target === warning) {
      const match = /^(keymaps\.conf|appearance\.conf|config)(?: 第 | line )(\d+)/.exec(warning.textContent);
      return edit({file:match?.[1] || 'config', line:Number(match?.[2]) || null});
    }
    if (target.hasAttribute('data-close')) return close();
    if (target.hasAttribute('data-motion')) return edit({picker:'motion'});
    if (target.hasAttribute('data-open')) return edit(filtered[index]);
    if (target.dataset.group) { group = +target.dataset.group; paint(); input.focus(); }
    if (target.dataset.index) { select(+target.dataset.index,false); input.focus(); if (e.detail > 1) edit(filtered[index]); }
  });
  button.onclick = () => show();
  return { dialog, show, key, refresh };
}
