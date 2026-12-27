/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks';
import { Check, Laptop, MessageSquareText, WifiOff } from 'lucide-preact';
import { backListener } from './native.js';
import { downloadHint, selectedCard } from './view.js';
import { Sidebar } from './list.jsx';
import { Sheet } from './sheet.jsx';
import { Management, NewSession } from './management.jsx';
import { Thread } from './thread.jsx';
import { AddProject } from './projects.jsx';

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
      <div>添加项目 <span>{s.projectRoot || '未允许'}</span></div>
      <div>发送回复 <span>{s.permissions.reply ? '已允许' : '未允许'}</span></div>
      <div>Claude 单次审批 <span>{s.permissions.approve ? '已允许' : '未允许'}</span></div>
      <div>发送图片和文件 <span>{s.permissions.upload ? '已允许' : '未允许'}</span></div>
      <div>下载 Agent 回复中的 APK <span>{s.permissions.download ? '已允许' :
        s.permissions.download === false ? '未允许' : s.features ? '需更新 Mac' : '等待同步'}</span></div>
      <div>新建、收起和恢复 <span>{s.permissions.manage ? '已允许' : '未允许'}</span></div>
      <div>删除卡片 <span>{s.permissions.erase ? '需二次确认' : '未允许'}</span></div>
    </div>
    <p>{s.demo ? '示例内容只在本机显示，不会发送给电脑。退出示例将清空本次体验的内容。' :
      '在 Mac 右下角打开「移动端」，点设备旁的「权限」可调整授权。对话和附件采用端到端加密。草稿只在本次使用期间保留。'}</p>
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
  const projectBack = useRef();
  const [wide, setWide] = useState(() => matchMedia('(min-width: 760px)').matches);
  const [collapsed, setCollapsed] = useState(false);
  const card = selectedCard(s);
  const online = s.network === 'online';
  const close = () => setPanel(null);
  const unsaved = s.download?.stage === 'ready';
  const inFlight = !!s.transfer || !!downloadHint(s);
  const choose = (id, confirmed = false) => {
    if (id !== s.id && inFlight && !confirmed) return setPanel({ leave: id });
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
      if (wide && first && online) client.select(first.id);
    }
  }, [wide, card?.id, s.cards.length, online]);
  useEffect(() => {
    if (!s.notice) return;
    const timer = setTimeout(client.dismiss, 4200);
    return () => clearTimeout(timer);
  }, [s.notice]);
  useEffect(() => {
    if (panel?.leave !== undefined && !inFlight) close();
  }, [panel, inFlight]);
  useEffect(() => {
    if (review && (review.token !== s.request?.token || !online)) setReview(null);
    if ((!card && (panel?.url || ['thread', 'insert', 'archive'].includes(panel))) ||
        (panel === 'insert' && (s.request || !s.permissions.reply))) close();
  }, [s.request?.token, online, review, card?.id, panel, s.permissions.reply]);
  useEffect(() => {
    if (!review && !s.deleteReview && !panel && (wide || !card) && search === null) return;
    const back = () => {
      if (s.deleteReview) client.cancelReview();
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
  }, [review, s.deleteReview, panel, wide, card?.id, search !== null, inFlight]);

  return <main class={'sessions' + (card ? ' detail' : '') + (collapsed && wide && card ? ' collapsed' : '')}>
    {!online && <div class="offline" role="status"><WifiOff size={17}/>
      <span>{s.error || (s.network === 'connecting' ? '正在连接 Mac…' : '连接已断开。请保持 Mac 唤醒并打开应用。')}</span>
      <button onClick={client.retry}>重连</button>
    </div>}
    {s.notice && <button class="notice" onClick={() => { client.dismiss(); if (s.notice.id) choose(s.notice.id); }}>
      {s.notice.text}
    </button>}
    <div class="split">
      <Sidebar key={s.project} s={s} client={client} choose={choose} search={search} setSearch={setSearch} panel={panel} setPanel={setPanel}/>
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
    {panel?.leave !== undefined && inFlight && <Sheet title="离开当前会话？" close={close}>
      {s.transfer && <p>离开会停止发送，草稿和已选附件会保留。</p>}
      {unsaved ? <p>安装包还没保存。离开会丢弃临时文件，下次需要重新下载。</p> :
        s.download?.stage === 'receiving' && <p>离开会停止下载，下次需要从头开始。</p>}
      {s.download?.stage === 'saving' && <p>请先完成保存。</p>}
      <div class="buttons"><button class="soft" onClick={close}>留在会话</button>
        <button class="danger" disabled={s.download?.stage === 'saving'} onClick={() => choose(panel.leave, true)}>
          {unsaved ? '丢弃并离开' : '停止并离开'}
        </button>
      </div>
    </Sheet>}
    {panel === 'addProject' && <AddProject key={s.folderGrant} client={client} s={s} close={close} back={projectBack}/>}
    {panel === 'new' && <NewSession s={s} client={client} close={close}/>}
    {card && !card.fresh && (s.deleteReview || ['thread', 'archive'].includes(panel)) &&
      <Management s={s} client={client} card={card} panel={panel} setPanel={setPanel}/>}
  </main>;
}
