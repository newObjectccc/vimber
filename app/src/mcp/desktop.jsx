/** @jsxImportSource preact */
import { tr, localize } from '../i18n.js';
import { Channel } from '@tauri-apps/api/core';
import { render } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Cable, X, KeyRound, ListChecks, Wrench, History as HistoryIcon } from 'lucide-preact';
import { createService } from './service.js';
import { back, focusPage, panelKey } from './keyboard.js';
import { Clients } from './clients.jsx';
import { Review, Activity } from './review.jsx';
import { roleNames } from './config.js';
import { actionNames } from './catalog.js';
import './desktop.css';

function Inventory({ api, profile }) {
  const [filter, setFilter] = useState(profile?.id || 'reader');
  const selected = api.service.settings.profiles.find((p) => p.id === filter) || { role: filter, history: false };
  const tools = api.service.tools(selected);
  return (
    <div class="mc-inventory">
      <div class="mc-title">
        <h3>{`${tr('Available tools')} `}<small>{tools.length}</small>
        </h3>
        <select value={filter} aria-label={tr('View role or client')} onChange={(e) => setFilter(e.currentTarget.value)}>
          {Object.entries(roleNames).map(([key, title]) => (
            <option value={key} key={key}>
              {title}
            </option>
          ))}
          {api.service.settings.profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {roleNames[p.role]}
            </option>
          ))}
        </select>
      </div>
      <p>{`${tr('Call')} `}<code>get_capabilities</code>{` ${tr('first to check permissions. Expand to see the description, parameters and result format the AI receives.')}`}</p>
      {tools.map((tool) => (
        <details key={tool.name}>
          <summary>
            <span>
              {tool.name === 'workstation_propose' ? tr('Suggestions only') : actionNames.includes(tool.name) ? tr('Confirmation required') : tool.annotations.readOnlyHint ? tr('Read only') : tr('Can withdraw proposals')}
            </span>{' '}
            {tool.title} <code>{tool.name}</code>
          </summary>
          <p>{tool.description}</p>
          <details>
            <summary>{tr('Input parameters')}</summary>
            <pre tabIndex="0">{JSON.stringify(tool.inputSchema, null, 2)}</pre>
          </details>
          <details>
            <summary>{tr('Results and errors')}</summary>
            <pre tabIndex="0">{JSON.stringify(tool.outputSchema, null, 2)}</pre>
          </details>
        </details>
      ))}
    </div>
  );
}
function KeyGuide({ page, state, confirm, count }) {
  const move = ['j k', tr('Move')];
  const clients = [];
  if (state.profiles.length) clients.push(move);
  if (!state.paused) clients.push(['n', tr('New grant')]);
  if (state.profiles.length) clients.push(['c', tr('Connect CLI')], ['t', tr('Tools')], ['d', tr('Revoke')]);
  if (state.paused || state.profiles.length) clients.push(['p', state.paused ? tr('Resume all') : tr('Pause all')]);
  const items = {
    clients,
    new: [['Tab ⇧Tab', tr('Fields')], move, ['Space', tr('Select')], ['Ctrl ↵', tr('Create grant')]],
    connect: [move, ['Space', tr('Toggle')], ['PgUp/Dn', tr('Scroll')], ['Ctrl ↵', tr('Apply')]],
    manual: [move, ['↵', tr('Select format')], ['c', tr('Copy')]],
    review: count ? [move, ['PgUp/Dn', tr('Scroll')], ['y / x', tr('Focus approve / reject')], ['↵', tr('Confirm')]] : [],
    tools: [move, ['f', tr('Choose role')], ['↵', tr('Expand')], ['PgUp/Dn', tr('Scroll')]],
    activity: [move, ['↵', tr('Expand')], ['PgUp/Dn', tr('Scroll')]],
  };
  const keys = confirm ? [['Tab ⇧Tab', tr('Controls')], ['↵', tr('Select')], ['Esc', tr('Cancel')]] : items[page];
  if (!confirm) {
    if (page !== 'new') keys.push(['Tab', tr('Controls')]);
    keys.push(['Esc', ['connect','new','manual'].includes(page) ? tr('Back') : tr('Close')]);
  }
  return <div class="mc-guide">{keys.map(([key,label]) =>
    <span key={key}><kbd>{key}</kbd>{label}</span>)}</div>;
}

