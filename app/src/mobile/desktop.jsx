/** @jsxImportSource preact */
import { tr, localize } from './i18n.js';
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import QRCode from 'qrcode';
import { Smartphone, X, ShieldCheck, Copy, Check, Plus, ChevronLeft, ScanLine, Monitor } from 'lucide-preact';
import { desktopRequest, endpoint, invitation, newId, validHostKey } from './wire.js';
import { link } from './link.js';
import { host, sharedCards } from './host.js';
import { access, emptySettings, readSettings, validHtmlPort, validMediaRoot, validProjectRoot } from './settings.js';
import './desktop.css';

// These legacy device identifiers are validated verbatim by the v1 peer.
const deviceLabel = name => name === 'Android 手机' ? tr('Android phone') :
  name === 'Android 平板' ? tr('Android tablet') : name === '测试设备' ? tr('Test device') : name;

let labels;
localize(() => {
  labels = { online: tr('Online'), connecting: tr('Connecting…'), waiting: tr('Waiting for device'), offline: tr('Relay offline'), unauthorized: tr('Invalid access key') };
});
const nameOf = (state, scope) => state.workspaces.find(w => w.path === scope)?.name || tr('Project closed');

function Setup({ api, cancel, done }) {
  const { config } = api;
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  async function submit(e) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setSaving(true);
    try {
      let relay;
      try { relay = endpoint(data.get('relay').trim(), api.ctx.local); }
      catch { throw Error(tr('Enter the full relay URL, such as wss://relay.example.com/v1')); }
      const hostKey = data.get('hostKey').trim() || (relay === config.relay ? config.hostKey : '');
      if (!validHostKey(hostKey)) throw Error(tr('Enter the 43-character access key generated during relay setup'));
      await api.save({ ...config, name: data.get('name').trim() || tr('My Mac'), relay, hostKey });
      done();
    } catch (e) { setError(String(e.message || e)); }
    finally { setSaving(false); }
  }
  return <form onSubmit={submit}>
    <h3>{tr('Set up a private relay')}</h3>
    <p>{tr('The relay forwards encrypted messages across networks. Deploy it first, then configure it once on this Mac. Scanning the QR code gives your phone the address automatically.')}</p>
    <label>{tr('Computer name')}<input name="name" maxLength="32" defaultValue={config.name} required/></label>
    <label>{tr('Relay URL')}<input name="relay" defaultValue={config.relay} placeholder="wss://relay.example.com/v1" autoComplete="off" spellCheck={false} required/></label>
    <label>{tr('Access key')}<input name="hostKey" type="password" autoComplete="off" placeholder={config.hostKey ? tr('Saved. Leave blank to keep it.') : tr('Generated on deployment and saved in Mac Keychain')} /></label>
    <p>{tr('Use the relay-generated access key. It will be saved in Mac Keychain. Never enter a model API key or server password.')}</p>
    {error && <p role="alert">{error}</p>}
    <footer><button type="button" onClick={cancel}>{tr('Cancel')}</button><button disabled={saving} class="primary">{tr('Save settings')}</button></footer>
  </form>;
}

async function grantsForSave(ctx, value) {
  const port = value.html && value.htmlPort ? Number(value.htmlPort) : undefined;
  if (port !== undefined && (!validHtmlPort(port) || String(port) !== String(value.htmlPort)))
    throw Error(tr('Enter a preview port from 1024 to 65535 or leave it blank.'));
  let mediaRoots;
  if ((value.images || value.videos) && value.mediaRoots?.length) {
    const home = await ctx.invoke('resolve_dir', { input: '~' });
    mediaRoots = [];
    for (const folder of value.mediaRoots) {
      if (!folder.trim()) throw Error(tr('Choose a media folder first.'));
      const path = await ctx.invoke('resolve_dir', { input: folder.trim() });
      if (!validMediaRoot(path) || path === home || home.startsWith(path + '/'))
        throw Error(tr('Choose a specific, non-hidden folder, such as Movies.'));
      if (!mediaRoots.includes(path)) mediaRoots.push(path);
    }
  }
  value = { ...value, htmlPort: port, mediaRoots };
  if (value.projectRoot === undefined) return value;
  const input = value.projectRoot.trim();
  if (!input) throw Error(tr('Choose a folder for adding projects first'));
  const projectRoot = await ctx.invoke('resolve_dir', { input });
  if (!validProjectRoot(projectRoot)) throw Error(tr('Choose a specific project folder. Sharing an entire disk is not allowed.'));
  return { ...value, projectRoot };
}

