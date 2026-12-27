(async () => {
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function wait(check, reason) {
    for (let n = 0; n < 240; ++n) {
      if (check()) return;
      await delay(50);
    }
    throw Error(reason + ' · ' + document.visibilityState + ' · ' + document.querySelector('#resources')?.innerText);
  }
  const log = line => window.__TAURI_INTERNALS__.invoke('e2e_log', { line });
  try {
    await wait(() => window.__vc?.ready, 'startup');
    const { invoke, snaps, state } = __vc;
    const usage = id => snaps.get(id)?.memory ?? null;
    // A locked Mac occludes even an always-on-top test window. Exercise the
    // real hidden branch before simulating a reveal in this test document.
    const covered = document.hidden;
    if (covered) {
      await __vc.refresh();
      if (usage('build') || usage('search')) throw Error('hidden window sampled memory');
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }
    const row = id => document.querySelector(`[data-memory-card="${id}"]`);
    const key = (key, ctrlKey = false) => document.dispatchEvent(
      new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true }));
    const report = async step => {
      const disk = await invoke('disk_usage');
      for (const id of ['build', 'search']) {
        const sample = usage(id);
        if (sample && row(id).querySelector('.memory-number').textContent !== Math.round(sample.bytes / 1e6) + ' MB')
          throw Error('displayed memory does not match the sample for ' + id);
      }
      await log(JSON.stringify({ step, visibility: covered ? 'simulated reveal' : 'visible',
        build: usage('build'), search: usage('search'), disk,
        display: document.querySelector('#resources').innerText.replaceAll('\n', ' ') }));
    };
    await wait(() => usage('build')?.processes === 3 && usage('search')?.processes === 1 &&
      document.querySelector('#disk-usage').dataset.level !== 'unknown', 'first readings');
    if (row('memo') || document.querySelectorAll('[data-memory-card]').length !== 2) throw Error('note counted as a session');
    const items = state.cards.filter(c => !c.kind).map(c => ({ id: c.id, agent: c.agent, sid: c.sid, cwd: c.ws }));
    const scoped = await invoke('poll_sessions', { items, memory: ['build'] });
    if (!scoped.items[0].memory || scoped.items[1].memory || !scoped.items[1].exists) throw Error('sampling scope');
    const build = row('build'), first = usage('build').bytes;
    key('h', true); key('j');
    if (state.cur !== 'search' || !row('search').hasAttribute('aria-current')) throw Error('keyboard selection');
    key('Escape');
    build.click();
    if (state.cur !== 'build' || !build.hasAttribute('aria-current')) throw Error('locate session');
    await report('baseline');
    await wait(() => usage('build').bytes > first + 58 * 1024 ** 2, 'allocation missing');
    await report('grown');
    await wait(() => Math.abs(usage('build').bytes - first) < 4 * 1024 ** 2, 'release missing');
    if (build !== row('build') || build.querySelector('path').getAttribute('d').split('L').length < 3)
      throw Error('unstable row or missing history');
    await invoke('e2e_snapshot', { path: 'SNAP_DIR/live.png' });
    await report('released');
    await wait(() => !usage('search') && !/\d+(\.\d+)? [MG]B/.test(row('search').innerText), 'stale value after stop');
    await report('stopped');
    await invoke('e2e_snapshot', { path: 'SNAP_DIR/stopped.png' });
    await log('DONE');
  } catch (error) { await log('FAIL ' + JSON.stringify([String(error), error.stack])); }
})();
