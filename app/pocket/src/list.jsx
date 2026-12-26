/** @jsxImportSource preact */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  ArrowLeft, ChevronDown, ChevronRight, CircleAlert, Clock3, FilePenLine, Folder, GitBranch,
  Inbox, Laptop, ListFilter, LoaderCircle, MessageSquareText, Search, SearchX, ShieldCheck, X,
} from 'lucide-preact';
import { filterCards, filters, names, relative, statusText } from './view.js';
import { Option, Sheet } from './sheet.jsx';

const filterIcons = { all: MessageSquareText, waiting: CircleAlert, working: Clock3, drafts: FilePenLine };
const branchName = key => key === null ? '全部分支' : key || '无分支';
const empty = { waiting: '没有待处理的会话', working: '没有进行中的会话', drafts: '还没有草稿' };

function Filters({ s, value, change, close, project, query }) {
  const branches = [...new Set(s.cards.map(c => c.branch || ''))];
  const agents = [...new Set(s.cards.map(c => c.agent))];
  const pick = patch => { change({ ...value, ...patch }); close(); };
  const count = patch => filterCards(s, { ...value, query, ...patch }).length;
  if (project) return <Sheet title={s.workspace || '共享项目'} close={close}>
    <div class="optionGroup">
      <h3>按分支查看会话</h3>
      {[null, ...branches].map(branch => <Option key={branch === null ? 'all' : 'b/' + branch}
        icon={branch === null ? Folder : GitBranch} picked={value.branch === branch}
        count={count({ branch })} onClick={() => pick({ branch })}>{branchName(branch)}</Option>)}
    </div>
  </Sheet>;
  return <Sheet title="筛选会话" close={close}>
    <div class="optionGroup">
      {Object.entries(filters).map(([status, label]) => <Option key={status} icon={filterIcons[status]}
        picked={status === value.status} count={count({ status })} onClick={() => pick({ status })}>{label}</Option>)}
    </div>
    {agents.length > 1 && <div class="optionGroup"><h3>Agent</h3>
      {[null, ...agents].map(agent => <Option key={agent || 'all'} picked={value.agent === agent}
        count={count({ agent })} onClick={() => pick({ agent })}>{names[agent] || '全部 Agent'}</Option>)}
    </div>}
    <button class="soft block" onClick={() => { change(initial); close(); }}>重置筛选</button>
  </Sheet>;
}

function Row({ card, selected, now, draft, duplicate, choose }) {
  const status = card.status;
  const active = status === 'working' || status === 'starting';
  const attention = card.approval || status === 'waiting';
  const text = statusText(card);
  const inactive = ['done', 'idle'].includes(status);
  const mark = card.approval ? <ShieldCheck size={14}/> : active ? <LoaderCircle class="spin" size={13}/> : null;
  return <button class={'sessionRow' + (selected ? ' chosen' : '')} onClick={() => choose(card.id)}
    aria-current={selected ? 'true' : undefined}>
    <span class="rowMain">
      <span class="rowTop"><b dir="auto">{card.title || names[card.agent]}</b><time>{relative(card.at, now)}</time></span>
      <span class="meta">
        <span>{names[card.agent]}</span>
        {!inactive && <span class={'status ' + (attention ? 'waiting' : status) + (mark ? ' marked' : '')}>{mark}{text}</span>}
        {draft?.trim() && <span class="draft">草稿</span>}
        {duplicate && card.branch && <span class="branch">{card.branch}</span>}
      </span>
    </span>
  </button>;
}

const initial = { agent: null, status: 'all', branch: null };

