/** @jsxImportSource preact */
import { tr, localize } from './i18n.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  Archive, ArrowLeft, ChevronDown, ChevronRight, CircleAlert, Clock3, FilePenLine, Folder, GitBranch, SquarePen,
  Inbox, Laptop, ListFilter, LoaderCircle, Mail, MessageCircleQuestion, MessageSquareText, Plus, Search, SearchX, ShieldCheck, TriangleAlert, X,
} from 'lucide-preact';
import { actionLabel, filterCards, filters, hasDraft, hasIssue, isPending, names, relative, statusText } from './view.js';
import { NEW } from '../../src/mobile/attachments.js';
import { Option, Sheet } from './sheet.jsx';
import { ProjectOptions } from './projects.jsx';

const filterIcons = { all: MessageSquareText, waiting: CircleAlert, unread: Mail, issues: TriangleAlert,
  working: Clock3, drafts: FilePenLine, archived: Archive };
const quick = ['all', 'waiting', 'unread', 'issues'];
const branchName = key => key === null ? tr('All branches') : key || tr('No branch');
let empty;
localize(() => {
  empty = { waiting: tr('Nothing pending'), unread: tr('No unread replies'), issues: tr('No issues'),
    working: tr('No sessions in progress'), drafts: tr('No drafts yet'), archived: tr('No archived sessions') };
});

function Filters({ s, client, value, change, close, project, query }) {
  const branches = [...new Set(s.cards.map(c => c.branch || ''))];
  const agents = [...new Set(s.cards.map(c => c.agent))];
  const pick = patch => { change({ ...value, ...patch }); close(); };
  const count = patch => filterCards(s, { ...value, query, ...patch }).length;
  if (project) return <Sheet title={s.projects.length > 1 ? tr('Projects and branches') : s.workspace || tr('Shared project')} close={close}>
    <ProjectOptions client={client} s={s} close={close}/>
    {!!s.cards.length && <div class="optionGroup">
      <h3>{tr('Sessions by branch')}</h3>
      {[null, ...branches].map(branch => <Option key={branch === null ? 'all' : 'b/' + branch}
        icon={branch === null ? Folder : GitBranch} picked={value.branch === branch}
        count={count({ branch })} onClick={() => pick({ branch })}>{branchName(branch)}</Option>)}
    </div>}
  </Sheet>;
  return <Sheet title={tr('Filter sessions')} close={close}>
    <div class="optionGroup">
      {Object.entries(filters).map(([status, label]) => (status !== 'archived' || s.permissions.manage) && <Option key={status} icon={filterIcons[status]}
        picked={status === value.status} count={count({ status })} onClick={() => pick({ status })}>{label}</Option>)}
    </div>
    {agents.length > 1 && <div class="optionGroup"><h3>Agent</h3>
      {[null, ...agents].map(agent => <Option key={agent || 'all'} picked={value.agent === agent}
        count={count({ agent })} onClick={() => pick({ agent })}>{names[agent] || tr('All agents')}</Option>)}
    </div>}
    <button class="soft block" onClick={() => { change(initial); close(); }}>{tr('Reset filters')}</button>
  </Sheet>;
}

function Row({ card, selected, now, draft, duplicate, choose, uncertain }) {
  const status = card.status;
  const attention = isPending(card);
  const active = !attention && (status === 'working' || status === 'starting');
  const text = actionLabel(card);
  const inactive = !attention && ['done', 'idle'].includes(status);
  const unread = card.unread && !card.archived;
  const mark = card.asking ? <MessageCircleQuestion size={14}/> : card.approval ? <ShieldCheck size={14}/> : active ? <LoaderCircle class="spin" size={13}/> : null;
  return <button class={'sessionRow' + (selected ? ' chosen' : '') + (unread ? ' unread' : '')} onClick={() => choose(card.id)}
    aria-current={selected ? 'true' : undefined}>
    <span class="rowMain">
      <span class="rowTop"><b dir="auto">{card.title || names[card.agent]}</b><time>{relative(card.at, now)}</time></span>
      <span class="meta">
        <span>{names[card.agent]}</span>
        {unread && <span class="status unread">{tr('Unread')}</span>}
        {!inactive && <span class={'status ' + (attention ? 'waiting' : card.failedExit ? 'error' : status) + (mark ? ' marked' : '')}>{mark}{text}</span>}
        {attention && ['error', 'blocked'].includes(status) && <span class="status error">{statusText(card)}</span>}
        {uncertain && <span class="status error">{tr('Check delivery')}</span>}
        {!!card.queued && <span class={card.queuePaused ? 'status error' : 'status'}>{card.queuePaused ? tr('Queue paused') : tr('{0} queued', card.queued)}</span>}
        {draft && <span class="draft">{tr('Draft')}</span>}
        {duplicate && card.branch && <span class="branch">{card.branch}</span>}
      </span>
    </span>
  </button>;
}

