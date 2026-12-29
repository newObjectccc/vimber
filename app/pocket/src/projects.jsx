/** @jsxImportSource preact */
import { tr, feedback, localize } from './i18n.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ChevronLeft, ChevronRight, Folder, FolderOpen, FolderPlus, LoaderCircle, RefreshCw, Search, X } from 'lucide-preact';
import { Option, Sheet } from './sheet.jsx';

let offline;
localize(() => {
  offline = tr('Connect to your Mac first. Keep it awake with Vimber open.');
});

function SearchBox({ label, value, change, disabled }) {
  return <div class="searchBox">
    <Search size={17}/><input type="search" aria-label={label} placeholder={label}
      disabled={disabled} value={value} maxLength={255} autoCapitalize="off" autoComplete="off" spellCheck={false}
      onInput={e => change(e.currentTarget.value)}/>
    {value && <button class="icon" aria-label={tr('Clear filters')} disabled={disabled} onClick={() => change('')}><X size={17}/></button>}
  </div>;
}

export function ProjectOptions({ s, client, close }) {
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  async function select(target) {
    if (target === s.project) return close();
    setError('');
    try { await client.openProject({ target }); close(); }
    catch (err) { setError(err.message); }
  }
  if (!s.projectRoot || !s.projects.some(p => p.id !== s.project)) return null;
  const many = s.projects.length > 6;
  const needle = many ? query.trim().toLowerCase() : '';
  const matching = s.projects.filter(p => (p.name + ' ' + p.location).toLowerCase().includes(needle))
    .sort((a, b) => Number(b.id === s.project) - Number(a.id === s.project));
  return <div class="optionGroup projectOptions">
    <h3>{tr('Switch project')}</h3>
    {many && <SearchBox label={tr('Search projects or folders')} value={query} change={setQuery} disabled={s.switching}/>}
    <div class="projectChoices scroll">
      {matching.map(p => <Option key={p.id} icon={Folder} picked={p.id === s.project}
        disabled={s.network !== 'online' || !!s.pending || s.switching} onClick={() => select(p.id)}>
        <span dir="auto">{p.name}</span><small dir="ltr">{p.location}</small>
      </Option>)}
      {!matching.length && <p class="folderHint">{tr('No matching projects')}</p>}
    </div>
    {s.moreProjects && <p>{tr('Only some projects are shown. Use Add project to open other folders.')}</p>}
    {s.network !== 'online' ? <p>{offline}</p> : s.pending ? <p>{tr('Wait for the current operation to finish.')}</p> :
      error && <p class="warn" role="alert">{feedback(error)}</p>}
  </div>;
}

export function AddProject({ client, s, close, back }) {
  const [page, setPage] = useState(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sequence = useRef(0), timer = useRef(), list = useRef();
  const blocked = s.network !== 'online' ? offline : !s.workspace ? tr('Syncing project…') :
    !s.project ? tr('Update Vimber on your Mac first.') :
    !s.projectRoot ? tr('On your Mac, open Mobile and select Permissions next to this device. Enable “Allow adding projects”, choose a folder and save. You won’t need to pair again.') :
      s.pending ? tr('Wait for the current operation to finish.') : '';

  function load(folder, filter = '', offset = 0, typing = false) {
    clearTimeout(timer.current);
    const seq = ++sequence.current;
    setQuery(filter);
    setError('');
    setBusy(true);
    async function read() {
      try {
        const next = await client.browse(folder, filter, offset);
        if (seq !== sequence.current) return;
        setPage(next);
        if (list.current) list.current.scrollTop = 0;
      } catch (err) {
        if (seq === sequence.current) setError(err.message);
      } finally {
        if (seq === sequence.current) setBusy(false);
      }
    }
    if (typing && filter) timer.current = setTimeout(read, 180);
    else read();
  }

  useEffect(() => {
    setPage(null);
    if (!blocked) load(null);
    return () => { ++sequence.current; clearTimeout(timer.current); };
  }, [s.projectRoot, blocked]);
  useLayoutEffect(() => {
    back.current = () => {
      if (s.switching) return;
      if (page && query) load(page.id);
      else if (page?.parent) load(page.parent);
      else close();
    };
    return () => { back.current = null; };
  });

  async function add() {
    if (!page || busy || s.switching) return;
    setError('');
    try { await client.openProject({ folder: page.id }); close(); }
    catch (err) { setError(err.message); }
  }
  const waiting = busy || s.switching;
  const end = page && page.offset + page.items.length;
  const browsing = !blocked && page && (page.total || query);
  return <Sheet title={tr('Add project')} close={() => { if (!s.switching) close(); }}
    className={browsing ? 'projectSheet browsing' : 'projectSheet'}>
    {blocked ? <p>{blocked}</p> : <>
      <div class="folderPath">
        {page?.parent ? <button class="icon" aria-label={tr('Go to parent folder')} disabled={waiting}
          onClick={() => load(page.parent)}><ChevronLeft size={21}/></button> : <FolderOpen size={21}/>}
        <div><small>{s.name}{s.demo ? ` ${tr('· Offline demo')}` : ''}</small>
          <b dir="ltr">{page?.location || s.projectRoot}</b></div>
        <button class="icon" aria-label={tr('Refresh folder')} disabled={waiting} onClick={() => load(page?.id, query)}>
          <RefreshCw size={17} class={busy ? 'spin' : ''}/>
        </button>
      </div>
      {browsing && <SearchBox label={tr('Filter subfolders')} value={query} disabled={s.switching}
        change={value => load(page.id, value, 0, true)}/>}
      <div class="folderList scroll" ref={list} aria-busy={busy}>
        {error ? <div class="folderHint"><p class="warn" role="alert">{feedback(error)}</p>
          <button class="textButton" onClick={() => load(null)}>{page?.parent ? tr('Back to allowed folder') : tr('Read again')}</button></div> :
          busy ? <p class="folderHint" role="status">{tr('Loading folders…')}</p> : page && <>
            {page.items.map(item => <button class="option" key={item.id} onClick={() => load(item.id)} disabled={waiting}>
              <Folder size={20}/><span dir="auto">{item.name}</span><ChevronRight size={17}/>
            </button>)}
            {!page.items.length && <p class="folderHint">{query ? tr('No matching folder. Try another name.') : tr('No subfolders')}</p>}
            {(page.offset > 0 || end < page.total) && <div class="folderPages">
              <button disabled={!page.offset || waiting} onClick={() => load(page.id, query, Math.max(0, page.offset - 80))}>{tr('Previous page')}</button>
              <small>{page.offset + 1}–{end} / {page.total}</small>
              <button disabled={end >= page.total || waiting} onClick={() => load(page.id, query, end)}>{tr('Next page')}</button>
            </div>}
          </>}
      </div>
      {page && !error && (query ? <p class="folderInstruction">{tr('Tap a folder to enter it. Confirm before adding.')}</p> : <div class="folderConfirm">
        <p>{s.demo ? tr('Applies only to this demo.') : page.existing ? tr('Already a project. Open it directly.') :
          tr('Add to the project list on your Mac and open here.')}</p>
        <button class="primary block" disabled={waiting}
          onClick={add}>{s.switching ? <LoaderCircle class="spin" size={19}/> :
            page.existing ? <FolderOpen size={19}/> : <FolderPlus size={19}/>}
          <span>{page.existing ? tr('Open “{0}”', page.name) : tr('Add “{0}”', page.name)}</span>
        </button>
      </div>)}
    </>}
  </Sheet>;
}
