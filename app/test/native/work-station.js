(async () => {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const $ = s => document.querySelector(s);
  const op = name => `#station [data-op="${name}"]`;
  const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
  const until = async (f, name, timeout = 10000) => {
    const start = Date.now();
    while (!f()) {
      if (Date.now() - start > timeout) throw new Error('timeout ' + name);
      await wait(40);
    }
    return f();
  };
  const key = (key, extras = {}) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extras }));
  const log = line => window.__TAURI_INTERNALS__.invoke('e2e_log', { line: String(line) });
  const click = async selector => {
    const el = await until(() => $(selector), selector);
    assert(!el.disabled, 'disabled ' + selector);
    el.click(); await wait(60);
  };
  const doIt = opName => click(op(opName));
  const set = (selector, value) => {
    const el = $(selector);
    assert(el, 'not found ' + selector);
    if (el.type === 'checkbox') el.checked = value; else el.value = value;
    el.dispatchEvent(new Event('change', { bubbles:true }));
  };
  const form = async (values = {}) => {
    await until(() => $('dialog[open] form'), 'dialog');
    for (const [k,v] of Object.entries(values)) set(`dialog [name="${k}"]`,v);
    $('dialog form').requestSubmit();
    await until(() => !$('dialog[open]') || $('.vc-dialog-error')?.innerText, 'submit');
    if ($('dialog[open]')) throw new Error($('.vc-dialog-error').innerText);
  };
  const errors = [];
  addEventListener('error', e => errors.push(e.message));
  addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
  try {
    await until(() => window.__vc?.ready, 'init');
    const { plugins: h, state, invoke, rt, term } = window.__vc;
    const snap = async file => {
      await wait(260);
      await invoke('e2e_snapshot', { path: h.host.home + '/' + file + '.png' });
      await log('snapshot ' + file);
    };
    const phase = p => until(() => h.run?.phase === p, 'phase ' + p);
    const command = v => { key(':'); $('#cmdi').value = v; $('#cmdi').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles:true })); };
    assert(h.host.home.includes('/station.'), 'run only in private fixture home');
    assert(state.workspaces.length === 2 && h.registry.active.length, 'init failed ' + h.error);
    if (h.real.runs.length) {
      assert(state.cards.length === 2 && h.real.runs.length === 2, 'projected cards duplicated on restart');
      assert(h.registry.byKey('r') && h.registry.byKey('i')?.parent === 'work-station@0.1' && !h.registry.byKey('w'), 'plugin switches not restored');
      assert(h.real.runs.some(r => r.phase === 'draft' && r.attached), 'missing attached draft on restart');
      assert(state.pluginRoutes?.['work-station']?.PAY === state.workspaces[1].path, 'local route lost');
      key(' '); key('i');
      await until(() => h.panel === 'inbox' && h.spec.id === 'focus' && $(op('add')), 'derived view after restart');
      assert(h.spec.opts.workflow === 'implement-then-review' && h.spec.opts.sources.length === 1, 'derived view inheritance failed');
      key('Escape');
      key(' '); key('r');
      await until(() => h.panel === 'inbox' && h.spec.id === 'triage', 'external on restart');
      await log('PASS restart');
      return;
    }
    const rpc = r => invoke('plugin_host', { request:r });
    let rejected = 0;
    for (const request of [{api:0,op:'catalog'},{api:1,op:'unknown'},{api:1,op:'sync',config:{source:'file.../invalid'}}]) {
      try { await rpc(request); } catch { rejected++; }
    }
    assert(rejected === 3, 'unsupported requests were accepted');
    key(' '); key('w');
    await until(() => h.demo && $(op('dispatch')), 'Space w');
    await snap('inbox');
    await doIt('dispatch'); await phase('doing'); await snap('waiting');
    await doIt('turn'); assert(!h.run.reviewCard, 'a turn started a review');
    await doIt('change'); await phase('paused'); await snap('drift');
    await doIt('useNew'); await phase('reviewing'); await doIt('reviewed'); await doIt('accept'); await doIt('back');
    assert(!state.cards.length && !h.real.runs.length, 'sample leaked real state');
    await log('demo isolated, change stops review, turn ignored');
    await doIt('live');
    await doIt('sources'); await snap('sources'); await doIt('close');
    await doIt('add');
    await form({ title:'退款回调需要保证幂等', body:'并发回调时只允许一次退款，覆盖超时重试、重复通知与失败恢复。', project:'PAY' });
    await doIt('remember-route');
    await until(() => $(op('forget-route')), 'saved local route');
    await doIt('forget-route');
    await until(() => $(op('remember-route')), 'reset local route');
    set('[data-field=workspace]', state.workspaces[1].path);
    await doIt('remember-route');
    await until(() => h.routing.opts.workspaceByProject.PAY === state.workspaces[1].path, 'updated route');
    set('[data-field=agent]', 'fixture');
    await doIt('notes'); await form({notes:'在独立会话复核测试结果。'});
    await snap('manual');
    await doIt('dispatch');
    await until(() => $('dialog[open] .vc-prompt'), 'preview');
    assert($('.vc-prompt').textContent.includes('在独立会话'), 'dispatch misses user notes');
    await snap('preview');
    await click('dialog [data-op=dismiss]');
    assert(!state.cards.length && !h.real.runs.length, 'preview dispatched without confirmation');
    await doIt('dispatch'); await form(); await phase('draft');
    const first = h.run;
    assert(state.cards.length === 1 && state.cards[0].agent === 'fixture' && state.cards[0].startedAt === 0, 'unexpected terminal');
    await doIt('canvas'); await snap('canvas-planned');
    assert($('.flow-ghost') && $('.edge-tag'), 'no planned dependency');
    key('i');
    await until(() => rt.mode === 'session' && term.target === 'vc-' + first.card, 'local terminal');
    term.send('LOCAL_ACK_TEST\r');
    await until(() => window.__vc.snaps.get(first.card)?.screen.includes('LOCAL_ACK_TEST'), 'loopback PTY input');
    await click('#tabs [data-flow]');
    await doIt('sent'); await form(); await phase('doing');
    await doIt('deliver'); await form({ summary:'加入重复回调处理和两组回归用例。', verification:'本地示例验证通过。' });
    await phase('reviewDraft');
    assert(state.cards.length === 2 && h.run.reviewCard !== first.card && !state.cards[1].startedAt, 'new review identity');
    const material = await h.rpc('prompt',{id:first.id,review:true});
    assert(material.includes('本地示例验证') && !material.includes('加入重复回调处理'), 'review inherited earlier chat');
    await snap('review-draft');
    await doIt('canvas'); await snap('canvas-linked');
    assert(!$('.flow-ghost') && $('.edge-tag') && document.querySelectorAll('#world .card').length === 2, 'wrong canvas edges');
    await click('#world .card .flow-badge');
    await doIt('sent'); await form(); await phase('reviewLive');
    await doIt('reviewed'); await form({ reviewStatus:'pass', summary:'复审已对照原始任务和测试结果。' }); await phase('verdict');
    await doIt('accept'); await form(); await phase('accepted');
    await log('manual new -> PTY -> delivery -> independent review -> accepted');
    key('Escape'); command('work');
    await until(() => h.panel === 'inbox', ':work');
    await doIt('add'); await form({title:'增加回归覆盖',body:'<img src=x onerror="window.injected=true">',project:'PAY'});
    assert(h.form.workspace === state.workspaces[1].path && h.form.mapped, 'second task missed saved route');
    assert(!window.injected && !$('#station img'), 'unescaped data');
    await doIt('existing'); set('[data-field=card]', first.card); set('[data-field=review]', false);
    await doIt('dispatch'); await form(); await phase('draft');
    assert(h.run.attached && h.run.card === first.card && state.cards.length === 2, 'attachment created another card');
    await snap('attached');
    await log('existing task bound to original card + sid, preview escapes markup');
    key('Escape'); key('Escape'); key(' '); key('p');
    await until(() => h.panel === 'manager', 'manager');
    await doIt('derive');
    await snap('derive');
    set('dialog [name=key]','w');
    $('dialog form').requestSubmit();
    await until(() => $('.vc-dialog-error')?.innerText, 'shortcut rejected');
    assert(!h.registry.byCommand('focus') && !(await h.rpc('catalog')).files.some(x => x.file === 'focus.json'), 'bad shortcut persisted');
    await form({key:'i'});
    assert(h.registry.byKey('i')?.parent === 'work-station@0.1' && h.registry.byCommand('focus')?.view.title === 'My Focus', 'derived view unavailable');
    await log('create view: conflicting shortcut rejected before writing, independent view inherited Work Station');
    await click('[data-example=triage]');
    await until(() => h.registry.byKey('r'), 'new extension');
    await click('[data-example=personal]');
    await until(() => h.registry.byKey('w')?.opts.workspaceByProject.PAY === 'checkout', 'override');
    await snap('manager');
    await click('[data-op=toggle][data-id=work-station]');
    await until(() => !h.registry.byCommand('work'), 'disable');
    await doIt('manage-run'); await phase('draft');
    assert(h.run.attached && $(op('cancel')), 'disabled plugin hid active task');
    await doIt('back');
    await until(() => h.panel === 'manager', 'return to plugin manager');
    await log('route saved, reset and reapplied, pending run reachable after disable');
    await click('[data-op=open-plugin][data-id=triage]');
    await until(() => h.real.items.filter(i => i.source === 'file.triage').length === 2, 'file source');
    await snap('third-party');
    await h.host.flush();
    assert(!errors.length, 'webview errors ' + JSON.stringify(errors));
    await log('independent plugin, override, disable, reload, file source verified');
    await log('PASS first');
  } catch (e) {
    await log('FAIL ' + String(e) + ' ' + (e.stack || '') + ' ' + JSON.stringify(errors) + '\n' + document.body.innerText.slice(-1100));
  }
})();
