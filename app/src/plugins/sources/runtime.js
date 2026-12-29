import { tr, localize, language } from '../../i18n.js';
import { Channel } from '@tauri-apps/api/core';
import nacl from 'tweetnacl';
import publishers from '../../../plugins/official-keys.json' with {type:'json'};
import { readSource, POINT, DOMAIN, manifest, compatibility, signed } from '../../../plugins/source-sdk/protocol.js';
import { packageCall } from '../packages/catalog.js';

let changed;
localize(() => {
  changed = tr('Source changed. Refresh and try again.');
});
export const binding = ({id,revision}) => ({id,revision});
export function verifySource(raw, expected) {
  const pkg = readSource(raw);
  if (expected && pkg.manifest.id !== expected) throw Error(`${tr('Choose the source package for')} ` + expected + ` ${tr('to continue')}`);
  if (signed(pkg.manifest.id)) {
    const decode = (b64,n) => {
      const a = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      if (a.length !== n) throw Error(tr('Invalid release signature length'));
      return a;
    };
    const message = new TextEncoder().encode(DOMAIN + pkg.envelope.payload);
    if (!nacl.sign.detached.verify(message,decode(pkg.envelope.signature,64),decode(publishers['work-station'].publicKey,32)))
      throw Error(sourceLabels(pkg.manifest).name+` ${tr('source signature is invalid. Download it again.')}`);
  }
  return pkg;
}

export const provider = h => ({
  enabled:h.registry.active.some(p=>p.builtin && p.id==='work-station'),
  pack:h.official?.get('work-station')?.pack,
});

// Only exact legacy labels may be normalized. Unknown package metadata
// and all source content (subjects, comments and titles) stay untouched.
const legacy = {
  'source-linear':['Linear','Issue','读取分给我的未关闭 Issue、项目和评论。沿用已连接的账号，所有操作只读。','Linear','Issue','Read open issues assigned to me, projects and comments from the connected Linear account. Read-only.'],
  'source-outlook':['Outlook','邮件','指定文件夹里的标旗邮件，只读主题、预览和截止日。','Outlook','Mail','Read subjects, previews and due dates of flagged mail in a chosen folder.'],
  'source-feishu':['飞书','任务','读取任务中心「我负责的」未完成任务，不读取群消息。','Feishu','Tasks','Read open tasks assigned to me in Task Center. Group messages are excluded.'],
};
export function sourceLabels(m) {
  if (m.locales?.[language]) return m.locales[language];
  const { name, description } = m, { noun } = m.contributes[POINT];
  const old = Object.hasOwn(legacy, m.id) && legacy[m.id];
  if (old && language === 'en' && !m.locales)
    return { name:name===old[0]?old[3]:name, noun:noun===old[1]?old[4]:noun, description:description===old[2]?old[5]:description };
  return { name, noun, description };
}

export function sourceInfo(row, host) {
  const m = manifest(row.manifest);
  if (m.id !== row.id || typeof row.revision !== 'string') throw Error(changed);
  const { input, capabilities } = m.contributes[POINT];
  return { ...binding(row),version:m.version,
    get name() { return sourceLabels(m).name; },
    get noun() { return sourceLabels(m).noun; },
    get description() { return sourceLabels(m).description; },
    api:1,source:input === 'linear.mcp' ? 'linear.mine' : 'ext.'+m.id,
    enabled:row.enabled && !row.removed,removed:!!row.removed,active:!!(row.enabled && !compatibility(m,host) && !row.removed),
    get blocked() { return compatibility(m,host); }, bundled:!!row.bundled,overridden:!!row.overridden,previous:row.previous,input,capabilities,
    official:signed(m.id),authorization:input==='linear.mcp' ? 'browser' : signed(m.id) ? 'token' : 'local' };
}

export async function loadSources(h) {
  const rows = await packageCall(h,'extensions');
  if (!Array.isArray(rows)) throw Error(tr('Update Vimber to load Work Station sources'));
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
          result=await worker.step({start, data:start ? {...data, language} : data});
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
          ? `<p class="vc-sub">${tr('Changing mail folders rebuilds the list. Select scopes again for AI monitoring and MCP clients.')}</p>` : '';
        h.ask(`${tr('Connect')} `+p.name,connectionFields(p.input,feed)+warning,tr('Connect and sync'),async values=>{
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