function Grants({ ctx, value, change }) {
  const [error, setError] = useState('');
  const enabled = value.projectRoot !== undefined;
  const folders = value.mediaRoots || [];
  const editFolder = (i, path) => change({ ...value, mediaRoots: folders.map((v, n) => i === n ? path : v) });
  async function choose(index) {
    try {
      const path = await ctx.invoke('choose_project');
      if (path) {
        if (index === undefined) change({ ...value, projectRoot: path });
        else editFolder(index, path);
      }
      setError('');
    } catch { setError(tr('Can’t open the picker. Type the folder path instead.')); }
  }
  const flag = (key, label, enabled = true) => <label class="check">
    <input type="checkbox" checked={value[key]} disabled={!enabled}
      onChange={e => change({ ...value, ...access({ ...value, [key]: e.currentTarget.checked }) })}/>{label}
  </label>;
  return <div class="grants">
    {flag('reply', tr('Reply in existing sessions'))}
    {flag('approve', tr('Approve individual Claude commands'))}
    {flag('upload', tr('Send images and files to Mac'), value.reply)}
    {flag('download', tr('Download APKs from agent replies'))}
    {value.download && <small>{tr('Only APKs in the shared project, up to 256 MiB each. Transfers start when you tap Download on your phone.')}</small>}
    {flag('manage', tr('Create, archive, view and restore sessions'), value.reply)}
    {flag('erase', tr('Delete cards (confirm on phone)'), value.manage)}
    {value.erase && <small>{tr('Deletion stops related processes and removes the card and draft. CLI history is kept.')}</small>}
    {flag('images', tr('Preview conversation images'))}
    {value.images && <small>{tr('This device can open sent images and pictures linked in final replies within the shared project. Images are fetched on request.')}</small>}
    {flag('videos', tr('Preview conversation videos'))}
    {value.videos && <small>{tr('Stream MP4, M4V, MOV or WebM links in final replies. Playback depends on the device codec.')}</small>}
    {(value.images || value.videos) && <>
      <label class="check"><input type="checkbox" checked={folders.length > 0}
        onChange={e => change({ ...value, mediaRoots: e.currentTarget.checked ? [''] : undefined })}/>
        {tr('Allow media links outside the project')}</label>
      {folders.length > 0 && <>
        <small>{tr('Shared sessions can open linked pictures and videos in these folders and subfolders. The phone cannot browse them.')}</small>
        {folders.map((folder, i) => <div key={i}>
          <div class="project-access">
            <input aria-label={i ? tr('Extra media folder {0}', i + 1) : tr('Extra media folder')}
              placeholder={tr('For example ~/Movies')} value={folder} title={folder}
              spellCheck={false} autoComplete="off" onInput={e => editFolder(i, e.currentTarget.value)}/>
            <button type="button" onClick={() => choose(i)}>{tr('Choose folder')}</button>
            <button type="button" aria-label={tr('Remove folder {0}', i + 1)} title={tr('Remove folder {0}', i + 1)}
              onClick={() => change({ ...value, mediaRoots: folders.filter((_, n) => i !== n) })}><X size={17}/></button>
          </div>
          {folder.length > 24 && <small class="project-location" dir="ltr">{folder}</small>}
        </div>)}
        <button class="link" type="button" onClick={() => change({ ...value, mediaRoots: [...folders, ''] })}>
          <Plus size={15}/>{tr('Add another folder')}</button>
      </>}
    </>}
    {flag('html', tr('Preview HTML from agent replies'))}
    {value.html && <>
      <small>{tr('Read-only pages, styles and images inside the shared project. Content is sent when you open a link on this device.')}</small>
      <label class="project-access">{tr('Local preview port (optional)')}
        <input inputMode="numeric" maxLength="5" value={value.htmlPort ?? ''} placeholder={tr('Off')}
          onInput={e => change({ ...value, htmlPort: e.currentTarget.value.trim() })}/>
      </label>
      <small>{tr('Only enter a dedicated static site port you trust. This device can read HTML links from replies on that localhost port.')}</small>
    </>}
    <label class="check"><input type="checkbox" checked={enabled}
      onChange={e => change({ ...value, projectRoot: e.currentTarget.checked ? '' : undefined })}/>{tr('Allow adding projects')}</label>
    {enabled && <>
      <div class="project-access">
        <input aria-label={tr('Folder for new projects')} placeholder={tr('For example ~/Projects')} value={value.projectRoot} title={value.projectRoot}
          spellCheck={false} autoComplete="off" onInput={e => change({ ...value, projectRoot: e.currentTarget.value })}/>
        <button type="button" onClick={() => choose()}>{tr('Choose folder')}</button>
      </div>
      {value.projectRoot.length > 24 && <small class="project-location" dir="ltr">{value.projectRoot}</small>}
      <small>{tr('This device can browse the folder and its regular subfolders to add or switch projects. These permissions also apply to existing and new sessions in those projects.')}</small>
    </>}
    {error && <p role="alert">{error}</p>}
    {flag('interrupt', tr('Stop replies and send immediately'), value.reply)}
    {value.reply && <small>{tr('Allow live input and interruptions on this device. Queuing only needs reply access.')}</small>}
  </div>;
}

