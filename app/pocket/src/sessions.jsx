/** @jsxImportSource preact */
import { LanguagePicker } from './language.jsx';
import { PictureViewer } from './picture.jsx';
import { pageName } from './pages.js';
import { tr, feedback } from './i18n.js';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Check, Laptop, MessageSquareText, WifiOff } from 'lucide-preact';
import { backListener } from './native.js';
import { downloadHint, selectedCard } from './view.js';
import { Sidebar } from './list.jsx';
import { Sheet } from './sheet.jsx';
import { Management, NewSession } from './management.jsx';
import { Thread } from './thread.jsx';
import { PageHelp, PageViewer } from './page.jsx';
import { AddProject } from './projects.jsx';

function Settings({ client, s, close }) {
  const [forget, setForget] = useState(false);
  const online = s.network === 'online';
  return <Sheet title={tr('Connection and permissions')} close={close}>
    <div class="deviceRow"><Laptop size={26}/><div>
      <b>{s.name || tr('My Mac')}</b>
      <small>{s.workspace || tr('Waiting for sync')} · {s.demo ? tr('Offline demo') : online ? tr('Connected') : tr('Temporarily offline')}</small>
    </div></div>
    <LanguagePicker/>
    <div class="facts">
      <div>{`${tr('View conversations')} `}<Check size={17}/></div>
      <div>{`${tr('Add project')} `}<span>{s.projectRoot || tr('Not allowed')}</span></div>
      <div>{`${tr('Send replies')} `}<span>{s.permissions.reply ? tr('Allowed') : tr('Not allowed')}</span></div>
      <div>{`${tr('Stop replies and send immediately')} `}<span>{s.turnControls ? s.permissions.interrupt ? tr('Allowed') : tr('Not allowed') : tr('Update Mac app')}</span></div>
      <div>{`${tr('One-time Claude approval')} `}<span>{s.permissions.approve ? tr('Allowed') : tr('Not allowed')}</span></div>
      <div>{`${tr('Send images and files')} `}<span>{s.permissions.upload ? tr('Allowed') : tr('Not allowed')}</span></div>
      <div>{`${tr('Download APKs from agent replies')} `}<span>{s.permissions.download ? tr('Allowed') :
        s.permissions.download === false ? tr('Not allowed') : s.features ? tr('Update Mac app') : tr('Waiting for sync')}</span></div>
      <div>{tr('Preview conversation images')}<span>{s.permissions.images ? tr('Allowed') :
        s.permissions.images === false ? tr('Not allowed') : s.features ? tr('Update Mac app') : tr('Waiting for sync')}</span></div>
      <div>{tr('Preview conversation videos')}<span>{s.permissions.videos ? tr('Allowed') :
        s.permissions.videos === false ? tr('Not allowed') : s.features ? tr('Update Mac app') : tr('Waiting for sync')}</span></div>
      <div>{tr('HTML preview')}<span>{s.permissions.html ? tr('Allowed') + (s.permissions.htmlPort ? ' · localhost:' + s.permissions.htmlPort : '') :
        s.permissions.html === false ? tr('Not allowed') : s.features ? tr('Update Mac app') : tr('Waiting for sync')}</span></div>
      <div>{`${tr('Create, archive and restore')} `}<span>{s.permissions.manage ? tr('Allowed') : tr('Not allowed')}</span></div>
      <div>{`${tr('Delete card')} `}<span>{s.permissions.erase ? tr('Confirmation required') : tr('Not allowed')}</span></div>
    </div>
    <p>{s.demo ? tr('Demo data stays on this device and is cleared when you exit the demo.') :
      tr('Open Mobile at the bottom right on your Mac, then Permissions beside this device. Conversations and attachments are end-to-end encrypted. Drafts last for this run only.')}</p>
    {s.demo ? <button class="primary block" onClick={() => client.remove()}>{tr('Exit demo')}</button> :
      forget ? <>
        <p class="warn">{tr('Removes pairing details and unsent drafts from this device. Remove the device on your Mac to revoke access completely.')}</p>
        <div class="buttons">
          <button class="soft" onClick={() => setForget(false)}>{tr('Cancel')}</button>
          <button class="danger" onClick={() => client.remove()}>{tr('Confirm removal')}</button>
        </div></> :
        <button class="soft block" onClick={() => setForget(true)}>{tr('Remove this Mac')}</button>}
  </Sheet>;
}

