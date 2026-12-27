import { esc } from '../../ansi.js';
import { icon } from '../ui.js';
import { branchLabel, fileState, rows, SCOPES, stateName, undoStage, visibleName } from './model.js';

const kbd = k => k ? `<kbd>${k}</kbd>` : '';
export const button = (op, text, key, glyph = '', cls = '', title = '') =>
  `<button type="button" data-cd="${op}" class="cd-button ${cls}" title="${esc(title || text)}${key ? ' · '+key : ''}" aria-label="${esc(title || text)}">${glyph ? icon(glyph,15) : ''}${text ? `<span>${esc(text)}</span>` : ''}${kbd(key)}</button>`;
export const blank = (title, detail = '', glyph = 'diff') =>
  `<div class="cd-blank" role="status">${icon(glyph,29)}<strong>${esc(title)}</strong>${detail ? `<p>${esc(detail)}</p>` : ''}</div>`;
const badge = (f, priv) => f.related ? '<span class="cd-tag" title="该会话有对应的编辑记录。同一个文件也可能有其他改动">本会话</span>'
  : priv ? '<span class="cd-tag" title="此会话使用独立工作树">独立树</span>' : '';

export function shell(title, agent, spec) {
  return `<header class="cd-top">
    <h1>${icon('diff',21)}<span>${esc(spec.view.title)}</span></h1>
    <button type="button" class="cd-source" data-cd="choose" title="切换会话 · b">
      ${agent ? `<small>${esc(agent)}</small>` : ''}<b>${esc(title || '选择会话')}</b>${icon('down',13)}${kbd('b')}
    </button>
    <div class="cd-actions"></div>
    ${button('close','','','x','cd-icon','回到画布 · Esc')}
  </header>
  <div class="cd-belt"></div>
  <div class="cd-location" hidden></div>
  <div class="cd-content">
    <aside class="cd-rail">
      <div class="cd-list-title"><strong>改动文件</strong><span class="cd-files-count"></span>${button('find','筛选','/','search')}</div>
      <div class="cd-query" hidden><input type="search" placeholder="筛选文件名或路径" aria-label="筛选文件"></div>
      <div class="cd-files" tabindex="-1" role="listbox" aria-label="改动文件"></div>
      <div class="cd-info"></div>
    </aside>
    <section class="cd-detail">
      <div class="cd-tools"></div>
      <div class="cd-code" tabindex="-1" role="region" aria-label="代码差异"></div>
      <div class="cd-foot"></div>
    </section>
  </div>`;
}

export function bar(s, sets, scope, tilde) {
  const labels = Object.keys(SCOPES).map((key,i) => {
    const compare = key === 'compare';
    const disabled = !compare && (!s.root || key === 'session' && s.location?.current === false);
    const title = compare ? (s.branch === 'main' ? '选择分支与 main 对比' : '只看从共同祖先到当前提交的差异') :
      disabled ? (s.root ? '回到原会话查看编辑记录' : '该分支还没有工作树') : SCOPES[key];
    const show = !disabled && compare === !!s.comparison;
    return `<button type="button" data-cd="scope" data-scope="${key}" aria-pressed="${key === scope}" title="${title}" ${disabled?'disabled':''}>
      ${kbd(i+1)}${SCOPES[key]}${show ? '<small>'+sets[key].length+'</small>' : ''}</button>`;
  }).join('');
  const branch = branchLabel(s.branch,s.head);
  const detail = [s.root ? visibleName(tilde(s.root)) : '未检出', branch, s.head.slice(0,8), s.upstream].filter(Boolean).join(' · ');
  return `<nav class="cd-tabs" aria-label="差异范围">${labels}</nav>
    <div class="cd-locations">
      ${button('trees','工作树'+(s.location?' '+s.location.trees:''),'w','layers','','浏览工作树')}
      <button type="button" class="cd-button cd-branch" data-cd="branches" aria-label="管理分支 · ${esc(branch)}" title="${esc(detail)} · 管理分支 B">
        ${icon('branch',15)}<span>${esc(branch)}</span>
        ${s.comparison ? '' : s.upstream ? `<small title="与本地上游记录比较 · ${esc(s.upstream)}">↑${s.ahead}　↓${s.behind}</small>` : '<small>无上游</small>'}
        ${icon('down',12)}${kbd('B')}
      </button>
      ${button('reload','','r','sync','cd-icon','刷新本地改动')}
    </div>`;
}

