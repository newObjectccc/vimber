import { invoke } from '@tauri-apps/api/core';
import { esc } from './ansi.js';
import { keyHint, shortcut } from './bindings/runtime.js';
import { forkLabel } from './fork-model.js';
import { appendText, cardTitles, compositionId, interpolate, isNote } from './canvas.js';

export function recipient(c, common = '') {
  const text = common ? appendText(c.draft, interpolate(common, c)) : c.draft || '';
  return { id: c.id, agent: c.agent, cwd: c.cwd || c.ws, text, sid: c.sid || null, fresh: !c.sid && !c.startedAt };
}

export function blockReason(c, status, text = c.draft) {
  if (c.kind === 'markdown') return '共识不接收消息';
  if (isNote(c)) return '便签不接收消息';
  if (!text?.trim()) return '无草稿';
  if (c.deliveryPending) return '上次提交结果待核对，:checked 解除';
  if (status === 'blocked') return '请先在原终端核对会话';
  if (status === 'waiting') return '等待确认，请在原终端回应';
  if (status === 'starting' || status === 'working') return '正在工作，已保留草稿';
  if (['saved', 'exited'].includes(status) && (c.startedAt || c.sid)) return '先按 i 接回原会话';
  return '';
}

export function reviewSender({
  state,
  rt,
  render,
  renderGuide,
  statusOf,
  sessionRule,
  refresh,
  persist,
  edits,
  report,
  dialogs,
  backToCanvas,
}) {
  return async function send(cards, { common = '', pause } = {}) {
    cards = cards.filter(c => c.kind !== 'markdown');
    if (!cards.length) return report('请选择会话');
    if (cards.some((c) => !state.cards.includes(c))) return report('请先从侧栏放回卡片');
    if (cards.some((c) => c.ws !== state.ws)) return report('一次只向当前工作区分发');
    if (state.external && cards.some((c) => state.external.ids.includes(c.id)))
      return report('请先退出 Neovim 草稿编辑');
    if (rt.recording) return report('录制宏时禁止发送，请先按 q');
    const resume = pause?.();
    backToCanvas();
    const { modal, enter, close } = dialogs;
    enter();
    let ready = false,
      busy = false,
      done = false,
      index = 0;
    const rows = cards.map((c) => ({ c, target: recipient(c, common), selected: false, note: '检查中…', token: null }));
    const titleOf = cardTitles(state.cards);
    const label = () => rows.filter((x) => x.selected).length;
    const cancel = () => {
      if (busy) return;
      close(done ? '分发结束 · 已跳过的草稿仍保留' : '已取消发送，草稿仍保留');
      if (!done) resume?.();
    };
    modal.open(
      '分发预览',
      `<section class="kb-paper kb-review"><header><span class="kb-type">REVIEW</span>
      <strong>分发预览 · ${cards.length} 个目标</strong><button id="kb-cancel">${esc(shortcut('review.cancel'))}</button></header>
      <div class="kb-sub">${esc(state.ws)}</div>
      <div class="kb-notice" hidden></div>
      <div class="kb-review-body"><div class="kb-targets"></div><pre></pre></div>
      <footer><span role="status"></span><i></i><button id="kb-copy">复制本条 <kbd>${esc(keyHint('review.copy','⌘Y'))}</kbd></button><button id="kb-confirm" disabled>正在检查</button></footer></section>`,
      (e) => {
        if (e.key === 'Escape') cancel();
        else if (e.key === 'j' || e.key === 'ArrowDown') {
          index = Math.min(rows.length - 1, index + 1);
          paint();
        } else if (e.key === 'k' || e.key === 'ArrowUp') {
          index = Math.max(0, index - 1);
          paint();
        } else if (e.key === ' ') toggle(index);
        else if (e.metaKey && e.code === 'KeyY') copy();
        else if (e.metaKey && e.code === 'KeyC') return false;
        else if (e.key === 'Enter' && e.metaKey && !e.repeat) submit();
        else if (e.key === 'Enter' && done) cancel();
        else if (['PageUp', 'PageDown'].includes(e.key))
          body.scrollBy(0, (e.key === 'PageUp' ? -1 : 1) * body.clientHeight * 0.8);
        return true;
      }
    );
    const root = modal.host.querySelector('.kb-review');
    const noticeBox = root.querySelector('.kb-notice');
    const list = root.querySelector('.kb-targets'),
      body = root.querySelector('pre'),
      action = root.querySelector('#kb-confirm');
    const tip = root.querySelector('[role=status]'),
      exit = root.querySelector('#kb-cancel');
    const copyButton = root.querySelector('#kb-copy');
    copyButton.onclick = copy;
    async function copy() {
      const text = rows[index].target.text;
      if (text && !busy) {
        try {
          await invoke('clipboard_write', { text });
          tip.textContent = done ? '已复制到系统剪贴板' : '已复制到系统剪贴板 · 未发送';
        } catch (err) {
          tip.textContent = String(err);
        }
      }
    }
    action.onclick = () => (done ? cancel() : submit());
    exit.onclick = cancel;
    function toggle(i) {
      if (!busy && !done && ready && rows[i].token) rows[i].selected = !rows[i].selected;
      paint();
    }
    function paint() {
      if (!root.isConnected) return;
      const eligible = rows.some((r) => r.token);
      root.dataset.phase = done
        ? 'review-done'
        : busy
          ? 'review-busy'
          : !ready || !eligible
            ? 'review-locked'
            : 'review';
      renderGuide();
      list.innerHTML = rows
        .map(
          (
            r,
            i
          ) => `<button data-i="${i}" class="${i === index ? 'current' : ''} ${r.ok ? 'ok' : !r.token || done ? 'skipped' : 'eligible'}" aria-pressed="${r.selected}">
        <span class="kb-tick">${r.ok || r.selected ? '✓' : r.token && !done ? '' : '–'}</span>
        <span><b>${esc(titleOf(r.c))}</b><small>${esc(r.c.agent)} · ${esc(r.note)}</small></span></button>`
        )
        .join('');
      list.querySelectorAll('button').forEach(
        (b, i) =>
          (b.onclick = () => {
            if (index === i) toggle(i);
            else {
              index = i;
              paint();
            }
          })
      );
      list.children[index]?.scrollIntoView({ block: 'nearest' });
      const active = rows[index];
      const origin = active.c.fork;
      const sub = root.querySelector('.kb-sub');
      sub.textContent = (origin ? forkLabel(origin) + ' · ' + origin.messages + ' 条历史 · ' : '') + active.target.cwd;
      sub.title = sub.textContent;
      const text = active.target.text || '（草稿为空）';
      if (body.textContent !== text) {
        body.textContent = text;
        body.scrollTop = 0;
      }
      copyButton.disabled = busy || !rows[index].target.text;
      action.disabled = !done && (!ready || busy || !label());
      action.textContent = done ? '完成 ↵' : busy ? '正在提交…' : !ready ? '检查中…'
        : !eligible ? '不可自动发送' : `确认发送 ${label()} 份  ${keyHint('review.submit','⌘↵')}`;
      exit.disabled = busy;
      tip.textContent = done
        ? `已提交 ${rows.filter((r) => r.ok).length} 份` +
          (rows.some((r) => !r.ok && r.c.draft) ? ' · 其余草稿保留' : '')
        : busy
          ? '按顺序提交，请勿关闭窗口'
          : (ready && !eligible ? `无可提交目标 · ${keyHint('review.copy','⌘Y')} 复制 · ${shortcut('review.cancel')} `
            : `${shortcut('review.down')} ${shortcut('review.up')} 查看 · ${shortcut('review.toggle')} 勾选 · ${shortcut('review.cancel')} `) +
            (resume ? '返回编辑' : '取消');
    }
    paint();
    const checkTarget = (card, text) => {
      const rule = sessionRule(card);
      if (rule.blocked) return rule.blocked;
      if (rule.strict && !card.startedAt && !card.sid) return '请在工作台核对原会话';
      return blockReason(card, statusOf(card), text);
    };
    const check = async (r) => {
      const reason = checkTarget(r.c, r.target.text);
      if (reason) {
        r.note = reason;
        return;
      }
      try {
        r.token = await invoke('review_delivery', { target: r.target });
        r.selected = true;
        r.note = !r.target.fresh ? '原会话 · 输入为空' : r.c.fork ? forkLabel(r.c.fork) : '启动新会话';
      } catch (err) {
        r.note = String(err);
      }
    };
    const refreshed = await refresh();
    if (!root.isConnected) return;
    if (refreshed) await Promise.all(rows.map(check));
    else for (const r of rows) r.note = '无法刷新会话状态，已跳过';
    // Only an approved fresh launch can carry a draft in argv. Terminal-only
    // targets retain a copyable draft and never see a misleading send warning.
    noticeBox.textContent = [
      rows.some(r => r.token && r.target.fresh) && '新会话首条内容会出现在进程启动参数中。',
      common && rows.some(r => r.token) && '确认后，跳过的内容会保留在各自草稿。',
    ].filter(Boolean).join(' ');
    noticeBox.hidden = !noticeBox.textContent;
    ready = true;
    paint();
    async function submit() {
      if (!ready || busy || done || !label()) return;
      busy = true;
      paint();
      try {
        resume?.commit();
        if (common) {
          // Until confirmation, the shared composition and each existing draft
          // are independent. Cancelling and previewing again cannot duplicate text.
          const key = compositionId(cards);
          if (
            state.batches[key] !== common ||
            rows.some((r) => JSON.stringify(r.target) !== JSON.stringify(recipient(r.c, common)))
          ) {
            for (const r of rows) {
              r.selected = false;
              r.note = '内容有变化，请重新预览';
            }
            return;
          }
          edits.edit(state, '分配共同草稿', () => {
            for (const r of rows) r.c.draft = r.target.text;
            delete state.batches[key];
          });
        }
        for (const r of rows) {
          if (!r.selected) {
            if (r.token) r.note = '未勾选';
            continue;
          }
          const c = r.c;
          if (!(await refresh())) {
            r.note = '无法刷新会话状态，已跳过';
            r.selected = false;
            continue;
          }
          const reason = checkTarget(c, c.draft);
          if (reason || !state.cards.includes(c) || JSON.stringify(r.target) !== JSON.stringify(recipient(c))) {
            r.note = reason || '目标或草稿已变化，已跳过';
            r.selected = false;
            continue;
          }
          c.deliveryPending = true;
          if (!(await persist())) {
            r.note = '保存失败，未提交';
            delete c.deliveryPending;
            r.selected = false;
            continue;
          }
          try {
            const res = await invoke('deliver_draft', { target: r.target, token: r.token });
            if (res.launched) {
              delete c.planned;
              Object.assign(c, { startedAt: res.startedAt || Date.now(), sid: res.sid, answeredAt: 0, interruptedAt: 0 });
            }
            c.prompted = true;
            c.draft = '';
            delete c.deliveryPending;
            r.ok = true;
            r.note = res.launched ? '已交给新进程，请查看启动状态' : '已提交到原终端';
            edits.submitted(c.id);
          } catch (err) {
            // Keep the on-disk pending flag on transport failures, too. Only a
            // definite refusal before any delivery allows another preview.
            r.note = err?.message || String(err);
            if (err?.uncertain === false) delete c.deliveryPending;
            else {
              edits.submitted(c.id);
              r.note += ' · 待核对';
            }
          }
          r.selected = false;
          if (!(await persist())) r.note += ' · 回执保存失败，请用 :w 重试';
          paint();
          render();
        }
      } finally {
        busy = false;
        done = true;
        modal.host.setAttribute('aria-label', '分发结果');
        root.querySelector('.kb-type').textContent = 'RESULT';
        root.querySelector('header strong').textContent = `分发结果 · ${cards.length} 个目标`;
        noticeBox.hidden = !rows.some((r) => r.c.deliveryPending);
        noticeBox.textContent = '存在待核对的提交。用 i 查看原终端，核对后用 :checked 解除标记。';
        paint();
        render();
      }
    }
  };
}