function Panel({ api, dialog }) {
  const { service } = api;
  const count = service?.queue.pending.length || 0;
  const [tab, setTab] = useState(count ? 'review' : 'clients');
  const [setup, setSetup] = useState(null);
  const [confirm, setConfirm] = useState('');
  const [profile, setProfile] = useState(null);
  const state = service?.settings;
  const page = !setup ? tab : setup === 'new' ? 'new' : setup.manual ? 'manual' : 'connect';
  const origin = useRef(null);
  useLayoutEffect(() => {
    focusPage(dialog, page === 'clients' && origin.current);
    if (setup?.id || profile?.id) origin.current = setup?.id || profile?.id;
  }, [page, service]);
  const busy = !!service?.queue.records.some((r) => r.status === 'applying');
  const tabs = [
    ['clients', tr('Clients'), KeyRound],
    ['review', tr('Awaiting review'), ListChecks],
    ['tools', tr('Tools'), Wrench],
    ['activity', tr('Log'), HistoryIcon],
  ];
  const choose = (id, p = null) => {
    setConfirm('');
    setTab(id);
    setProfile(p);
  };
  return (
    <div class="mc-shell" aria-busy={busy}>
      <header>
        <Cable size={19} />
        <strong>{tr('Canvas MCP')}</strong>
        <span class={'mc-status' + (state?.listening ? ' on' : '')}>
          {api.failure
            ? tr('Connection error')
            : !state
              ? tr('Connecting')
              : state.paused
                ? tr('Paused')
                : state.listening
                  ? tr('Enabled locally')
                  : tr('Disabled')}
        </span>
        <button onClick={() => { if (!dialog.querySelector('[aria-busy=true]')) dialog.close(); }} disabled={busy} aria-label={tr('Close MCP settings')} title={tr('Close · Esc')}>
          <X size={17} />
        </button>
      </header>
      {api.failure ? (
        <div class="mc-welcome">
          <h3>{tr('Can’t connect to the local service')}</h3>
          <p role="alert">{api.failure}</p>
          <button data-mcp-retry onClick={() => api.load()}>{tr('Retry')}</button>
        </div>
      ) : !service ? (
        <p>{tr('Loading settings…')}</p>
      ) : (
        <>
          {!setup && <nav>
            {tabs.map(([id, label, Icon], index) => (
              <button
                key={id}
                data-mcp-tab={id}
                aria-pressed={tab === id}
                aria-keyshortcuts={String(index + 1)}
                disabled={busy}
                onClick={() => choose(id)}
              >
                <Icon size={15} />
                {label}<kbd>{index + 1}</kbd>
                {id === 'review' && count > 0 && <b>{count}</b>}
              </button>
            ))}
          </nav>}
          <main data-page={page} class={tab === 'review' ? 'mc-main review' : 'mc-main'} key={page}>
            {tab === 'clients' ? (
              <Clients api={api} setup={setup} setSetup={s => { setConfirm(''); setSetup(s); }}
                confirm={confirm} setConfirm={setConfirm} showTools={(p) => choose('tools', p)} />
            ) : tab === 'review' ? (
              <Review api={api} />
            ) : tab === 'activity' ? (
              <Activity api={api} />
            ) : (
              <Inventory profile={profile} api={api} />
            )}
          </main>
          <KeyGuide page={page} state={state} count={count} confirm={confirm} />
        </>
      )}
    </div>
  );
}
export async function attachMcp(ctx) {
  const button = document.getElementById('mcp-button');
  const dialog = document.getElementById('mcp-panel');
  const api = { ctx, service: null, failure: '', load };
  function update() {
    const { service } = api;
    service?.queue.expire();
    const count = service?.queue.pending.length || 0;
    button.textContent = count ? 'MCP · ' + count : 'MCP';
    button.classList.toggle('pending', !!count);
    button.classList.toggle('serving', !!service?.settings.listening);
    button.title = count ? `${tr('Awaiting review')} ` + count + ` ${tr('MCP proposals · :mcp')}` : tr('Local MCP clients and proposals · :mcp');
    if (ctx.shortcut?.()) button.title += ' · ' + ctx.shortcut();
    if (dialog.open) render(<Panel api={api} dialog={dialog} />, dialog);
  }
  const requests = new Channel(async (message) => {
    let reply;
    try {
      reply = await api.service.dispatch(message);
    } catch {
      reply = {
        error: { code: -32603, message: 'DESKTOP_BUSY · Wait for Vimber to finish opening, then retry.' },
      };
    }
    await ctx.invoke('mcp_reply', { id: message.id, reply }).catch(() => {});
  });
  async function load() {
    api.failure = '';
    try {
      const records = await ctx.invoke('mcp_receipts', { records: null });
      const settings = await ctx.invoke('mcp_open', { requests });
      api.service = createService(ctx, settings, records, update);
    } catch (e) {
      api.failure = String(e?.message || e);
    }
    update();
  }
  function open() {
    if (!ctx.canOpen()) return;
    if (!dialog.open) {
      dialog.showModal();
      update();
    }
  }
  // A focused control can disappear during asynchronous refresh or expiry.
  // Keep navigation inside the open dialog even when WebKit falls back to body.
  document.addEventListener('keydown', e => {
    if (!dialog.open) return;
    if (!dialog.contains(document.activeElement)) focusPage(dialog);
    panelKey(dialog, e);
  });
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (!ctx.rt.mcpBusy && !api.service?.queue.writing) back(dialog);
  });
  dialog.addEventListener('close', () => {
    render(null, dialog);
    button.blur();
  });
  await load();
  localize(update);
  return { open, tick: update, api };
}