export function locationNote(s,tilde) {
  const name = branchLabel(s.branch,s.head);
  const path = s.root ? visibleName(tilde(s.root)) : '未检出';
  const text = s.comparison ? `main … ${name} · 仅已提交 · ${path}` : `${name} · ${path}`;
  const count = s.comparison?.count;
  return `${icon('eye',15)}<strong>只读</strong><span class="vc-trunc" title="${esc(text)}">${esc(text)}</span>`+
    (s.root ? button('copy-root','','','copy','cd-icon','复制工作树完整路径') : '')+
    '<span class="vc-spacer"></span>'+
    (count ? button('history',count+' 个提交','L','commit') :
      !s.comparison && s.location?.ahead ? button('compare','对比 main · '+s.location.ahead+' 个提交','4','diff') : '')+
    (s.comparison && s.root ? button('work','工作区','1','folder') : '')+
    (!s.root ? button('branches','管理此分支','B','branch') : '');
}

export function fileRow(f, scope, priv, index, on) {
  const state = fileState(f,scope);
  const full = visibleName(f.path);
  const cut = full.lastIndexOf('/')+1;
  const stage = f.conflict ? '存在冲突' : f.index ? (f.work ? '部分暂存' : '已暂存') : '';
  const detail = f.old ? visibleName(f.old)+' → '+full : full;
  return `<button type="button" role="option" id="cd-file-${index}" tabindex="-1" data-cd="file" data-idx="${index}"
      aria-selected="${on}" class="cd-file" title="${esc([detail,stateName[state],stage].filter(Boolean).join(' · '))}">
      <b data-state="${esc(state)}">${esc(state)}</b>
      <span class="cd-file-text"><span>${esc(full.slice(cut))}</span>
      <small>${esc(f.old ? '← '+visibleName(f.old) : cut ? full.slice(0,cut-1) : '根目录')}</small></span>
      ${badge(f,priv)}${stage ? `<span class="cd-index" title="${stage}" aria-label="${stage}">${f.conflict ? '!' : f.work ? '◐' : '✓'}</span>` : ''}
    </button>`;
}

const delta = data => data?.hunks.length ? `<div class="cd-delta"><span>+${data.plus}</span><span>−${data.minus}</span></div>` : '';

export function tools(f, patch, data, split, full) {
  const p = visibleName(f.path), slash = p.lastIndexOf('/')+1;
  return `<div class="cd-filename" title="${esc(p)}"><span>${esc(p.slice(0,slash))}</span><b>${esc(p.slice(slash))}</b></div>
    ${data?.layers ? '<small class="cd-partial">◐ 部分暂存</small>' : delta(data)}
    ${patch && data?.hunks.length ? button('view',split?'并排':'统一','v',split?'split':'unified','', '切换并排与统一视图') : ''}
    ${button('full','','f',full?'contract':'expand','cd-icon', full?'显示文件栏':'专注代码')}`;
}

export function footer(f, scope, patch, data, status) {
  const undo = undoStage(f,scope);
  const name = undo ? '取消暂存' : '暂存';
  const before = {
    new:'新文件', staged:'HEAD → 暂存区', work:'暂存区 → 工作树',
    partial:'暂存区 → 工作树', range:status.base.slice(0,8)+' → 工作树',
    compare:status.base.slice(0,8)+' → '+(status.head || '').slice(0,8),
  };
  const allowed = !status.readOnly && ['work','staged'].includes(scope) && !status.busy && !f.submodule && (undo || patch.kind !== 'protected');
  return `<span class="cd-compare">${esc(before[patch.kind] || '')}</span>
    ${data.hunks.length ? `<div class="cd-steps">${button('prev','','','chevron','cd-icon','上一改块 · [c')}<span aria-live="polite" class="cd-progress"></span>${button('next','','','chevron','cd-icon','下一改块 · ]c')}</div>` : ''}
    <span class="vc-spacer"></span>
    ${allowed && patch.hunks && !data.tooLong ? button('hunk',undo?'撤出改块':'暂存改块','S') : ''}
    ${allowed && !data.tooLong ? button('stage',name+'文件','s','', 'cd-subtle') : ''}
    ${scope === 'session' && (f.index || f.work) ? button('work','查看工作区','1') : ''}`;
}

