/** @jsxImportSource preact */
import { tr, language } from '../i18n.js';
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
import { focusControl } from './keyboard.js';
import { cliLabel } from './connect.jsx';

const time = (t) =>
  new Date(t).toLocaleString(language, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
function actor(api, record) {
  const name = api.service.settings.profiles.find(p => p.id === record.profile)?.name || tr('Revoked client');
  return record.agent ? name + ' · ' + cliLabel(record.agent) : name;
}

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
  if (!cards.length) return <div class="mc-map-empty">{tr('No sessions or shared context yet')}</div>;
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
        aria-label={tr('Sessions, shared context, groups and links')}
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
          const letters = Array.from(c.title || tr('Untitled'));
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
          {large ? tr('Yellow marks the current card') : tr('Sessions and context')} · <span>{tr('Blue marks changes')}</span>{` ${tr('· Dashed outlines indicate groups')}`}</small>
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
          {large ? tr('Compare side by side') : tr('Zoom in to inspect')}
        </button>
      </div>
      {large ? (
        <div class="mc-maps large">
          <figure>
            <figcaption>
              <button aria-pressed={original} onClick={() => setOriginal(true)}>{`${tr('Current ·')} `}{before.length}{` ${tr('cards')}`}</button>
              <button aria-pressed={!original} onClick={() => setOriginal(false)}>{`${tr('After ·')} `}{after.length}{` ${tr('cards')}`}</button>
              <div class="mc-map-steps">
                <button
                  data-mcp-prev
                  aria-label={tr('Previous changed card')}
                  disabled={affected.length < 2}
                  onClick={() => change(-1)}
                >
                  <ChevronLeft size={14} />
                </button>
                <small>{`${tr('Changes')} `}{index + 1} / {affected.length}
                </small>
                <button
                  data-mcp-next
                  aria-label={tr('Next changed card')}
                  disabled={affected.length < 2}
                  onClick={() => change(1)}
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </figcaption>
            <div class="mc-map-target" aria-live="polite">
              <span>{!card ? tr('New card, absent from the original') : isConsensus(card) ? tr('Shared context') : card.agent}</span> {title}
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
            <figcaption>{`${tr('Current ·')} `}{before.length}{` ${tr('cards')}`}</figcaption>
            <MiniCanvas cards={before} changed={new Set()} />
          </figure>
          <ArrowRight size={16} />
          <figure>
            <figcaption>{`${tr('After ·')} `}{after.length}{` ${tr('cards')}`}</figcaption>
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
        doc.revision === note.revision ? { text: doc.markdown } : { error: tr('Context has changed. Reject this proposal and submit a new one.') }
      );
    } catch {
      if (request.current === id) setResult({ error: tr('Can’t read this context. Check the file and permissions.') });
    }
  }
  return (
    <details data-mcp-attachment onToggle={toggle}>
      <summary>
        <FileText size={14} /> {note.title}
        <span>{tr('View saved context')}</span>
      </summary>
      {!result ? (
        <small>{tr('Checking file version…')}</small>
      ) : result.error ? (
        <p role="alert">{result.error}</p>
      ) : (
        <pre tabIndex="0">{result.text || tr('Empty document')}</pre>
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
          <summary>{tr('Linked sessions')}</summary>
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
            <summary>{tr('Original')}</summary>
            <pre tabIndex="0">{step.before || tr('Empty document')}</pre>
          </details>
          <details open>
            <summary>{tr('Replace with')}</summary>
            <pre tabIndex="0">{step.body}</pre>
          </details>
        </div>
      )}
      {step.before === undefined && step.body && <pre tabIndex="0">{step.body}</pre>}
      {step.history && (
        <details>
          <summary>{`${tr('Including')} `}{step.history.length}{` ${tr('conversation turns')}`}</summary>
          {step.history.map((t, n) => (
            <details key={t.id}>
              <summary>{tr('Turn {0} · Messages {1}', n + 1, t.messages.length)}</summary>
              {t.messages.map((m) => (
                <pre tabIndex="0">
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
  const receipt = useRef(null);
  useLayoutEffect(() => {
    // The decision buttons disappear when a proposal is applied, rejected
    // or withdrawn. Keep Enter away from the next proposal until selected.
    if (!busy && receipt.current) focusControl(receipt.current);
  }, [r?.proposalId, r?.status, busy]);
  const w = r && api.ctx.state.workspaces.find((w) => w.mcpId === r.workspaceId);
  const blocked = !plan
    ? ''
    : api.ctx.rt.mode !== 'normal'
      ? tr('Return to the canvas before reviewing.')
      : !w
        ? tr('The project was removed. Reject this proposal.')
        : !shownPaths(api.ctx.state).includes(w.path)
          ? tr('Project hidden. Restore it in the sidebar before reviewing.')
          : revision(api.ctx, w) !== plan.revision
            ? tr('Canvas changed. Reject and ask the client to read it again.')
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
        <h2>{tr('No proposals awaiting review')}</h2>
        <p>{tr('Authorized clients can propose creating, arranging, forking or sending. New proposals appear in the bottom bar and expire in 15 minutes. Close the panel and return at any time.')}</p>
      </div>
    );
  return (
    <div class="mc-review" aria-busy={busy}>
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
              <span>{actor(api, item)}</span>
              <small>
                {projectName(api, item.workspaceId)} ·{' '}
                {Math.max(1, Math.ceil((item.expiresAt - Date.now()) / 60000))}{` ${tr('min')}`}</small>
            </button>
          ))
        ) : (
          <p>{tr('No other pending proposals')}</p>
        )}
      </aside>
      {plan && ['pending', 'applying'].includes(r.status) ? (
        <div class="mc-review-body" key={r.proposalId}>
          <div class="mc-summary">
            <div class="mc-title">
              <h3>{definition(r.tool)?.title}</h3>
              <small>
                {time(r.createdAt)} · {actor(api, r)}
              </small>
            </div>
            <p>
              {projectName(api, r.workspaceId)} · {api.ctx.tilde(plan.workspace)}
            </p>
            {plan.send && (
              <div class="mc-caution">
                <Send size={15} />{tr('Confirmation will')}{plan.send.target.fresh
                  ? tr('start a CLI and send the first message. The message may appear in process arguments.')
                  : tr('send one message to the original session.')}{tr('Check the full text and working directory below.')}</div>
            )}
            {plan.send && (
              <p>{`${tr('Target card')}　`}<code>{plan.send.target.id}</code>
              </p>
            )}
            {(plan.send || plan.fork || plan.added[0]?.cwd) && (
              <p>{tr('Working directory')}{api.ctx.tilde(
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
            <small>{`${tr('Request ID')}　`}{r.requestId}</small>
            {error && <p role="alert">{error}</p>}
          </div>
          <footer>
            <small>
              {plan.send ? tr('Sending cannot be undone') : plan.replace ? tr('Confirmation replaces the file on disk') : tr('Save changes only, without starting a CLI')}
            </small>
            <button disabled={busy} data-mcp-reject onClick={() => decide(false)}>{tr('Reject')}</button>
            <button
              class={plan.send ? 'mc-warn' : 'mc-primary'}
              disabled={busy || !!blocked}
              data-mcp-approve
              onClick={() => decide(true)}
            >
              {busy ? tr('Verifying…') : plan.send ? tr('Confirm and send') : plan.replace ? tr('Confirm replacement') : tr('Confirm and apply')}
            </button>
          </footer>
        </div>
      ) : (
        <div class="mc-welcome" tabIndex={-1} role="status" ref={receipt}>
          {r.status === 'applied' ? <CircleCheck size={26} /> : <AlertTriangle size={24} />}
          <h3>
            {definition(r.tool)?.title} · {resultNames[r.status]}
          </h3>
          <p>
            {outcomeText(r)} {error}
          </p>
          {pending.length > 0 && <button onClick={() => choose(pending[0].proposalId)}>{tr('Review next')}</button>}
        </div>
      )}
    </div>
  );
}
export function Activity({ api }) {
  const { records } = api.service.queue;
  return (
    <div class="mc-log">
      <h3>{tr('Proposal receipts')}</h3>
      <p>{tr('Keeps the last 200 results without proposal text. Unconfirmed proposals expire on restart.')}</p>
      {!records.length && <p>{tr('No proposals yet.')}</p>}
      {records.map((r) => (
        <details key={r.proposalId}>
          <summary>
            <span>{resultNames[r.status]}</span> {definition(r.tool)?.title} · {actor(api, r)} ·{' '}
            {projectName(api, r.workspaceId)} <small>{time(r.createdAt)}</small>
          </summary>
          <p>{outcomeText(r)}</p>
          <code>{r.requestId}</code>
        </details>
      ))}
      <h3>{tr('Calls this run')}</h3>
      <p>{tr('Shows the last 80 calls with method, time, client and result only.')}</p>
      {api.service.calls.map((log) => (
        <div class="mc-line" tabIndex="0">
          <small>{time(log.at)}</small>
          <span>{actor(api, log)}</span>
          <code>{log.method}</code>
          <code>{log.status}</code>
        </div>
      ))}
    </div>
  );
}
