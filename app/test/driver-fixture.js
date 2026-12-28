// Vite browser harness, mirroring only the native driver store IPC.
import publishers from '../plugins/official-keys.json' with { type:'json' };
const bundled = import.meta.glob('../official/*.vimber', { query:'?raw', import:'default', eager:true });

export function driverFixture(storage, {op,id,expected,content}) {
  const rows = JSON.parse(sessionStorage.getItem(storage) || '{}');
  if (op === 'catalog') return Object.keys(publishers).map(id => ({
    id, revision:null, removed:false, ...rows[id], bundled:bundled['../official/'+id+'.vimber'] || null,
  }));
  if (op === 'activate') return {};
  if (!Object.hasOwn(publishers,id) || (rows[id]?.revision ?? null) !== expected) throw Error('插件已更改');
  rows[id] = { revision:crypto.randomUUID(), removed:op === 'remove', content:op === 'install' ? content : null };
  sessionStorage.setItem(storage,JSON.stringify(rows));
  return {revision:rows[id].revision};
}
