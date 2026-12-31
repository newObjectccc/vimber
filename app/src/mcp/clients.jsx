/** @jsxImportSource preact */
import { tr, localize, language } from '../i18n.js';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  Check,
  ChevronLeft,
  Copy,
  KeyRound,
  LockKeyhole,
  Pause,
  Play,
  Plus,
  Plug,
  ShieldCheck,
} from 'lucide-preact';
import { Connect, cliLabel } from './connect.jsx';
import { focusControl } from './keyboard.js';
import { clientConfig, roleNames } from './config.js';
import { allowedTools } from './catalog.js';
import { stationScopes, sameScope } from './extensions.js';
import { shownPaths } from '../visibility.js';
import { cardTitles } from '../canvas.js';

const rangeLabel = s => s.source ?
  (s.label || s.source.slice(4)+' / '+(s.team || tr('Ungrouped')))+' 〔'+s.source.slice(4)+'〕' : 'Linear / '+s.team;
const rangeGrant = ({account,team,source,revision}) => ({account,team,...(source && {source,revision})});

let roleHints;
localize(() => {
  roleHints = {
    reader: tr('Read projects, session status, fork points and shared context.'),
    planner: tr('Can read the project. You must confirm each change on the desktop.'),
    session: tr('Access is limited to this session and its linked context. Unlinking immediately revokes read access.'),
  };
});
export const projectName = (api, id) => api.ctx.state.workspaces.find((w) => w.mcpId === id)?.name || tr('Project removed');
function scopeName(api, p) {
  const state = api.ctx.state;
  const scope = p.projects
    .map((id) => {
      const w = state.workspaces.find((w) => w.mcpId === id);
      if (!w) return tr('Project removed');
      return w.name + (shownPaths(state).includes(w.path) ? '' : tr('(hidden)'));
    })
    .join(tr(','));
  if (!p.session) return scope;
  const card = state.cards.find(
    (c) => c.id === p.session && state.workspaces.some((w) => w.path === c.ws && w.mcpId === p.projects[0])
  );
  return (
    scope +
    ' / ' +
    (card ? cardTitles(state.cards)(card) + ' · ' + card.agent + ' · ' + card.id.slice(-6) : tr('Session archived or removed'))
  );
}
const when = (at) => new Date(at).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });

function Issue({ api, issued, back, done }) {
  const [fmt, setFmt] = useState('json'),
    [copied, setCopied] = useState(''),
    [error, setError] = useState('');
  const { settings } = api.service;
  const profile = settings.profiles.find((p) => p.id === issued.id);
  const options = [
    ['json', tr('Generic JSON')],
    ['codex', 'Codex TOML'],
    ['stdio', tr('Single stdio server')],
  ];
  const copy = async () => {
    try {
      await api.ctx.invoke('clipboard_write', { text: clientConfig(settings, issued.key, fmt) });
      setError('');
      setCopied(fmt);
    } catch {
      setError(tr('Copy failed. Check the system clipboard and try again.'));
    }
  };
  return (
    <div class="mc-setup">
      <button class="mc-back" data-mcp-back onClick={back}>
        <ChevronLeft size={15}/>{tr('Connect local CLIs')}
      </button>
      <h3>
        <KeyRound size={18} />{`${tr('Connect')} `}{profile?.name}
      </h3>
      <p>
        {roleNames[profile?.role]} · {profile && scopeName(api, profile)}
        {profile?.workstation && <span> · Work Station / {rangeLabel(profile.workstation)} · {profile.role === 'planner' ? tr('Read and propose') : tr('Read only')}</span>}
      </p>
      <div class="mc-caution">{tr('The complete configuration includes a client secret and can only be copied here. Paste it into a trusted client’s private settings. Keep it out of projects, chats and logs. After closing, issue a new grant to get another key.')}</div>
      <div class="mc-choice">
        {options.map(([id, label]) => (
          <button key={id} aria-pressed={fmt === id} onClick={() => setFmt(id)}>
            {label}
          </button>
        ))}
      </div>
      <pre class="mc-snippet" tabIndex="0">{clientConfig(settings, tr('•••••••• Filled in when copied'), fmt)}</pre>
      <p>
        {fmt === 'codex'
          ? tr('Merge into your personal ~/.codex/config.toml. Avoid duplicate server names.')
          : fmt === 'stdio'
            ? tr('Use this object in the client’s local server settings.')
            : tr('Merge into mcpServers in your personal client configuration. Keep existing servers.')}{' '}{tr('Keep Vimber running. After reconnecting, ask the AI to call get_capabilities.')}</p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button onClick={done}>{tr('Done')}</button>
        <button class="mc-primary" onClick={copy} data-mcp-copy data-mcp-key="c">
          {copied === fmt ? <Check size={16} /> : <Copy size={16} />}{' '}
          {copied === fmt ? tr('Full configuration copied') : tr('Copy full configuration')}
        </button>
      </footer>
    </div>
  );
}