export function Sessions({ client, s }) {
  const [panel, setPanel] = useState(null);
  const pageBack = useRef();
  const [search, setSearch] = useState(null);
  const [listReset, setListReset] = useState(0);
  const [review, setReview] = useState(null);
  const projectBack = useRef();
  const [wide, setWide] = useState(() => matchMedia('(min-width: 760px)').matches);
  const [collapsed, setCollapsed] = useState(false);
  const card = selectedCard(s);
  const online = s.network === 'online';
  const close = () => setPanel(panel?.returnTo || null);
  const unsaved = s.download?.stage === 'ready';
  const inFlight = !!s.transfer || !!downloadHint(s);
  const choose = (id, confirmed = false, updates = false) => {
    if (id !== s.id && inFlight && !confirmed) return setPanel({ leave: id, updates });
    close();
    setReview(null);
    if (updates) {
      setSearch(null);
      setCollapsed(false);
      setListReset(n => n + 1);
    }
    if (s.id !== id) client.select(id);
  };

  useEffect(() => {
    const media = matchMedia('(min-width: 760px)');
    const adjust = e => {
      setWide(e.matches);
      setCollapsed(false);
      if (!e.matches) setPanel(p => ['filters', 'project'].includes(p) ? null : p);
    };
    media.addEventListener('change', adjust);
    return () => media.removeEventListener('change', adjust);
  }, []);
  // The Mac can return this device to its paired project while a search or
  // new-session picker is open. Don't carry those actions across projects.
  useEffect(() => {
    setSearch(null);
    setPanel(p => ['filters', 'new', 'project'].includes(p) ? null : p);
  }, [s.project]);
  useEffect(() => {
    if (!card) {
      setCollapsed(false);
      const first = s.cards.find(c => !c.archived);
      if (wide && first && !first.unread && online && !s.resuming) client.select(first.id);
    }
  }, [wide, card?.id, s.cards.length, online, s.resuming]);
  useEffect(() => {
    if (!s.notice) return;
    const timer = setTimeout(client.dismiss, s.notice.undo ? 6500 : 4200);
    return () => clearTimeout(timer);
  }, [s.notice]);
  useEffect(() => {
    if (panel?.questions && panel.questions !== s.question?.token) setPanel(null);
  }, [panel, s.question]);
  useEffect(() => {
    if (panel?.leave !== undefined && !inFlight) close();
  }, [panel, inFlight]);
  useEffect(() => {
    if (panel?.photo && (panel.id !== s.id || (!s.demo && !s.attachments[s.id]?.includes(panel.photo)))) setPanel(null);
    if ((panel === 'queue' && !s.queue?.items.length) ||
        (panel === 'files' && (s.request || !s.attachments[s.id]?.length || card?.archived)) ||
        (panel?.intent && (s.request || panel.id !== card?.id || !s.permissions.reply))) close();
    if (review && (review.token !== s.request?.token || !online)) setReview(null);
    if ((!card && (panel?.url || panel?.html || ['thread', 'insert', 'archive'].includes(panel))) ||
        (panel === 'insert' && (s.request || !s.permissions.reply))) close();
  }, [s.request?.token, online, review, card?.id, card?.archived, panel, s.permissions.reply, s.queue, s.attachments]);
  useEffect(() => {
    if (!s.page && !review && !s.deleteReview && !panel && (wide || !card) && search === null) return;
    const back = () => {
      if (pageBack.current) pageBack.current();
      else if (s.deleteReview) client.cancelReview();
      else if (review) setReview(null);
      else if (panel === 'addProject' && projectBack.current) projectBack.current();
      else if (panel) close();
      else if (!wide && card) choose(null);
      else setSearch(null);
    };
    const key = e => {
      if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) {
        e.preventDefault();
        back();
      }
    };
    const remove = backListener(back);
    window.addEventListener('keydown', key);
    return () => { remove?.(); window.removeEventListener('keydown', key); };
  }, [review, s.deleteReview, panel, wide, card?.id, search !== null, inFlight, !!s.page]);

  return <main class={'sessions' + (card ? ' detail' : '') + (collapsed && wide && card ? ' collapsed' : '')}>
    {!online && <div class="offline" role="status"><WifiOff size={17}/>
      <span>{feedback(s.error) || (s.network === 'connecting' ? tr('Connecting to your Mac…') : tr('Disconnected. Keep your Mac awake with Vimber open.'))}</span>
      <button onClick={client.retry}>{tr('Reconnect')}</button>
    </div>}
    {s.notice?.undo ? <div class="notice undo" role="status">
      {feedback(s.notice.text)}<button onClick={client.undoDelivery}>{tr('Restore draft')}</button>
    </div> : s.notice && !(s.notice.turnAction && s.notice.id === card?.id) && <button class="notice" onClick={() => {
      client.dismiss();
      if (s.notice.batch) choose(wide ? s.id : null, false, true);
      else if (s.notice.id) choose(s.notice.id);
    }}>
      {feedback(s.notice.text)}{s.notice.batch && <b>{tr('View list')}</b>}
    </button>}
    <div class="split">
      <Sidebar key={s.project + '/' + listReset} s={s} client={client} choose={choose} search={search} setSearch={setSearch} panel={panel} setPanel={setPanel}/>
      {card ? <Thread key={card.id} s={s} client={client} card={card} panel={panel} setPanel={setPanel}
        covered={!!(s.page || review || s.deleteReview || panel)}
        review={setReview} choose={choose} back={() => choose(null)} wide={wide} collapsed={collapsed} toggle={() => setCollapsed(!collapsed)}/> :
        <div class="emptyDetail placeholder"><MessageSquareText size={34}/><b>{tr('Choose a session')}</b><p>{tr('Open a conversation from your Mac on the left.')}</p></div>}
    </div>
    {review && review.token === s.request?.token && online &&
      <Sheet title={review.allow ? tr('Allow this run only?') : tr('Reject this request?')} close={() => setReview(null)}>
        <p>{s.workspace} · {card?.title}</p>
        <pre class="confirmCommand" dir="ltr">{s.request.command}</pre>
        <p>{s.demo ? tr('This is an offline demo. No commands will run.') : review.allow ? tr('Claude will run the command above on your Mac. Check the full command carefully.') : tr('Claude will receive a rejection.')}</p>
        <div class="buttons"><button class="soft" onClick={() => setReview(null)}>{tr('Cancel')}</button>
          <button class={review.allow ? 'primary' : 'danger'} disabled={!!s.pending}
            onClick={() => { client.decide(review.token, review.allow); setReview(null); }}>{review.allow ? tr('Allow once') : tr('Confirm rejection')}</button>
        </div>
      </Sheet>}
    {panel === 'settings' && <Settings client={client} s={s} close={close}/>}
    {panel?.html && <PageHelp s={s} client={client} file={panel.file} close={close}/>}
    {panel?.photo && <PictureViewer file={panel.photo} name={panel.photo.name} close={close} back={pageBack}/>}
    {s.page?.file.picture ? <PictureViewer key={s.page.file.key} page={s.page}
      name={s.page.file.attachment ? s.page.file.link : pageName(s.page.file.link)} close={client.closePreview}
      retry={() => client.preview(s.page.file, s.page.original)}
      original={() => client.preview(s.page.file, true)} back={pageBack}/> :
      s.page && <PageViewer key={s.page.op} page={s.page} client={client} name={s.name} back={pageBack}/>}
    {panel?.leave !== undefined && inFlight && <Sheet title={tr('Leave this session?')} close={close}>
      {s.transfer && <p>{tr('Leaving stops the send and keeps your draft and attachments.')}</p>}
      {unsaved ? <p>{tr('This APK hasn’t been saved. Leaving discards the temporary file. You’ll need to download it again.')}</p> :
        s.download?.stage === 'receiving' && <p>{tr('Leaving stops the download. You’ll have to start again.')}</p>}
      {s.download?.stage === 'saving' && <p>{tr('Finish saving first.')}</p>}
      <div class="buttons"><button class="soft" onClick={close}>{tr('Stay here')}</button>
        <button class="danger" disabled={s.download?.stage === 'saving'} onClick={() => choose(panel.leave, true, panel.updates)}>
          {unsaved ? tr('Discard and leave') : tr('Stop and leave')}
        </button>
      </div>
    </Sheet>}
    {panel === 'addProject' && <AddProject key={s.folderGrant} client={client} s={s} close={close} back={projectBack}/>}
    {panel === 'new' && <NewSession s={s} client={client} close={close}/>}
    {card && !card.fresh && (s.deleteReview || ['thread', 'archive'].includes(panel)) &&
      <Management s={s} client={client} card={card} panel={panel} setPanel={setPanel}/>}
  </main>;
}
