/** @jsxImportSource preact */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Check, ChevronLeft, Plug, RefreshCw } from 'lucide-preact';
import { tr } from '../i18n.js';
import { roleNames } from './config.js';
import { focusControl } from './keyboard.js';

const labels = new Map([
  ['claude', 'Claude Code'], ['codex', 'Codex'], ['droid', 'Droid'], ['pi', 'Pi'], ['grok', 'Grok'],
  ['kimi', 'Kimi Code'], ['zcode', 'ZCode'], ['dsh', 'DeepSeek Harness'], ['mimo', 'MiMo Code'],
  ['devin', 'Devin'], ['opencode', 'OpenCode'], ['copilot', 'GitHub Copilot'], ['cursor-agent', 'Cursor Agent'],
  ['crush', 'Crush'], ['gemini', 'Gemini CLI'], ['qwen', 'Qwen Code'], ['aider', 'Aider'],
]);
export const cliLabel = id => labels.get(id) || id;

function reason(state, owner) {
  switch (state) {
    case 'active': return tr('Configured');
    case 'ready': return tr('Available');
    case 'manual': return tr('Manual entry preserved');
    case 'occupied': return tr('In use by {0}', owner);
    case 'missing': return tr('Entry missing');
    case 'moved': return tr('App moved');
    case 'conflict': return tr('Existing or edited vim_canvas entry preserved');
    case 'invalid': return tr('Check file format, size and duplicate keys');
    case 'unsafe': return tr('Check path, ownership and write permissions');
    case 'project': return tr('Personal config is inside a Git repository');
    case 'unavailable': return tr('Check the installation and resume MCP');
    case 'ambiguous': return tr('Both JSON and JSONC exist. Keep one configuration.');
    case 'policy': return tr('MCP disabled by this CLI');
    case 'unsupported': return tr('No automatic setup for this CLI');
    case 'changed': return tr('File changed. Refresh and retry.');
    case 'retained': return tr('Key disabled. Check the remaining entry.');
    case 'storage': return tr('Check Vimber storage and retry');
    default: return tr('Could not write. Check disk space and permissions.');
  }
}

