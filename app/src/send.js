import { commandKey } from './platform.js';
import { tr } from './i18n.js';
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
  if (c.kind === 'markdown') return tr('Context cards can’t receive messages');
  if (isNote(c)) return tr('Notes can’t receive messages');
  if (!text?.trim()) return tr('No draft');
  if (c.deliveryPending) return tr('Verify previous submission · :checked to clear');
  if (status === 'blocked') return tr('Check the session in the original terminal first');
  if (status === 'waiting') return tr('Confirmation needed. Respond in the terminal.');
  if (status === 'starting' || status === 'working') return tr('Working. Draft kept.');
  if (['saved', 'exited'].includes(status) && (c.startedAt || c.sid)) return tr('Press i to reattach the original session first');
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
    if (!cards.length) return report(tr('Choose a session'));
    if (cards.some((c) => !state.cards.includes(c))) return report(tr('Restore the card from the sidebar first'));
    if (cards.some((c) => c.ws !== state.ws)) return report(tr('Only send within the current workspace'));
    if (state.external && cards.some((c) => state.external.ids.includes(c.id)))
      return report(tr('Close the Neovim draft editor first'));
    if (rt.recording) return report(tr('Sending is disabled during recording. Press q first.'));
    const resume = pause?.();
    backToCanvas();
    const { modal, enter, close } = dialogs;
    enter();
    let ready = false,
      busy = false,
      done = false,
      index = 0;
    const rows = cards.map((c) => ({ c, target: recipient(c, common), selected: false, note: tr('Checking…'), token: null }));
    const titleOf = cardTitles(state.cards);
    const label = () => rows.filter((x) => x.selected).length;
    const cancel = () => {
      if (busy) return;
      close(done ? tr('Distribution finished · Skipped drafts kept') : tr('Send canceled. Drafts kept.'));
      if (!done) resume?.();
    };
    modal.open(
      tr('Distribution preview'),
      `<section class="kb-paper kb-review"><header><span class="kb-type">REVIEW</span>
      <strong>${tr('Distribution preview · {0} targets', cards.length)}</strong><button id="kb-cancel">${esc(shortcut('review.cancel'))}</button></header>
      <div class="kb-sub">${esc(state.ws)}</div>
      <div class="kb-notice" hidden></div>
      <div class="kb-review-body"><div class="kb-targets"></div><pre></pre></div>
      <footer><span role="status"></span><i></i><button id="kb-copy">${tr('Copy this item')} <kbd>${esc(keyHint('review.copy','⌘Y'))}</kbd></button><button id="kb-confirm" disabled>${tr('Checking')}</button></footer></section>`,
      (e) => {
        if (e.key === 'Escape') cancel();
        else if (e.key === 'j' || e.key === 'ArrowDown') {
          index = Math.min(rows.length - 1, index + 1);
          paint();
        } else if (e.key === 'k' || e.key === 'ArrowUp') {
          index = Math.max(0, index - 1);
          paint();
        } else if (e.key === ' ') toggle(index);
        else if (commandKey(e) && e.code === 'KeyY') copy();
        else if (commandKey(e) && e.code === 'KeyC') return false;
        else if (e.key === 'Enter' && commandKey(e) && !e.repeat) submit();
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
          tip.textContent = done ? tr('Copied to clipboard') : tr('Copied to clipboard · Unsent');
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
      sub.textContent = (origin ? forkLabel(origin) + ' · ' + origin.messages + ` ${tr('history entries ·')} ` : '') + active.target.cwd;
      sub.title = sub.textContent;
      const text = active.target.text || tr('(empty draft)');
      if (body.textContent !== text) {
        body.textContent = text;
        body.scrollTop = 0;
      }
      copyButton.disabled = busy || !rows[index].target.text;
      action.disabled = !done && (!ready || busy || !label());
      action.textContent = done ? tr('Done ↵') : busy ? tr('Submitting…') : !ready ? tr('Checking…')
        : !eligible ? tr('Can’t send automatically') : tr('Confirm send · {0}  {1}', label(), keyHint('review.submit','⌘↵'));
      exit.disabled = busy;
      tip.textContent = done
        ? tr('Submitted {0}', rows.filter((r) => r.ok).length) +
          (rows.some((r) => !r.ok && r.c.draft) ? ` ${tr('· Other drafts kept')}` : '')
        : busy
          ? tr('Submitting in order. Keep the window open.')
          : (ready && !eligible ? `${tr('No eligible targets · {0} to copy · {1}', keyHint('review.copy','⌘Y'), shortcut('review.cancel'))} `
            : `${tr('{0} {1} inspect · {2} toggle · {3}', shortcut('review.down'), shortcut('review.up'), shortcut('review.toggle'), shortcut('review.cancel'))} `) +
            (resume ? tr('Back to editor') : tr('Cancel'));
    }
    paint();
    const checkTarget = (card, text) => {
      const rule = sessionRule(card);
      if (rule.blocked) return rule.blocked;
      if (rule.strict && !card.startedAt && !card.sid) return tr('Check the original session in Work Station');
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
        r.note = !r.target.fresh ? tr('Original session · Empty input') : r.c.fork ? forkLabel(r.c.fork) : tr('Start new session');
      } catch (err) {
        r.note = String(err);
      }
    };
    const refreshed = await refresh();
    if (!root.isConnected) return;
    if (refreshed) await Promise.all(rows.map(check));
    else for (const r of rows) r.note = tr('Can’t refresh session status. Skipped.');
    // Only an approved fresh launch can carry a draft in argv. Terminal-only
    // targets retain a copyable draft and never see a misleading send warning.
    noticeBox.textContent = [
      rows.some(r => r.token && r.target.fresh) && tr('The first message of a new session will appear in process arguments.'),
      common && rows.some(r => r.token) && tr('After confirmation, skipped content stays in each draft.'),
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
              r.note = tr('Content changed. Preview again.');
            }
            return;
          }
          edits.edit(state, tr('Distribute shared draft'), () => {
            for (const r of rows) r.c.draft = r.target.text;
            delete state.batches[key];
          });
        }
        for (const r of rows) {
          if (!r.selected) {
            if (r.token) r.note = tr('Unchecked');
            continue;
          }
          const c = r.c;
          if (!(await refresh())) {
            r.note = tr('Can’t refresh session status. Skipped.');
            r.selected = false;
            continue;
          }
          const reason = checkTarget(c, c.draft);
          if (reason || !state.cards.includes(c) || JSON.stringify(r.target) !== JSON.stringify(recipient(c))) {
            r.note = reason || tr('Target or draft changed. Skipped.');
            r.selected = false;
            continue;
          }
          c.deliveryPending = true;
          if (!(await persist())) {
            r.note = tr('Save failed. Nothing submitted.');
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
            r.note = res.launched ? tr('Passed to a new process. Check startup status.') : tr('Submitted to original terminal');
            edits.submitted(c.id);
          } catch (err) {
            // Keep the on-disk pending flag on transport failures, too. Only a
            // definite refusal before any delivery allows another preview.
            r.note = err?.message || String(err);
            if (err?.uncertain === false) delete c.deliveryPending;
            else {
              edits.submitted(c.id);
              r.note += ` ${tr('· Verify')}`;
            }
          }
          r.selected = false;
          if (!(await persist())) r.note += ` ${tr('· Receipt save failed. Retry with :w')}`;
          paint();
          render();
        }
      } finally {
        busy = false;
        done = true;
        modal.host.setAttribute('aria-label', tr('Distribution results'));
        root.querySelector('.kb-type').textContent = 'RESULT';
        root.querySelector('header strong').textContent = tr('Distribution results · {0} targets', cards.length);
        noticeBox.hidden = !rows.some((r) => r.c.deliveryPending);
        noticeBox.textContent = tr('Some submissions need verification. Use i to check the terminal, then :checked to clear the flag.');
        paint();
        render();
      }
    }
  };
}
