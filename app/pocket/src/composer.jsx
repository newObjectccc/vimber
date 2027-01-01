/** @jsxImportSource preact */
import { tr, feedback } from './i18n.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  ArchiveRestore, ArrowUp, Check, CircleAlert, Clock3, CodeXml, FileText, GitBranch, Image, LoaderCircle, Package, Plus, Quote, X,
} from 'lucide-preact';
import { TurnButtons, TurnSheet, QueueBar, turnHint } from './turns.jsx';
import { Option, Sheet } from './sheet.jsx';
import { draftIssue, grantHelp, insertText, names } from './view.js';
import { Files, Transfer } from './files.jsx';
import { filesIssue, limitText, pickedFiles } from '../../src/mobile/attachments.js';

export function Issue({ issue, client }) {
  const sent = issue.delivery;
  if (sent) {
    const online = client.state.network === 'online';
    const check = sent.type === 'create' ? tr('Check the session list before creating this task again.') :
      sent.type === 'queue' ? tr('Check your queue and conversation before sending again.') :
        tr('Check the latest messages before sending again.');
    return <div class="deliveryCheck" role="alert">
      <p><CircleAlert size={16}/><span>{online ? tr('Delivery unconfirmed. {0}', check) :
        tr('Delivery unconfirmed. Check after reconnecting. Your draft is safe.')}</span></p>
      {online && <div class="buttons">
        <button onClick={() => client.resolveDelivery(sent.op, 'delivered')}>{tr('Delivered · clear original')}</button>
        <button onClick={() => client.resolveDelivery(sent.op, 'edit')}>{tr('Not sent · keep editing')}</button>
      </div>}
    </div>;
  }
  return <div class="issue" role="alert"><CircleAlert size={17}/><p>{feedback(issue.message)}</p>
    {issue.uncertain ? <button class="textButton" onClick={client.acknowledge}>{tr('I checked')}</button> :
      <button class="icon" aria-label={tr('Dismiss')} onClick={client.acknowledge}><X size={17}/></button>}
  </div>;
}

