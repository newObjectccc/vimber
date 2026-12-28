import { esc } from '../ansi.js';
import { appearanceFile, defaultValue, effectiveValue, settings } from '../config.js';
import { motionStyle, motionStyles } from '../motion-style.js';
import { icon } from '../plugins/ui.js';
import { keyFile } from './map.js';
import { displayStroke } from './notation.js';
import { bindingText, keymap, shortcut } from './runtime.js';
import './panel.css';

export const files = [
  { file:appearanceFile, id:'config.appearance', name:'外观' },
  { file:keyFile, id:'config.keys', name:'快捷键' },
  { file:'config', id:'config.legacy', name:'原配置' },
];

export function fileTabs(view) {
  return files.map(({file,id,name}) =>
    `<button class="tab config-tab${view.file === file ? ' on' : ''}" data-file="${file}" aria-pressed="${view.file === file}" title="${name} · ${file}"><kbd>${esc(shortcut(id,false,''))}</kbd> ${file}<span> · ${name}</span></button>`).join('') +
    `<span class="spacer"></span><button class="tab config-tab" data-settings>${esc(shortcut('app.settings',false,''))} 查找</button><button class="tab config-tab" data-back>${esc(shortcut('app.back',false,''))} 画布</button>`;
}

export function appearanceList({ positions, sources, values, overrides, theme }) {
  return settings.map(field => {
    const { id, label, section, value, aliases, detail } = field;
    const site = sources[id];
    const current = effectiveValue(field,values), factory = defaultValue(field);
    const palette = theme && theme.id !== 'config' && (id in theme.values ||
      (site && (section === '配色' || section === '终端调色板')));
    const source = id in overrides ? '临时设置' : palette ? '主题 · ' + theme.name : site ? site.file + ' · ' + site.line :
      id === 'background_opacity' && id in values ? '记住的预设' :
      id === 'cursor_text_color' && values.background ? '跟随底色' : '内置';
    const note = palette && !(id in overrides) ? detail + '。改完文件后用 :colo config 启用个人配色。' : detail;
    return { id, label, section, current, factory, detail:note, source, changed:source !== '内置',
      terms:[...aliases, value, detail, id === 'background_opacity' ? '透明度 opacity transparent' : ''],
      file:appearanceFile, line:positions.get(id), code:id + ' ' + (values[id] ?? value) };
  });
}

// Layout preferences are edited in their respective pickers, never in the
// user's open Neovim buffers.
export function schemeList({ schemes, motionId }) {
  const { current, defaults, name } = schemes;
  const format = v => typeof v === 'boolean' ? v ? '开启' : '关闭' : name(v);
  const themes = [
    ['fixed','固定主题','关闭跟随系统时使用。用 :colo config 启用配置文件的配色。'],
    ['system','跟随系统','随系统外观切换浅色和深色主题。'],
    ['light','浅色主题','勾选跟随系统，选择浅色方案。'],
    ['dark','深色主题','勾选跟随系统，选择深色方案。'],
    ['nvim','Neovim 跟随主题','只影响新打开的编辑器，需要本机已安装同款配色。'],
  ].map(([key,label,detail]) => ({
    id:key === 'fixed' ? 'colorscheme' : 'appearance.' + key, label, detail, section:'主题',
    source:'主题选择器', current:format(current[key]), factory:format(defaults[key]),
    changed:current[key] !== defaults[key], file:'state.json', code:':colorscheme',
    terms:['主题', String(current[key]), String(defaults[key])], picker:'theme',
  }));
  const style = motionStyle(motionId);
  return [...themes, {
    id:'canvas.motion', label:'画布动效', section:'外观', source:'动效选择器', file:'state.json',
    current:style.name, factory:motionStyle().name, changed:style !== motionStyle(),
    code:':motion', picker:'motion', detail:'预览移动与选框高亮，应用后记住方案。过渡动画关闭时保留静态提示。',
    terms:['动画','移动','高亮','光晕',...motionStyles.flatMap(s => [s.name,s.id])],
  }];
}

