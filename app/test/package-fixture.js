// Browser-only test double. The installed app uses Rust transactions.
export function packageFixture(storageKey, request) {
  const entries = JSON.parse(sessionStorage.getItem(storageKey) || '[]');
  const id = request.bundle?.manifest.id || request.id;
  const index = entries.findIndex(p => p.bundle.manifest.id === id);
  const prev = entries[index];
  const revision = crypto.randomUUID();
  const { op, grants, enabled } = request;
  if (op === 'catalog') return entries.map(p => ({
    file: p.bundle.manifest.id + '.vimber', content:JSON.stringify(p.bundle.manifest),
    package:{ revision:p.revision, grants:p.grants, enabled:p.enabled },
  }));
  if (op === 'install') {
    if ((prev?.revision || null) !== request.expected) throw Error('stale install');
    if (!prev) entries.push({bundle:request.bundle, grants, revision, enabled:true, data:{}});
    else Object.assign(prev,{bundle:request.bundle, grants, revision});
  } else {
    if (!prev || prev.revision !== request.revision) throw Error('stale package');
    if (op === 'settings') Object.assign(prev,{grants,enabled,revision});
    else if (op === 'remove') entries.splice(index,1);
    else if (op === 'load' && prev.enabled) {
      return {code:prev.bundle.code, grants:prev.grants, storage:prev.grants.includes('storage') ? prev.data : undefined};
    } else if (op === 'save' && prev.enabled && prev.grants.includes('storage')) prev.data = request.data;
    else throw Error('denied');
  }
  sessionStorage.setItem(storageKey,JSON.stringify(entries));
}
