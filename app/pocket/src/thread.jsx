/** @jsxImportSource preact */
import { tr, feedback } from './i18n.js';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  ArrowDown, Check, ChevronLeft, ChevronRight, Copy, Ellipsis, LoaderCircle, MessageSquareText,
  FileText, Image, Film, PanelLeft, PanelLeftClose, ShieldCheck,
} from 'lucide-preact';
import { names, timeOf, grantHelp } from './view.js';
import { replyIndex } from './replies.js';
import { QuestionBar } from './questions.jsx';
import { QueueBar } from './turns.jsx';
import { Composer, Issue } from './composer.jsx';
import { renderReply, renderUser, replyPages, linkedSession, threadId, readablePath, localFile } from './markdown.js';
import { replyFiles, attachmentPicture } from '../../src/mobile/previews.js';
import { pageName } from './pages.js';
import { openWebPage } from './native.js';
import { Sheet } from './sheet.jsx';
import { Files, PackageFile } from './files.jsx';

function Message({ msg, live = false, preview, readTarget, children }) {
  const files = useMemo(() => replyFiles(msg), [msg.pages, msg.pictures, msg.videos]);
  const { html, extra } = useMemo(() => msg.user || live
    ? { html: (msg.user ? renderUser : renderReply)(msg.text) }
    : replyPages(msg.text, files), [msg.user, msg.text, files, live]);
  const [feedback, setFeedback] = useState(null);
  const timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);
  // A long code block can put the reply footer several screens away.
  useLayoutEffect(() => {
    const button = feedback?.button;
    if (!button) return;
    button.textContent = feedback.copied ? tr('Copied') : tr('Touch and hold the code to copy');
    return () => { button.textContent = tr('Copy code'); };
  }, [feedback]);
  async function copy(text, button) {
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch { /* Some WebViews do not grant clipboard access. */ }
    clearTimeout(timer.current);
    setFeedback({ copied, button });
    timer.current = setTimeout(() => setFeedback(null), 2200);
  }
  const label = !feedback ? timeOf(msg.time) : !feedback.copied ? tr('Touch and hold the text to select and copy') :
    feedback.button ? tr('Code copied') : tr('Copied');
  if (msg.user) return <div class="userLine">
    <Files files={msg.attachments} preview={file => preview(file.slice ? file : attachmentPicture(file))}/>
    {msg.imageUnavailable && <small class="missingPhoto"><Image size={16}/>{tr('An original image is missing from this session. Check it on your Mac.')}</small>}
    {html && <div dir="auto" dangerouslySetInnerHTML={{ __html: html }}/>}
  </div>;
  return <div class="replyLine" data-read-target={readTarget || undefined} aria-label={live ? tr('Reply in progress') : undefined}>
    <div class="markdown" onClick={e => {
      const page = e.target.closest('button[data-page]');
      if (page) return preview(files[Number(page.dataset.page)] || (page.dataset.video ? { video: true, link: page.dataset.video } :
        page.dataset.picture ? { picture: true, link: page.dataset.picture } : undefined));
      const button = e.target.closest('button[data-copy-code]');
      if (button) copy(button.closest('.codePanel').querySelector('code').textContent, button);
    }} dangerouslySetInnerHTML={{ __html: html }}/>
    {extra?.map(file => <button class="pageFile" key={file.key} onClick={() => preview(file)}>
      {file.video ? <Film size={20}/> : file.picture ? <Image size={20}/> : <FileText size={20}/>}<span dir="auto">{pageName(file.link)}</span>
      <b>{file.video ? tr('Play video') : tr('Preview')}</b><ChevronRight size={16}/>
    </button>)}
    {children}
    {!live && <div class="replyTools">
      <button class="icon" aria-label={tr('Copy response')} onClick={() => copy(msg.text)}>
        {feedback?.copied && !feedback.button ? <Check size={16}/> : <Copy size={16}/>}
      </button>
      <span role="status">{label}</span>
    </div>}
  </div>;
}

function Approval({ client, s, review }) {
  const ask = s.request;
  if (s.issues[s.id]?.uncertain) return <Issue issue={s.issues[s.id]} client={client}/>;
  return <section class="approval" aria-label={tr('Command awaiting approval')}>
    <div class="approvalTitle"><ShieldCheck size={18}/><strong>{tr('Claude wants to run a command')}</strong>
      <small>{ask.remaining === null ? tr('Demo') : tr('{0}s', ask.remaining)}</small></div>
    <pre dir="ltr">{ask.command}</pre>
    <div class="buttons">
      <button class="soft" disabled={!!s.pending} onClick={() => review({ token: ask.token, allow: false })}>{tr('Reject')}</button>
      <button class="primary" disabled={!!s.pending} onClick={() => review({ token: ask.token, allow: true })}>{tr('Review and allow')}<ChevronRight size={16}/></button>
    </div>
  </section>;
}

