/** @jsxImportSource preact */
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import QRCode from 'qrcode';
import { Smartphone, X, ShieldCheck, Copy, Check, Plus, ChevronLeft, ScanLine, Monitor } from 'lucide-preact';
import { desktopRequest, endpoint, invitation, newId, validHostKey } from './wire.js';
import { link } from './link.js';
import { host, sharedCards } from './host.js';
import { access, emptySettings, readSettings, validProjectRoot } from './settings.js';
import './desktop.css';

const labels = { online: '在线', connecting: '连接中', waiting: '等待设备上线', offline: '中继离线', unauthorized: '接入密钥无效' };
const nameOf = (state, scope) => state.workspaces.find(w => w.path === scope)?.name || '项目未打开';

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
      catch { throw Error('请填写完整的中继地址，如 wss://relay.example.com/v1'); }
      const hostKey = data.get('hostKey').trim() || (relay === config.relay ? config.hostKey : '');
      if (!validHostKey(hostKey)) throw Error('请输入部署中继时生成的 43 位接入密钥');
      await api.save({ ...config, name: data.get('name').trim() || '我的 Mac', relay, hostKey });
      done();
    } catch (e) { setError(String(e.message || e)); }
    finally { setSaving(false); }
  }
  return <form onSubmit={submit}>
    <h3>设置专用中继</h3>
    <p>中继负责在不同网络间转发加密消息。请先准备好中继服务，再在这台 Mac 上设置一次。手机扫码时会自动取得连接地址。</p>
    <label>电脑名称<input name="name" maxLength="32" defaultValue={config.name} required/></label>
    <label>中继地址<input name="relay" defaultValue={config.relay} placeholder="wss://relay.example.com/v1" autoComplete="off" spellCheck={false} required/></label>
    <label>接入密钥<input name="hostKey" type="password" autoComplete="off" placeholder={config.hostKey ? '已保存，留空继续使用' : '部署时生成，保存在 Mac 钥匙串'} /></label>
    <p>接入密钥由中继服务生成，保存到 Mac 钥匙串。请勿填写模型 API Key 或服务器密码。</p>
    {error && <p role="alert">{error}</p>}
    <footer><button type="button" onClick={cancel}>取消</button><button disabled={saving} class="primary">保存设置</button></footer>
  </form>;
}

async function grantsForSave(ctx, value) {
  if (value.projectRoot === undefined) return value;
  const input = value.projectRoot.trim();
  if (!input) throw Error('请先选择允许添加项目的文件夹');
  const projectRoot = await ctx.invoke('resolve_dir', { input });
  if (!validProjectRoot(projectRoot)) throw Error('请选择具体的项目文件夹，不能共享整个磁盘');
  return { ...value, projectRoot };
}

function Grants({ ctx, value, change }) {
  const [error, setError] = useState('');
  const enabled = value.projectRoot !== undefined;
  async function choose() {
    try {
      const path = await ctx.invoke('choose_project');
      if (path) change({ ...value, projectRoot: path });
      setError('');
    } catch { setError('无法打开选择器，请直接输入文件夹路径。'); }
  }
  const flag = (key, label, enabled = true) => <label class="check">
    <input type="checkbox" checked={value[key]} disabled={!enabled}
      onChange={e => change({ ...value, ...access({ ...value, [key]: e.currentTarget.checked }) })}/>{label}
  </label>;
  return <div class="grants">
    {flag('reply', '允许在原会话回复')}
    {flag('approve', '允许单次审批 Claude 命令')}
    {flag('upload', '发送图片和文件到 Mac', value.reply)}
    {flag('download', '下载 Agent 回复中的 APK')}
    {value.download && <small>仅限共享项目内的 APK，每个最多 256 MiB。手机点下载后才开始传输。</small>}
    {flag('manage', '新建、收起、查看和恢复已收起的会话', value.reply)}
    {flag('erase', '删除卡片（需在手机确认）', value.manage)}
    {value.erase && <small>删除会停止相关进程并清除卡片和草稿，保留 CLI 历史。</small>}
    <label class="check"><input type="checkbox" checked={enabled}
      onChange={e => change({ ...value, projectRoot: e.currentTarget.checked ? '' : undefined })}/>
      允许添加项目</label>
    {enabled && <>
      <div class="project-access">
        <input aria-label="允许添加项目的文件夹" placeholder="如 ~/Projects" value={value.projectRoot} title={value.projectRoot}
          spellCheck={false} autoComplete="off" onInput={e => change({ ...value, projectRoot: e.currentTarget.value })}/>
        <button type="button" onClick={choose}>选择文件夹</button>
      </div>
      {value.projectRoot.length > 24 && <small class="project-location" dir="ltr">{value.projectRoot}</small>}
      <small>此设备可浏览该目录和普通子文件夹，添加或切换其中的项目。以上权限也适用于这些项目的已有和新增会话。</small>
      {error && <p role="alert">{error}</p>}
    </>}
  </div>;
}

