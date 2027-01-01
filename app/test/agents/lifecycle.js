async function run() {
  const cards = state.cards;
  const approvals = async card => {
    const droid = card.agent === 'droid';
    const asking = n => {
      const snap = snaps.get(card.id);
      return snap?.screen.includes('Approval ' + n) && card.sid
        && (!droid || (snap.event === 'Notification' && snap.hook?.notification_type === 'permission_prompt'));
    };
    await send('approve');
    await expect(card, 'waiting', () => asking(1));
    term.send('yes'); await wait(120);
    terminalKey('Enter', 13);
    assert(card.answeredAt, 'approval did not go through the xterm handler');
    await expect(card, 'waiting', () => asking(2));
    await log('two approvals: ' + card.agent, statuses());
    await send('yes');
    await expect(card, 'done');
    await send('failure');
    await expect(card, 'error');
  };
  if (config.phase === 1) {
    await cmd('add ' + config.cwd);
    await until(() => state.ws === config.cwd, 'workspace path containing spaces');
    const quiet = await open('claude', '长任务');
    await send('quiet');
    await expect(quiet, 'working', () => snaps.get(quiet.id)?.event === 'UserPromptSubmit');
    const started = Date.now();
    await back();
    for (const [agent, prompt, status] of [['droid','ok','done'], ['pi','failure','error'], ['codex','abort','interrupted']]) {
      const card = await open(agent);
      await send(prompt);
      await expect(card, status, () => card.sid && card.title === prompt);
      if (agent === 'droid') {
        await approvals(card);
        assert(snaps.get(card.id).event === 'Stop', 'Droid error misclassified as hook failure');
        await send('ok');
        await expect(card, 'done', () => card.title === prompt);
        await log('Droid 401 followed by retry', statuses());
      }
      await back();
    }
    const decision = await open('codex');
    await approvals(decision);
    assert(decision.sid !== cards[3].sid, 'same directory resulted in one ID');
    await back();
    await open('helper', '只支持新建的 CLI');
    await until(() => term.text().includes('helper · ready'), 'CLI path with spaces');
    await back();
    await wait(Math.max(0, 13500 - (Date.now() - started)));
    assert(statusOf(quiet) === 'working', 'silent work became idle');
    assert(cards[3].title === 'abort' && decision.title === 'approve', 'lost first prompt');
    await log('silent work ms', Date.now() - started);
    await press(']'); await press('a');
    assert(state.cur === cards[2].id, 'jump to failed Pi');
    await press(']'); await press('a');
    assert(state.cur === decision.id, 'jump to failed Codex');
    await fit();
    await snapshot('01-status');
  } else if (config.phase === 2) {
    assert(cards.length === 6 && cards.every(c => snaps.get(c.id)?.exists), 'all live on relaunch');
    await cmd('resume all');
    assert(rt.mode !== 'confirm', 'resume all should leave live processes alone');
    await cmd('b failure');
    assert(state.cur === cards[2].id, 'locate Pi');
    await confirm('restart');
    await until(() => rt.msg.includes('找不到原始记录'), 'fail before killing live Pi');
    await press('i');
    await attached();
    await press('r', { metaKey:true });
    assert(rt.mode === 'confirm', 'keyboard restart requires confirmation');
    await press('n');
    await cmd('b abort');
    await press('i');
    await attached();
    await send('quit');
    await expect(cards[3], 'exited', () => snaps.get(cards[3].id)?.exitCode === 7);
    if (rt.mode === 'session') await back();
    await press(']'); await press('a');
    assert(state.cur === cards[4].id, 'jump past exited pane');
    await press('['); await press('a');
    assert(state.cur === cards[3].id, 'return to non-zero exit');
    await confirm('resume all');
    await press('i');
    await attached();
    await until(() => term.text().includes('codex · resumed'), 'resume a dead pane');
    await back();
    await log('live reuse, restart guard, exit 7 and resume', statuses());
  } else if (config.phase === 3) {
    await confirm('shutdown');
    await until(() => cards.every(c => statusOf(c) === 'saved'), 'shutdown');
  } else if (config.phase === 4) {
    assert(cards.length === 6 && cards.every(c => statusOf(c) === 'saved'), 'saved layout');
    await confirm('resume all');
    await until(() => cards.every(c => ['pi','helper'].includes(c.agent)
      ? statusOf(c) === 'blocked'
      : snaps.get(c.id)?.screen.includes('resumed')), 'mixed bulk resume');
    assert(cards[2].preview.join('').includes('401'), 'missing history discarded preview');
    await cmd('b failure');
    const text = document.querySelector(`[data-id="${cards[2].id}"] .agent-warning`)?.textContent;
    assert(text?.includes('找不到原始记录'), 'missing recovery advice');
    await fit();
    await snapshot('02-blocked');
  } else if (config.phase === 5) {
    await cmd('b failure');
    await press('i');
    await attached();
    await until(() => term.text().includes('pi · resumed'), 'exact Pi history restored');
    await send('ok');
    await expect(cards[2], 'done');
    await back();
    await cmd('b 长任务');
    await confirm('restart');
    await attached();
    await until(() => term.text().includes('claude · resumed'), 'confirmed restart');
    await send('failure');
    await expect(cards[0], 'error');
    await send('ok');
    await expect(cards[0], 'done');
    await back();
    await log('restored Pi and confirmed restart', statuses());
  } else if (config.phase === 6) {
    // A slow capability probe holds the first Codex launch open. Shutting
    // down in the middle must also cancel the remaining batch.
    await confirm('shutdown');
    await until(() => cards.every(c => statusOf(c) === 'saved'), 'initial shutdown');
    await confirm('resume all');
    await until(() => rt.starting.has(cards[3].id), 'Codex launch pending');
    await confirm('shutdown');
    await until(() => !rt.starting.size && cards.every(c => statusOf(c) === 'saved'), 'cancel batch');
    await wait(1300);
    assert(cards.every(c => statusOf(c) === 'saved'), 'a late resume survived shutdown');
    await log('shutdown cancelled outstanding resume jobs', statuses());
  } else if (config.phase === 7) {
    const early = await open('codex', '首条消息');
    await until(() => term.text().includes('codex · ready') && snaps.get(early.id)?.exists, 'first poll');
    assert(!early.sid, 'unexpected session ID before first message');
    await send('ok');
    await until(() => term.text().includes('reply complete'), 'first reply');
    await back();
    await confirm('kill');
    await expect(early, 'saved', () => early.sid);
    const sid = early.sid;
    await press('Z', { code:'KeyZ', shiftKey:true });
    await attached();
    const { reader } = window.__vc;
    const restore = document.getElementById('restore');
    assert(rt.view.inCard && restore.textContent.includes('正在恢复'), 'visible cold start');
    document.querySelector('#tabs [data-conversation]').click();
    await until(() => reader.source === 'log' && !reader.loading, 'saved chat before first frame');
    assert(reader.text.includes('ok') && !term.term && !restore.textContent, 'only saved text while detached');
    await press('i');
    await attached();
    assert(rt.view.inCard && rt.view.id === early.id, 'return to original zoom');
    await log('REATTACHED', 'before first frame');
    await until(() => term.text().includes('codex · resumed') && !restore.textContent, 'resume after immediate stop');
    assert(early.sid === sid, 'identity lost on immediate stop');
    await back();
    await log('first-turn stop and resume', statuses());
  } else if (config.phase === 8) {
    const a = await open('codex');
    await send('twin-a');
    await back();
    const b = await open('codex');
    assert(!a.sid && !b.sid, 'bound before the simultaneous first turns');
    await send('twin-b');
    await expect(a, 'done', () => a.sid && a.title === 'twin-a');
    await expect(b, 'interrupted', () => b.sid && b.title === 'twin-b');
    assert(a.sid !== b.sid, 'same ID on two simultaneous first turns');
    await back();
    assert(a.completedAt === snaps.get(a.id).eventAt && a.completedAt > a.readThrough, 'missing background Codex reply');
    assert(!b.completedAt, 'interrupted Codex was counted as a reply');
    await press('['); await press('u');
    assert(state.cur === a.id && a.completedAt > a.readThrough, 'unread jump acknowledged a reply');
    await log('two simultaneous Codex rollouts', [a.title, statusOf(a), b.title, statusOf(b)]);
  }
}