const initial = { agent: null, status: 'all', branch: null };

export function Sidebar({ s, client, choose, search, setSearch, panel, setPanel }) {
  const [value, setValue] = useState(initial);
  const [now, setNow] = useState(Date.now);
  const query = search === null ? '' : search;
  const list = useRef(), input = useRef(), recent = useRef(), pinned = useRef(false);
  const cards = filterCards(s, { ...value, query });
  const matches = value.status === 'all' ? cards : filterCards(s, { ...value, query, status: 'all' });
  const counts = { waiting: matches.filter(isPending).length, unread: matches.filter(c => c.unread).length,
    issues: matches.filter(c => hasIssue(s, c)).length };
  const titles = new Set(), duplicates = new Set();
  for (const card of s.cards) {
    if (titles.has(card.title)) duplicates.add(card.title);
    titles.add(card.title);
  }
  const offline = s.network !== 'online';
  const archived = value.status === 'archived';
  const total = archived ? s.archivedTotal : s.total;
  const shown = s.cards.filter(c => !!c.archived === archived).length;
  const hasNew = hasDraft(s, NEW);
  const canPick = !!s.cards.length || s.projects.some(p => p.id !== s.project);
  useEffect(() => {
    if (panel === 'project' && !canPick) setPanel(null);
  }, [panel, canPick]);
  useEffect(() => {
    if (archived && (!s.archivedTotal || !s.permissions.manage)) setValue(initial);
  }, [archived, s.archivedTotal, s.permissions.manage]);
  useEffect(() => { if (s.id === NEW) setValue(initial); }, [s.id]);
  const filtering = value.status !== 'all' || value.agent || value.branch !== null;
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  useLayoutEffect(() => {
    const el = list.current;
    // Keep a sticky filter under the user's finger while showing the first
    // result. Searches and advanced filters still start at the very top.
    el.scrollTop = pinned.current ? el.scrollTop + recent.current.getBoundingClientRect().bottom - el.getBoundingClientRect().top : 0;
    pinned.current = false;
  }, [query, value]);
  useLayoutEffect(() => { if (search !== null) input.current?.focus(); }, [search === null]);
  function reset() { setSearch(null); setValue(initial); }
  const chip = (label, patch) =>
    <button class="chip" onClick={() => setValue({ ...value, ...patch })} aria-label={`${tr('Cancel filter')} ` + label}>
      <span>{label}</span><X size={14}/>
    </button>;
  return <aside class="sidebar" aria-label={tr('Session list')}>
    <div class="deviceTop">
      {search === null ? <>
        <button class="mac" onClick={() => setPanel('settings')} aria-label={tr('Connection and permissions')}>
          <span class="machine"><Laptop size={19}/><i class={offline ? 'offlineDot' : ''}/></span>
          <b>{s.name || tr('My Mac')}</b><ChevronDown size={15}/>
        </button>
        {s.demo && <button class="demoTag" onClick={() => setPanel('settings')}>{tr('Offline demo')}</button>}
        <button class="round" aria-label={tr('Search sessions')} onClick={() => setSearch('')}><Search size={21}/></button>
      </> : <>
        <button class="icon" aria-label={tr('Close search')} onClick={() => setSearch(null)}><ArrowLeft size={21}/></button>
        <div class="searchBox">
          <Search size={18}/><input ref={input} autoFocus type="search" value={query} placeholder={tr('Search sessions, agents or branches')}
            aria-label={tr('Search content')} onInput={e => setSearch(e.currentTarget.value)}
            onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); setSearch(null); } }}/>
          {query && <button class="icon" onClick={() => { setSearch(''); input.current.focus(); }} aria-label={tr('Clear search field')}><X size={17}/></button>}
        </div>
      </>}
    </div>
    <div class="cards scroll" ref={list}>
      {search === null && <>
        <div class="brandRow"><h1>Vimber Pocket</h1>
          <button class="newButton" aria-label={tr('Create session')} onClick={() => setPanel('new')}>
            <SquarePen size={17}/>{hasNew ? tr('Draft') : <><span class="fullNew">{tr('New session')}</span><span class="shortNew">{tr('New')}</span></>}
          </button>
        </div>
        <section class="projects">
          <div class="projectHeader">
            <h2>{tr('Projects')}</h2>
            <button class="textButton" aria-label={tr('Add project')} onClick={() => setPanel('addProject')}>
              <Plus size={17}/>{tr('Add project')}</button>
          </div>
          <button class="projectRow" onClick={() => setPanel('project')} disabled={!canPick}>
            <Folder size={20}/><span dir="auto">{s.workspace || (offline ? tr('Connecting to Mac') : tr('Syncing project'))}</span>
            {canPick && <ChevronRight size={16}/>}
          </button>
        </section>
      </>}
      <div class="recent" ref={recent}>
        <h2>{search !== null ? tr('Search results') : filtering ? tr('Filtered results') : tr('Recent sessions')}
          {(filtering || search !== null) && <small>{cards.length}</small>}
        </h2>
        {s.archivedTotal > 0 && !archived && <button class="archiveToggle" onClick={() => setValue({ ...initial, status: 'archived' })}>
          <Archive size={16}/>{`${tr('Archived')} `}{s.archivedTotal}
        </button>}
        <button class="icon" aria-label={tr('Filter sessions')} aria-pressed={!!filtering}
          onClick={() => setPanel('filters')}><ListFilter size={20}/></button>
      </div>
      <div class={'quickFilters' + (Math.max(...Object.values(counts)) > 9 ? ' multiDigit' : '')} role="group" aria-label={tr('Session status')}>
        {quick.map(status => <button key={status} class={status} aria-pressed={status === value.status}
          onClick={() => {
            pinned.current = recent.current.getBoundingClientRect().bottom <= list.current.getBoundingClientRect().top + 1;
            setValue({ ...value, status });
          }}>
          {status === 'all' ? tr('All') : filters[status]}
          {status !== 'all' && <span class={counts[status] ? 'count' : ''}>{counts[status]}</span>}
        </button>)}
      </div>
      {total > shown && <p class="faint syncCount">{tr('Showing {0} of {1} sessions. Counts cover synced sessions only.', shown, total)}</p>}
      {(!quick.includes(value.status) || value.agent || value.branch !== null) && <div class="chips">
        {!quick.includes(value.status) && chip(filters[value.status], { status: 'all' })}
        {value.agent && chip(names[value.agent], { agent: null })}
        {value.branch !== null && chip(branchName(value.branch), { branch: null })}
      </div>}
      {cards.map(c => <Row key={c.id} card={c} draft={hasDraft(s, c.id)} selected={c.id === s.id}
        duplicate={duplicates.has(c.title)} uncertain={s.issues[c.id]?.uncertain} now={now} choose={choose}/>)}
      {!cards.length && <div class="placeholder">
        {s.cards.length ? <SearchX size={29}/> : <Inbox size={30}/>}
        <b>{!filtering && !query && !s.total ? (offline ? tr('Waiting for your Mac') : tr('No shared sessions yet')) :
          query ? tr('No matching sessions') : empty[value.status] || tr('No sessions match these filters')}</b>
        {filtering || query ? <button class="textButton" onClick={reset}>{tr('View all')}</button> :
          offline ? <p>{tr('Keep your Mac awake with Vimber open.')}</p> :
            <button class="textButton" onClick={() => setPanel('new')}>{hasNew ? tr('Continue new session draft') : tr('Start a new session')}</button>}
      </div>}
    </div>
    {(panel === 'filters' || panel === 'project') &&
      <Filters s={s} client={client} query={query} value={value} change={setValue} project={panel === 'project'} close={() => setPanel(null)}/>}
  </aside>;
}
