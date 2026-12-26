/** @jsxImportSource preact */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import MarkdownIt from 'markdown-it';
import {
  ArrowUp, ArrowDown, Asterisk, Bot, Check, ChevronLeft, ChevronRight, CircleAlert,
  Clock3, Copy, GitBranch, Inbox, LoaderCircle, LockKeyhole, MessageSquareText,
  Monitor, RefreshCw, Search, Settings2, ShieldCheck, SquareTerminal, WifiOff, X, Zap,
} from 'lucide-preact';
import { backListener } from './native.js';
import { Mark } from './start.jsx';

const names = { claude: 'Claude', codex: 'Codex', droid: 'Droid', pi: 'Pi' };
const labels = {
  waiting: '待处理', working: '进行中', done: '已完成', error: '请求失败', idle: '空闲',
  blocked: '无法启动', saved: '已休眠', exited: '已退出', interrupted: '已中断', starting: '启动中',
};
const markdown = new MarkdownIt({ html: false, linkify: false, breaks: true })
  .disable(['image', 'link', 'autolink']);
const clock = date => date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function timeOf(at) {
  if (!at) return '';
  const d = new Date(at), now = new Date();
  if (!Number.isFinite(d.valueOf())) return '';
  return now.toDateString() === d.toDateString() ? clock(d) : (d.getMonth()+1) + '月' + d.getDate() + '日';
}
function Avatar({ agent }) {
  const Icon = agent === 'codex' ? SquareTerminal : agent === 'claude' ? Asterisk : Bot;
  return <span class={'avatar ' + agent} aria-hidden="true">{agent === 'pi' ? 'π' : <Icon size={agent === 'claude' ? 28 : 22} strokeWidth={agent === 'claude' ? 2.35 : 1.9}/>}</span>;
}
function Status({ card }) {
  const status = card.status;
  return <span class={'status ' + status}><i/>{card.approval ? '待审批' : labels[status] || '同步中'}</span>;
}

