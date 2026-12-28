/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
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
import { clientConfig, roleNames } from './config.js';
import { allowedTools } from './catalog.js';
import { stationScopes, sameScope } from './extensions.js';
import { shownPaths } from '../visibility.js';
import { cardTitles } from '../canvas.js';

const rangeLabel = s => s.source ?
  (s.label || s.source.slice(4)+' / '+(s.team || '未分组'))+' 〔'+s.source.slice(4)+'〕' : 'Linear / '+s.team;
const rangeGrant = ({account,team,source,revision}) => ({account,team,...(source && {source,revision})});

const roleHints = {
  reader: '查看项目、会话状态、分叉点和共识正文。',
  planner: '拥有项目读取权限。每次变更都需你在桌面确认。',
  session: '只能看这张会话和当前已连线的共识。断线后立即失去读取权限。',
};
export const projectName = (api, id) => api.ctx.state.workspaces.find((w) => w.mcpId === id)?.name || '项目已移除';
function scopeName(api, p) {
  const state = api.ctx.state;
  const scope = p.projects
    .map((id) => {
      const w = state.workspaces.find((w) => w.mcpId === id);
      if (!w) return '项目已移除';
      return w.name + (shownPaths(state).includes(w.path) ? '' : '（隐藏中）');
    })
    .join('、');
  if (!p.session) return scope;
  const card = state.cards.find(
    (c) => c.id === p.session && state.workspaces.some((w) => w.path === c.ws && w.mcpId === p.projects[0])
  );
  return (
    scope +
    ' / ' +
    (card ? cardTitles(state.cards)(card) + ' · ' + card.agent + ' · ' + card.id.slice(-6) : '会话已收起或移除')
  );
}
const when = (at) => new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });

