import { Channel } from '@tauri-apps/api/core';
import nacl from 'tweetnacl';
import publishers from '../../../plugins/official-keys.json' with {type:'json'};
import { readSource, POINT, DOMAIN, manifest, compatibility, signed } from '../../../plugins/source-sdk/protocol.js';
import { packageCall } from '../packages/catalog.js';

const changed = '该来源已变更，请刷新后重试';
export const binding = ({id,revision}) => ({id,revision});
export function verifySource(raw, expected) {
  const pkg = readSource(raw);
  if (expected && pkg.manifest.id !== expected) throw Error('请选择标识为 ' + expected + ' 的来源包');
  if (signed(pkg.manifest.id)) {
    const decode = (b64,n) => {
      const a = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      if (a.length !== n) throw Error('发布签名长度无效');
      return a;
    };
    const message = new TextEncoder().encode(DOMAIN + pkg.envelope.payload);
    if (!nacl.sign.detached.verify(message,decode(pkg.envelope.signature,64),decode(publishers['work-station'].publicKey,32)))
      throw Error(pkg.manifest.name+' 来源签名无效，请重新下载');
  }
  return pkg;
}

export const provider = h => ({
  enabled:h.registry.active.some(p=>p.builtin && p.id==='work-station'),
  pack:h.official?.get('work-station')?.pack,
});

export function sourceInfo(row, host) {
  const m = manifest(row.manifest);
  if (m.id !== row.id || typeof row.revision !== 'string') throw Error(changed);
  const { input, capabilities, noun } = m.contributes[POINT];
  const blocked = compatibility(m,host);
  return { ...binding(row),name:m.name,noun,description:m.description,version:m.version,
    api:1,source:input === 'linear.mcp' ? 'linear.mine' : 'ext.'+m.id,
    enabled:row.enabled && !row.removed,removed:!!row.removed,active:!!(row.enabled && !blocked && !row.removed),
    blocked,bundled:!!row.bundled,overridden:!!row.overridden,previous:row.previous,input,capabilities,
    official:signed(m.id),authorization:input==='linear.mcp' ? 'browser' : signed(m.id) ? 'token' : 'local' };
}

export async function loadSources(h) {
  const rows = await packageCall(h,'extensions');
  if (!Array.isArray(rows)) throw Error('请更新 Vimber 以加载工作台来源');
  const host = provider(h);
  return rows.map(row=>{
    try {
      if (row.error) throw Error(row.error);
      return sourceInfo(row,host);
    } catch (e) {
      return {...binding(row),name:row.id,blocked:e.message,active:false,broken:true,bundled:row.bundled};
    }
  });
}

export function sourceAPI(h, enabled) {
  const current = ref => {
    const record = h.sourcePackages?.find(s=>s.active && s.id===ref.id && s.revision===ref.revision);
    if (!enabled() || !record) throw Error(changed);
    return record;
  };
  const run = async (ref, job=null, connect=false, credentials=null) => {
    const b = binding(current(ref));
    const { raw } = await packageCall(h,'extensionLoad',{binding:b});
    const pkg = verifySource(raw,b.id);
    const { sandbox } = await import('../packages/sandbox.js');
    const worker = sandbox();
    try {
      await worker.source(pkg.code);
      current(b);
      const channel = new Channel(async ({ticket,start,data}) => {
        let result;
        try {
          current(b);
          result=await worker.step({start,data});
          current(b);
        } catch(e) { result={error:String(e.message || e)}; }
        // The native side consumes each unpredictable ticket once and times
        // out failed/late requests without replacing the prior snapshot.
        await h.host.invoke('plugin_source_reply',{ticket,result}).catch(()=>{});
      });
      const result = await h.host.invoke('plugin_source',{binding:b,job,connect,credentials,channel});
      current(b);
      return result;
    } finally { worker.stop(); }
  };
  return {
    api:1,
    list:()=>enabled() ? h.sourcePackages || [] : [],
    error:()=>h.sourceError || '',
    // Optional capability. Older hosts only support importing a source file.
    async installOfficial(id,stillSelected) {
      if (!enabled()) throw Error(changed);
      const { offerSource } = await import('./manager.js');
      if (!enabled()) throw Error(changed);
      return offerSource(h,id,enabled,stillSelected);
    },
    async sync(ref,job,connect) {
      const p=current(ref);
      if (!connect || p.authorization!=='token') return run(p,job,connect);
      // Keep credentials in the host dialog. Even the signed driver and its
      // adapter receive only the outcome, never the submitted fields.
      const { connectionFields }=await import('../panels.js');
      current(p);
      const dialog=h.dialog;
      if (dialog.open || !h.visible) return {cancelled:true};
      const feed=h.real.feeds.find(f=>f.source===p.source);
      return new Promise(resolve=>{
        let result={cancelled:true};
        const warning=feed && p.input==='outlook.flagged'
          ? '<p class="vc-sub">更换邮件文件夹会重新建立列表，原有 AI 值班和 MCP 客户端需要重新选择范围。</p>' : '';
        h.ask('连接 '+p.name,connectionFields(p.input,feed)+warning,'连接并同步',async values=>{
          result=await run(p,null,true,{
            token:values.get('token'),remember:values.has('remember'),folder:values.get('folder'),
          });
        });
        dialog.addEventListener('close',()=>resolve(result),{once:true});
      });
    },
    attachments:(ref,id,version,open=null) => h.rpc('sourceAttachments',{binding:binding(current(ref)),id,version,open}),
    comments:(ref,id,version) => h.rpc('sourceComments',{binding:binding(current(ref)),id,version}),
    disconnect:ref => h.rpc('sourceDisconnect',{binding:binding(current(ref))}),
    cancel:job => h.rpc('cancelLinear',{job}),
    manage:async (op,id) => {
      if (!enabled()) throw Error(changed);
      const { manageSource } = await import('./manager.js');
      if (!enabled()) throw Error(changed);
      return manageSource(h,op,id);
    },
  };
}