export function stagedList(rows, priv) {
  return `<div class="cd-staged" tabindex="0" aria-label="全部待提交文件">${rows.map(f =>
    `<div><b data-state="${esc(f.index)}">${esc(f.index)}</b>
      <span>${esc(f.old ? visibleName(f.old)+' → ' : '')}${esc(visibleName(f.path))}</span>
      ${f.work ? '<small>部分暂存</small>' : ''}${badge(f,priv)}</div>`).join('')}</div>`;
}

// Preserve the exact source text. Style common code tokens and the changed
// span separately so neither a filename nor source can inject markup.
const tokens = /(?:\/\/.*|# .*$)|(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\b(?:export|import|from|as|class|type|interface|enum|def|fn|impl|pub|struct|let|var|const|function|async|await|return|try|catch|throws?|if|else|while|for|of|in|match|case|break|switch|new|self|true|false|null|None|undefined|use|mut|void|func|package|go|defer)\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*(?=\()/g;
function source(s) {
  if (s.length > 1200) return esc(s);
  let html='', last=0;
  for (const m of s.matchAll(tokens)) {
    const t = m[0], style = /^[/#]/.test(t) ? 'comment' : /^["']/.test(t) ? 'str' :
      /^\d/.test(t) ? 'num' : s[m.index+t.length] === '(' ? 'func' : 'kw';
    html += esc(s.slice(last,m.index)) + `<span class="cd-${style}">${esc(t)}</span>`;
    last=m.index+t.length;
  }
  return html + esc(s.slice(last));
}

function cell(line, side) {
  if (!line) return '<div class="cd-cell cd-void"></div>';
  const cls = line.sign === '+' ? 'add' : line.sign === '-' ? 'del' : 'ctx';
  const text = line.parts ? source(line.parts[0])+'<em>'+source(line.parts[1])+'</em>'+source(line.parts[2]) : source(line.text);
  return `<div class="cd-cell cd-${cls}">${side !== 1 ? `<i>${line.old}</i>` : ''}${side !== 0 ? `<i>${line.next}</i>` : ''}
    <i class="cd-sign">${line.sign}</i><code>${text || ' '}${line.noEol ? '<small title="文件末尾无换行">↵̸</small>' : ''}</code></div>`;
}

export function code(patch, data, split, f, offset = 0) {
  if (data.layers) {
    const [work,staged] = data.layers;
    const head = (name,label,d) => `<div class="cd-layer"><b>${name}</b>${label}${delta(d)}</div>`;
    return head('未暂存','暂存区 → 工作树',work) + code(patch,work,split,f) +
      head('已暂存','HEAD → 暂存区',staged) + code(patch.cached,staged,split,f,work.hunks.length);
  }
  if (patch.kind === 'submodule') return blank('子模块发生变化','请进入子模块查看内部改动。','folder');
  if (patch.kind === 'protected') return blank('已隐藏敏感或特殊路径的内容','请在本地编辑器中核对文件。','shield');
  if (data.binary) return blank('二进制文件','Git 没有提供文本差异。','doc');
  if (f.conflict) return blank('这个文件存在合并冲突','请在编辑器中处理冲突后刷新。','alert');
  if (data.tooLong) return blank('文件超过 6,000 行','请在编辑器中核对完整改动。','doc');
  if (!data.hunks.length) return blank(data.meta.length ? '仅文件信息变化' : '没有文本差异',
    data.meta.join(' · ') || (f.old ? visibleName(f.old)+' → '+visibleName(f.path) : '文件内容为空或已与对比版本一致。'),'doc');
  const head = split ? `<div class="cd-columns"><span>改动前</span><span>改动后</span></div>` : '';
  return head + data.hunks.map((h,i) => `<section class="cd-section" data-hunk="${i+offset}">
    <div class="cd-hunk"><span>${esc(h.header)}</span><small>${i+1} / ${data.hunks.length}</small></div>
    ${rows(h.lines,split).map(cells => `<div class="cd-line">${cells.map((l,j)=>cell(l,split ? j : -1)).join('')}</div>`).join('')}
    </section>`).join('');
}