function Sidebar({ s, client, settings, choose }) {
  const [filter, setFilter] = useState('all');
  const [searching, setSearching] = useState(false);
  const [search, setSearch] = useState('');
  const matches = s.cards.filter(c => [c.title, c.branch, names[c.agent]].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const visible = matches.filter(c => filter === 'all' || c.status === filter);
  const offline = s.network !== 'online';
  function clear() { setSearch(''); setSearching(false); setFilter('all'); }
  return <aside class="sidebar" aria-label="会话列表">
    <div class="deviceTop">
      <button class="mac" onClick={settings} aria-label="设备设置"><Mark size={34}/><span><b>{s.name || '我的 Mac'}</b><small class={offline?'muted':'connected'}><i/>{s.demo ? '示例设备' : offline ? '等待连接' : '已连接'}</small></span><ChevronRight size={15}/></button>
      {s.demo && <button class="demoTag" onClick={settings}>离线示例</button>}
      <button aria-label="连接与权限" class="icon" onClick={settings}><Settings2 size={21}/></button>
    </div>
    <div class="listHead"><div><h1>会话</h1><small>{s.workspace}</small></div>
      <button class="icon" aria-label={searching?'关闭搜索':'搜索会话'} onClick={() => { if (searching) clear(); else setSearching(true); }}>{searching ? <X/> : <Search size={22}/>}</button>
    </div>
    {searching && <div class="searchBox"><Search size={17}/><input autoFocus type="search" value={search} placeholder="搜索标题、Agent 或分支" aria-label="搜索内容" onInput={e=>setSearch(e.currentTarget.value)} onKeyDown={e=>{ if (e.key==='Escape') clear(); }}/></div>}
    <nav class="filters" aria-label="按状态筛选">{[['all','全部'], ['waiting','待处理'], ['working','进行中']].map(([value,label]) =>
      <button key={value} aria-pressed={filter===value} onClick={() => setFilter(value)}>{label}<span>{value === 'all' ? matches.length : matches.filter(c=>c.status===value).length}</span></button>)}</nav>
    <div class="cards scroll">
      {visible.map(c => <button key={c.id} class={'sessionRow ' + (c.id === s.id ? 'chosen' : '')} onClick={() => choose(c.id)} aria-current={c.id === s.id ? 'true' : undefined}>
        <Avatar agent={c.agent}/>
        <span class="rowMain">
          <span class="rowTop"><b>{c.title}</b><time>{timeOf(c.at)}</time></span>
          <span class="meta"><span>{names[c.agent]}</span>{c.branch && <span class="branch"><GitBranch size={12}/><span>{c.branch}</span></span>}<Status card={c}/></span>
          {s.previews[c.id] && <span class="preview">{s.previews[c.id]}</span>}
        </span>
      </button>)}
      {!visible.length && <div class="placeholder"><Inbox size={32}/>
        <b>{!s.cards.length ? (offline ? '等待 Mac 上线' : '还没有可共享的会话') : search ? '没有匹配的会话' : filter === 'waiting' ? '没有待处理的会话' : '没有进行中的会话'}</b>
        {s.cards.length ? <button class="textButton" onClick={clear}>查看全部</button> : <p>{offline ? '保持 Mac 唤醒，并打开 Vim Canvas。' : '在 Mac 打开此项目中的 Agent 会话，发送第一条消息后会自动显示。'}</p>}
      </div>}
      {s.total > s.cards.length && <p class="faint">显示最近 {s.cards.length} 个会话，共 {s.total} 个</p>}
    </div>
  </aside>;
}

function Message({ agent, msg }) {
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState(false);
  const html = useMemo(() => !msg.user && markdown.render(msg.text), [msg.user, msg.text]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(msg.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch { setProblem(true); }
  }
  if (msg.user) return <div class="userLine"><div>{msg.text}</div>{msg.time && <time>{timeOf(msg.time)}</time>}</div>;
  return <div class="replyLine">
    <div class="author"><Avatar agent={agent}/><b>{names[agent]}</b><time>{timeOf(msg.time)}</time>
      <button class="icon" aria-label={copied?'已复制':'复制回复'} onClick={copy}>{copied ? <Check size={16}/> : <Copy size={15}/>}</button></div>
    {problem && <small>请长按正文选中后复制</small>}
    <div class="markdown" dangerouslySetInnerHTML={{ __html: html }}/>
  </div>;
}

function Modal({ close, title, children }) {
  const ref = useRef();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog class="sheet" ref={ref} aria-label={title} onCancel={e => { e.preventDefault(); close(); }} onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div class="sheetBody"><div class="sheetTitle"><h2>{title}</h2><button class="icon" onClick={close} aria-label="关闭"><X size={21}/></button></div>{children}</div>
  </dialog>;
}

function Approval({ client, s, review }) {
  const ask = s.request;
  if (!ask) return null;
  if (s.issues[s.id]?.uncertain) return <div class="issue" role="alert"><CircleAlert size={17}/>
    <p>{s.issues[s.id].message}</p><button class="textButton" onClick={client.acknowledge}>我已核对</button>
  </div>;
  return <section class="approval" aria-label="待审批命令">
    <div><ShieldCheck size={19}/><strong>Claude 请求运行命令</strong>
      <small>{ask.remaining === null ? '示例' : `${ask.remaining} 秒`}</small></div>
    <pre dir="ltr">{ask.command}</pre>
    <div class="buttons"><button class="soft" disabled={!!s.pending} onClick={() => review({ token: ask.token, allow: false })}>拒绝</button>
      <button class="primary" disabled={!!s.pending} onClick={() => review({ token: ask.token, allow: true })}>核对并允许<ChevronRight size={16}/></button></div>
  </section>;
}

function Composer({ s, card, client }) {
  const id = card.id, draft = s.drafts[id] || '', issue = s.issues[id];
  const textRef = useRef();
  const waiting = s.pending && s.pending.id === id;
  const [stalled, setStalled] = useState(false);
  const sent = s.outgoing[id];
  const long = new TextEncoder().encode(draft).length > 8192;
  const reason = s.network !== 'online' ? '离线，草稿保留在当前设备' :
    issue?.uncertain ? '请先核对上次发送结果' : waiting ? '正在提交给 Mac' :
    sent ? '已提交，等待同步对话' : card.reason || (!s.revision ? '等待同步原会话' : '');
  const enabled = !s.pending && !reason && !!draft.trim() && !long;
  useLayoutEffect(() => {
    if (textRef.current) {
      textRef.current.style.height = 'auto';
      textRef.current.style.height = Math.min(126, textRef.current.scrollHeight) + 'px';
    }
  }, [draft, id]);
  useEffect(() => {
    setStalled(false);
    if (sent) {
      const timer = setTimeout(() => setStalled(true), 18000);
      return () => clearTimeout(timer);
    }
  }, [sent,id]);
  function submit() { if (enabled) client.send(); }
  return <div class="composer">
    {issue && <div class="issue" role="alert"><CircleAlert size={17}/><p>{issue.message}
      {issue.uncertain && <button class="textButton" onClick={client.acknowledge}>我已核对</button>}</p>
      {!issue.uncertain && <button class="icon" aria-label="关闭提示" onClick={client.acknowledge}><X size={17}/></button>}
    </div>}
    {stalled && <div class="issue" role="status"><Clock3 size={18}/><p>Mac 已收到提交，尚未看到新记录。请先核对原会话。</p><button class="textButton" onClick={client.acknowledge}>我已核对</button></div>}
    {long ? <p class="warn">消息超过 8 KiB，请分段发送</p> : reason && <p class="reason" role="status">{reason}</p>}
    {s.permissions.reply && <div class="inputBar">
      <textarea ref={textRef} aria-label="回复消息" autoCapitalize="sentences" autoComplete="off" enterKeyHint="enter" rows={1} value={draft} placeholder={`回复 ${names[card.agent]}…`}
        onInput={e => client.draft(e.currentTarget.value)}
        onKeyDown={e => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); }
        }}/>
      <button aria-label="发送" class="send" disabled={!enabled} onClick={submit}>{waiting ? <LoaderCircle size={19} class="spin"/> : <ArrowUp size={21} strokeWidth={2.6}/>}</button>
    </div>}
    <div class="security"><LockKeyhole size={12}/>{s.demo ? '离线示例，不会发送到电脑' : '端到端加密 · ' + s.name}</div>
  </div>;
}