function defaultName({ ctx, service }, paths) {
  const project = ctx.state.workspaces.find(w => w.path === paths[0])?.name;
  const prefix = [...(project || 'Vimber').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')];
  const title = prefix.length > 40 ? prefix.slice(0, 39).join('') + '…' : prefix.join('');
  const base = title + (paths.length > 1 ? ' +' + (paths.length - 1) : '') + ' MCP';
  const used = new Set(service.settings.profiles.map(p => p.name));
  let name = base;
  for (let i = 2; used.has(name); i++) name = base + ' (' + i + ')';
  return name;
}

function NewClient({ api, back, onCreate }) {
  const { state } = api.ctx;
  const [role, setRole] = useState('reader');
  const [name, setName] = useState('');
  const [history, setHistory] = useState(false);
  const [scoped, setScoped] = useState(null);
  const scopes = stationScopes(api.ctx);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [paths, setPaths] = useState([state.ws || state.workspaces[0]?.path].filter(Boolean));
  const [sid, setSid] = useState(state.cur);
  const sessions = state.cards.filter((c) => !c.kind && c.ws === paths[0]);
  const sessionTitle = cardTitles(sessions);
  const session = (sessions.find((c) => c.id === sid) || sessions[0])?.id;
  const single = role === 'session',
    oneVisible = paths.length === 1 && shownPaths(state).includes(paths[0]),
    workstation = !single && oneVisible && scoped?.path === paths[0]
      ? scopes.find(s => sameScope(s,scoped)) : null,
    grant = { role, history: !single && history, workstation:workstation ? rangeGrant(workstation) : null };
  const suggested = defaultName(api, paths);
  function toggle(path) {
    setScoped(null);
    if (single) setPaths([path]);
    else setPaths(paths.includes(path) ? paths.filter((p) => p !== path) : [...paths, path]);
  }
  async function issue(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (!paths.length || (single && !session)) throw Error(tr('Choose a valid project and session.'));
      // A removed project cannot silently regain its grant when re-added.
      const projects = paths.map((path) => {
        const w = state.workspaces.find((w) => w.path === path);
        if (!w) throw Error(tr('This project was removed. Choose another.'));
        w.mcpId ||= crypto.randomUUID();
        return w.mcpId;
      });
      if (!(await api.ctx.persist())) throw Error(tr('Project ID couldn’t be saved. Access was not granted. Check disk space and retry.'));
      if (workstation && (!shownPaths(state).includes(paths[0]) ||
          !state.workspaces.some(w => w.path === paths[0] && w.mcpId === projects[0]) ||
          !stationScopes(api.ctx).some(s => sameScope(s,workstation))))
        throw Error(tr('The project, source version or account changed. Choose again.'));
      const result = await api.service.change({
        type: 'create',
        name: name.trim() || suggested,
        projects,
        session: single ? session : null,
        ...grant,
      });
      onCreate(result);
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={issue} class="mc-setup" aria-busy={busy}>
      <button type="button" class="mc-back" data-mcp-back disabled={busy} onClick={back}>
        <ChevronLeft size={15} />{tr('Clients')}</button>
      <h3>{tr('New local grant')}</h3>
      <label class="mc-field">{tr('Grant name (optional)')}<input
          name="client"
          placeholder={suggested}
          maxLength="60"
          value={name}
          onInput={(e) => setName(e.currentTarget.value)}
          autoComplete="off"
          autoFocus
        />
      </label>
      <fieldset>
        <legend>{tr('Access level')}</legend>
        <div class="mc-role">
          {['session', 'reader', 'planner'].map((r) => (
            <button
              type="button"
              key={r}
              data-role={r}
              aria-pressed={role === r}
              onClick={() => {
                if (r !== role) setScoped(null);
                setRole(r);
                if (r === 'session') {
                  setPaths(paths.slice(0, 1));
                  setHistory(false);
                }
              }}
            >
              <b>{roleNames[r]}</b>
              <small>{roleHints[r]}</small>
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>{single ? tr('Choose project and session') : tr('Allowed projects · Select one or more')}</legend>
        <div class="mc-projects">
          {state.workspaces.map((w) => (
            <label key={w.path}>
              <input
                type={single ? 'radio' : 'checkbox'}
                name="project"
                checked={paths.includes(w.path)}
                onChange={() => toggle(w.path)}
              />
              <strong>{w.name}</strong>
              <small title={w.path}>{api.ctx.tilde(w.path)}</small>
              {!shownPaths(state).includes(w.path) && <em>{tr('Hidden')}</em>}
            </label>
          ))}
        </div>
        {single &&
          (sessions.length ? (
            <select aria-label={tr('Specific session')} value={session} onChange={(e) => setSid(e.currentTarget.value)}>
              {sessions.map((c) => (
                <option key={c.id} value={c.id}>
                  {sessionTitle(c)} · {c.agent} · {c.id.slice(-6)}
                </option>
              ))}
            </select>
          ) : (
            <p role="alert">{tr('No available sessions in this project. Create a session card on the canvas first.')}</p>
          ))}
      </fieldset>
      {!single && (
        <label class="mc-optin">
          <input
            type="checkbox"
            checked={history}
            name="history"
            onChange={(e) => setHistory(e.currentTarget.checked)}
          />{tr('Also allow access to user and assistant text from completed turns. It may contain sensitive information.')}</label>
      )}
      {!single && scopes.length > 0 && (
        <fieldset class="mc-station">
          <legend>{tr('Work Station · Optional')}</legend>
          {!oneVisible ? <small>{tr('Choose a visible project, then choose the task scope.')}</small> :
            <label>{tr('Source for task access')}<select name="stationTeam" aria-label={tr('Work Station source and scope')}
                value={workstation ? String(scopes.indexOf(workstation)) : ''} onChange={e => {
                  const scope = scopes[e.currentTarget.value];
                  setScoped(scope ? {...scope,path:paths[0]} : null);
                }}>
                <option value="">{tr('No access')}</option>
                {scopes.map((s,i)=><option key={i} value={String(i)}>{rangeLabel(s)} · {role === 'planner' ? tr('Read tasks and suggest actions') : tr('Read only')}</option>)}
              </select>
              <small>{tr('Limited to the selected source and account, including descriptions, comments and progress. Disabling the source or changing accounts pauses access.')}</small>
            </label>}
        </fieldset>
      )}
      <p>
        {tr('Access to {0} tools.', allowedTools({ ...grant, projects: paths }, !!workstation).length)}{' '}
        {tr('Clients can see completion times and unread status. MCP queries never mark replies as read.')}{' '}
        {tr('Hiding a project pauses access. Private notes, draft text and raw terminal output stay private.')}
      </p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" onClick={back} disabled={busy}>{tr('Cancel')}</button>
        <button class="mc-primary" disabled={busy || !paths.length || (single && !session)} type="submit" data-mcp-submit>{tr('Create grant')}</button>
      </footer>
    </form>
  );
}

export function Clients({ api, showTools, setSetup, setup, confirm, setConfirm }) {
  const { settings, calls, queue } = api.service;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const exit = () => setSetup(null);
  const opener = useRef(null);
  const confirmBox = useRef(null);
  useLayoutEffect(() => {
    if (busy) return;
    if (confirm) focusControl(confirmBox.current?.querySelector('button'));
    else if (opener.current) {
      focusControl(opener.current.isConnected ? opener.current : document.querySelector('[data-mcp-connect], [data-mcp-new]'));
      opener.current = null;
    }
  }, [confirm, busy]);
  function ask(e, id) {
    opener.current = e.currentTarget;
    setConfirm(id);
  }
  async function control(change) {
    setBusy(true);
    setError('');
    try {
      const result = await api.service.change(change);
      if (result?.retained?.length) setError(tr('Revoked. Check remaining entries in {0}.', result.retained.map(cliLabel).join(', ')));
      setConfirm('');
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setBusy(false);
    }
  }
  if (setup === 'new') return <NewClient api={api} back={exit} onCreate={setSetup} />;
  if (setup?.manual) return <Issue api={api} issued={setup} back={() => setSetup({ ...setup, manual: false })} done={exit} />;
  if (setup) {
    const profile = settings.profiles.find(p => p.id === setup.id);
    return <Connect api={api} profile={profile} scope={scopeName(api, profile) + (profile.workstation ? ' · Work Station / ' + rangeLabel(profile.workstation) : '')} back={exit}
      manual={setup.key && (() => setSetup({ ...setup, manual: true }))} />;
  }
  const list = settings.profiles;
  const create = (
    <button
      disabled={!api.ctx.state.workspaces.length || busy || settings.paused}
      class="mc-primary"
      data-mcp-new data-mcp-key="n"
      onClick={() => setSetup('new')}
    >
      <Plus size={16} />{tr('New grant')}<kbd>n</kbd></button>
  );
  if (!list.length && !settings.paused)
    return (
      <div class="mc-welcome">
        {error && <p role="alert">{error}</p>}
        <Plug size={28} />
        <h2>{tr('Connect your AI client to the canvas')}</h2>
        <p>{tr('Use Codex, Claude Code or another stdio client to check progress, share context or prepare a canvas proposal for review.')}</p>
        <div class="mc-facts">
          <div>
            <LockKeyhole size={18} />
            <b>{tr('Grant access by project or session')}</b>
            <p>{tr('Each client has its own scope. Single-session access includes only currently linked context.')}</p>
          </div>
          <div>
            <ShieldCheck size={18} />
            <b>{tr('You approve changes')}</b>
            <p>{tr('Check the targets, content and layout first. Starting a CLI or sending a message requires your confirmation.')}</p>
          </div>
        </div>
        {create}
        {!api.ctx.state.workspaces.length && <p>{tr('Close this panel and add a project with :add first.')}</p>}
        <small>{tr('Local only · Keep Vimber running · No network port required')}</small>
      </div>
    );
  return (
    <div class="mc-clients" aria-busy={busy}>
      <div class="mc-title">
        <h3>{`${tr('Authorize client')} `}<small>{list.length}</small>
        </h3>
        <button
          disabled={busy}
          data-mcp-key="p"
          onClick={e => {
            if (!settings.paused) return ask(e, 'pause');
            opener.current = e.currentTarget;
            control({ type: 'pause', paused: false });
          }}
        >
          {settings.paused ? <Play size={14} /> : <Pause size={14} />}
          {settings.paused ? tr('Resume all') : tr('Pause all')}
        </button>
        {create}
      </div>
      {confirm === 'pause' && (
        <div class="mc-caution" data-mcp-confirm ref={confirmBox}>{`${tr('This will stop local connections and cancel')} `}{queue.pending.length}{` ${tr('pending proposals. You can resume access later.')}`}<footer>
            <button data-mcp-cancel disabled={busy} onClick={() => setConfirm('')}>{tr('Back')}</button>
            <button class="mc-danger" disabled={busy} onClick={() => control({ type: 'pause', paused: true })}>{tr('Confirm pause')}</button>
          </footer>
        </div>
      )}
      {settings.paused && <p>{tr('Paused. Have the client reconnect after resuming.')}</p>}
      {error && <p role="alert">{error}</p>}
      {list.map((p) => {
        const last = calls.find((log) => log.profile === p.id);
        const count = queue.pending.filter((r) => r.profile === p.id).length;
        return (
          <section key={p.id} class="mc-profile">
            <div class="mc-title">
              <h4>{p.name}</h4>
              <span class="mc-tag">{roleNames[p.role]}</span>
            </div>
            <p>
              {scopeName(api, p)}
              {p.history ? ` ${tr('· Can read conversation text')}` : ''}
              {p.workstation ? ' · Work Station / '+rangeLabel(p.workstation)+(api.service.tools(p).some(t=>t.name==='workstation_get_issue')?'':tr('(paused)')) : ''}
            </p>
            {Object.keys(p.connections || {}).length > 0 && <div class="mc-chips">{Object.keys(p.connections).map(id =>
              <span key={id} class="mc-tag">{cliLabel(id)}</span>)}</div>}
            <div class="mc-title">
              <small>
                {last ? `${tr('Recent activity')} ` + when(last.at) : tr('No calls since launch')}
                {count ? ' · ' + count + ` ${tr('pending review')}` : ''}
              </small>
              <button data-mcp-connect={p.id} disabled={busy} onClick={() => setSetup({ id: p.id })}>
                <Plug size={13}/>{tr('Connect CLI')}
              </button>
              <button data-mcp-tools disabled={busy} onClick={() => showTools(p)}>{api.service.tools(p).length}{` ${tr('tools')}`}</button>
              <button data-mcp-revoke disabled={busy} onClick={e => ask(e,p.id)}>{tr('Revoke')}</button>
            </div>
            {confirm === p.id && (
              <div class="mc-caution" data-mcp-confirm ref={confirmBox}>{tr('Revoke all keys for this grant and cancel its pending proposals? Only unchanged entries added by Vimber will be removed.')}<footer>
                  <button data-mcp-cancel disabled={busy} onClick={() => setConfirm('')}>{tr('Back')}</button>
                  <button class="mc-danger" disabled={busy} onClick={() => control({ type: 'revoke', id: p.id })}>{tr('Confirm revocation')}</button>
                </footer>
              </div>
            )}
          </section>
        );
      })}
      <small>{tr('Connect an existing grant without copying a key. Changing canvas focus never expands access.')}</small>
    </div>
  );
}
