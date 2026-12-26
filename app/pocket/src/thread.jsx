/** @jsxImportSource preact */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  ArrowDown, Check, ChevronLeft, ChevronRight, Copy, Ellipsis, LoaderCircle, MessageSquareText,
  PanelLeft, PanelLeftClose, ShieldCheck,
} from 'lucide-preact';
import { names, timeOf } from './view.js';
import { Composer, Issue } from './composer.jsx';
import { renderReply } from './markdown.js';

function Message({ msg }) {
  const html = useMemo(() => !msg.user && renderReply(msg.text), [msg.user, msg.text]);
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
  if (msg.user) return <div class="userLine"><div dir="auto">{msg.text}</div></div>;
  return <div class="replyLine">
    <div class="markdown" onClick={e => {
      const button = e.target.closest('button[data-copy-code]');
      if (button) copy(button.closest('.codePanel').querySelector('code').textContent, button);
    }} dangerouslySetInnerHTML={{ __html: html }}/>
    <div class="replyTools">
      <button class="icon" aria-label="复制回复" onClick={() => copy(msg.text)}>
        {feedback?.copied && !feedback.button ? <Check size={16}/> : <Copy size={16}/>}
      </button>
      <span role="status">{label}</span>
    </div>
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
    if (pinned.current || s.pending?.id === card.id) bottom();
  }, [s.messages, s.request?.token, s.outgoing, s.pending, s.problem, card.status]);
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
        <h2 dir="auto">{card.title || agent}</h2>
        <small>{s.workspace || s.name}{s.demo ? ' · 示例' : ''}</small>
      </div>
      <button class="round" onClick={() => setPanel('thread')} aria-label="会话选项"><Ellipsis size={21}/></button>
    </header>
    <div class="reading">
      <div class="messages scroll" ref={log} onScroll={e => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 56;
        setAway(!pinned.current);
      }}>
        <div class="log">
          {s.partial && <div class="faint">仅显示最近的对话，完整记录请在 Mac 上查看</div>}
          {!s.messages.length && !s.problem && <div class="placeholder"><MessageSquareText size={28}/>
            <b>{s.revision ? '暂时没有可显示的对话' : s.network === 'online' ? '正在读取原会话…' : '等待连接 Mac'}</b>
          </div>}
          {s.messages.map((m,i) => <Message key={i + '/' + m.user + '/' + (m.time || '')} msg={m}/>)}
          {s.outgoing[card.id] && <div class="userLine pending"><div dir="auto">{s.outgoing[card.id]}</div><small>已发往 Mac</small></div>}
          {s.problem && <div class="issue"><p>{s.problem}</p><button class="textButton" onClick={client.refresh}>重试</button></div>}
          {s.network === 'online' && card.status === 'working' && !s.request &&
            <div class="progress" role="status"><LoaderCircle class="spin" size={15}/>{agent} 正在处理…</div>}
          {s.network === 'online' && s.request && <Approval client={client} s={s} review={review}/>}
        </div>
      </div>
      {away && <button class="round toBottom" onClick={bottom} aria-label={s.request ? '查看待审批命令' : '查看最新消息'}>
        {s.request ? <ShieldCheck size={18}/> : <ArrowDown size={18}/>}
      </button>}
    </div>
    {!s.request ? <Composer s={s} card={card} client={client} panel={panel} setPanel={setPanel}/> :
      <div class="approvalNote">仅对本次生效。超时后请在 Mac 上处理。</div>}
  </article>;
}