function Thread({ client, s, card, review, back }) {
  const log = useRef(), pinned = useRef(true), start = useRef();
  const [away, setAway] = useState(false);
  const bottom = () => { if (log.current) log.current.scrollTop = log.current.scrollHeight; };
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => { if (pinned.current) bottom(); });
    observer.observe(log.current);
    observer.observe(log.current.firstElementChild);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (pinned.current || s.pending?.id === card.id) bottom();
  }, [s.messages, s.request?.token, s.outgoing, s.pending]);
  return <article class="thread" aria-label="原会话"
    onTouchStart={e => { const p = e.touches[0]; start.current = p?.clientX < 22 ? [p.clientX,p.clientY] : null; }}
    onTouchEnd={e => { const p=e.changedTouches[0], from=start.current; if (from && p.clientX-from[0]>85 && Math.abs(p.clientY-from[1])<55) back(); }}>
    <header class="threadHead"><button class="icon back" aria-label="返回会话列表" onClick={back}><ChevronLeft size={26}/></button>
      <div class="threadTitle"><h2>{card.title}</h2><div><span>{names[card.agent]}</span>{card.branch && <span class="branch"><GitBranch size={13}/><span>{card.branch}</span></span>}<Status card={card}/></div></div>
      <button class="icon" onClick={client.refresh} aria-label="刷新会话"><RefreshCw size={19}/></button>
    </header>
    <div class="messages scroll" ref={log} onScroll={e => {
      const el=e.currentTarget;
      pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
      setAway(!pinned.current);
    }}>
      <div class="log">
        {s.partial && <div class="faint">仅显示最近的对话，完整记录请在 Mac 上查看</div>}
        {!s.messages.length && !s.problem && <div class="placeholder"><MessageSquareText size={28}/><b>{s.revision ? '暂时没有可显示的对话' : s.network === 'online' ? '正在读取原会话…' : '等待连接 Mac'}</b></div>}
        {s.messages.map((m,i) => <Message key={i + '/' + m.user + '/' + (m.time || '')} msg={m} agent={card.agent}/>)}
        {s.outgoing[card.id] && <div class="userLine pending"><div>{s.outgoing[card.id]}</div><small>已发往 Mac</small></div>}
        {s.problem && <div class="issue"><p>{s.problem}</p><button class="textButton" onClick={client.refresh}>重试</button></div>}
        {s.network === 'online' && card.status === 'working' && !s.request && <div class="progress" role="status"><LoaderCircle class="spin" size={17}/>{names[card.agent]} 正在处理…</div>}
        {s.network === 'online' && <Approval client={client} s={s} review={review}/>}
      </div>
    </div>
    {away && <button class="round toBottom" onClick={bottom} aria-label="查看最新消息"><ArrowDown size={18}/></button>}
    {!s.request ? <Composer s={s} card={card} client={client}/> : <div class="approvalNote">只处理当前这一次请求，过期后请在 Mac 上确认。</div>}
  </article>;
}