// Selecting a card only subscribes to history. A reply counts as seen after
// its content is on screen, including when the reader scrolls back down.
function useVisibleReply(log, client, card, revision, index) {
  useEffect(() => {
    if (index < 0) return;
    const root = log.current;
    const target = root.querySelector('[data-read-target]');
    if (!target) return;
    let timer;
    function visible() {
      if (document.hidden || !target.isConnected || !target.hasAttribute('data-read-target') || document.querySelector('dialog[open]')) return false;
      // The copy button and timestamp alone are not a visible answer.
      const body = target.querySelector('.markdown');
      const rect = (body?.offsetHeight ? body : target).getBoundingClientRect();
      const box = root.getBoundingClientRect();
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop || 0;
      const bottom = top + (viewport?.height || window.innerHeight);
      return rect.width > 0 && Math.min(box.bottom, rect.bottom, bottom) - Math.max(box.top, rect.top, top) >= 16;
    }
    function check() {
      clearTimeout(timer);
      if (visible()) timer = setTimeout(() => {
        if (visible()) client.readReply(card, revision, index);
      }, 300);
    }
    const observer = new ResizeObserver(check);
    observer.observe(root);
    observer.observe(target);
    root.addEventListener('scroll', check);
    document.addEventListener('visibilitychange', check);
    window.visualViewport?.addEventListener('resize', check);
    check();
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      root.removeEventListener('scroll', check);
      document.removeEventListener('visibilitychange', check);
      window.visualViewport?.removeEventListener('resize', check);
    };
  }, [client, card.id, card.tag, card.completedAt, revision, index]);
}