export function Connect({ api, profile, scope, back, manual }) {
  const { service } = api;
  const [targets, setTargets] = useState([]);
  const [changes, setChanges] = useState({});
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const list = useRef(null);
  const last = useRef(null);
  const count = Object.keys(changes).length;
  const addable = targets.filter(t => t.state === 'ready' && !service.settings.paused);
  const all = addable.length > 0 && addable.every(t => changes[t.id]);

  async function load(apply = false, refresh = false) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (refresh) await api.ctx.invoke('refresh_agents', { reload: true });
      const change = { type: 'connect', id: profile.id, changes: apply ? changes : {} };
      const { targets, errors } = apply ? await service.change(change) :
        (await api.ctx.invoke('mcp_control', { change })).result;
      setTargets(targets);
      setChanges({});
      const failures = Object.entries(errors);
      if (failures.length) setError(failures.map(([id, code]) =>
        cliLabel(id) + ' · ' + reason(code, service.settings.profiles.find(p => p.id === targets.find(t => t.id === id)?.owner)?.name || tr('Clients'))).join(' / '));
      if (apply && failures.length < count) {
        setNotice(Object.entries(changes).some(([id, on]) => on && !errors[id])
          ? tr('Open a new CLI session or reconnect. Review any trust prompt in the CLI.')
          : tr('Disconnected. Other clients keep their access.'));
      }
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { load(); }, []);
  useLayoutEffect(() => {
    if (busy) return;
    const inputs = [...list.current.querySelectorAll('[data-mcp-host]:enabled')];
    focusControl(inputs.find(el => el.dataset.mcpHost === last.current) || inputs[0] ||
      list.current.closest('main').querySelector('[data-mcp-key=r]'));
  }, [busy]);

  function toggle(id, on, original) {
    const next = { ...changes };
    if (original === on) delete next[id];
    else next[id] = on;
    setChanges(next);
  }
  function selectAll() {
    const next = { ...changes };
    for (const { id } of addable) {
      if (all) delete next[id];
      else next[id] = true;
    }
    setChanges(next);
  }

  return (
    <div class="mc-connect" aria-busy={busy}>
      <div class="mc-title">
        <button class="mc-back" data-mcp-back onClick={back} disabled={busy}>
          <ChevronLeft size={15}/>{tr('Clients')}
        </button>
        {manual && <button data-mcp-key="m" onClick={manual} disabled={busy || !!count}>
          {tr('Manual setup')}<kbd>m</kbd>
        </button>}
      </div>
      <h3><Plug size={18}/>{tr('Connect local CLIs')}<small>{profile.name}</small></h3>
      <p class="mc-scope" tabIndex={0}>{roleNames[profile.role]} · {scope}
        {profile.history && ' ' + tr('· Can read conversation text')}
      </p>
      <p>{tr('Each selected CLI gets a separate key in its personal config. All its sessions can use this grant. Uncheck and apply to disconnect.')}</p>
      <div class="mc-title mc-host-heading">
        <strong>{tr('Detected on this computer')}</strong>
        <button data-mcp-key="a" onClick={selectAll} disabled={busy || !addable.length}>
          {all ? tr('Clear selection') : tr('Select available')}<kbd>a</kbd>
        </button>
        <button data-mcp-key="r" disabled={busy || !!count} onClick={() => load(false, true)}>
          <RefreshCw size={13}/>{tr('Refresh')}<kbd>r</kbd>
        </button>
      </div>
      <div class="mc-hosts" ref={list} tabIndex={0} aria-label={tr('Detected on this computer')}>
        {!targets.length && <p>{busy ? tr('Looking for local CLIs…') : tr('No CLI detected. Install one, then refresh.')}</p>}
        {targets.map(({ id, state, path, owner, managed, installed }) => {
          const ownerName = service.settings.profiles.find(p => p.id === owner)?.name;
          const repair = installed && ['missing','moved'].includes(state);
          const active = state === 'active';
          const called = active && service.calls.some(c => c.profile === profile.id && c.connection === profile.connections?.[id] && c.agent === id && c.status === 'OK');
          const enabled = managed || (state === 'ready' && !service.settings.paused);
          const pending = Object.hasOwn(changes,id) ? changes[id] : undefined;
          const status = pending === true ? tr('Will configure') : pending === false ? tr('Will disconnect') :
            !installed ? tr('CLI no longer installed') : called ? tr('Called this run') : reason(state, ownerName);
          return (
            <div key={id} class={'mc-host' + (enabled ? '' : ' unavailable')}>
              <label>
                <input type="checkbox" data-mcp-host={id} disabled={busy || !enabled}
                  checked={pending ?? managed} onFocus={() => { last.current = id; }}
                  onChange={e => toggle(id, e.currentTarget.checked, managed)}/>
                <span><strong>{cliLabel(id)}</strong>{path && <code>{path}</code>}</span>
                <small class={pending != null ? 'planned' : active ? 'configured' : ''}>
                  {active && pending == null && <Check size={13}/>}{status}
                </small>
              </label>
              {repair && <button disabled={busy || service.settings.paused || pending === false}
                onClick={() => toggle(id, true, pending === true)}>
                {pending === true ? tr('Cancel') : tr('Repair')}
              </button>}
            </div>
          );
        })}
      </div>
      {error && <div role="alert" tabIndex={0}>{error}</div>}
      <footer>
        <small role="status">{busy ? tr('Checking settings…') : count ? tr('Pending changes · {0}', count) :
          notice || (service.settings.paused ? tr('Paused. Have the client reconnect after resuming.') :
            tr('Keep Vimber open. Existing sessions may need to reconnect.'))}</small>
        {count ? <>
          <button disabled={busy} onClick={() => setChanges({})}>{tr('Reset selection')}</button>
          <button class="mc-primary" disabled={busy} data-mcp-submit onClick={() => load(true)}>{tr('Apply changes')}</button>
        </> : <button class="mc-primary" disabled={busy} onClick={back}>{tr('Done')}</button>}
      </footer>
    </div>
  );
}