function DeviceSettings({ api, device, cancel, done }) {
  const [permissions, set] = useState(() => ({ ...access(device), projectRoot: device.projectRoot, mediaRoots: device.mediaRoots }));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      const updated = { ...device, ...await grantsForSave(api.ctx, permissions) };
      const devices = api.config.devices.map(d => d.room === device.room ? updated : d);
      await api.save({ ...api.config, devices });
      api.hub.update(updated);
      done(tr('Permissions updated for {0}. No need to pair again.', deviceLabel(device.name)));
    } catch (e) { setError(String(e.message || e)); }
    finally { setSaving(false); }
  }
  return <div>
    <h3>{deviceLabel(device.name)} · {nameOf(api.ctx.state, device.scope)}</h3>
    <p>{tr('Only the paired project is shared by default. Turning off replies also disables file uploads and session management.')}</p>
    <Grants ctx={api.ctx} value={permissions} change={set}/>
    {error && <p role="alert">{error}</p>}
    <footer><button disabled={saving} onClick={cancel}>{tr('Cancel')}</button>
      <button class="primary" onClick={save} disabled={saving}>{tr('Save permissions')}</button></footer>
  </div>;
}

function Pair({ api, cancel, done }) {
  const { ctx, config } = api;
  const [scope, setScope] = useState(ctx.state.ws || ctx.state.workspaces[0]?.path);
  const [permissions, setPermissions] = useState(() => access({ reply: true }));
  const [session, setSession] = useState(null);
  const [code, setCode] = useState('');
  const [request, setRequest] = useState(null);
  const [status, setStatus] = useState('connecting');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState(0);
  const [seconds, setSeconds] = useState(120);
  useEffect(() => {
    let live = true, current;
    setError(''); setCopied(false); setCode(''); setRequest(null); setSeconds(120);
    const invite = invitation(config.relay, ctx.local);
    const socket = link({ ...invite.offer, hostKey: config.hostKey, local: ctx.local,
      onState: state => {
        if (!live) return;
        setStatus(state);
        if (state !== 'online') { current = null; setRequest(null); }
        if (state === 'waiting') setError('');
      },
      onMessage: packet => {
        if (!live || current) return;
        current = desktopRequest(invite, packet);
        setRequest(current);
      },
      onError: err => { if (live) setError(err.message); },
    });
    const value = { socket, invite, isCurrent: req => live && current === req && socket.status === 'online' };
    setSession(value);
    QRCode.toDataURL(invite.text, { margin: 4, width: 540, errorCorrectionLevel: 'M' })
      .then(data => { if (live) setCode(data); }).catch(() => setError(tr('Couldn’t generate a QR code. Try again.')));
    const id = setInterval(() => {
      const left = Math.max(0, Math.ceil((invite.offer.until - Date.now()) / 1000));
      setSeconds(left);
      if (!left) { socket.stop(); clearInterval(id); }
    }, 500);
    return () => { live = false; clearInterval(id); socket.stop(); };
  }, [version]);

  async function decide(accept) {
    if (saving || !request || !session?.isCurrent(request)) return;
    setSaving(true);
    try {
      if (!accept) {
        session.socket.post(request.answer(null));
        return cancel();
      }
      if (!ctx.state.workspaces.some(w => w.path === scope)) throw Error(tr('Project removed. Choose another.'));
      const device = { room: newId(), secret: newId(), name: request.name, scope,
        ...await grantsForSave(ctx, permissions), at: Date.now() };
      await api.save({ ...config, devices: [...config.devices, device] });
      try {
        if (!session.isCurrent(request) || session.invite.offer.until <= Date.now()) throw Error(tr('Device offline. Scan again.'));
        api.hub.add(device);
        session.socket.post(request.answer(device));
      } catch (sendError) {
        api.hub.remove(device);
        await api.save({ ...config, devices: config.devices.filter(d => d.room !== device.room) });
        throw sendError;
      }
      done(tr('Allowed {0} to access {1}', deviceLabel(device.name), nameOf(ctx.state, scope)));
    } catch (err) { setError(String(err.message || err)); }
    finally { setSaving(false); }
  }
  async function copy() {
    try {
      await ctx.invoke('clipboard_write', { text: session.invite.text });
      setCopied(true);
    } catch { setError(tr('Copy failed. Scan the QR code instead.')); }
  }
  const ok = status === 'waiting' || status === 'online';
  return <div>
    <button class="link" onClick={cancel} disabled={saving}><ChevronLeft size={16}/>{tr('Back to devices')}</button>
    <div class="pair-body">
      <div class="qr-pane">
        {request ? <div class="pair-code"><ShieldCheck size={36}/><strong>{request.code}</strong><span>{tr('{0} wants to connect', deviceLabel(request.name))}</span></div>
        : ok && code ? <img class="qr" alt={tr('Pairing QR code, valid for two minutes')} src={code}/>
        : <div class="pair-code"><ScanLine size={32}/>{!seconds ? tr('Pairing code expired') : labels[status] || tr('Preparing')}</div>}
        <small>{seconds ? tr('Expires in {0}s', seconds) : tr('This code has expired')}</small>
        {ok && !request && <button class="link" onClick={copy}>{copied ? <Check size={14}/> : <Copy size={14}/>}{copied ? tr('Pairing code copied') : tr('Copy pairing code')}</button>}
        {(!seconds || status === 'unauthorized' || status === 'offline') &&
          <button onClick={() => setVersion(v => v + 1)}>{tr('Regenerate')}</button>}
      </div>
      <div class="scope">
        <h3>{request ? tr('Verify all six digits') : tr('Scan with your phone or tablet')}</h3>
        <p>{request ? tr('Allow pairing only if the numbers match on both devices.') : tr('Open Vimber Pocket and tap “Scan pairing code”. Keep the QR code private.')}</p>
        <label>{tr('Shared project')}<select value={scope} onChange={e => setScope(e.currentTarget.value)}>{ctx.state.workspaces.map(ws => <option value={ws.path}>{ws.name}</option>)}</select></label>
        <small>{ctx.tilde(scope || '')}</small>
        <Grants ctx={ctx} value={permissions} change={setPermissions}/>
        <small>{`${tr('Share existing and new regular sessions in the project root. Current total')} `}{sharedCards(ctx, { scope }).length}{` ${tr('. Revoke access at any time.')}`}</small>
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    <footer>{request ? <><button disabled={saving} onClick={() => decide(false)}>{tr('Reject')}</button><button class="primary" disabled={saving || !seconds} onClick={() => decide(true)}>{tr('Numbers match, allow pairing')}</button></> :
      <p>{tr('After pairing, keep your Mac awake with Vimber open.')}</p>}</footer>
  </div>;
}

