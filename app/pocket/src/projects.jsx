/** @jsxImportSource preact */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ChevronLeft, ChevronRight, Folder, FolderOpen, FolderPlus, LoaderCircle, RefreshCw, Search, X } from 'lucide-preact';
import { Option, Sheet } from './sheet.jsx';

const offline = '请先连接 Mac。保持电脑唤醒，并打开 Vimber。';

function SearchBox({ label, value, change, disabled }) {
  return <div class="searchBox">
    <Search size={17}/><input type="search" aria-label={label} placeholder={label}
      disabled={disabled} value={value} maxLength={255} autoCapitalize="off" autoComplete="off" spellCheck={false}
      onInput={e => change(e.currentTarget.value)}/>
    {value && <button class="icon" aria-label="清空筛选" disabled={disabled} onClick={() => change('')}><X size={17}/></button>}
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
    <h3>切换项目</h3>
    {many && <SearchBox label="搜索项目或目录" value={query} change={setQuery} disabled={s.switching}/>}
    <div class="projectChoices scroll">
      {matching.map(p => <Option key={p.id} icon={Folder} picked={p.id === s.project}
        disabled={s.network !== 'online' || !!s.pending || s.switching} onClick={() => select(p.id)}>
        <span dir="auto">{p.name}</span><small dir="ltr">{p.location}</small>
      </Option>)}
      {!matching.length && <p class="folderHint">没有匹配的项目</p>}
    </div>
    {s.moreProjects && <p>只显示部分项目。也可以从「添加项目」打开其他文件夹。</p>}
    {s.network !== 'online' ? <p>{offline}</p> : s.pending ? <p>请等待当前操作完成。</p> :
      error && <p class="warn" role="alert">{error}</p>}
  </div>;
}

export function AddProject({ client, s, close, back }) {
  const [page, setPage] = useState(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sequence = useRef(0), timer = useRef(), list = useRef();
  const blocked = s.network !== 'online' ? offline : !s.workspace ? '正在同步项目…' :
    !s.project ? '请先更新 Mac 上的 Vimber。' :
    !s.projectRoot ? '在 Mac 打开「移动端」，点这台设备旁的「权限」，勾选「允许添加项目」，选择文件夹并保存。无需重新配对。' :
      s.pending ? '请等待当前操作完成。' : '';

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
  return <Sheet title="添加项目" close={() => { if (!s.switching) close(); }}
    className={browsing ? 'projectSheet browsing' : 'projectSheet'}>
    {blocked ? <p>{blocked}</p> : <>
      <div class="folderPath">
        {page?.parent ? <button class="icon" aria-label="返回上级文件夹" disabled={waiting}
          onClick={() => load(page.parent)}><ChevronLeft size={21}/></button> : <FolderOpen size={21}/>}
        <div><small>{s.name}{s.demo ? ' · 离线示例' : ''}</small>
          <b dir="ltr">{page?.location || s.projectRoot}</b></div>
        <button class="icon" aria-label="刷新文件夹" disabled={waiting} onClick={() => load(page?.id, query)}>
          <RefreshCw size={17} class={busy ? 'spin' : ''}/>
        </button>
      </div>
      {browsing && <SearchBox label="筛选子文件夹" value={query} disabled={s.switching}
        change={value => load(page.id, value, 0, true)}/>}
      <div class="folderList scroll" ref={list} aria-busy={busy}>
        {error ? <div class="folderHint"><p class="warn" role="alert">{error}</p>
          <button class="textButton" onClick={() => load(null)}>{page?.parent ? '返回授权文件夹' : '重新读取'}</button></div> :
          busy ? <p class="folderHint" role="status">正在读取文件夹…</p> : page && <>
            {page.items.map(item => <button class="option" key={item.id} onClick={() => load(item.id)} disabled={waiting}>
              <Folder size={20}/><span dir="auto">{item.name}</span><ChevronRight size={17}/>
            </button>)}
            {!page.items.length && <p class="folderHint">{query ? '没有匹配的文件夹，试试其他名称' : '没有子文件夹'}</p>}
            {(page.offset > 0 || end < page.total) && <div class="folderPages">
              <button disabled={!page.offset || waiting} onClick={() => load(page.id, query, Math.max(0, page.offset - 80))}>上一页</button>
              <small>{page.offset + 1}–{end} / {page.total}</small>
              <button disabled={end >= page.total || waiting} onClick={() => load(page.id, query, end)}>下一页</button>
            </div>}
          </>}
      </div>
      {page && !error && (query ? <p class="folderInstruction">点文件夹进入，确认后再添加。</p> : <div class="folderConfirm">
        <p>{s.demo ? '仅在本次示例中生效。' : page.existing ? '这个文件夹已是项目，可以直接打开。' :
          '加入 Mac 的项目列表，在此设备上打开。'}</p>
        <button class="primary block" disabled={waiting}
          onClick={add}>{s.switching ? <LoaderCircle class="spin" size={19}/> :
            page.existing ? <FolderOpen size={19}/> : <FolderPlus size={19}/>}
          <span>{page.existing ? '打开' : '添加'}「{page.name}」</span>
        </button>
      </div>)}
    </>}
  </Sheet>;
}