function keyList({ bindings }) {
  const position = id => bindings.positions.get(id);
  const entries = keymap.rows.map(row => {
    const { id, label, section, current, value } = row;
    const keys = bindingText(row), factory = bindingText(row,true);
    const changed = !!row.input || keys !== factory;
    return { id, label, section, current:keys, factory, changed,
      source:row.input ? '自定义' : changed ? '跟随前缀' : '内置',
      keys:[...keys.split(' / '), ...factory.split(' / '), ...current.split(' '), ...value.split(' ')],
      terms:[current,value,...row.scopes], file:keyFile, line:position(id),
      code:'map ' + id + ' ' + current, detail:'去掉行首的 # 后改键，:w 保存。多个绑定用空格分隔，none 取消绑定。' };
  });
  const leader = keymap.inputs.get('mapleader');
  entries.unshift({ id:'mapleader', label:'菜单前缀', section:'前缀菜单', current:displayStroke(keymap.leader),
    factory:'Space', changed:!!leader, source:leader ? '自定义' : '内置', terms:['leader','<Space>'],
    file:keyFile, line:position('mapleader'), code:'mapleader ' + (leader?.value || '<Space>'),
    detail:'修改后，所有含 <Leader> 的按键一起变更。' });
  return entries;
}

const normalize = s => s.toLowerCase().replace(/command\+?|cmd\+?/g,'⌘').replace(/ctrl\+?/g,'⌃').replace(/\s/g,'');
const choices = [['all','全部'], [keyFile,'快捷键'], [appearanceFile,'外观'], ['changed','已修改']];
const col = value => /^#[a-f0-9]{6}$/.test(value) ? `<i style="background:${value}"></i>${value}` : esc(value);

// This view only reads current values. Neovim owns all edits and unsaved
// buffers, so a search result can never overwrite an edit on disk.
export function createSettings(host) {
  const dialog = document.createElement('dialog');
  dialog.id = 'vc-settings';
  dialog.setAttribute('aria-label','设置与快捷键');
  dialog.innerHTML = `<header><strong>设置与快捷键</strong><input type="search" autocomplete="off" spellcheck="false"
    aria-label="查找设置" role="combobox" aria-expanded="true" aria-controls="setting-list"
    placeholder="按名称、按键或文件查找"><button data-motion aria-haspopup="dialog" aria-controls="motion-picker">${icon('spark',15)} 画布动效</button>
    <button data-close title="关闭" aria-label="关闭">×</button></header>
    <nav></nav><button class="settings-error" role="alert" hidden></button>
    <div class="settings-columns"><span>操作 / 设置</span><span>当前值</span><span>默认值</span></div>
    <div id="setting-list" role="listbox" aria-label="匹配设置"></div>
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
  let entries, filtered, index, group, previous;
  function select(next, scroll = true) {
    list.children[index]?.setAttribute('aria-selected','false');
    index = Math.max(0,Math.min(filtered.length - 1,next));
    const item = filtered[index], el = list.children[index];
    find('[data-open]').disabled = !item;
    find('[data-open]').textContent = (shortcut('settings.open',false,'') + (item?.picker === 'motion' ? ' 预览动效' : item?.picker ? ' 选择主题' : ' 编辑')).trim();
    if (!item) {
      find('.settings-detail').textContent = '试试「透明度」、cc 或 canvas.draft，按 ' + shortcut('settings.next') + ' 切换分类。';
      code.textContent = '';
      input.removeAttribute('aria-activedescendant');
      return;
    }
    el.setAttribute('aria-selected','true');
    input.setAttribute('aria-activedescendant', el.id);
    if (scroll) el.scrollIntoView({block:'nearest'});
    const file = item.file + (item.line ? ' · ' + item.line : '');
    const source = item.source === file ? '已保存' : item.source === '内置' ? '内置默认' : item.source;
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
      `<span>${esc(shortcut('settings.next'))} 切换</span>`;
    filtered = groups[group];
    list.innerHTML = filtered.map((r,i) =>
      `<div role="option" aria-selected="false" class="settings-row" id="setting-${i}" data-index="${i}">
        <div><b>${esc(r.label)}</b><small>${esc(r.section)} · ${esc(r.id)}</small></div>
        <code class="${r.changed ? 'changed' : ''}" title="${esc(r.current)}">${col(r.current)}</code>
        <code title="${esc(r.factory)}">${col(r.factory)}</code>
      </div>`).join('') || '<p>没有匹配的设置</p>';
    index = -1;
    select(keepId ? filtered.findIndex(r => r.id === keepId) : 0);
  }
  function refresh() {
    const data = host.read();
    const error = data.errors[0];
    button.textContent = error ? '设置 · ' + data.errors.length + ' 处问题' : '设置';
    button.classList.toggle('problem', !!error);
    button.title = error || (shortcut('app.settings') + ' 查找设置与快捷键');
    if (!dialog.open) return;
    find('[data-motion]').title = '当前 · ' + motionStyle(data.motionId).name + ' · :motion';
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
    const target = e.target.closest('[data-index],button');
    if (!target) {
      const rect = dialog.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) close();
      return;
    }
    if (target === warning) {
      const match = /^(keymaps\.conf|appearance\.conf|config) 第 (\d+) 行/.exec(warning.textContent);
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