export function Sessions({ client, s }) {
  const [settings, setSettings] = useState(false);
  const [forget, setForget] = useState(false);
  const [review, setReview] = useState(null);
  const [wide, setWide] = useState(() => matchMedia('(min-width: 760px)').matches);
  const card = s.cards.find(c => c.id === s.id);
  const online = s.network === 'online';
  useEffect(() => {
    const media = matchMedia('(min-width: 760px)');
    const adjust = e => setWide(e.matches);
    media.addEventListener('change', adjust);
    return () => media.removeEventListener('change', adjust);
  }, []);
  useEffect(() => { if (wide && !card && s.cards.length && online) client.select(s.cards[0].id); }, [wide, card?.id, s.cards.length, online]);
  useEffect(() => {
    if (!s.notice) return;
    const timer = setTimeout(client.dismiss, 4200);
    return () => clearTimeout(timer);
  }, [s.notice]);
  useEffect(() => {
    if (review && (review.token !== s.request?.token || !online)) setReview(null);
  }, [s.request?.token, online, review]);
  const closeSettings = () => { setForget(false); setSettings(false); };
  useEffect(() => {
    if (review || settings || (!wide && card)) return backListener(() => {
      if (review) setReview(null);
      else if (settings) closeSettings();
      else client.select(null);
    });
  }, [review, settings, wide, !!card]);
  const choose = id => { setReview(null); client.select(id); };
  return <main class={'sessions' + (card?' detail':'')}>
    {!online && <div class="offline" role="status"><WifiOff size={17}/><span>{s.error || (s.network === 'connecting' ? '正在连接 Mac…' : '连接已断开。请保持 Mac 唤醒并打开应用。')}</span><button onClick={client.retry}>重连</button></div>}
    {s.notice && <button class="notice" onClick={() => { client.dismiss(); if (s.notice.id) choose(s.notice.id); }}><Zap size={16}/>{s.notice.text}</button>}
    <div class="split">
      <Sidebar s={s} client={client} settings={() => setSettings(true)} choose={choose} />
      {card ? <Thread key={card.id} s={s} client={client} card={card} review={setReview} back={() => { if (!wide) choose(null); }}/>
      : <div class="emptyDetail placeholder"><MessageSquareText size={34}/><b>选择一个会话</b><p>从左侧打开 Mac 上的对话。</p></div>}
    </div>
    {review && review.token === s.request?.token && online && <Modal title={review.allow ? '只允许本次运行？' : '拒绝这次请求？'} close={() => setReview(null)}>
      <p>{s.workspace} · {card?.title}</p>
      <pre class="confirmCommand" dir="ltr">{s.request.command}</pre>
      <p>{s.demo ? '这是离线示例，不会执行任何命令。' : review.allow ? 'Claude 将在你的 Mac 上运行上方命令。请仔细核对完整内容。' : 'Claude 会收到拒绝结果。'}</p>
      <div class="buttons"><button class="soft" onClick={() => setReview(null)}>取消</button>
        <button class={review.allow ? 'primary' : 'danger'} disabled={!!s.pending}
          onClick={() => { client.decide(review.token, review.allow); setReview(null); }}>{review.allow ? '允许一次' : '确认拒绝'}</button></div>
    </Modal>}
    {settings && <Modal title="连接与权限" close={closeSettings}>
      <div class="deviceRow"><Monitor size={23}/><div><b>{s.name || '我的 Mac'}</b><small>{s.workspace || '等待同步'} · {s.demo ? '离线示例' : online ? '已连接' : '暂时离线'}</small></div></div>
      <div class="rightRow">查看对话 <Check size={17}/></div>
      <div class="rightRow">发送回复 <span>{s.permissions.reply ? '已允许' : '未允许'}</span></div>
      <div class="rightRow">Claude 单次审批 <span>{s.permissions.approve ? '已允许' : '未允许'}</span></div>
      <p>{s.demo ? '示例数据只在本机运行，退出后会清空。' : '共享范围由 Mac 控制。对话正文和草稿只保留到 App 关闭。'}</p>
      {s.demo ? <button class="primary block" onClick={() => client.remove()}>退出示例</button> :
        forget ? <><p class="warn">将清除此设备的配对信息和未发送草稿。要彻底撤销授权，请在 Mac 上移除设备。</p><div class="buttons">
          <button class="soft" onClick={() => setForget(false)}>取消</button><button class="danger" onClick={() => client.remove()}>确认移除</button></div></>
        : <button class="soft block" onClick={() => setForget(true)}>移除此 Mac</button>}
    </Modal>}
  </main>;
}
