// In the real WKWebView, exercise bindings, local persistence, then restore
// three different installed CLIs on the app's private tmux server.
async function run() {
  const $ = (s) => document.querySelector(s);
  const fork = async () => {
    await until(() => $('#fork-save') || $('.fork-loading button')?.textContent.includes('返回'), 'load turns', 32000);
    assert($('#fork-save'), $('.fork-loading')?.innerText || 'missing fork picker');
  };
  const go = async (c) => {
    if (state.cur !== c.id) await cmd('b ' + c.title);
    assert(state.cur === c.id, 'wrong card ' + c.title);
  };
  const checkpoint = async (name) => {
    await until(() => rt.mode === 'normal' && !rt.starting.size, name, 40000);
    await window.__vc.persist();
  };
  if (config.phase === 1) {
    await press(' ');
    await press('F');
    await fork();
    await press('Escape');
    await press('d');
    await press('d');
    await press('h', { ctrlKey: true });
    await press('G');
    assert(rt.sideKey === 'source' && !state.cards.length, 'select archived source');
    await press('c');
    await fork();
    assert(document.querySelectorAll('[data-turn]').length === config.count + 1, 'archived source history');
    await press('Escape');
    assert(rt.pane === 'side' && !state.cards.length && state.archive[0].id === 'source', 'cancel must not clone or restore');
    await press('l');
    await cmd('copy');
    await fork();
    await press('Escape');
    await press('h', { ctrlKey: true });
    await press('m');
    assert($('#side-menu').open, 'open sidebar menu');
    await press('c');
    await fork();
    await log('Sidebar copy', 'c and :copy open fork history, Escape preserves the archived source');
    assert(document.querySelectorAll('[data-turn]').length === config.count + 1, 'history pagination');
    await press('k');
    await press('p');
    await press('c');
    await press('i');
    const prompt = $('#fork-prompt');
    prompt.value = config.prompt;
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
    await press('Escape');
    await snapshot('picker');
    await press('v');
    assert($('.fork-inspect pre').textContent.includes(config.tag), 'missing assistant fact in preview');
    assert(!$('.fork-inspect pre').textContent.includes(config.after), 'later prompt leaked into preview');
    await press('Escape');
    await press('Enter', { metaKey: true });
    await checkpoint('local freeze');
    assert(state.cards.length === 4, rt.msg + ' ' + $('#kb-layer').innerText);
    for (const c of state.cards.slice(1)) {
      assert(
        c.planned && !c.sid && c.fork.number === config.count && c.fork.messages === 2 * config.count,
        'bad saved fork'
      );
      assert(c.fork.parent === 'source' && c.draft === config.prompt, 'origin or draft');
      assert(c.fork.method === (c.agent === 'codex' ? 'native' : 'replay'), 'wrong method');
    }
    await press('z');
    await press('a');
    await snapshot('cards');
    await cmd('origin');
    await until(() => $('.fork-archive pre')?.innerText.includes(config.tag), 'origin snapshot');
    await press('Escape');
    await press('[');
    await press('f');
    assert(state.cur === 'source', 'parent jump');
    await press(']');
    await press('f');
    assert(document.querySelectorAll('.kb-options button').length === 3, 'children picker');
    await press('Escape');
    await log(
      'Frozen',
      state.cards.slice(1).map((c) => [c.agent, c.fork.number, c.fork.messages])
    );
    return;
  }
  if (config.phase === 2) {
    for (const c of state.cards.slice(1)) {
      await go(c);
      await press('Enter');
      await until(() => window.__vc.reader.text.includes(config.tag), 'read frozen prefix');
      await press('q');
      await press('i');
      await until(() => !rt.starting.size && (c.sid || rt.mode === 'normal'), 'materialize ' + c.agent, 50000);
      assert(c.sid && c.sid !== state.cards[0].sid, 'no independent child ' + c.agent + ' ' + rt.msg);
      await attached();
      await wait(1300);
      await window.__vc.refresh();
      const snap = snaps.get(c.id);
      assert(snap?.exists && !snap.dead, 'launch failed ' + c.agent + ' ' + snap?.screen?.slice(-200));
      await log('Started', [c.agent, c.fork.method, snap.event, snap.warning, term.text().trim().slice(-200)]);
      await back();
      assert(c.draft === config.prompt, 'startup sent a draft');
      const after = await invoke('fork_history', { item: { id: c.id, agent: c.agent, cwd: c.cwd, sid: c.sid } });
      assert(
        after.turns.length === config.count,
        'missing inherited turns on second fork ' + c.agent + ' ' + after.turns.length
      );
      assert(after.turns[1].messages[1].text === config.tag, 'early answer changed');
    }
    return;
  }

  if (config.phase === 4) {
    await go(state.cards[0]);
    await cmd('fork pi,claude');
    await fork();
    await press('k');
    await press('i');
    const prompt = $('#fork-prompt');
    prompt.value = 'FORK_FIRST_REVIEW';
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
    await press('Enter', { shiftKey: true, metaKey: true });
    await until(() => $('.kb-review')?.dataset.phase === 'review', 'ready to dispatch');
    const batch = state.cards.slice(4);
    assert(
      batch.length === 2 && batch.every((c) => c.planned && !c.sid && c.draft === 'FORK_FIRST_REVIEW'),
      'unexpected implicit send'
    );
    await snapshot('first-review');
    await press('Enter', { metaKey: true });
    await until(() => $('.kb-review')?.dataset.phase === 'review-done', 'dispatch result', 50000);
    await log('Submitted', $('.kb-review').innerText.slice(0, 480));
    assert(
      batch.every((c) => !c.planned && c.sid && !c.deliveryPending && !c.draft),
      'could not send first instruction'
    );
    await press('Escape');
    await until(
      () => batch.every((c) => snaps.get(c.id)?.screen.includes('LOCAL_REPLY_OK')),
      'confirmed first message',
      28000
    );
    await log(
      'Review sent',
      batch.map((c) => [c.agent, c.sid])
    );
    return;
  }
  if (config.phase === 5) {
    await go(state.cards[0]);
    const before = state.cards.length;
    await cmd('fork pi,claude,codex');
    await fork();
    await press('k');
    await press('w');
    assert($('[data-tree=separate]').getAttribute('aria-pressed') === 'true', 'Git unavailable');
    await press('Enter', { metaKey: true });
    await checkpoint('worktrees');
    const separated = state.cards.slice(before);
    assert(
      separated.length === 3 && separated.every((c) => c.cwd !== config.cwd && c.fork.branch && c.planned),
      'worktree fork failed'
    );
    for (const c of separated) {
      const ready = await invoke('spawn_agent', {
        item: { id: c.id, agent: c.agent, cwd: c.cwd, sid: null },
        restart: false,
        strict: false,
      });
      assert(ready.sid, 'no sid in worktree');
      const history = await invoke('fork_history', { item: { id: c.id, agent: c.agent, cwd: c.cwd, sid: ready.sid } });
      assert(
        history.turns.length === config.count && history.turns[1].messages[1].text === config.tag,
        'bad child prefix ' + c.agent
      );
      await log('Worktree history', [c.agent, history.turns.length, c.fork.branch]);
    }
    const pi = state.cards.find((c) => c.agent === 'pi');
    const info = await invoke('fork_history', { item: { id: pi.id, agent: pi.agent, cwd: pi.cwd, sid: pi.sid } });
    const t = info.turns[1];
    const choice = {
      scope: 'selected',
      through: t.id,
      seal: t.seal,
      selected: [1],
      targets: [{ agent: 'codex', method: 'replay' }],
    };
    const item = { id: pi.id, agent: pi.agent, cwd: pi.cwd, sid: pi.sid };
    const spawned = await invoke('create_forks', { item, choice });
    const backToCodex = spawned.cards[0];
    const child = await invoke('spawn_agent', { item: backToCodex, restart: false, strict: false });
    const imported = await invoke('fork_history', { item: { ...backToCodex, sid: child.sid } });
    assert(
      imported.turns.length === 1 && imported.turns[0].messages[1].text === config.tag,
      'replay attached the wrong turns'
    );
    await log('Pi to Codex', [imported.turns.length, imported.native, child.sid]);
    let refused = false;
    try {
      await invoke('create_forks', { item, choice: { ...choice, selected: [2] } });
    } catch {
      refused = true;
    }
    assert(refused, 'backend accepted a later turn');
    return;
  }
  if (config.phase === 6) {
    await go(state.cards[0]);
    const before = state.cards.length;
    await cmd('fork pi,claude');
    await fork();
    await press('3');
    const fill = (id, text) => {
      const box = $(id);
      box.value = text;
      box.dispatchEvent(new Event('input', { bubbles: true }));
    };
    fill('#fork-summary', 'EXTRACTED_NOTE 仅传这一句。');
    await press('Escape');
    await press('i');
    fill('#fork-prompt', 'NEW_AFTER_SUMMARY');
    await press('Enter', { shiftKey: true, metaKey: true });
    await until(() => $('.kb-review')?.dataset.phase === 'review', 'summary preview');
    const batch = state.cards.slice(before);
    assert(
      batch.length === 2 && batch.every((c) => c.planned && c.fork.scope === 'summary' && c.fork.messages === 1),
      'summary not frozen'
    );
    await press('Enter', { metaKey: true });
    await until(() => $('.kb-review')?.dataset.phase === 'review-done', 'summary result', 50000);
    await log('Summary first send', $('.kb-review').innerText.slice(0, 560));
    assert(
      batch.every((c) => !c.planned && c.sid && !c.deliveryPending && !c.draft),
      'could not start summary session'
    );
    await press('Escape');
    await until(() => batch.every((c) => snaps.get(c.id)?.screen.includes('LOCAL_REPLY_OK')), 'summary answer', 28000);
    return;
  }
  if (config.phase === 7) {
    await go(state.cards[0]);
    await cmd('fork codex,pi,claude');
    await fork();
    await press('g');
    await press('j');
    await press('r');
    assert($('#fork-prompt').value.includes('最初目标'), 'missing optional check');
    await press('Escape');
    await press('Enter', { metaKey: true });
    await checkpoint('deferred copies');
    const batch = state.cards.slice(-3);
    assert(
      batch.every((c) => c.planned && c.fork.messages === 4 && c.draft.includes('最初目标')),
      'lost early cutoff'
    );
    return;
  }
  if (config.phase === 8) {
    for (const c of state.cards.slice(-3)) {
      const item = { id: c.id, agent: c.agent, cwd: c.cwd, sid: null };
      if (c.agent === 'codex') {
        let refused = false;
        try {
          await invoke('spawn_agent', { item, restart: false, strict: false });
        } catch (err) {
          refused = String(err).includes('快照');
        }
        assert(refused, 'corrupt snapshot became a blank session');
      } else {
        const frozen = await invoke('fork_snapshot', { id: c.id });
        assert(frozen.includes(config.tag) && !frozen.includes(config.after), 'parent loss changed snapshot');
        const launched = await invoke('spawn_agent', { item, restart: false, strict: false });
        const history = await invoke('fork_history', { item: { ...item, sid: launched.sid } });
        assert(
          history.turns.length === 2 && history.turns[1].messages[1].text === config.tag,
          'source-independent replay failed'
        );
        await log('Standalone copy', [c.agent, history.turns.length]);
      }
    }
    return;
  }
  for (const c of state.cards.slice(1)) {
    await go(c);
    await press('i');
    await attached();
    const text = () => term.text();
    await wait(900);
    await log('Resumed', [c.agent, text().trim().slice(-280)]);
    if (c.agent === 'claude' && /Yes, I trust this folder|1\. Yes, proceed/.test(text())) {
      assert(text().includes(config.cwd), 'not our temporary workspace');
      if (/❯ (?:2\. )?No, exit/.test(text())) term.send('\x1b[B');
      await until(() => /❯ (?:Yes, I trust this folder|1\. Yes, proceed)/.test(text()), 'fixture trust');
      term.send('\r');
      await wait(1800);
    }
    if (c.agent === 'codex' && /Continue without trusting|Hooks need review/.test(text())) {
      term.send('\x1b');
      await until(
        () => !text().includes('Continue without trusting') && /Ask Codex|OpenAI Codex/.test(text()),
        'skip optional hooks'
      );
      await wait(800);
    }
    const input = config.prompt.replace(/\n/g, ' ');
    term.send('\x1b[200~' + input + '\x1b[201~');
    await wait(1100);
    term.send('\r');
    await until(() => text().includes('LOCAL_REPLY_OK'), 'fresh answer ' + c.agent, 23000);
    await log('Answered', [c.agent, c.sid]);
    await snapshot('answer-' + c.agent);
    await back();
  }
}