function Issue({ api, issued, done }) {
  const [fmt, setFmt] = useState('json'),
    [copied, setCopied] = useState(''),
    [error, setError] = useState('');
  const { settings } = api.service;
  const profile = settings.profiles.find((p) => p.id === issued.id);
  const options = [
    ['json', '通用 JSON'],
    ['codex', 'Codex TOML'],
    ['stdio', '单个 stdio 服务'],
  ];
  const copy = async () => {
    try {
      await api.ctx.invoke('clipboard_write', { text: clientConfig(settings, issued.key, fmt) });
      setError('');
      setCopied(fmt);
    } catch {
      setError('复制失败。请检查系统剪贴板后再试。');
    }
  };
  return (
    <div class="mc-setup">
      <h3>
        <KeyRound size={18} />
        连接 {profile?.name}
      </h3>
      <p>
        {roleNames[profile?.role]} · {profile && scopeName(api, profile)}
        {profile?.workstation && <span> · Work Station / {rangeLabel(profile.workstation)} · {profile.role === 'planner' ? '读取与建议' : '只读'}</span>}
      </p>
      <div class="mc-caution">
        完整配置只在此页可复制，包含客户端密钥。请只粘贴到可信客户端的私人配置中，避免放入项目、聊天或日志。关闭后需重新授权才能再次取得密钥。
      </div>
      <div class="mc-choice">
        {options.map(([id, label]) => (
          <button key={id} aria-pressed={fmt === id} onClick={() => setFmt(id)}>
            {label}
          </button>
        ))}
      </div>
      <pre class="mc-snippet">{clientConfig(settings, '•••••••• 复制时自动填入', fmt)}</pre>
      <p>
        {fmt === 'codex'
          ? '合入个人 ~/.codex/config.toml，避免重复定义同名服务。'
          : fmt === 'stdio'
            ? '在客户端的本地服务器设置中使用这段对象。'
            : '合入客户端个人配置里的 mcpServers，保留已有服务。'}{' '}
        保持桌面运行，重连后请 AI 调用 get_capabilities。
      </p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button onClick={done}>{copied ? '完成' : '不再保留配置'}</button>
        <button class="mc-primary" onClick={copy} data-mcp-copy>
          {copied === fmt ? <Check size={16} /> : <Copy size={16} />}{' '}
          {copied === fmt ? '已复制完整配置' : '复制完整配置'}
        </button>
      </footer>
    </div>
  );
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
      if (!name.trim()) throw Error('请为此授权起一个名字，方便之后辨认和撤销。');
      if (!paths.length || (single && !session)) throw Error('请选择有效的项目和会话。');
      // A removed project cannot silently regain its grant when re-added.
      const projects = paths.map((path) => {
        const w = state.workspaces.find((w) => w.path === path);
        if (!w) throw Error('项目已经移除，请重新选择。');
        w.mcpId ||= crypto.randomUUID();
        return w.mcpId;
      });
      if (!(await api.ctx.persist())) throw Error('项目标识未保存，未建立授权。请检查磁盘后重试。');
      if (workstation && (!shownPaths(state).includes(paths[0]) ||
          !state.workspaces.some(w => w.path === paths[0] && w.mcpId === projects[0]) ||
          !stationScopes(api.ctx).some(s => sameScope(s,workstation))))
        throw Error('项目、来源版本或账号已变化，请重新选择。');
      const result = await api.service.change({
        type: 'create',
        name: name.trim(),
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
    <form onSubmit={issue} class="mc-setup">
      <button type="button" class="mc-back" onClick={back}>
        <ChevronLeft size={15} />
        客户端
      </button>
      <h3>新建本机授权</h3>
      <label class="mc-field">
        客户端名称
        <input
          name="client"
          placeholder="例如　Codex 任务规划"
          maxLength="60"
          value={name}
          onInput={(e) => setName(e.currentTarget.value)}
          autoComplete="off"
          required
          autoFocus
        />
      </label>
      <fieldset>
        <legend>使用权限</legend>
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
        <legend>{single ? '选择项目和会话' : '授权项目 · 可多选'}</legend>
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
              {!shownPaths(state).includes(w.path) && <em>隐藏中</em>}
            </label>
          ))}
        </div>
        {single &&
          (sessions.length ? (
            <select aria-label="指定会话" value={session} onChange={(e) => setSid(e.currentTarget.value)}>
              {sessions.map((c) => (
                <option key={c.id} value={c.id}>
                  {sessionTitle(c)} · {c.agent} · {c.id.slice(-6)}
                </option>
              ))}
            </select>
          ) : (
            <p role="alert">该项目还没有可选的会话，请先在画布新建一张会话卡。</p>
          ))}
      </fieldset>
      {!single && (
        <label class="mc-optin">
          <input
            type="checkbox"
            checked={history}
            name="history"
            onChange={(e) => setHistory(e.currentTarget.checked)}
          />
          额外允许读取已完成回合的用户与助手正文，可能包含敏感信息
        </label>
      )}
      {!single && scopes.length > 0 && (
        <fieldset class="mc-station">
          <legend>Work Station · 可选</legend>
          {!oneVisible ? <small>请选择一个可见项目，再选择一个任务范围。</small> :
            <label>允许读取哪个来源的任务
              <select name="stationTeam" aria-label="授权 Work Station 来源和范围"
                value={workstation ? String(scopes.indexOf(workstation)) : ''} onChange={e => {
                  const scope = scopes[e.currentTarget.value];
                  setScoped(scope ? {...scope,path:paths[0]} : null);
                }}>
                <option value="">不授权</option>
                {scopes.map((s,i)=><option key={i} value={String(i)}>{rangeLabel(s)} · {role === 'planner' ? '读取任务并建议' : '只读'}</option>)}
              </select>
              <small>仅限选定的来源和账号，包含正文、评论与执行进度。停用来源或切换账号会暂停访问。</small>
            </label>}
        </fieldset>
      )}
      <p>
        仅开放 {allowedTools({...grant,projects:paths},!!workstation).length} 个工具。隐藏项目会暂停 MCP
        对其内容的访问。个人便签、草稿正文和原始终端始终不开放。
      </p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" onClick={back} disabled={busy}>
          取消
        </button>
        <button class="mc-primary" disabled={busy || !paths.length || (single && !session)} type="submit">
          生成配置
        </button>
      </footer>
    </form>
  );
}

