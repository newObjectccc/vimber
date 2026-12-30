/** @jsxImportSource preact */
import { ArrowUp, ChevronRight, ListEnd, ListOrdered, LoaderCircle, LockKeyhole, Square } from 'lucide-preact';
import { tr, feedback } from './i18n.js';
import { grantHelp } from './view.js';
import { Sheet } from './sheet.jsx';

const permission = () => tr('Stop replies and send immediately');
const count = n => n === 1 ? tr('1 queued') : tr('{0} queued', n);
const files = n => tr('Attachments · {0}', n);

export function turnHint(s, card) {
  if (!s.permissions.interrupt) return tr('Queue now, or enable turn controls on your Mac.');
  if (card.turnLock) return feedback(card.turnLock);
  if (!card.steer) return tr('Send now asks before stopping this reply.');
  if (card.agent === 'droid') return tr('Droid tries live input first. Stopping requires confirmation.');
  return card.agent === 'pi' ? tr('Send now adds input for Pi’s next step.') : tr('Send now adds to this task without stopping it.');
}

export function TurnButtons({ s, card, enabled, submit, setPanel }) {
  const locked = !s.permissions.interrupt || !!card.turnLock;
  const needsStop = s.issues[card.id]?.needsStop === s.turn;
  const direct = !locked && card.steer && !needsStop;
  const open = intent => setPanel({ intent, turn: s.turn, id: card.id, tag: card.tag, project: s.project });
  const disabled = !!(s.pending || card.turnIssue || !s.turn || s.issues[card.id]?.uncertain || s.outgoing[card.id]);
  const icon = Icon => <Icon aria-hidden="true" size={16}/>;
  const wait = type => s.pending?.id === card.id && s.pending.type === type;
  const spin = <LoaderCircle aria-hidden="true" size={16} class="spin"/>;
  return <div class="turnButtons">
    <button class="pauseTurn" disabled={disabled} onClick={() => open('pause')}>
      {wait('pause') ? spin : locked ? icon(LockKeyhole) : <Square size={12} fill="currentColor"/>}{tr('Stop')}
    </button>
    <button class="nowTurn" disabled={!enabled || disabled || !!s.queue?.checking} onClick={() => direct ? submit('steer') : open('now')}>
      {wait('now') || wait('steer') ? spin : icon(locked ? LockKeyhole : ArrowUp)}{needsStop ? tr('Stop & send') : tr('Send now')}
    </button>
    <button class="queueTurn" disabled={!enabled || disabled || !!s.queue?.checking || !!s.queue?.reason || s.queue?.items.length >= 5}
      onMouseDown={e => e.preventDefault()} onClick={() => submit()}>
      {wait('queue') ? spin : icon(ListEnd)}{tr('Queue')}
    </button>
  </div>;
}

export function TurnSheet({ s, card, client, panel, close, onSubmit }) {
  const now = panel.intent === 'now', text = s.drafts[card.id]?.trim(), n = s.attachments[card.id]?.length;
  const stale = panel.id !== s.id || panel.turn !== s.turn || card.status !== 'working' || !s.turnControls ||
    panel.tag !== card.tag || panel.project !== s.project || s.request || card.turnIssue || s.network !== 'online' || !s.permissions.reply;
  const warning = stale ? tr('This turn has changed. Review the conversation first.') :
    !s.permissions.interrupt ? grantHelp(s, permission()) : feedback(card.turnLock);
  const title = warning ? tr('Turn controls') : now ? tr('Stop and send now?') : tr('Stop this reply?');
  function confirm() {
    if (!warning && client.control(panel.intent)) { close(); if (now) onSubmit(); }
  }
  return <Sheet title={title} close={close}>
    {warning ? <>
      <p>{warning}</p>
      {!stale && <p>{tr('You can still queue messages for the end of the turn.')}</p>}
      <button class="soft block" onClick={close}>{tr('Close')}</button>
    </> : <>
      <p>{now ? tr('Interrupt the current task and send this message in the same session. Completed actions will stay in effect.') :
        tr('Stop this reply and wait for your next message. Your session, draft and completed actions are kept.')}</p>
      {now && <div class="turnPreview scroll">{text && <div dir="auto">{text}</div>}{!!n && <small>{files(n)}</small>}</div>}
      {!!s.queue?.items.length && <p>{now && !s.queue.reason ? tr('Queued messages will follow the new reply.') : tr('Your queue will pause until you resume it.')}</p>}
      <div class="buttons">
        <button class="soft" onClick={close}>{tr('Cancel')}</button>
        <button class="danger" disabled={!!s.pending} onClick={confirm}>{now ? tr('Stop and send') : tr('Stop reply')}</button>
      </div>
    </>}
  </Sheet>;
}

export function QueueBar({ s, card, client, panel, setPanel }) {
  const q = s.queue;
  if (!q?.items.length) return null;
  const close = () => setPanel(null);
  const first = q.items[0], paused = !!q.reason;
  const disabled = !!(s.pending || s.network !== 'online' || s.issues[card.id]?.uncertain);
  const label = paused ? tr('Queue paused') : q.sending ? tr('Sending to your Mac') :
    q.checking ? tr('Checking delivery') : q.locked ? tr('Waiting for Mac') :
    q.items.length >= 5 ? tr('Queue full') : count(q.items.length);
  return <>
    <button class={'queueBar' + (paused ? ' warn' : '')} onClick={() => setPanel('queue')}>
      <ListOrdered size={17}/><b aria-live="polite">{label}</b>
      <span dir="auto">{first.text || files(first.files)}</span><ChevronRight size={16}/>
    </button>
    {panel === 'queue' && <Sheet title={count(q.items.length)} close={close}>
      {paused && <p class="warn" role="status">{feedback(q.reason)}</p>}
      <p>{s.demo ? tr('Messages run in order after the demo reply.') :
        tr('Your Mac sends one message after each reply, even if this phone disconnects. Keep Vimber open. The queue expires after 6 hours.')}</p>
      {q.locked && <p>{tr('Return to the canvas on your Mac so the queue can continue.')}</p>}
      {q.items.map((item, i) => <div class="queuedItem" key={item.key}>
        <span>{i + 1}</span><section>
          {item.text && <div class="scroll" dir="auto">{item.text}</div>}
          {!!item.files && <small>{files(item.files)} · {tr('Removing this message discards its attachments.')}</small>}
          <footer>
            {q.sending === item.key ? <small>{tr('Sending to your Mac')}</small> : <>
              {item.text && <button class="textButton" disabled={disabled} onClick={() => {
                if (client.control('unqueue', item.key, true)) close();
              }}>{tr('Move text to draft')}</button>}
              <button class="textButton" disabled={disabled} onClick={() => client.control('unqueue', item.key)}>{tr('Remove')}</button>
            </>}
          </footer>
        </section>
      </div>)}
      {paused && !s.request && !q.items.some(i => i.failed) && <button class="primary block"
        disabled={disabled || !s.turn || !['done', 'idle', 'interrupted', 'working'].includes(card.status)}
        onClick={() => { if (client.control('resumeQueue', first.key)) close(); }}>{tr('Resume queue')}</button>}
    </Sheet>}
  </>;
}