export function Sidebar({ s, choose, search, setSearch, panel, setPanel }) {
  const [value, setValue] = useState(initial);
  const [now, setNow] = useState(Date.now);
  const query = search === null ? '' : search;
  const list = useRef(), input = useRef();
  const cards = filterCards(s, { ...value, query });
  const titles = new Set(), duplicates = new Set();
  for (const card of s.cards) {
    if (titles.has(card.title)) duplicates.add(card.title);
    titles.add(card.title);
  }
  const offline = s.network !== 'online';
  const filtering = value.status !== 'all' || value.agent || value.branch !== null;
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  useLayoutEffect(() => { list.current.scrollTop = 0; }, [query, value]);
  useLayoutEffect(() => { if (search !== null) input.current?.focus(); }, [search === null]);
  function reset() { setSearch(null); setValue(initial); }
  const chip = (label, patch) =>
    <button class="chip" onClick={() => setValue({ ...value, ...patch })} aria-label={'取消筛选 ' + label}>
      <span>{label}</span><X size={14}/>
    </button>;
  return <aside class="sidebar" aria-label="会话列表">
    <div class="deviceTop">
      {search === null ? <>
        <button class="mac" onClick={() => setPanel('settings')} aria-label="连接与权限">
          <span class="machine"><Laptop size={19}/><i class={offline ? 'offlineDot' : ''}/></span>
          <b>{s.name || '我的 Mac'}</b><ChevronDown size={15}/>
        </button>
        {s.demo && <button class="demoTag" onClick={() => setPanel('settings')}>离线示例</button>}
        <button class="round" aria-label="搜索会话" onClick={() => setSearch('')}><Search size={21}/></button>
      </> : <>
        <button class="icon" aria-label="关闭搜索" onClick={() => setSearch(null)}><ArrowLeft size={21}/></button>
        <div class="searchBox">
          <Search size={18}/><input ref={input} autoFocus type="search" value={query} placeholder="搜索会话、Agent 或分支"
            aria-label="搜索内容" onInput={e => setSearch(e.currentTarget.value)}
            onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); setSearch(null); } }}/>
          {query && <button class="icon" onClick={() => { setSearch(''); input.current.focus(); }} aria-label="清空搜索"><X size={17}/></button>}
        </div>
      </>}
    </div>
    <div class="cards scroll" ref={list}>
      {search === null && <>
        <h1>Vim Canvas</h1>
        <section class="projects">
          <h2>项目</h2>
          <button class="projectRow" onClick={() => setPanel('project')} disabled={!s.cards.length}>
            <Folder size={20}/><span>{s.workspace || (offline ? '正在连接 Mac' : '正在同步项目')}</span>
            {s.cards.length > 0 && <ChevronRight size={16}/>}
          </button>
        </section>
      </>}
      <div class="recent">
        <h2>{search !== null ? '搜索结果' : filtering ? '筛选结果' : '最近会话'}
          {(filtering || search !== null) && <small>{cards.length}</small>}
        </h2>
        <button class="icon" aria-label="筛选会话" aria-pressed={!!filtering}
          onClick={() => setPanel('filters')}><ListFilter size={20}/></button>
      </div>
      {filtering && <div class="chips">
        {value.status !== 'all' && chip(filters[value.status], { status: 'all' })}
        {value.agent && chip(names[value.agent], { agent: null })}
        {value.branch !== null && chip(branchName(value.branch), { branch: null })}
      </div>}
      {cards.map(c => <Row key={c.id} card={c} draft={s.drafts[c.id]} selected={c.id === s.id}
        duplicate={duplicates.has(c.title)} now={now} choose={choose}/>)}
      {!cards.length && <div class="placeholder">
        {s.cards.length ? <SearchX size={29}/> : <Inbox size={30}/>}
        <b>{!s.cards.length ? (offline ? '等待 Mac 上线' : '还没有共享的会话') :
          query ? '没有匹配的会话' : empty[value.status] || '没有符合条件的会话'}</b>
        {s.cards.length ? <button class="textButton" onClick={reset}>查看全部</button> :
          <p>{offline ? '保持 Mac 唤醒，并打开 Vim Canvas。' : '在 Mac 上打开这个项目，向 Agent 发送第一条消息后，会话会出现在这里。'}</p>}
      </div>}
      {s.total > s.cards.length && <p class="faint">显示最近 {s.cards.length} 个会话，共 {s.total} 个</p>}
    </div>
    {(panel === 'filters' || panel === 'project') &&
      <Filters s={s} query={query} value={value} change={setValue} project={panel === 'project'} close={() => setPanel(null)}/>}
  </aside>;
}