function DeviceSettings({ api, device, cancel, done }) {
  const [permissions, set] = useState(() => ({ ...access(device), projectRoot: device.projectRoot }));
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
      done('已更新 ' + device.name + ' 的权限，无需重新配对。');
    } catch (e) { setError(String(e.message || e)); }
    finally { setSaving(false); }
  }
  return <div>
    <h3>{device.name} · {nameOf(api.ctx.state, device.scope)}</h3>
    <p>默认只共享配对项目。关闭回复权限也将关闭文件发送和会话管理。</p>
    <Grants ctx={api.ctx} value={permissions} change={set}/>
    {error && <p role="alert">{error}</p>}
    <footer><button disabled={saving} onClick={cancel}>取消</button>
      <button class="primary" onClick={save} disabled={saving}>保存权限</button></footer>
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
      .then(data => { if (live) setCode(data); }).catch(() => setError('无法生成二维码，请重试'));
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
      if (!ctx.state.workspaces.some(w => w.path === scope)) throw Error('项目已移除，请重新选择');
      const device = { room: newId(), secret: newId(), name: request.name, scope,
        ...await grantsForSave(ctx, permissions), at: Date.now() };
      await api.save({ ...config, devices: [...config.devices, device] });
      try {
        if (!session.isCurrent(request) || session.invite.offer.until <= Date.now()) throw Error('设备已离线，请重新扫码');
        api.hub.add(device);
        session.socket.post(request.answer(device));
      } catch (sendError) {
        api.hub.remove(device);
        await api.save({ ...config, devices: config.devices.filter(d => d.room !== device.room) });
        throw sendError;
      }
      done('已允许 ' + device.name + ' 访问 ' + nameOf(ctx.state, scope));
    } catch (err) { setError(String(err.message || err)); }
    finally { setSaving(false); }
  }
  async function copy() {
    try {
      await ctx.invoke('clipboard_write', { text: session.invite.text });
      setCopied(true);
    } catch { setError('复制失败，请直接扫码'); }
  }
  const ok = status === 'waiting' || status === 'online';
  return <div>
    <button class="link" onClick={cancel} disabled={saving}><ChevronLeft size={16}/>返回设备</button>
    <div class="pair-body">
      <div class="qr-pane">
        {request ? <div class="pair-code"><ShieldCheck size={36}/><strong>{request.code}</strong><span>{request.name} 请求连接</span></div>
        : ok && code ? <img class="qr" alt="两分钟有效的配对二维码" src={code}/>
        : <div class="pair-code"><ScanLine size={32}/>{!seconds ? '配对码已过期' : labels[status] || '正在准备'}</div>}
        <small>{seconds ? `${seconds} 秒后失效` : '此码已失效'}</small>
        {ok && !request && <button class="link" onClick={copy}>{copied ? <Check size={14}/> : <Copy size={14}/>}{copied ? '已复制配对码' : '复制配对码'}</button>}
        {(!seconds || status === 'unauthorized' || status === 'offline') &&
          <button onClick={() => setVersion(v => v + 1)}>重新生成</button>}
      </div>
      <div class="scope">
        <h3>{request ? '核对六位数字' : '用手机或平板扫码'}</h3>
        <p>{request ? '确认两端的数字完全一致，再允许配对。' : '打开 Vimber Pocket，轻点「扫描配对码」。请勿将二维码发给他人。'}</p>
        <label>共享项目<select value={scope} onChange={e => setScope(e.currentTarget.value)}>{ctx.state.workspaces.map(ws => <option value={ws.path}>{ws.name}</option>)}</select></label>
        <small>{ctx.tilde(scope || '')}</small>
        <Grants ctx={ctx} value={permissions} change={setPermissions}/>
        <small>共享项目根目录已有和新增的普通会话，当前 {sharedCards(ctx, { scope }).length} 个。随时可以撤销。</small>
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    <footer>{request ? <><button disabled={saving} onClick={() => decide(false)}>拒绝</button><button class="primary" disabled={saving || !seconds} onClick={() => decide(true)}>数字一致，允许配对</button></> :
      <p>配对后请保持 Mac 唤醒并打开 Vimber。</p>}</footer>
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
      setMessage('已撤销访问。再次连接需要重新扫码。');
    } catch (err) { setFailed(String(err)); }
  }
  const needsWorkspace = !ctx.state.workspaces.length;
  return <div class="panel-content">
    <header><Smartphone size={19}/>移动设备<button aria-label="关闭" onClick={() => dialog.close()}><X size={18}/></button></header>
    {api.failure ? <div><p role="alert">{api.failure}</p><button onClick={api.load}>重试</button></div>
    : page === 'setup' ? <Setup api={api} cancel={back} done={() => { back(); setMessage('已保存中继设置'); }}/>
    : page === 'pair' ? <Pair api={api} cancel={back} done={msg => { back(); setMessage(msg); }}/>
    : page?.room ? <DeviceSettings api={api} device={page} cancel={back} done={msg => { back(); setMessage(msg); }}/>
    : <div>
      <div class="connection"><Monitor size={27}/><div><h3>{config.name}</h3>
        <p>{config.relay ? new URL(config.relay).host : '首次连接需要设置中继'}</p></div>
        {!config.devices.length && <button class="link" onClick={() => setPage('setup')}>{config.relay ? '更改设置' : '设置中继'}</button>}
      </div>
      {config.devices.length ? <div class="paired">{config.devices.map(d => {
        const state = hub.connections.get(d.room)?.conn.status;
        return <div class="device" key={d.room}><Smartphone size={20}/>
          <div><b>{d.name}</b> <span class={state}>{labels[state] || '尚未连接'}</span>
            <p>{nameOf(ctx.state, d.scope)} · {d.reply ? '可回复' : '只读'}{d.approve ? ' · 可审批' : ''}{d.upload ? ' · 上传' : ''}{d.download ? ' · APK 下载' : ''}{d.manage ? ' · 管理' : ''}{d.erase ? ' · 可删除' : ''}</p>
            {d.projectRoot && <p>可添加项目 · {ctx.tilde(d.projectRoot)}</p>}
          </div>
          {removing === d.room ? <><button onClick={() => setRemoving(null)}>取消</button><button class="danger" onClick={() => revoke(d)}>确认撤销</button></> :
            <><button onClick={() => setPage(d)}>权限</button><button onClick={() => setRemoving(d.room)}>撤销访问</button></>}
        </div>;
      })}</div> : <div class="explainer"><h3>把对话带到手机和平板上</h3>
        <p>扫码后可查看项目会话、接收进度并继续对话。Agent 仍在这台 Mac 上运行。</p></div>}
      {config.devices.length >= 12 && <p>已配对 12 台设备。请先撤销一台再继续。</p>}
      <p class="safety"><ShieldCheck size={17}/>会话内容端到端加密，模型密钥留在电脑上。</p>
      {message && <p role="status">{message}</p>}
      {(failed || hub.warning) && <p role="alert">{failed || hub.warning}</p>}
      {needsWorkspace && <p>请先用 :add 添加项目，再进行配对。</p>}
      <footer><button onClick={() => dialog.close()}>完成</button><button class="primary" disabled={needsWorkspace || config.devices.length >= 12} onClick={() => setPage(config.relay ? 'pair' : 'setup')}><Plus size={16}/>{config.relay ? '配对新设备' : '开始设置'}</button></footer>
    </div>}
  </div>;
}

export function attachMobile(ctx) {
  const dialog = document.getElementById('mobile-panel');
  const button = document.getElementById('mobile-button');
  function changed() {
    const count = [...(api.hub?.connections.values() || [])].filter(s => s.conn.status === 'online').length;
    button.textContent = count ? `移动端 · ${count}` : '移动端';
    button.classList.toggle('connected', !!count);
    if (dialog.open) render(<Panel api={api} dialog={dialog}/>, dialog);
  }
  const api = {
    ctx, config: emptySettings(), failure: '', hub: null, writing: false,
    async save(config) {
      if (api.writing) throw Error('正在保存设置，请稍后重试');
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
  button.onclick = open;
  return { open, tick: () => api.hub?.tick(), ready };
}
