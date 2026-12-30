// Vite browser harness, mirroring only the native driver store IPC.
import publishers from '../plugins/official-keys.json' with { type:'json' };
const bundled = import.meta.glob('../official/*.vimber', { query:'?raw', import:'default', eager:true });

export function driverFixture(storage, {op,id,expected,content,repo,automatic,pinned}) {
  const rows = JSON.parse(sessionStorage.getItem(storage) || '{}');
  if (op === 'catalog') return Object.keys(publishers).map(id => ({
    id, revision:null, removed:false, ...rows[id], bundled:bundled['../official/'+id+'.vimber'] || null,
  }));
  if (op === 'activate' || op === 'check') return {};
  if (op === 'fetchOfficial') throw Error('Offline test fixture');
  if (!['install','restore','remove','configure'].includes(op)) throw Error('Unsupported driver fixture operation: ' + op);
  if (!Object.hasOwn(publishers,id) || (rows[id]?.revision ?? null) !== expected) throw Error('插件已更改');
  rows[id] = op === 'configure'
    ? { ...rows[id], revision:crypto.randomUUID(), updates:{ repo, automatic, pinned } }
    : { revision:crypto.randomUUID(), removed:op === 'remove', content:op === 'install' ? content : null };
  sessionStorage.setItem(storage,JSON.stringify(rows));
  return {revision:rows[id].revision};
}
