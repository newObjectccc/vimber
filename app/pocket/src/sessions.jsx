/** @jsxImportSource preact */
import { useEffect, useState } from 'preact/hooks';
import { Check, GitBranch, Laptop, MessageSquareText, RefreshCw, Settings2, WifiOff } from 'lucide-preact';
import { backListener } from './native.js';
import { names, statusText } from './view.js';
import { Sidebar } from './list.jsx';
import { Sheet, Option } from './sheet.jsx';
import { Thread } from './thread.jsx';

function Settings({ client, s, close }) {
  const [forget, setForget] = useState(false);
  const online = s.network === 'online';
  return <Sheet title="连接与权限" close={close}>
    <div class="deviceRow"><Laptop size={26}/><div>
      <b>{s.name || '我的 Mac'}</b>
      <small>{s.workspace || '等待同步'} · {s.demo ? '离线示例' : online ? '已连接' : '暂时离线'}</small>
    </div></div>
    <div class="facts">
      <div>查看对话 <Check size={17}/></div>
      <div>发送回复 <span>{s.permissions.reply ? '已允许' : '未允许'}</span></div>
      <div>Claude 单次审批 <span>{s.permissions.approve ? '已允许' : '未允许'}</span></div>
    </div>
    <p>{s.demo ? '示例内容只在本机显示，不会发送给电脑。退出示例将清空本次体验的内容。' :
      '对话采用端到端加密，共享范围由 Mac 控制。关闭应用后，本机不保留对话正文和草稿。'}</p>
    {s.demo ? <button class="primary block" onClick={() => client.remove()}>退出示例</button> :
      forget ? <>
        <p class="warn">将清除此设备的配对信息和未发送草稿。要彻底撤销授权，请在 Mac 上移除设备。</p>
        <div class="buttons">
          <button class="soft" onClick={() => setForget(false)}>取消</button>
          <button class="danger" onClick={() => client.remove()}>确认移除</button>
        </div></> :
        <button class="soft block" onClick={() => setForget(true)}>移除此 Mac</button>}
  </Sheet>;
}

export function Sessions({ client, s }) {
  const [panel, setPanel] = useState(null);
  const [search, setSearch] = useState(null);
  const [review, setReview] = useState(null);
  const [wide, setWide] = useState(() => matchMedia('(min-width: 760px)').matches);
  const [collapsed, setCollapsed] = useState(false);
  const card = s.cards.find(c => c.id === s.id);
  const online = s.network === 'online';
  const close = () => setPanel(null);
  const choose = id => {
    close();
    setReview(null);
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
  useEffect(() => {
    if (!card) {
      setCollapsed(false);
      if (wide && s.cards.length && online) client.select(s.cards[0].id);
    }
  }, [wide, card?.id, s.cards.length, online]);
  useEffect(() => {
    if (!s.notice) return;
    const timer = setTimeout(client.dismiss, 4200);
    return () => clearTimeout(timer);
  }, [s.notice]);
  useEffect(() => {
    if (review && (review.token !== s.request?.token || !online)) setReview(null);
    if ((!card && ['thread', 'insert'].includes(panel)) ||
        (panel === 'insert' && (s.request || !s.permissions.reply))) close();
  }, [s.request?.token, online, review, card?.id, panel, s.permissions.reply]);
  useEffect(() => {
    if (!review && !panel && (wide || !card) && search === null) return;
    const back = () => {
      if (review) setReview(null);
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
  }, [review, panel, wide, card?.id, search !== null]);

  return <main class={'sessions' + (card ? ' detail' : '') + (collapsed && wide && card ? ' collapsed' : '')}>
    {!online && <div class="offline" role="status"><WifiOff size={17}/>
      <span>{s.error || (s.network === 'connecting' ? '正在连接 Mac…' : '连接已断开。请保持 Mac 唤醒并打开应用。')}</span>
      <button onClick={client.retry}>重连</button>
    </div>}
    {s.notice && <button class="notice" onClick={() => { client.dismiss(); if (s.notice.id) choose(s.notice.id); }}>
      {s.notice.text}
    </button>}
    <div class="split">
      <Sidebar s={s} choose={choose} search={search} setSearch={setSearch} panel={panel} setPanel={setPanel}/>
      {card ? <Thread key={card.id} s={s} client={client} card={card} panel={panel} setPanel={setPanel}
        review={setReview} back={() => choose(null)} wide={wide} collapsed={collapsed} toggle={() => setCollapsed(!collapsed)}/> :
        <div class="emptyDetail placeholder"><MessageSquareText size={34}/><b>选择一个会话</b><p>从左侧打开 Mac 上的对话。</p></div>}
    </div>
    {review && review.token === s.request?.token && online &&
      <Sheet title={review.allow ? '只允许本次运行？' : '拒绝这次请求？'} close={() => setReview(null)}>
        <p>{s.workspace} · {card?.title}</p>
        <pre class="confirmCommand" dir="ltr">{s.request.command}</pre>
        <p>{s.demo ? '这是离线示例，不会执行任何命令。' : review.allow ? 'Claude 将在你的 Mac 上运行上方命令。请仔细核对完整内容。' : 'Claude 会收到拒绝结果。'}</p>
        <div class="buttons"><button class="soft" onClick={() => setReview(null)}>取消</button>
          <button class={review.allow ? 'primary' : 'danger'} disabled={!!s.pending}
            onClick={() => { client.decide(review.token, review.allow); setReview(null); }}>{review.allow ? '允许一次' : '确认拒绝'}</button>
        </div>
      </Sheet>}
    {panel === 'settings' && <Settings client={client} s={s} close={close}/>}
    {panel === 'thread' && card && <Sheet title="会话详情" close={close}>
      <div class="threadFacts">
        <b dir="auto">{card.title}</b>
        <p>{names[card.agent]} · {statusText(card)} · {s.name}</p>
        <p>{s.workspace}{card.branch && <span class="branch"><GitBranch size={15}/>{card.branch}</span>}</p>
      </div>
      <div class="optionGroup">
        <Option icon={RefreshCw} onClick={() => { close(); client.refresh(); }}>刷新会话</Option>
        <Option icon={Settings2} onClick={() => setPanel('settings')}>连接与权限</Option>
      </div>
    </Sheet>}
  </main>;
}
