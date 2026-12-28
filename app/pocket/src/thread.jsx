/** @jsxImportSource preact */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  ArrowDown, Check, ChevronLeft, ChevronRight, Copy, Ellipsis, LoaderCircle, MessageSquareText,
  PanelLeft, PanelLeftClose, ShieldCheck,
} from 'lucide-preact';
import { names, timeOf } from './view.js';
import { Composer, Issue } from './composer.jsx';
import { renderReply, renderUser } from './markdown.js';
import { openWebPage } from './native.js';
import { Sheet } from './sheet.jsx';
import { Files, PackageFile } from './files.jsx';

function Message({ msg, live = false, children }) {
  const html = useMemo(() => (msg.user ? renderUser : renderReply)(msg.text), [msg.user, msg.text]);
  const [feedback, setFeedback] = useState(null);
  const timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);
  // A long code block can put the reply footer several screens away.
  useLayoutEffect(() => {
    const button = feedback?.button;
    if (!button) return;
    button.textContent = feedback.copied ? '已复制' : '请长按代码复制';
    return () => { button.textContent = '复制代码'; };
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
  const label = !feedback ? timeOf(msg.time) : !feedback.copied ? '请长按正文选择并复制' :
    feedback.button ? '已复制代码' : '已复制';
  if (msg.user) return <div class="userLine">
    <Files files={msg.attachments}/>
    {html && <div dir="auto" dangerouslySetInnerHTML={{ __html: html }}/>}
  </div>;
  return <div class="replyLine" aria-label={live ? '正在生成的回复' : undefined}>
    <div class="markdown" onClick={e => {
      const button = e.target.closest('button[data-copy-code]');
      if (button) copy(button.closest('.codePanel').querySelector('code').textContent, button);
    }} dangerouslySetInnerHTML={{ __html: html }}/>
    {children}
    {!live && <div class="replyTools">
      <button class="icon" aria-label="复制回复" onClick={() => copy(msg.text)}>
        {feedback?.copied && !feedback.button ? <Check size={16}/> : <Copy size={16}/>}
      </button>
      <span role="status">{label}</span>
    </div>}
  </div>;
}

function Approval({ client, s, review }) {
  const ask = s.request;
  if (s.issues[s.id]?.uncertain) return <Issue issue={s.issues[s.id]} client={client}/>;
  return <section class="approval" aria-label="待审批命令">
    <div class="approvalTitle"><ShieldCheck size={18}/><strong>Claude 请求运行命令</strong>
      <small>{ask.remaining === null ? '示例' : `${ask.remaining} 秒`}</small></div>
    <pre dir="ltr">{ask.command}</pre>
    <div class="buttons">
      <button class="soft" disabled={!!s.pending} onClick={() => review({ token: ask.token, allow: false })}>拒绝</button>
      <button class="primary" disabled={!!s.pending} onClick={() => review({ token: ask.token, allow: true })}>核对并允许<ChevronRight size={16}/></button>
    </div>
  </section>;
}

export function Thread({ client, s, card, review, back, wide, collapsed, toggle, panel, setPanel }) {
  const log = useRef(), pinned = useRef(true), start = useRef();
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
  }, [s.messages, s.request?.token, s.outgoing, s.pending, s.problem, card.status, s.stream]);
  // Resizing the keyboard, composer or tablet split should follow new replies
  // only when the user was already reading the tail of the conversation.
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => { if (pinned.current) bottom(); });
    observer.observe(log.current);
    return () => observer.disconnect();
  }, []);
  const agent = names[card.agent];
  return <article class="thread" aria-label="原会话"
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
      {wide ? <button class="round" aria-label={collapsed ? '显示侧栏' : '收起侧栏'} onClick={toggle}>
        {collapsed ? <PanelLeft size={19}/> : <PanelLeftClose size={19}/>}
      </button> : <button class="round back" aria-label="返回会话列表" onClick={back}><ChevronLeft size={24}/></button>}
      <div class="threadTitle">
        <h2 dir="auto">{card.archived ? '已收起 · ' : ''}{card.title || agent}</h2>
        <small>{s.workspace || s.name}{s.demo ? ' · 示例' : ''}</small>
      </div>
      <button class="round" onClick={() => setPanel(card.fresh ? 'new' : 'thread')} aria-label="会话选项"><Ellipsis size={21}/></button>
    </header>
    <div class="reading">
      <div class="messages scroll" ref={log} onScroll={e => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 56;
        setAway(!pinned.current);
      }}>
        <div class="log" onClick={async e => {
          const link = e.target.closest('button[data-web-url]');
          if (!link) return;
          const url = link.dataset.webUrl;
          if (!(await openWebPage(url)) && link.isConnected) setPanel({ url });
        }}>
          {s.partial && <div class="faint">仅显示最近的对话，完整记录请在 Mac 上查看</div>}
          {card.fresh && <div class="placeholder">
            <MessageSquareText size={28}/><b>向 {agent} 发送第一条消息</b>
            <p>{s.demo ? '这是离线示例，内容只在本机显示。' : `发送后将在 Mac 的「${s.workspace}」项目中创建会话。`}</p>
            <button class="textButton" disabled={!!s.pending} onClick={() => setPanel('new')}>更换 Agent</button>
          </div>}
          {!card.fresh && !s.messages.length && !s.problem && !s.stream && !s.outgoing[card.id] && <div class="placeholder"><MessageSquareText size={28}/>
            <b>{card.binding ? '正在启动会话…' : s.revision ? '暂时没有可显示的对话' : s.network === 'online' ? '正在读取原会话…' : '等待连接 Mac'}</b>
          </div>}
          {s.messages.map((m,i) => <Message key={i + '/' + m.user + '/' + (m.time || '')} msg={m}>
            {!m.user && s.permissions.download && m.apks?.map((file, j) =>
              <PackageFile key={file.key || j} file={file} s={s} client={client}/>)}
          </Message>)}
          {s.outgoing[card.id] && <div class="userLine pending"><div dir="auto"
            dangerouslySetInnerHTML={{ __html: renderUser(s.outgoing[card.id]) }}/><small>已发往 Mac</small></div>}
          {s.problem && <div class="issue"><p>{s.problem}</p><button class="textButton" onClick={client.refresh}>重试</button></div>}
          {s.stream && !s.request && <Message live msg={{ text: s.stream }}/>}
          {s.network === 'online' && card.status === 'working' && !s.request &&
            <div class="progress" role="status"><LoaderCircle class="spin" size={15}/>{agent} {
              card.networkRetry ? `正在重连 · 第 ${card.networkRetry} 次` : s.stream ? '正在回复' : '正在处理…'}</div>}
          {s.network === 'online' && s.request && <Approval client={client} s={s} review={review}/>}
        </div>
      </div>
      {away && <button class="round toBottom" onClick={bottom} aria-label={s.request ? '查看待审批命令' : '查看最新消息'}>
        {s.request ? <ShieldCheck size={18}/> : <ArrowDown size={18}/>}
      </button>}
    </div>
    {!s.request ? <Composer s={s} card={card} client={client} panel={panel} setPanel={setPanel} onSubmit={bottom}/> :
      <div class="approvalNote">仅对本次生效。超时后请在 Mac 上处理。</div>}
    {panel?.url && <Sheet title="查看网页" close={() => setPanel(null)}>
      <p>{s.demo ? '离线示例不会访问网页。' : '当前环境无法打开此网页，可以先复制网址。'}</p>
      <p class="linkAddress" dir="ltr">{panel.url}</p>
      <button class="primary block" onClick={async () => {
        try { await navigator.clipboard.writeText(panel.url); setPanel({ ...panel, copied: true }); }
        catch { setPanel({ ...panel, manual: true }); }
      }}>{panel.copied ? '已复制' : panel.manual ? '请长按网址复制' : '复制网址'}</button>
    </Sheet>}
  </article>;
}