function LinkHelp({ panel, s, choose, close }) {
  const { url, reference } = panel;
  const [copied, copy] = useState(null);
  const thread = threadId(url);
  const path = reference && localFile(url) && !url.startsWith('file:');
  const target = reference && linkedSession(s.cards, url);
  const apk = /\.apk(?:[?#].*)?$/i.test(url);
  const same = target && target.id === s.id;
  const note = !reference ? (s.demo ? tr('The offline demo won’t open websites.') : tr('This page can’t open here. Copy the address instead.')) :
    same ? tr('You’re already in this session.') : target ? target.title :
    thread ? tr('This session isn’t in the current project’s shared list. You can copy the link and open it in Codex on your Mac.') :
    apk && !s.permissions.download ? grantHelp(s, tr('Download APKs from agent replies')) :
    path ? tr('Pocket can’t preview this file. Copy the path to open it on your Mac.') :
    tr('Pocket can’t open this link. Copy the address to use it on your Mac.');
  return <Sheet title={thread ? tr('Codex session') : reference ? tr('Link details') : tr('Open web page')} close={close}>
    <p dir="auto">{note}</p>
    <p class="linkAddress" dir="ltr">{readablePath(url)}</p>
    {target && !same && <button class="primary block" onClick={() => choose(target.id)}>{tr('Open session')}</button>}
    <button class={target && !same ? 'soft block' : 'primary block'} onClick={async () => {
      try { await navigator.clipboard.writeText(readablePath(url)); copy(true); }
      catch { copy(false); }
    }}>{copied ? tr('Copied') : copied === false ? tr('Touch and hold the text to select and copy') :
      path ? tr('Copy path') : tr('Copy URL')}</button>
  </Sheet>;
}

export function Thread({ client, s, card, review, back, choose, wide, collapsed, toggle, panel, setPanel, covered }) {
  const preview = file => {
    if (s.demo && file?.slice) return setPanel({ photo: file, id: s.id });
    if (!file?.key || client.preview(file) === false) setPanel({ html: true, file });
  };
  const log = useRef(), pinned = useRef(true), start = useRef();
  const index = covered ? -1 : replyIndex(s, card);
  useVisibleReply(log, client, card, s.revision, index);
  const [away, setAway] = useState(false);
  const bottom = () => {
    const el = log.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    pinned.current = true;
    setAway(false);
  };
  useLayoutEffect(() => {
    if (pinned.current) bottom();
  }, [s.messages, s.request?.token, s.outgoing, s.pending, s.problem, card.status, s.stream, s.queue]);
  // Resizing the keyboard, composer or tablet split should follow new replies
  // only when the user was already reading the tail of the conversation.
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => { if (pinned.current) bottom(); });
    observer.observe(log.current);
    return () => observer.disconnect();
  }, []);
  const agent = names[card.agent];
  return <article class="thread" aria-label={tr('Original session')}
    onTouchStart={e => {
      const p = e.touches[0];
      start.current = !wide && e.touches.length === 1 && p.clientX < 22 ? [p.clientX, p.clientY] : null;
    }}
    onTouchEnd={e => {
      const p = e.changedTouches[0], from = start.current;
      start.current = null;
      if (from && !e.touches.length && p.clientX - from[0] > 85 && Math.abs(p.clientY - from[1]) < 55) back();
    }}>
    <header class="threadHead">
      {wide ? <button class="round" aria-label={collapsed ? tr('Show sidebar') : tr('Hide sidebar')} onClick={toggle}>
        {collapsed ? <PanelLeft size={19}/> : <PanelLeftClose size={19}/>}
      </button> : <button class="round back" aria-label={tr('Back to sessions')} onClick={back}><ChevronLeft size={24}/></button>}
      <div class="threadTitle">
        <h2 dir="auto">{card.archived ? `${tr('Archived ·')} ` : ''}{card.title || agent}</h2>
        <small>{s.workspace || s.name}{s.demo ? ` ${tr('· Demo')}` : ''}</small>
      </div>
      <button class="round" onClick={() => setPanel(card.fresh ? 'new' : 'thread')} aria-label={tr('Session options')}><Ellipsis size={21}/></button>
    </header>
    <div class="reading">
      <div class="messages scroll" ref={log} onScroll={e => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 56;
        setAway(!pinned.current);
      }}>
        <div class="log" onClick={async e => {
          const link = e.target.closest('button[data-web-url],button[data-reference]');
          if (!link) return;
          const reference = link.dataset.reference;
          if (reference) {
            if (/\.apk(?:[?#].*)?$/i.test(reference)) {
              const matches = [...(link.closest('.replyLine')?.querySelectorAll('.apk') || [])]
                .filter(el => el.querySelector('b')?.textContent === pageName(reference));
              if (matches.length === 1) {
                matches[0].scrollIntoView({ block: 'center' });
                matches[0].focus({ preventScroll: true });
                return;
              }
            }
            return setPanel({ url: reference, reference: true });
          }
          const url = link.dataset.webUrl;
          if ((s.demo || !(await openWebPage(url))) && link.isConnected) setPanel({ url });
        }}>
          {s.partial && <div class="faint">{tr('Recent messages only. See the full history on your Mac.')}</div>}
          {card.fresh && <div class="placeholder">
            <MessageSquareText size={28}/><b>{tr('Send your first message to {0}', agent)}</b>
            <p>{s.demo ? tr('Offline demo. Content stays on this device.') : tr('Sending creates a session in “{0}” on your Mac.', s.workspace)}</p>
            <button class="textButton" disabled={!!s.pending} onClick={() => setPanel('new')}>{tr('Change agent')}</button>
          </div>}
          {!card.fresh && !s.messages.length && !s.problem && !s.stream && !s.outgoing[card.id] && <div class="placeholder"><MessageSquareText size={28}/>
            <b>{card.binding ? tr('Starting session…') : s.revision ? tr('No messages to show yet') : s.network === 'online' ? tr('Reading the original session…') : tr('Waiting for Mac connection')}</b>
          </div>}
          {s.messages.map((m,i) => <Message key={i + '/' + m.user + '/' + (m.time || '')} msg={m} preview={preview} readTarget={i === index}>
            {!m.user && s.permissions.download && m.apks?.map((file, j) =>
              <PackageFile key={file.key || j} file={file} s={s} client={client}/>)}
          </Message>)}
          {s.outgoing[card.id] && <div class="userLine pending"><div dir="auto"
            dangerouslySetInnerHTML={{ __html: renderUser(s.outgoing[card.id]) }}/><small>{tr('Sent to Mac')}</small></div>}
          {s.problem && <div class="issue"><p>{feedback(s.problem)}</p><button class="textButton" onClick={client.refresh}>{tr('Retry')}</button></div>}
          {s.stream && !s.request && !card.asking && <Message live msg={{ text: s.stream }}/>}
          {s.network === 'online' && card.status === 'working' && !s.request &&
            <div class="progress" role="status"><LoaderCircle class="spin" size={15}/>{agent} {
              card.networkRetry ? tr('Reconnecting · attempt {0}', card.networkRetry) : s.stream ? tr('Replying') : tr('Working…')}</div>}
          {s.network === 'online' && s.request && <Approval client={client} s={s} review={review}/>}
        </div>
      </div>
      {away && index >= 0 && !s.request ? <button class="round toBottom toReply" onClick={() => {
        log.current.querySelector('[data-read-target]')?.scrollIntoView({ block: 'start' });
      }}>{tr('New reply')}<ArrowDown size={16}/></button> :
      away && <button class="round toBottom" onClick={bottom} aria-label={s.request ? tr('View pending command') : tr('Latest messages')}>
        {s.request ? <ShieldCheck size={18}/> : <ArrowDown size={18}/>}
      </button>}
    </div>
    {card.asking && s.network === 'online' && !s.request && s.permissions.reply &&
      <QuestionBar {...{ s, card, client, panel, setPanel }}/>}
    {!s.request ? <Composer s={s} card={card} client={client} panel={panel} setPanel={setPanel} onSubmit={bottom}/> :
      s.queue ? <div class="composer"><QueueBar {...{ s, card, client, panel, setPanel }}/></div> :
        <div class="approvalNote">{tr('Applies once. Handle expired requests on your Mac.')}</div>}
    {panel?.url && <LinkHelp panel={panel} s={s} choose={choose} close={() => setPanel(null)}/>}
  </article>;
}
