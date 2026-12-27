import { invoke } from '@tauri-apps/api/core';
import { esc } from './ansi.js';
import { keyHint, originalLabel, shortcut } from './bindings/runtime.js';
import { asItem } from './agent-status.js';
import { isNote, isCover, allCards } from './canvas.js';
import {
  targets,
  methodName,
  scopeName,
  titleOf,
  short,
  route,
  requiresHandover,
  excerpt,
  selectedTurns,
  dialogue,
  handover,
  locateTurn,
  forkLabel,
} from './fork-model.js';
import './fork.css';

const kb = key => `<kbd>${esc(key === '⌘↵' ? keyHint('fork.save',key) :
  key === '⇧⌘↵' ? keyHint('fork.send',key) : originalLabel('fork',String(key)))}</kbd>`;
const textField = (e) => e.target.closest?.('input,textarea');
const tabName = (t) => targets.find(([id]) => id === t)?.[1] || t;
const size = (n) => (n < 1024 ? n + ' B' : (n / 1024).toFixed(1) + ' KiB');
const encoder = new TextEncoder();
const bytes = (s) => encoder.encode(s).length;
const jumpScroll = (box, k) => {
  if (k === 'g' || k === 'Home') box.scrollTop = 0;
  else if (k === 'G' || k === 'End') box.scrollTop = box.scrollHeight;
  else {
    const direction = ['j', 'ArrowDown', 'PageDown', ' '].includes(k)
      ? 1
      : ['k', 'ArrowUp', 'PageUp'].includes(k)
        ? -1
        : 0;
    if (!direction) return false;
    box.scrollBy(0, direction * (['PageDown', 'PageUp', ' '].includes(k) ? box.clientHeight * 0.84 : 45));
  }
  return true;
};