export function Composer({ s, card, client, panel, setPanel, onSubmit }) {
  const id = card.id, draft = s.drafts[id] || '', issue = s.issues[id];
  const input = useRef(), caretAfterInsert = useRef(null);
  const pictures = useRef(), documents = useRef();
  const files = s.attachments[id] || [];
  const [fileIssue, setFileIssue] = useState('');
  const pending = s.pending?.id === id;
  const transfer = pending && s.transfer;
  const [stalled, setStalled] = useState(false);
  const sent = s.outgoing[id];
  const error = draftIssue(draft) || (files.length ? filesIssue(files, s.uploadLimits) : '');
  const working = card.status === 'working' && s.network === 'online' && s.permissions.reply && !card.fresh;
  const controls = !card.asking && working && s.turnControls && !card.binding;
  const result = s.notice?.turnAction && s.notice.id === id && !issue && !error && !s.pending && !stalled && s.network === 'online';
  const reason = s.network !== 'online' ? tr('While offline, drafts stay on this device') :
    issue?.uncertain ? tr('Check the last send first') : pending ? tr('Sending to your Mac') : s.pending ? tr('Another session is submitting an action') :
    sent ? tr('Submitted. Waiting for the conversation to sync') : !s.permissions.reply ? tr('This device can only read conversations') :
    card.fresh ? (!s.agents.includes(card.agent) ? tr('Agent unavailable. Choose another.') : '') :
    card.asking ? tr('Answer the question first') :
    controls ? card.turnIssue || (!s.turn || !s.revision ? tr('Waiting for the original session to sync') : '') :
    working && !card.binding ? tr('Update Vimber on your Mac to control a running task.') :
      card.reason || (s.queue && !card.manualReply ? tr('Review your queue before sending') : '') || (!s.revision ? tr('Waiting for the original session to sync') : '');
  const enabled = !s.pending && !reason && (!!draft.trim() || !!files.length) && !error;
  const agent = names[card.agent];
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = el.scrollHeight + 'px';
    };
    fit();
    if (caretAfterInsert.current !== null && panel === null) {
      el.focus({ preventScroll: true });
      el.setSelectionRange(caretAfterInsert.current, caretAfterInsert.current);
      caretAfterInsert.current = null;
    }
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [draft, id, s.permissions.reply, panel, card.archived, !!transfer, files.length, !!fileIssue, !!issue]);
  useEffect(() => {
    setStalled(false);
    if (!sent) return;
    const timer = setTimeout(() => setStalled(true), 18000);
    return () => clearTimeout(timer);
  }, [sent, id]);

  function submit(intent = 'queue') {
    if (enabled && (controls ? client.control(intent) : client.send())) {
      setFileIssue('');
      onSubmit();
    }
  }
  function add(items) {
    if (client.state.id !== id || !items.length) return;
    const previous = client.state.attachments[id] || [];
    const result = pickedFiles(previous, items, s.uploadLimits);
    const error = result.files.length > previous.length && client.attach(result.files, id);
    setFileIssue(error || result.issue);
  }
  function picked(e) {
    const el = e.currentTarget;
    add(Array.from(el.files || []));
    el.value = '';
  }
  function pick(ref) {
    setPanel(null);
    ref.current.click();
  }
  function insert(kind, reply) {
    const el = input.current;
    if (!el || id !== client.state.id) return;
    if (kind === 'apk' && !s.permissions.download) {
      setPanel(null);
      setFileIssue(s.permissions.download === false ? grantHelp(s, tr('Download APKs from agent replies')) : tr('Update Vimber on your Mac first.'));
      return;
    }
    const { text, caret } = insertText(draft, el.selectionStart, el.selectionEnd, kind, reply);
    // Restore focus after the modal has released the underlying editor.
    caretAfterInsert.current = caret;
    setPanel(null);
    client.draft(text);
  }
  const last = panel === 'insert' ? [...s.messages].reverse().find(m => !m.user)?.text : null;
  const preview = photo => setPanel({ photo, id, returnTo: panel === 'files' ? 'files' : null });
  const remove = i => setFileIssue(client.attach(files.filter((_, j) => j !== i), id));
  if (card.archived) return <div class="composer">
    {issue && <Issue issue={issue} client={client}/>}
    <p class="reason">{feedback(card.locked) || tr('Archived. Restore to continue replying.')}</p>
    <button class="soft block" disabled={!!(s.pending || card.locked || issue?.uncertain) || s.network !== 'online'}
      onClick={() => client.manage('restore')}><ArchiveRestore size={18}/>{tr('Restore to canvas')}</button>
  </div>;
  return <div class={'composer' + (issue?.delivery && s.network === 'online' ? ' checking' : '')}>
    {issue && <Issue issue={issue} client={client}/>}
    {fileIssue && <div class="issue" role="alert"><CircleAlert size={17}/><p>{fileIssue}</p>
      <button class="icon" aria-label={tr('Dismiss attachment notice')} onClick={() => setFileIssue('')}><X size={17}/></button>
    </div>}
    {transfer && <Transfer transfer={transfer} cancel={client.cancelUpload}/>}
    {stalled && <div class="issue" role="status"><Clock3 size={18}/><p>{tr('Your Mac received the request, but there’s no new record yet. Check the original session.')}</p><button class="textButton" onClick={client.acknowledge}>{tr('I checked')}</button></div>}
    {s.queue && <QueueBar {...{ s, card, client, panel, setPanel }}/>}
    {panel?.intent && <TurnSheet {...{ s, card, client, panel, onSubmit }} close={() => setPanel(null)}/>}
    {!transfer && !stalled && !issue?.uncertain && !card.asking && (error || (reason && !pending && !s.queue && !result)) &&
      (card.connectionFailed && !error && reason === card.reason
        ? <div class="issue" role="status"><CircleAlert size={17}/><p>{feedback(reason)}</p></div>
        : <p class={'reason' + (error ? ' warn' : '')} role="status">{feedback(error || reason)}</p>)}
    {result && (!controls || !enabled) ? <p class="reason turnResult" role="status">
      <Check size={16} aria-hidden="true"/>{feedback(s.notice.text)}
    </p> : controls && enabled && !issue && <p class="reason">{turnHint(s, card)}</p>}
    {s.permissions.reply && <div class="inputBar">
      <input type="file" hidden multiple accept="image/*" ref={pictures} aria-label={tr('Choose images')} onChange={picked}/>
      <input type="file" hidden multiple ref={documents} aria-label={tr('Choose files')} onChange={picked}/>
      {!transfer && <Files files={files} preview={preview} disabled={!!s.pending} remove={remove} review={() => setPanel('files')}/>}
      <textarea ref={input} aria-label={tr('Reply')} autoCapitalize="sentences" autoComplete="off" enterKeyHint="enter"
        rows={1} value={draft} placeholder={working ? tr('Write your next message') : card.fresh ? tr('Describe your task') : tr('Continue the conversation')}
        onPaste={e => {
          const items = Array.from(e.clipboardData?.files || []);
          if (!items.length) return;
          e.preventDefault();
          if (s.permissions.upload) add(items);
          else setFileIssue(grantHelp(s, tr('Send images and files to Mac')));
        }}
        onInput={e => client.draft(e.currentTarget.value)}
        onKeyDown={e => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); }
        }}/>
      <div class="composeTools">
        <button class="icon add" onClick={() => setPanel('insert')} aria-label={tr('Insert')}><Plus size={22}/></button>
        {controls ? <TurnButtons {...{ s, card, enabled, submit, setPanel }}/> : <>
        {card.branch && <button class="composerBranch" onClick={() => setPanel('thread')} aria-label={`${tr('View branches')} ` + card.branch}>
          <GitBranch size={15}/><span>{card.branch}</span>
        </button>}
        <button class="agentName" onClick={() => setPanel(card.fresh ? 'new' : 'thread')}
          aria-label={card.fresh ? tr('Switch agent') : `${tr('View')} ` + agent + ` ${tr('Session details')}`}>{agent}</button>
        <button aria-label={tr('Send')} class="send" disabled={!enabled}
          onMouseDown={e => e.preventDefault()} onClick={() => submit()}>
          <span>{pending ? <LoaderCircle size={18} class="spin"/> : <ArrowUp size={20} strokeWidth={2.5}/>}</span>
        </button>
        </>}
      </div>
    </div>}
    {panel === 'files' && !!files.length && <Sheet className="draftFiles" title={tr('Unsent attachments')} close={() => setPanel(null)}>
      <Files files={files} preview={preview} disabled={!!s.pending} remove={remove}/>
    </Sheet>}
    {panel === 'insert' && <Sheet title={tr('Insert')} close={() => setPanel(null)}>
      <div class="optionGroup">
        <Option icon={Image} disabled={!s.permissions.upload || !!s.pending} onClick={() => pick(pictures)}>{tr('Image')}</Option>
        <Option icon={FileText} disabled={!s.permissions.upload || !!s.pending} onClick={() => pick(documents)}>{tr('File')}</Option>
        <Option icon={Package} disabled={!!s.pending} onClick={() => insert('apk')}
          count={s.permissions.download ? tr('Insert request') : tr('How to enable')}>{tr('Ask {0} for an APK', agent)}</Option>
        <Option icon={CodeXml} onClick={() => insert('code')}>{tr('Insert code block')}</Option>
        <Option icon={Quote} disabled={!last} onClick={() => insert('quote', last)}>{tr('Quote last reply')}</Option>
      </div>
      <p>{!s.permissions.upload ? grantHelp(s, tr('Send images and files to Mac')) :
        tr('{0}. {1}', limitText(s.uploadLimits), s.demo ? tr('The demo keeps attachments on this device until you exit.') : tr('Sent files are saved on your Mac for the agent to read.'))}</p>
    </Sheet>}
  </div>;
}