function Panel({ api, dialog }) {
  const [page, setPage] = useState('list');
  const [removing, setRemoving] = useState(null);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState('');
  const { config, hub, ctx } = api;
  const back = () => { setPage('list'); setMessage(''); setFailed(''); setRemoving(null); };
  async function revoke(device) {
    try {
      await api.save({ ...config, devices: config.devices.filter(d => d.room !== device.room) });
      hub.remove(device);
      setRemoving(null);
      setMessage(tr('Access revoked. Scan a new code to connect again.'));
    } catch (err) { setFailed(String(err)); }
  }
  const needsWorkspace = !ctx.state.workspaces.length;
  return <div class="panel-content">
    <header><Smartphone size={19}/>{tr('Mobile devices')}<button aria-label={tr('Close')} onClick={() => dialog.close()}><X size={18}/></button></header>
    {api.failure ? <div><p role="alert">{api.failure}</p><button onClick={api.load}>{tr('Retry')}</button></div>
    : page === 'setup' ? <Setup api={api} cancel={back} done={() => { back(); setMessage(tr('Relay settings saved')); }}/>
    : page === 'pair' ? <Pair api={api} cancel={back} done={msg => { back(); setMessage(msg); }}/>
    : page?.room ? <DeviceSettings api={api} device={page} cancel={back} done={msg => { back(); setMessage(msg); }}/>
    : <div>
      <div class="connection"><Monitor size={27}/><div><h3>{config.name}</h3>
        <p>{config.relay ? new URL(config.relay).host : tr('Set up a relay to connect for the first time')}</p></div>
        {!config.devices.length && <button class="link" onClick={() => setPage('setup')}>{config.relay ? tr('Edit settings') : tr('Set up relay')}</button>}
      </div>
      {config.devices.length ? <div class="paired">{config.devices.map(d => {
        const state = hub.connections.get(d.room)?.conn.status;
        return <div class="device" key={d.room}><Smartphone size={20}/>
          <div><b>{deviceLabel(d.name)}</b> <span class={state}>{labels[state] || tr('Not connected')}</span>
            <p>{nameOf(ctx.state, d.scope)} · {d.reply ? tr('Can reply') : tr('Read only')}{d.interrupt ? ` ${tr('· Interrupt')}` : ''}{d.approve ? ` ${tr('· Approve')}` : ''}{d.upload ? ` ${tr('· Upload')}` : ''}{d.download ? ` ${tr('· APK download')}` : ''}{d.images ? ` ${tr('· Images')}` : ''}{d.videos ? ' · ' + tr('Videos') : ''}{d.html ? ' · HTML' : ''}{d.htmlPort ? ' · localhost:' + d.htmlPort : ''}{d.manage ? ` ${tr('· Manage')}` : ''}{d.erase ? ` ${tr('· Delete')}` : ''}</p>
            {d.mediaRoots?.map(folder => <p key={folder}>{tr('Extra media folder')} · {ctx.tilde(folder)}</p>)}
            {d.projectRoot && <p>{`${tr('Can add projects ·')} `}{ctx.tilde(d.projectRoot)}</p>}
          </div>
          {removing === d.room ? <><button onClick={() => setRemoving(null)}>{tr('Cancel')}</button><button class="danger" onClick={() => revoke(d)}>{tr('Confirm revocation')}</button></> :
            <><button onClick={() => setPage(d)}>{tr('Permissions')}</button><button onClick={() => setRemoving(d.room)}>{tr('Revoke access')}</button></>}
        </div>;
      })}</div> : <div class="explainer"><h3>{tr('Continue on your phone or tablet')}</h3>
        <p>{tr('Scan to see project sessions, track progress and reply. Agents keep running on this Mac.')}</p></div>}
      {config.devices.length >= 12 && <p>{tr('12 devices already paired. Revoke access for one to add another.')}</p>}
      <p class="safety"><ShieldCheck size={17}/>{tr('Conversations are end-to-end encrypted. Model keys stay on your Mac.')}</p>
      {message && <p role="status">{message}</p>}
      {(failed || hub.warning) && <p role="alert">{failed || hub.warning}</p>}
      {needsWorkspace && <p>{tr('Add a project with :add before pairing.')}</p>}
      <footer><button onClick={() => dialog.close()}>{tr('Done')}</button><button class="primary" disabled={needsWorkspace || config.devices.length >= 12} onClick={() => setPage(config.relay ? 'pair' : 'setup')}><Plus size={16}/>{config.relay ? tr('Pair new device') : tr('Get started')}</button></footer>
    </div>}
  </div>;
}