export function Clients({ api, showTools, setSetup, setup }) {
  const { settings, calls, queue } = api.service;
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const exit = () => setSetup(null);
  async function control(change) {
    setBusy(true);
    setError('');
    try {
      await api.service.change(change);
      setConfirm('');
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setBusy(false);
    }
  }
  if (setup === 'new') return <NewClient api={api} back={exit} onCreate={setSetup} />;
  if (setup) return <Issue api={api} issued={setup} done={exit} />;
  const list = settings.profiles;
  const create = (
    <button
      disabled={!api.ctx.state.workspaces.length || busy || settings.paused}
      class="mc-primary"
      data-mcp-new
      onClick={() => setSetup('new')}
    >
      <Plus size={16} />
      新建授权
    </button>
  );
  if (!list.length && !settings.paused)
    return (
      <div class="mc-welcome">
        <Plug size={28} />
        <h2>把画布接入你的 AI 客户端</h2>
        <p>在 Codex、Claude Code 或其他支持 stdio 的工具中查询进度、共享共识，或请 AI 准备一份可审阅的画布方案。</p>
        <div class="mc-facts">
          <div>
            <LockKeyhole size={18} />
            <b>按项目或会话授权</b>
            <p>每个客户端有自己的范围。单会话只读当前连线的共识。</p>
          </div>
          <div>
            <ShieldCheck size={18} />
            <b>变更由你确认</b>
            <p>先核对目标、内容和布局。未确认前不会启动 CLI 或发送消息。</p>
          </div>
        </div>
        {create}
        {!api.ctx.state.workspaces.length && <p>先关闭此面板，用 :add 添加项目。</p>}
        <small>仅限本机 · 桌面需保持运行 · 无需开放网络端口</small>
      </div>
    );
  return (
    <div class="mc-clients">
      <div class="mc-title">
        <h3>
          授权客户端 <small>{list.length}</small>
        </h3>
        <button
          disabled={busy}
          onClick={() => (settings.paused ? control({ type: 'pause', paused: false }) : setConfirm('pause'))}
        >
          {settings.paused ? <Play size={14} /> : <Pause size={14} />}
          {settings.paused ? '恢复全部' : '暂停全部'}
        </button>
        {create}
      </div>
      {confirm === 'pause' && (
        <div class="mc-caution">
          将停止本机连接并取消 {queue.pending.length} 个待审提案。授权仍可恢复。
          <footer>
            <button onClick={() => setConfirm('')}>返回</button>
            <button class="mc-danger" disabled={busy} onClick={() => control({ type: 'pause', paused: true })}>
              确认暂停
            </button>
          </footer>
        </div>
      )}
      {settings.paused && <p>已暂停。恢复后请让客户端重新连接。</p>}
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
              {p.history ? ' · 可读对话正文' : ''}
              {p.workstation ? ' · Work Station / '+rangeLabel(p.workstation)+(api.service.tools(p).some(t=>t.name==='workstation_get_issue')?'':'（已暂停）') : ''}
            </p>
            <div class="mc-title">
              <small>
                {last ? '最近活动 ' + when(last.at) : '本次打开后暂无调用'}
                {count ? ' · ' + count + ' 个待审阅' : ''}
              </small>
              <button onClick={() => showTools(p)}>{api.service.tools(p).length} 个工具</button>
              <button disabled={busy} onClick={() => setConfirm(p.id)}>
                撤销
              </button>
            </div>
            {confirm === p.id && (
              <div class="mc-caution">
                撤销后，旧密钥立即失效，未确认提案会取消。再次接入需要新授权。
                <footer>
                  <button onClick={() => setConfirm('')}>返回</button>
                  <button class="mc-danger" disabled={busy} onClick={() => control({ type: 'revoke', id: p.id })}>
                    确认撤销
                  </button>
                </footer>
              </div>
            )}
          </section>
        );
      })}
      <small>授权绑定具体项目和会话。切换画布焦点不会扩大权限。密钥遗失或应用位置改变时，可撤销后重新配置。</small>
    </div>
  );
}
