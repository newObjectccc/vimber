import nacl from 'tweetnacl';
import publishers from '../../../plugins/official-keys.json' with { type:'json' };
import { bytes, DOMAIN, FORMAT, LIMIT, validatePayload } from '../../../plugins/driver-sdk/protocol.js';
import { catalog } from '../packages/catalog.js';
import { slots, slotFor } from '../contributions.js';
import { resolvePlugins } from '../registry.js';

export const driverCall = (h, op, args = {}) => h.host.invoke('driver_packages', { request: { op, ...args } });

export function isDriver(source) {
  try { return JSON.parse(source)?.format?.startsWith('vimber-driver/'); }
  catch { return false; }
}

function decode(value, length) {
  const data = Uint8Array.from(atob(value), c => c.charCodeAt(0));
  if (data.length !== length || btoa(String.fromCharCode(...data)) !== value) throw Error();
  return data;
}

// Never trust a key, decoded object or URL supplied by a package. Verify the
// exact domain-separated bytes again in the consumer before importing code.
export function verifyDriver(source, expectedId) {
  if (typeof source !== 'string' || bytes(source).length > LIMIT) throw Error('官方插件超过 512 KiB 或内容无效');
  let envelope, payload;
  try {
    envelope = JSON.parse(source);
    if (typeof envelope.payload !== 'string' || typeof envelope.signature !== 'string' ||
        Object.keys(envelope).length !== 3) throw Error();
    payload = JSON.parse(envelope.payload);
  } catch { throw Error('官方插件包已损坏'); }
  if (envelope.format !== FORMAT) throw Error('需要其他版本的 Vimber 插件格式');
  const id = payload?.id;
  if (expectedId && id !== expectedId) throw Error('请选择与当前插件标识 ' + expectedId + ' 一致的安装包');
  const slot = slotFor(id);
  if (!slot || !Object.hasOwn(publishers, id)) throw Error('无法确认这个插件的发布者');
  const publisher = publishers[id];
  try {
    if (!nacl.sign.detached.verify(bytes(DOMAIN + envelope.payload), decode(envelope.signature,64),
        decode(publisher.publicKey,32))) throw Error();
  } catch { throw Error('官方插件签名无效，请重新下载。已安装的版本未更改。'); }
  validatePayload(payload);
  const catalog = resolvePlugins([driverEntry(payload)]);
  if (payload.service !== publisher.service || payload.entry.version !== '0.1' ||
      catalog.issues.length || catalog.plugins[0]?.view.kind !== slot.kind)
    throw Error('官方插件服务或入口与当前 Vimber 不兼容');
  return payload;
}

export const driverEntry = pack => ({
  file:pack.id + '.vimber', builtin:true, content:JSON.stringify(pack.entry),
});

export function driverCatalog(rows) {
  const states = new Map(), files = [];
  // Preserve keyboard/sidebar order independent of SQL and filesystem order.
  for (const {id} of slots) {
    const row = rows.find(item => item.id === id);
    if (!row) continue;
    const { removed, content, bundled, revision } = row;
    const state = { id, revision, removed, content, bundled, error:row.error, bundleError:row.bundleError,
      updates:{ repo:'', automatic:true, pinned:false, ...row.updates } };
    for (const name of ['previous','queued']) {
      if (!state.updates[name]) continue;
      try { state[name] = verifyDriver(state.updates[name],id).version; }
      catch (error) { state.queueError = '缓存的插件包无法验证 · ' + error.message; }
    }
    states.set(id,state);
    if (bundled) {
      try { state.defaultPack = verifyDriver(bundled,id); }
      catch (error) { state.bundleError = error.message; }
    }
    if (!removed && !state.error) {
      try {
        state.pack = content ? verifyDriver(content,id) : state.defaultPack;
        if (state.pack) files.push(driverEntry(state.pack));
      } catch (error) { state.error = error.message; }
    }
    for (const error of [state.error,state.bundleError]) if (error) files.push({ file:id+'.vimber', error });
  }
  return { states, files };
}

export async function fullCatalog(h) {
  const [legacy, official] = await Promise.all([
    catalog(h),
    driverCall(h,'catalog').then(driverCatalog).catch(e => ({
      states:new Map(), files:[{file:'官方插件',error:String(e)}],
    })),
  ]);
  return {...legacy, official, files:[...official.files,...legacy.files]};
}

export function previewDriver(h, pack) {
  const entry = driverEntry(pack);
  const files = h.files.filter(f => !f.builtin || f.file !== entry.file);
  const after = resolvePlugins([entry,...files], h.switches);
  const plugin = after.plugins.find(p => p.id === pack.id && p.builtin);
  const conflict = h.registry.plugins.find(p => p.id !== pack.id &&
    !after.plugins.some(q => p.file === q.file && p.id === q.id));
  if (conflict) throw Error('与「' + conflict.view.title + '」的命令或快捷键冲突');
  const issue = after.issues.find(i => !h.registry.issues.some(j => i.file === j.file && i.message === j.message));
  if (!plugin || issue) throw Error(issue?.message || '插件入口与已有配置冲突');
  return plugin;
}
