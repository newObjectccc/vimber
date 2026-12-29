import { tr } from '../../i18n.js';
import { keyHint } from '../../bindings/runtime.js';
import { builtinAgents } from '../../agent-status.js';
import { markdownField } from '../../composer.js';
import { resolvePlugins } from '../registry.js';
import { slotFor } from '../contributions.js';
import { driverCall } from './catalog.js';
import { driverContext } from './context.js';

// Only called for verified payloads, after consent or on a normal reload.
async function load(pack) {
  const slot = slotFor(pack.id);
  const url = URL.createObjectURL(new Blob([pack.code], { type:'text/javascript' }));
  try {
    const { default: def } = await import(/* @vite-ignore */ url);
    if (def?.kind !== slot.kind || def.panel !== slot.panel ||
        def.editorScope !== slot.editorScope || def.dialogScope !== slot.dialogScope ||
        typeof def.create !== 'function') throw Error(tr('Plugin does not implement the expected view interface'));
    return def;
  } finally { URL.revokeObjectURL(url); }
}

function prepare(h, pack, def) {
  const slot = slotFor(pack.id);
  const { context, revoke } = driverContext(h,slot,pack.service,{keyHint,builtinAgents,markdownField});
  try {
    const view = def.create(context);
    if (typeof view?.open !== 'function' || typeof view.close !== 'function') throw Error(tr('Missing plugin lifecycle methods'));
    const style = document.createElement('style');
    style.dataset.driver = pack.id;
    style.textContent = pack.css;
    return {
      pack, style, driver:{ ...view, get helpTitle() { return view.helpTitle; }, panel:slot.panel, editorScope:slot.editorScope, dialogScope:slot.dialogScope },
      dispose() {
        try { view.dispose?.(); }
        finally { revoke(); style.remove(); }
      },
    };
  } catch (error) { revoke(); throw error; }
}

export async function probe(h, pack) {
  // Validate the module and view factory before replacing a working release.
  // The SDK's listeners are tied to this single, disposable instance.
  prepare(h, pack, await load(pack)).dispose();
}

export async function syncDrivers(h, catalog, files, switches) {
  h.official = catalog.states;
  const mounted = h.officialDrivers ||= new Map();
  const registry = resolvePlugins(files,switches);
  for (const [id, instance] of mounted) {
    const candidate = catalog.states.get(id)?.pack;
    if (candidate && candidate.version === instance.pack.version && candidate.mcp === instance.pack.mcp &&
        candidate.code === instance.pack.code && candidate.css === instance.pack.css &&
        registry.active.some(p => p.id === id && p.view.kind === slotFor(id).kind)) continue;
    try { instance.dispose(); }
    catch (error) { files.push({file:id + '.vimber',error:String(error)}); }
    h.drivers.delete(slotFor(id).kind);
    mounted.delete(id);
  }
  for (const [id,state] of catalog.states) {
    const { pack } = state, slot = slotFor(id);
    if (!pack || mounted.has(id) || !registry.active.some(p => p.id === id && p.view.kind === slot.kind)) continue;
    try {
      const instance = prepare(h,pack,await load(pack));
      document.head.append(instance.style);
      mounted.set(id,instance);
      h.drivers.set(slot.kind,instance.driver);
    } catch (error) {
      state.error = `${tr('View load failed ·')} ` + String(error);
      const item = files.find(f => f.builtin && f.file === id+'.vimber');
      if (item) item.error = state.error;
    }
  }
  // Agree on the exact mounted revisions before publishing commands or
  // allowing new native requests. A failed slot leaves its peers available.
  const drivers = Object.fromEntries([...mounted.keys()].map(id => [id, catalog.states.get(id).revision]));
  const failed = await driverCall(h,'activate',{drivers}).catch(error =>
    Object.fromEntries(Object.keys(drivers).map(id => [id,String(error)])));
  for (const [id,reason] of Object.entries(failed)) {
    const instance = mounted.get(id);
    if (!instance) continue;
    try { instance.dispose(); } catch { /* the context has already been revoked */ }
    mounted.delete(id);
    h.drivers.delete(slotFor(id).kind);
    catalog.states.get(id).error = reason;
    const item = files.find(f => f.builtin && f.file === id+'.vimber');
    if (item) item.error = reason;
  }
  return resolvePlugins(files,switches);
}