export function attachMobile(ctx) {
  const dialog = document.getElementById('mobile-panel');
  const button = document.getElementById('mobile-button');
  function changed() {
    const count = [...(api.hub?.connections.values() || [])].filter(s => s.conn.status === 'online').length;
    button.textContent = count ? tr('Mobile · {0}', count) : tr('Mobile');
    button.classList.toggle('connected', !!count);
    if (dialog.open) render(<Panel api={api} dialog={dialog}/>, dialog);
  }
  const api = {
    ctx, config: emptySettings(), failure: '', hub: null, writing: false,
    async save(config) {
      if (api.writing) throw Error(tr('Saving settings. Try again shortly.'));
      api.writing = true;
      try {
        const value = JSON.stringify(config);
        readSettings(value, ctx.local);
        await ctx.invoke('pocket_save', { value });
        Object.assign(api.config, config);
        changed();
      } finally { api.writing = false; }
    },
    async load() {
      try {
        const raw = await ctx.invoke('pocket_load');
        const config = readSettings(raw, ctx.local);
        api.config = config;
        api.failure = '';
        api.hub = host(ctx, config, changed);
      } catch (e) { api.failure = String(e.message || e); }
      changed();
    },
  };
  dialog.addEventListener('close', () => { render(null, dialog); button.blur(); });
  const ready = api.load();
  setInterval(() => api.hub?.stream(), 320);
  const open = async () => { await ready; if (!dialog.open) { dialog.showModal(); changed(); } };
  localize(changed);
  button.onclick = open;
  return { open, tick: () => api.hub?.tick(), ready };
}
