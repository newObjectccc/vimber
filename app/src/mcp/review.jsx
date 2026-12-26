/** @jsxImportSource preact */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  CircleCheck,
  FileCheck2,
  ArrowRight,
  FileText,
  Send,
  AlertTriangle,
  Maximize2,
  Minimize2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-preact';
import { bbox, W, H } from '../model.js';
import { cardTitles, isNote } from '../canvas.js';
import { isConsensus, linkPath } from '../consensus.js';
import { shownPaths } from '../visibility.js';
import { definition, revision } from './guards.js';
import { readDocument } from './queries.js';
import { outcomeText, resultNames, reasonNames } from './config.js';
import { projectName } from './clients.jsx';

const time = (t) =>
  new Date(t).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const actor = (api, id) => api.service.settings.profiles.find((p) => p.id === id)?.name || '已撤销客户端';

function MiniCanvas({ cards, changed, large = false, focus }) {
  const viewport = useRef(null);
  useLayoutEffect(() => {
    const root = viewport.current;
    if (!large || !root) return;
    const target = root.querySelector('[data-mcp-focus]');
    if (!target) return;
    const center = () => {
      const box = target.getBoundingClientRect(),
        bounds = root.getBoundingClientRect();
      root.scrollLeft += box.left - bounds.left + (box.width - root.clientWidth) / 2;
      root.scrollTop += box.top - bounds.top + (box.height - root.clientHeight) / 2;
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(root);
    return () => observer.disconnect();
  }, [large, focus]);
  if (!cards.length) return <div class="mc-map-empty">暂无会话或共识</div>;
  const { x1, y1, x2, y2 } = bbox(cards);
  const labels = new Map(cards.map((c) => [c.id, c]));
  const titleOf = cardTitles(cards);
  const grouped = new Map();
  for (const c of cards)
    if (c.group) {
      if (!grouped.has(c.group)) grouped.set(c.group, []);
      grouped.get(c.group).push(c);
    }
  const width = x2 - x1 + 80,
    height = y2 - y1 + 80;
  // Keep text readable even on a sparse canvas. Large previews scroll to
  // the requested modification without taking keyboard focus.
  return (
    <div class="mc-map-window" ref={viewport} tabIndex={large ? 0 : undefined}>
      <svg
        viewBox={[x1 - 40, y1 - 40, width, height].join(' ')}
        role="img"
        aria-label="会话、共识、分组和连线"
        style={large ? { width: width * 0.36, height: height * 0.36 } : undefined}
      >
        {[...grouped].map(([id, cards]) => {
          const b = bbox(cards);
          return (
            <rect
              key={id}
              x={b.x1 - 17}
              y={b.y1 - 17}
              width={b.x2 - b.x1 + 34}
              height={b.y2 - b.y1 + 34}
              rx="28"
              stroke="var(--green)"
              stroke-dasharray="20 13"
              stroke-width="5"
              fill="none"
            />
          );
        })}
        {cards.flatMap((c) =>
          (c.consensus || []).map(
            (id) =>
              labels.has(id) && (
                <path
                  key={c.id + '-' + id}
                  d={linkPath(c, labels.get(id))}
                  stroke="var(--magenta)"
                  stroke-width="10"
                  fill="none"
                />
              )
          )
        )}
        {cards.map((c) => {
          const title = titleOf(c);
          const number = title && title !== c.title ? ' ' + title.split(' ')[0] : '';
          const letters = Array.from(c.title || '未命名');
          return (
            <g
              key={c.id}
              data-changed={changed.has(c.id) || undefined}
              data-mcp-focus={focus === c.id || undefined}
              transform={'translate(' + c.x + ' ' + c.y + ')'}
            >
              <title>{title}</title>
              <rect
                width={W}
                height={H}
                rx={20}
                stroke-width={changed.has(c.id) ? 9 : 5}
                stroke={focus === c.id ? 'var(--yellow)' : changed.has(c.id) ? 'var(--blue)' : 'var(--dim)'}
                fill={isConsensus(c) ? 'var(--mc-note)' : 'var(--mc-card)'}
              />
              <text x="22" y="76" font-size="40" fill={isConsensus(c) ? 'var(--magenta)' : 'var(--blue)'}>
                {(isConsensus(c) ? 'MD' : c.agent) + number}
              </text>
              <text x="22" y="149" font-size="42" fill="var(--fg)">
                {letters.length > 6 ? letters.slice(0, 5).join('') + '…' : letters.join('')}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
function Maps({ ctx, plan }) {
  const [large, setLarge] = useState(false);
  const [original, setOriginal] = useState(false);
  const [index, setIndex] = useState(0);
  const bar = useRef(null),
    restore = useRef(null);
  useLayoutEffect(() => {
    const root = bar.current?.closest('.mc-summary');
    if (!root) return;
    if (large) {
      restore.current = root.scrollTop;
      const frame = bar.current.nextElementSibling;
      // Keep the map above the fixed approval buttons on a short window.
      // Leave the reader alone once they have scrolled on to the change list.
      const reveal = () => {
        const bounds = root.getBoundingClientRect();
        const room = bar.current.getBoundingClientRect().top - bounds.top - 6;
        const overflow = frame.getBoundingClientRect().bottom - bounds.bottom + 8;
        root.scrollTop += Math.max(0, Math.min(room, overflow));
      };
      reveal();
      const observer = new ResizeObserver(reveal);
      observer.observe(root);
      observer.observe(frame);
      return () => observer.disconnect();
    } else if (restore.current !== null) {
      root.scrollTop = restore.current;
      restore.current = null;
    }
  }, [large]);
  if (!plan.changes.length && !plan.added.length) return null;
  const before = ctx.state.cards.filter((c) => c.ws === plan.workspace && !isNote(c));
  const changes = new Map(plan.changes.map((c) => [c.id, c.patch]));
  const after = before.map((c) => ({ ...c, ...changes.get(c.id) })).concat(plan.added);
  const touched = new Set([...changes.keys(), ...plan.added.map((c) => c.id)]);
  const affected = after.filter((c) => touched.has(c.id));
  const target = affected[index];
  const viewing = original ? before : after;
  const card = original ? before.find((c) => c.id === target?.id) : target;
  const title = large && target && (card ? cardTitles(viewing)(card) : cardTitles(after)(target));
  const change = (delta) => setIndex((index + delta + affected.length) % affected.length);
  return (
    <>
      <div class="mc-map-bar" ref={bar}>
        <small>
          {large ? '黄框为当前卡片' : '会话与共识'} · <span>蓝框标出变更</span> · 虚线为分组
        </small>
        <button
          aria-expanded={large}
          data-mcp-expand
          onClick={() => {
            setOriginal(false);
            setIndex(0);
            setLarge(!large);
          }}
        >
          {large ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          {large ? '并排对比' : '放大查看'}
        </button>
      </div>
      {large ? (
        <div class="mc-maps large">
          <figure>
            <figcaption>
              <button aria-pressed={original} onClick={() => setOriginal(true)}>
                当前 · {before.length} 张
              </button>
              <button aria-pressed={!original} onClick={() => setOriginal(false)}>
                应用后 · {after.length} 张
              </button>
              <div class="mc-map-steps">
                <button
                  data-mcp-prev
                  aria-label="上一张变更卡片"
                  disabled={affected.length < 2}
                  onClick={() => change(-1)}
                >
                  <ChevronLeft size={14} />
                </button>
                <small>
                  变更 {index + 1} / {affected.length}
                </small>
                <button
                  data-mcp-next
                  aria-label="下一张变更卡片"
                  disabled={affected.length < 2}
                  onClick={() => change(1)}
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </figcaption>
            <div class="mc-map-target" aria-live="polite">
              <span>{!card ? '本次新增，原图中无此卡' : isConsensus(card) ? '共识' : card.agent}</span> {title}
            </div>
            <MiniCanvas
              key={original ? 'before' : 'after'}
              cards={viewing}
              focus={card?.id}
              changed={original ? new Set() : touched}
              large
            />
          </figure>
        </div>
      ) : (
        <div class="mc-maps">
          <figure>
            <figcaption>当前 · {before.length} 张</figcaption>
            <MiniCanvas cards={before} changed={new Set()} />
          </figure>
          <ArrowRight size={16} />
          <figure>
            <figcaption>应用后 · {after.length} 张</figcaption>
            <MiniCanvas cards={after} changed={touched} />
          </figure>
        </div>
      )}
    </>
  );
}

// Load saved Markdown only on demand. Do not keep a copy of every document
// in each pending proposal. Approval still checks every revision independently.
function Attachment({ api, profile, workspace, note }) {
  const [result, setResult] = useState(null);
  const request = useRef(0);
  async function toggle(event) {
    const id = ++request.current;
    setResult(null);
    if (!event.currentTarget.open) return;
    try {
      const grant = api.service.settings.profiles.find((p) => p.id === profile);
      const doc = await readDocument(api.ctx, grant, workspace, note.id);
      if (request.current !== id) return;
      setResult(
        doc.revision === note.revision ? { text: doc.markdown } : { error: '共识已修改，请拒绝并重新提案。' }
      );
    } catch {
      if (request.current === id) setResult({ error: '无法读取这份共识，请核对文件和授权。' });
    }
  }
  return (
    <details data-mcp-attachment onToggle={toggle}>
      <summary>
        <FileText size={14} /> {note.title}
        <span>查看已保存的共识</span>
      </summary>
      {!result ? (
        <small>正在核对文件版本…</small>
      ) : result.error ? (
        <p role="alert">{result.error}</p>
      ) : (
        <pre>{result.text || '空白文档'}</pre>
      )}
    </details>
  );
}

function Effect({ step, i }) {
  return (
    <section class="mc-effect">
      <h4>
        <span>{String(i + 1).padStart(2, '0')}</span>
        {step.title}
      </h4>
      {step.recipients?.length > 0 && (
        <details data-mcp-recipients open={step.recipients.length <= 3}>
          <summary>已连接的会话</summary>
          {step.recipients.map((c) => (
            <p key={c.id}>
              {c.label}　<code>{c.id}</code>
            </p>
          ))}
        </details>
      )}
      {step.before !== undefined && (
        <div class="mc-compare">
          <details open>
            <summary>原文</summary>
            <pre>{step.before || '空白文档'}</pre>
          </details>
          <details open>
            <summary>替换为</summary>
            <pre>{step.body}</pre>
          </details>
        </div>
      )}
      {step.before === undefined && step.body && <pre>{step.body}</pre>}
      {step.history && (
        <details>
          <summary>将带入的 {step.history.length} 轮对话</summary>
          {step.history.map((t, n) => (
            <details key={t.id}>
              <summary>
                第 {n + 1} 轮 · {t.messages.length} 条
              </summary>
              {t.messages.map((m) => (
                <pre>
                  {m.role} {m.text}
                </pre>
              ))}
            </details>
          ))}
        </details>
      )}
    </section>
  );
}
export function Review({ api }) {
  const { queue } = api.service;
  const pending = queue.pending.slice().reverse();
  const [selected, setSelected] = useState(pending[0]?.proposalId || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const r = queue.records.find((r) => r.proposalId === selected) || pending[0];
  const plan = r && queue.plans.get(r.proposalId);
  const w = r && api.ctx.state.workspaces.find((w) => w.mcpId === r.workspaceId);
  const blocked = !plan
    ? ''
    : api.ctx.rt.mode !== 'normal'
      ? '回到画布后再审阅。'
      : !w
        ? '原项目已移除，请拒绝此提案。'
        : !shownPaths(api.ctx.state).includes(w.path)
          ? '项目已隐藏。请从侧栏恢复后再审阅。'
          : revision(api.ctx, w) !== plan.revision
            ? '画布已变化，请拒绝后让客户端重新读取。'
            : '';
  async function decide(yes) {
    if (busy || !r) return;
    setBusy(true);
    setError('');
    setSelected(r.proposalId);
    try {
      await api.service.decide(r.proposalId, yes);
    } catch (e) {
      setError(reasonNames[e.code] || String(e.message || e));
    } finally {
      setBusy(false);
    }
  }
  const choose = (id) => {
    setSelected(id);
    setError('');
  };
  if (!r)
    return (
      <div class="mc-welcome">
        <FileCheck2 size={29} />
        <h2>暂无待审阅的提案</h2>
        <p>
          允许提案的客户端可以请求创建、排列、分叉或发送。新提案会在底栏标记，15
          分钟后过期。你可以随时关闭面板，稍后回来处理。
        </p>
      </div>
    );
  return (
    <div class="mc-review">
      <aside>
        {pending.length ? (
          pending.map((item) => (
            <button
              key={item.proposalId}
              disabled={busy}
              aria-pressed={r === item}
              onClick={() => choose(item.proposalId)}
            >
              <b>{definition(item.tool)?.title}</b>
              <span>{actor(api, item.profile)}</span>
              <small>
                {projectName(api, item.workspaceId)} ·{' '}
                {Math.max(1, Math.ceil((item.expiresAt - Date.now()) / 60000))} 分钟
              </small>
            </button>
          ))
        ) : (
          <p>没有其他待审提案</p>
        )}
      </aside>
      {plan && ['pending', 'applying'].includes(r.status) ? (
        <div class="mc-review-body" key={r.proposalId}>
          <div class="mc-summary">
            <div class="mc-title">
              <h3>{definition(r.tool)?.title}</h3>
              <small>
                {time(r.createdAt)} · {actor(api, r.profile)}
              </small>
            </div>
            <p>
              {projectName(api, r.workspaceId)} · {api.ctx.tilde(plan.workspace)}
            </p>
            {plan.send && (
              <div class="mc-caution">
                <Send size={15} />
                确认后将
                {plan.send.target.fresh
                  ? '启动新 CLI 并发送首条消息。首条内容可能出现在启动参数中。'
                  : '向原会话发送一次消息。'}
                请核对下方全文和工作目录。
              </div>
            )}
            {plan.send && (
              <p>
                目标卡片　<code>{plan.send.target.id}</code>
              </p>
            )}
            {(plan.send || plan.fork || plan.added[0]?.cwd) && (
              <p>
                执行目录　
                {api.ctx.tilde(
                  plan.send?.target.cwd || plan.fork?.item.cwd || plan.added[0]?.cwd || plan.workspace
                )}
              </p>
            )}
            {!blocked &&
              plan.noteSnapshots.map((n) => (
                <Attachment key={n.id} api={api} profile={r.profile} workspace={w} note={n} />
              ))}
            {blocked ? <p role="alert">{blocked}</p> : <Maps ctx={api.ctx} plan={plan} />}
            {!blocked && plan.preview.map((step, i) => <Effect step={step} i={i} key={i} />)}
            <small>请求标识　{r.requestId}</small>
            {error && <p role="alert">{error}</p>}
          </div>
          <footer>
            <small>
              {plan.send ? '确认后无法撤回发送' : plan.replace ? '确认后将替换磁盘原文' : '仅保存变更，未启动 CLI'}
            </small>
            <button disabled={busy} data-mcp-reject onClick={() => decide(false)}>
              拒绝
            </button>
            <button
              class={plan.send ? 'mc-warn' : 'mc-primary'}
              disabled={busy || !!blocked}
              data-mcp-approve
              onClick={() => decide(true)}
            >
              {busy ? '核对中…' : plan.send ? '确认并发送' : plan.replace ? '确认替换' : '确认应用'}
            </button>
          </footer>
        </div>
      ) : (
        <div class="mc-welcome">
          {r.status === 'applied' ? <CircleCheck size={26} /> : <AlertTriangle size={24} />}
          <h3>
            {definition(r.tool)?.title} · {resultNames[r.status]}
          </h3>
          <p>
            {outcomeText(r)} {error}
          </p>
          {pending.length > 0 && <button onClick={() => choose(pending[0].proposalId)}>审阅下一个</button>}
        </div>
      )}
    </div>
  );
}
export function Activity({ api }) {
  const { records } = api.service.queue;
  return (
    <div class="mc-log">
      <h3>提案回执</h3>
      <p>保留最近 200 条结果，不记录提案正文。重启时未确认的提案自动过期。</p>
      {!records.length && <p>还没有提案。</p>}
      {records.map((r) => (
        <details key={r.proposalId}>
          <summary>
            <span>{resultNames[r.status]}</span> {definition(r.tool)?.title} · {actor(api, r.profile)} ·{' '}
            {projectName(api, r.workspaceId)} <small>{time(r.createdAt)}</small>
          </summary>
          <p>{outcomeText(r)}</p>
          <code>{r.requestId}</code>
        </details>
      ))}
      <h3>本次运行的调用</h3>
      <p>仅显示最近 80 条方法名、时间、客户端和结果。</p>
      {api.service.calls.map((log) => (
        <div class="mc-line">
          <small>{time(log.at)}</small>
          <span>{actor(api, log.profile)}</span>
          <code>{log.method}</code>
          <code>{log.status}</code>
        </div>
      ))}
    </div>
  );
}