export function createForks({ state, rt, reader, keyboard, agents, render, persist, go, tilde }) {
  const { dialogs } = keyboard,
    { modal } = dialogs;
  const notify = (msg) => {
    rt.msg = String(msg);
    render();
  };
  const find = (id) => allCards(state).find((c) => c.id === id);

  function family(card, parent) {
    if (!card) return notify('请先选中一张会话卡');
    const jump = (c) => {
      if (!c) return notify('原卡已移除 · :origin 可查看分叉快照');
      if (state.archive.includes(c)) keyboard.reopen(c.id);
      go(c);
      rt.pane = 'canvas';
      render();
    };
    if (parent) return card.fork ? jump(find(card.fork.parent)) : notify('当前卡片没有上游分叉');
    const children = allCards(state).filter((x) => x.fork?.parent === card.id);
    if (!children.length) return notify(`还没有子卡 · ${shortcut('menu.fork')} 从此处分叉`);
    if (children.length === 1) return jump(children[0]);
    dialogs.choose(
      '选择分叉 · ' + card.title,
      children.map((c) => ({
        name: tabName(c.agent) + ' · ' + c.title,
        text: forkLabel(c.fork) + (c.archivedAt ? ' · 已收起' : ''),
        c,
      })),
      (row) => jump(row.c),
      () => dialogs.close()
    );
  }

  function origin(card) {
    if (!card?.fork) return notify('当前会话没有分叉快照');
    const f = card.fork;
    dialogs.enter();
    modal.open(
      '分叉快照',
      `<section class="kb-paper fork-paper fork-archive" data-phase="origin" tabindex="-1" data-autofocus>
      <header><span class="kb-type">ORIGIN</span><strong>分叉快照 · ${esc(card.title)}</strong><button>返回 ${esc(shortcut('snapshot.exit'))}</button></header>
      <div class="fork-details"><b>${esc(find(f.parent)?.title || '原卡已移除')}</b>　${esc(forkLabel(f))} · ${esc(f.messages)} 条 · ${size(f.bytes)}
      <div>来源　${esc(f.parentSid || f.parent)}　截止　${esc(f.through)}</div>
      <div>目录　${esc(tilde(card.cwd || card.ws))}　${f.branch ? esc(f.branch + ' @ ' + f.base.slice(0, 9)) : '共享'}</div></div>
      <pre tabindex="0">正在读取本地快照…</pre>
      <footer>仅显示分叉时选中的文字，原卡后续消息不会改变这份快照。<i></i><button>定位原卡 ${esc(shortcut('snapshot.parent'))}</button></footer>
    </section>`,
      (e) => {
        if (['Escape', 'q'].includes(e.key)) dialogs.close();
        else if (e.key === '[') {
          pending = true;
          return true;
        } else if (e.key === 'f' && pending) up();
        else return !e.metaKey && jumpScroll(box, e.key);
        return true;
      }
    );
    let pending = false;
    const up = () => {
      dialogs.close();
      family(card, true);
    };
    const box = modal.host.querySelector('pre');
    modal.host.querySelector('header button').onclick = () => dialogs.close();
    modal.host.querySelector('footer button').onclick = up;
    invoke('fork_snapshot', { id: card.id })
      .then((text) => (box.textContent = text))
      .catch((err) => (box.textContent = String(err)));
  }

  async function open(card, names = [], point = null) {
    if (!card || isNote(card)) return notify('请先选择有对话记录的 Agent 卡片');
    if (isCover(state, card) && rt.pane !== 'side') return notify(`请先按 ${shortcut('canvas.read')} 展开分组，选中具体会话`);
    if (!card.sid && !card.fork) return notify('这张卡还没有会话记录，请先完成一轮对话');
    if (rt.recording) return notify(`请先按 ${shortcut('canvas.record')} 结束宏录制`);
    if (rt.starting.has(card.id)) return notify('会话启动中，请稍后再分叉');
    const item = asItem(card);
    const reading = reader.card === card && rt.mode === 'read';
    const from = rt.pane;
    const available = (id) => !!agents().find((a) => a.id === id)?.available;
    const wanted = names.length ? names : [card.agent];
    const unknown = wanted.find((x) => !targets.some(([id]) => id === x));
    if (unknown) return notify(`暂不支持 ${unknown} 分叉 · 可选 codex / pi / claude / droid / grok`);
    let busy = false,
      discarded = false;
    function cancel() {
      if (busy) return;
      modal.hide();
      rt.mode = reading ? 'read' : 'normal';
      rt.pane = from;
      rt.msg = '';
      render();
    }
    dialogs.enter();
    modal.open(
      '读取分叉历史',
      `<section class="kb-prompt fork-loading" data-phase="fork-loading"><h3>分叉会话</h3>
      <p role="status">正在核对 ${esc(tabName(card.agent))} 会话和已完成的回合…</p><button>取消 ${esc(shortcut('loading.cancel'))}</button></section>`,
      (e) => {
        if (e.key === 'Escape' || e.key === 'q') cancel();
        return true;
      }
    );
    const loading = modal.host.firstElementChild;
    loading.querySelector('button').onclick = cancel;
    let data;
    try {
      data = await invoke('fork_history', { item });
    } catch (err) {
      if (!loading.isConnected) return;
      loading.querySelector('p').textContent = String(err);
      loading.querySelector('button').textContent = '返回 ' + shortcut('loading.cancel');
      return;
    }
    if (!loading.isConnected) return;
    const { turns } = data;
    const end = locateTurn(turns, point);
    const opt = { end, scope: 'full', summary: '', picked: new Set(), native: true, draftOnly: false };
    const selected = new Set(wanted.filter(available));
    const missing = wanted.filter((id) => !available(id)).map(tabName);
    const summaries = new Map();
    let cursor = end,
      isolated = false,
      review = false,
      filter = '',
      failed = '';
    let visible = [];
    const focus = () => shell.focus({ preventScroll: true });
    const usable = (i) => turns[i] && (opt.scope === 'selected' ? i <= opt.end : turns[i].complete);
    const selectedList = () =>
      targets.filter(([agent]) => selected.has(agent)).map(([agent]) => ({ agent, method: route(agent, data, opt) }));
    const current = () => selectedTurns(turns, opt);
    function dismiss() {
      if (!discarded && (prompt.value.trim() || summaries.size)) {
        discarded = true;
        status.classList.add('problem');
        status.textContent = `后续指令或摘要尚未保存。再按 ${shortcut('fork.exit')} 丢弃编辑，或按 ${shortcut('fork.save')} 保存。`;
        return;
      }
      cancel();
    }
    const rowKey = (e) => {
      if (busy) return true;
      const k = e.key;
      if (discarded && k !== 'Escape' && k !== 'q') {
        discarded = false;
        paint();
      }
      if (review) {
        if (['v', 'Escape', 'q'].includes(k)) flipReview();
        else if (!e.metaKey && !e.ctrlKey) return jumpScroll(pre, k);
        else return false;
        return true;
      }
      if ((e.metaKey || e.ctrlKey) && k === 'Enter' && !e.repeat) {
        save(e.shiftKey);
        return true;
      }
      if (textField(e)) {
        if (k === 'Escape') {
          if (e.target === search) clearSearch();
          focus();
          return true;
        }
        if (e.target === search && ['Enter', 'ArrowDown', 'ArrowUp'].includes(k)) {
          if (k === 'Enter') {
            const i = visible.find(usable);
            if (i != null) {
              moveTo(i);
              clearSearch();
              focus();
            }
          } else move(k === 'ArrowUp' ? -1 : 1);
          return true;
        }
        return false;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return false;
      if (['Enter', ' '].includes(k) && e.target.closest?.('button')) return false;
      const target = targets.find((t) => t[2] === k);
      if (k === 'Escape' || k === 'q') {
        if (filter) clearSearch();
        else dismiss();
      } else if (k === 'j' || k === 'ArrowDown') move(1);
      else if (k === 'k' || k === 'ArrowUp') move(-1);
      else if (k === 'g' || k === 'Home') moveTo(visible.find(usable));
      else if (k === 'G' || k === 'End') moveTo(visible.findLast(usable));
      else if (k === ' ' || k === 'Enter') choose(cursor);
      else if (k === '/') search.focus();
      else if (k === 'i') prompt.focus();
      else if (k === 'r') recall.click();
      else if (k === 'v') flipReview();
      else if (k === 'w') workspace(!isolated);
      else if (k === 'n') native.click();
      else if (k === 't') fallback.click();
      else if (target) toggle(target[0]);
      else if (['1', '2', '3'].includes(k)) scope(Object.keys(scopeName)[Number(k) - 1]);
      else return false;
      return true;
    };
    modal.open(
      '分叉会话',
      `<section class="kb-paper fork-paper" data-phase="fork" tabindex="-1" data-autofocus>
      <header><span class="kb-type">FORK</span><strong>分叉会话</strong><span class="fork-from">${esc(tabName(card.agent))}　/　${esc(card.title)}</span><button id="fork-close">取消 Esc</button></header>
      <div class="fork-grid">
        <section class="fork-history"><div class="fork-heading"><b>分叉位置</b><span id="fork-position"></span></div>
          <input id="fork-filter" placeholder="/ 搜索对话或输入轮次" aria-label="搜索对话或输入轮次" autocomplete="off" spellcheck="false"/>
          <div class="fork-turns" role="group" aria-label="按时间排序的回合"></div>
          <div class="fork-help"></div>
        </section>
        <section class="fork-settings">
          <div class="fork-heading"><b>交给谁</b><span>可多选 · 每个 Agent 一张卡</span></div>
          <div class="fork-agents">${targets.map(([agent, title, key]) => `<button data-target="${agent}" ${available(agent) ? '' : 'disabled'}>${kb(key)}<b>${title}</b><small></small></button>`).join('')}</div>
          <div class="fork-heading"><b>带走的上下文</b><button id="fork-view">预览原文 ${kb('v')}</button></div>
          <div class="fork-group">${Object.entries(scopeName)
            .map(([key, title], i) => `<button data-scope="${key}">${kb(i + 1)}${title}</button>`)
            .join('')}</div>
          <div class="fork-capture"><div id="fork-count"></div><div class="fork-teaser"></div>
          <div class="fork-summary" hidden><label for="fork-summary">本地摘录，可编辑。只交接下方文字。</label><textarea id="fork-summary" rows="5" spellcheck="false"></textarea></div></div>
          <div class="fork-methods"><button id="fork-native">原生分叉 ${kb('n')}</button><button id="fork-draft">改成交接草稿 ${kb('t')}</button></div>
          <div class="fork-heading"><b>代码目录</b><span>${kb('w')} 切换</span></div>
          <div class="fork-group"><button data-tree="shared">共享当前目录</button><button data-tree="separate" ${data.base ? '' : 'disabled'}>独立 Worktree</button></div>
          <div class="fork-cwd"></div>
          <div class="fork-heading"><b><label for="fork-prompt">后续指令</label> ${kb('i')}</b>
            <span>选填 · 保存为草稿</span><button id="fork-recall" title="插入一条可编辑的核对问题，不会自动发送">填入核对问题 ${kb('r')}</button></div>
          <textarea id="fork-prompt" rows="3" placeholder="例如，按照刚才确认的约束，检查另一种实现。" spellcheck="false"></textarea>
          <div class="fork-warning"></div>
        </section>
      </div>
      <section class="fork-inspect" hidden><div class="fork-details"></div><pre tabindex="0"></pre></section>
      <footer><span role="status"></span><i></i><button id="fork-review">保存并预览发送 ${kb('⇧⌘↵')}</button><button id="fork-save"></button></footer>
    </section>`,
      rowKey
    );
    const shell = modal.host.firstElementChild;
    const $ = (s) => shell.querySelector(s),
      all = (s) => [...shell.querySelectorAll(s)];
    const prompt = $('#fork-prompt'),
      summary = $('#fork-summary'),
      list = $('.fork-turns'),
      search = $('#fork-filter');
    const recall = $('#fork-recall');
    const action = $('#fork-save'),
      send = $('#fork-review'),
      pop = $('#fork-view'),
      native = $('#fork-native'),
      fallback = $('#fork-draft');
    const pre = $('pre'),
      status = $('[role=status]'),
      close = $('#fork-close');
    const pressed = (button, value) => button.setAttribute('aria-pressed', String(value));
    const index = turns.map((t) =>
      t.messages
        .map((m) => m.text)
        .join('\n')
        .toLowerCase()
    );
    const lengths = new Map(turns.flatMap((t) => t.messages.map((m) => [m, bytes(m.text)])));
    function loadSummary() {
      // A manual edit may refer to events after an earlier cutoff. Never
      // silently carry it backwards, or lose it when revisiting this point.
      summary.value = opt.summary = summaries.get(opt.end) ?? excerpt(turns.slice(0, opt.end + 1));
    }
    function rows() {
      const q = filter.trim().toLowerCase();
      visible = turns
        .map((t, i) => i)
        .filter((i) => !q || (/^\d+$/.test(q) ? i + 1 === Number(q) : index[i].includes(q)));
      list.innerHTML =
        visible
          .map((i) => {
            const t = turns[i],
              last = t.messages.findLast((m) => m.role === 'assistant');
            return `<button data-turn="${i}" ${t.complete ? '' : 'disabled'}>
          <span class="fork-index">${String(i + 1).padStart(2, '0')}</span><span><b>${esc(short(titleOf(t), 80))}</b>
          <small>${esc(t.complete ? short(last?.text || '', 72) || '已完成' : '未完成 · 不可作为分叉点')}</small></span><span class="fork-tick"></span>
        </button>`;
          })
          .join('') || '<div class="fork-none">没有匹配的回合</div>';
      paintRows();
    }
    function paintRows() {
      for (const el of list.querySelectorAll('button')) {
        const i = Number(el.dataset.turn),
          included = i <= opt.end && (opt.scope !== 'selected' || opt.picked.has(i));
        el.classList.toggle('current', i === cursor);
        el.classList.toggle('limit', i === opt.end);
        el.disabled = !usable(i);
        pressed(el, included);
        el.lastElementChild.textContent = opt.scope === 'selected' ? (included ? '✓' : '') : i === opt.end ? '⑂' : '';
      }
      list.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
    }
    function clearSearch() {
      filter = search.value = '';
      rows();
    }
    function move(d) {
      const indices = visible.filter(usable);
      const i = indices.indexOf(cursor);
      moveTo(indices[i < 0 ? (d < 0 ? indices.length - 1 : 0) : Math.max(0, Math.min(indices.length - 1, i + d))]);
    }
    function moveTo(i) {
      if (i == null || !usable(i)) return;
      cursor = i;
      if (opt.scope !== 'selected' && opt.end !== i) {
        opt.end = i;
        if (opt.scope === 'summary') loadSummary();
      }
      failed = '';
      paint();
    }
    function choose(i) {
      if (i < 0) {
        move(-1);
        return;
      }
      if (!usable(i)) return;
      if (opt.scope === 'selected') opt.picked.has(i) ? opt.picked.delete(i) : opt.picked.add(i);
      moveTo(i);
    }
    function scope(key) {
      if (opt.end < 0) return;
      if (key === 'selected' && opt.scope !== key) opt.picked = new Set(turns.slice(0, opt.end + 1).map((_, i) => i));
      if (key === 'summary') loadSummary();
      opt.scope = key;
      cursor = opt.end;
      paint();
      if (key === 'summary') summary.focus();
    }
    function toggle(agent) {
      if (!available(agent)) return;
      if (selected.has(agent)) selected.delete(agent);
      else selected.add(agent);
      paint();
    }
    function workspace(separate) {
      isolated = separate && !!data.base;
      paint();
    }
    function paint() {
      const chosen = selectedList(),
        context = current(),
        ms = context.flatMap((t) => t.messages);
      const length = ms.reduce((n, m) => n + (lengths.get(m) ?? bytes(m.text)), 0);
      const live = turns[opt.end];
      const has = (method) => chosen.some((t) => t.method === method);
      const asNote = has('draft');
      const reasons = [];
      if (!live) reasons.push(turns.some((t) => t.complete) ? '请先在左侧选择截止回合' : '还没有已完成的回合');
      else if (!chosen.length) reasons.push('请选择接手的 Agent');
      else if (!ms.length) reasons.push(opt.scope === 'summary' ? '请填写摘要' : '请勾选要交接的回合');
      else if (opt.scope === 'summary' && bytes(opt.summary) > 65536) reasons.push('摘要超过 64 KiB');
      else if (asNote && bytes(handover(context, card.agent, prompt.value)) > 65536)
        reasons.push('交接草稿超过 64 KiB，请缩小范围');
      $('#fork-position').textContent = live ? `截至 ${opt.end + 1} / ${turns.length} 轮` : '待选择';
      $('.fork-help').textContent =
        opt.scope === 'selected' ? 'j k 移动 · 空格勾选 · 1 重选截止位置' : 'j k 选截止位置 · g G 首尾';
      for (const el of all('[data-target]')) {
        const id = el.dataset.target;
        pressed(el, selected.has(id));
        el.querySelector('small').textContent = el.disabled ? '未安装' : methodName[route(id, data, opt)];
      }
      for (const el of all('[data-scope]')) {
        el.disabled = !live;
        pressed(el, el.dataset.scope === opt.scope);
      }
      for (const el of all('[data-tree]')) pressed(el, isolated === (el.dataset.tree === 'separate'));
      native.hidden = !data.native || !selected.has('codex') || opt.draftOnly || opt.scope !== 'full';
      pressed(native, opt.native);
      fallback.hidden = fallback.disabled = !chosen.some((t) => !requiresHandover(t.agent));
      $('.fork-methods').hidden = native.hidden && fallback.hidden;
      pressed(fallback, opt.draftOnly);
      const local = tilde(item.cwd);
      const dir = $('.fork-cwd');
      dir.textContent = isolated
        ? `每个分叉从 HEAD ${data.base.slice(0, 8)} 单独建树。${data.dirty ? '当前有改动，' : ''}不含未提交文件，不回退到历史代码。`
        : local +
          (selected.size > 1 ? ' · 多个 Agent 将操作同一份文件。' : ' · 使用此刻的文件。') +
          (!data.base ? ' 独立树需要已提交的 Git 根目录。' : '');
      dir.classList.toggle('caution', isolated ? data.dirty : selected.size > 1);
      dir.title = dir.textContent;
      const counts = `${opt.scope === 'summary' ? '摘要' : context.length + ' 轮'} · ${ms.length} 条 · ${size(length)}`;
      const after = turns.length - (opt.end + 1);
      $('#fork-count').textContent = live
        ? counts + (after ? ` · 排除后续 ${after} 轮` : '')
        : '当前画面无法准确定位回合，请手动选择。';
      $('.fork-summary').hidden = opt.scope !== 'summary';
      const teaser = $('.fork-teaser');
      teaser.hidden = opt.scope === 'summary';
      teaser.textContent = live ? `#${cursor + 1}　${short(turns[cursor].messages.at(-1)?.text || '', 140)}` : '';
      const notes = [];
      if (missing.length) notes.push(missing.join('、') + ' 未安装，已跳过。');
      if (has('native')) notes.push('Codex 沿用本机原生历史，包括工具记录。');
      if (has('replay')) notes.push('逐轮仅传可见文字，排除附件、工具日志与授权。');
      if (chosen.some((t) => t.agent === 'claude' && t.method === 'replay') && ms.at(-1)?.role === 'assistant')
        notes.push('Claude 另加历史边界提示。');
      if (asNote) notes.push('交接草稿把原文合成一条消息，确认发送后才交接。');
      if (turns.slice(0, opt.end + 1).some((t) => t.compacted)) notes.push('记录经过压缩，无法保证压缩前内容齐全。');
      if (length > 128 * 1024) notes.push('长历史可能超过目标模型的上下文窗口。');
      if (!notes.length) notes.push(`可按 ${shortcut('fork.preview')} 核对将要带走的历史。`);
      const warning = $('.fork-warning');
      warning.textContent = notes.join(' ');
      discarded = false;
      const draftOnly = asNote && !has('native') && !has('replay');
      status.textContent = failed || reasons[0] ||
        (draftOnly ? '先保存草稿，预览并确认后才发送' : '仅保存在本机，启动后才交给目标 CLI');
      status.classList.toggle('problem', !!failed || !!reasons.length);
      action.disabled = busy || !!reasons.length;
      action.innerHTML = `保存${chosen.length > 1 ? ' ' + chosen.length + ' 个' : ''}分叉 ${kb('⌘↵')}`;
      send.disabled = action.disabled || !prompt.value.trim();
      pop.disabled = !ms.length;
      paintRows();
    }
    function flipReview() {
      if (pop.disabled) return;
      review = !review;
      $('.fork-grid').hidden = review;
      $('.fork-inspect').hidden = !review;
      $('footer').hidden = review;
      close.textContent = review ? '返回 ' + shortcut('snapshot.exit') : '取消 ' + shortcut('fork.exit');
      $('header strong').textContent = review ? '将要带走的文字' : '分叉会话';
      if (review) {
        const ctx = current(),
          tools = ctx.reduce((n, t) => n + (t.tools || 0), 0),
          attachments = ctx.reduce((n, t) => n + (t.attachments || 0), 0);
        const selection = selectedList()
          .map((x) => tabName(x.agent) + ' · ' + methodName[x.method])
          .join('，');
        $('.fork-inspect .fork-details').textContent =
          selection +
          '　' +
          $('#fork-count').textContent +
          `\n文字迁移不含 ${tools} 条工具活动和 ${attachments} 个非文字项目。请检查敏感内容，必要时返回缩小范围或改写摘要。`;
        pre.textContent = dialogue(ctx, card.agent);
        pre.scrollTop = 0;
      }
      shell.dataset.phase = review ? 'origin' : 'fork';
      focus();
      render();
    }
    async function save(andSend) {
      if (busy || review || action.disabled || (andSend && send.disabled)) return;
      if (!find(card.id) || JSON.stringify(asItem(card)) !== JSON.stringify(item)) {
        failed = '原卡会话已变，请退出后重新打开';
        return paint();
      }
      const context = current(),
        instruction = prompt.value;
      const choice = {
        through: turns[opt.end].id,
        seal: turns[opt.end].seal,
        scope: opt.scope,
        targets: selectedList(),
        selected: opt.scope === 'selected' ? [...opt.picked] : [],
        summary: opt.scope === 'summary' ? opt.summary : '',
        base: isolated ? data.base : null,
      };
      busy = true;
      shell.setAttribute('aria-busy', 'true');
      $('.fork-grid').inert = true;
      close.disabled = action.disabled = send.disabled = true;
      status.textContent = isolated ? '正在核对前文并创建独立工作树…' : '正在核对分叉点并保存快照…';
      let result;
      try {
        result = await invoke('create_forks', { item, choice });
      } catch (err) {
        busy = false;
        failed = String(err);
        shell.removeAttribute('aria-busy');
        $('.fork-grid').inert = false;
        close.disabled = false;
        paint();
        focus();
        return;
      }
      if (reading) {
        rt.briefReader = false;
        reader.close();
      }
      modal.hide();
      const cards = keyboard.addForks(
        card,
        result.cards.map((c) => ({
          ...c,
          draft: c.fork.method === 'draft' ? handover(context, card.agent, instruction) : instruction,
        }))
      );
      rt.mode = 'busy';
      const saved = await persist();
      rt.mode = 'normal';
      if (!saved) return notify('分叉已留在画布，布局写盘失败 · :w 重试 · 未发送');
      if (result.errors.length) return notify(`已保存 ${cards.length} 张，未发送 · ${result.errors.join(' · ')}`);
      if (andSend) return keyboard.send(cards);
      const next = cards.every((c) => c.fork.method === 'draft') ? 'i 预览发送 · cc 编辑草稿'
        : instruction.trim() ? `${shortcut('menu.send')} 预览发送` : `${shortcut('canvas.interact')} 进入 · ${shortcut('canvas.draft')} 写草稿`;
      notify(`已保存 ${cards.length} 个分叉 · ${next} · :origin 查看快照`);
    }
    close.onclick = () => (review ? flipReview() : dismiss());
    pop.onclick = flipReview;
    action.onclick = () => save(false);
    send.onclick = () => save(true);
    native.onclick = () => {
      opt.native = !opt.native;
      paint();
    };
    fallback.onclick = () => {
      opt.draftOnly = !opt.draftOnly;
      paint();
    };
    all('[data-target]').forEach((b) => (b.onclick = () => toggle(b.dataset.target)));
    all('[data-scope]').forEach((b) => (b.onclick = () => scope(b.dataset.scope)));
    all('[data-tree]').forEach((b) => (b.onclick = () => workspace(b.dataset.tree === 'separate')));
    list.onclick = (e) => {
      const row = e.target.closest('button[data-turn]');
      if (row && !row.disabled) {
        choose(Number(row.dataset.turn));
        focus();
      }
    };
    search.oninput = () => {
      filter = search.value;
      rows();
    };
    recall.onclick = () => {
      if (prompt.value) return;
      prompt.value =
        '请仅根据此前对话核对上下文，不调用工具或执行任务。只答三行，每行用一句话并引用一句简短原文。第一行写最初目标，第二行写一项中途更正及最终约定，第三行写一项仍有效的限制。没有依据就写未知。';
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
      prompt.focus();
      prompt.select();
    };
    prompt.oninput = () => {
      recall.disabled = !!prompt.value;
      if (discarded || selectedList().some((t) => t.method === 'draft')) paint();
      else send.disabled = action.disabled || !prompt.value.trim();
    };
    summary.oninput = () => {
      opt.summary = summary.value;
      summaries.set(opt.end, opt.summary);
      paint();
    };
    rows();
    paint();
    focus();
    render();
  }
  return { open, origin, family };
}
