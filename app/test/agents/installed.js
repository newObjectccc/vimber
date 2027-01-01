// Opt-in smoke test for the locally installed agent binaries. The only
// responses in this workspace are from provider.py on 127.0.0.1.
async function run() {
  const agents = ['codex', 'codex', 'pi', 'claude'];
  const prompt = i => 'Local test ' + agents[i] + ' ' + i;
  const text = () => term.text();
  const snap = card => snaps.get(card.id);
  const codexReady = async card => {
    // This lifecycle fixture has no linked documents. Exercise the optional
    // review screen without granting trust to any hook.
    const review = () => /Continue without trusting|Hooks need review/.test(text());
    const ready = config.phase === 1 ? /Ask Codex|OpenAI Codex/ : /LOCAL_REPLY_OK/;
    await until(() => review() || ready.test(text()), 'Codex ready');
    await wait(650);
    if (review()) {
      await expect(card, 'waiting');
      term.send('\x1b');
      await until(() => !review(), 'skip optional hooks');
      await log('Codex', 'hook review skipped');
    }
  };
  const submit = async line => {
    // A burst of text and Enter is deliberately interpreted as a multiline
    // paste by some TUIs. Wait until the input has been committed.
    term.send(line);
    await until(() => text().includes(line), 'input: ' + line);
    await wait(850);
    term.send('\r');
  };
  const interrupt = async card => {
    await log('HOLD', card.agent);
    await submit('Pause local request');
    await expect(card, 'working');
    const started = Date.now();
    await wait(card.agent === 'codex' ? 13500 : 1800);
    assert(statusOf(card) === 'working', 'premature end before Escape');
    terminalKey('Escape', 27);
    await expect(card, 'interrupted');
    assert(card.interruptedAt >= started, 'Escape missed the xterm handler');
    await log('interrupted', [card.agent, snap(card).event, Date.now() - started]);
    if (card.agent === 'claude') {
      // Claude puts the cancelled input back in its composer.
      term.send('\x15');
      await wait(300);
    }
  };
  const questions = async card => {
    await log('ASK', 1);
    await submit('Ask twice');
    for (const n of [1, 2]) {
      const before = card.answeredAt || 0;
      await expect(card, 'waiting', () => snap(card)?.eventAt > before
        && snap(card).hook?.tool_name === 'AskUserQuestion' && text().includes('Choose local option ' + n + '?'));
      await log('question', [n, snap(card).event, statusOf(card)]);
      if (n === 1) { await log('ASK', 2); await wait(350); }
      else await snapshot('05-second-question');
      terminalKey('Enter', 13);
      assert(card.answeredAt > before, 'answer missed the xterm handler');
    }
    await expect(card, 'done', () => text().includes('Choose local option 2? → One'));
  };
  const reply = async (card, line, code = 200) => {
    const before = snap(card)?.eventAt || 0;
    const previous = (text().match(/LOCAL_REPLY_OK/g) || []).length;
    await log('HTTP', code);
    await submit(line);
    const expected = code === 200 ? 'done' : 'error';
    await expect(card, expected, () => card.sid && snap(card)?.eventAt > before && !snap(card).warning, 30000);
    if (code === 200) {
      await until(() => (text().match(/LOCAL_REPLY_OK/g) || []).length > previous, 'mock reply');
    } else {
      if (card.agent === 'claude' && config.legacyClaude) {
        assert(snap(card).event === 'Stop' && /API Error: 401/i.test(text()), 'legacy 401 screen fallback');
      } else {
        assert(snap(card).hook?.error === 'authentication_failed', '401 error category');
      }
    }
    await log('turn', [card.agent, card.title, snap(card).event, expected]);
  };
  if (config.phase === 1) {
    await cmd('add ' + config.cwd);
    await until(() => state.ws === config.cwd, 'empty workspace');
    for (const [i,agent] of agents.entries()) {
      const c = await open(agent);
      if (agent === 'claude') {
        await until(() => /Yes, I trust this folder|1\. Yes, proceed|Claude Code v/.test(text()), 'Claude startup');
        if (/Yes, I trust this folder|1\. Yes, proceed/.test(text())) {
          assert(text().includes(config.cwd), 'only interact with our temporary empty fixture folder');
          await expect(c, 'waiting');
          if (/❯ (?:2\. )?No, exit/.test(text())) term.send('\x1b[B');
          await until(() => /❯ (?:Yes, I trust this folder|1\. Yes, proceed)/.test(text()), 'test workspace selected');
          term.send('\r');
        }
      }
      if (agent === 'codex') await codexReady(c);
      else await until(() => snap(c)?.event === 'SessionStart', agent + ' hook');
      await wait(750);
      await reply(c, prompt(i));
      assert(c.title === prompt(i), 'wrong first prompt');
      if (agent === 'claude' && !config.legacyClaude) await questions(c);
      if (i !== 1) {
        await interrupt(c);
        await reply(c, 'Test local failure ' + i, 401);
        await reply(c, 'Retry local request ' + i);
      }
      await back();
    }
    await fit();
    await snapshot('03-real');
  } else if (config.phase === 2) {
    assert(state.cards.length === 4 && state.cards.every(c => snap(c)?.exists), 'relaunch');
  } else {
    await confirm('shutdown');
    await until(() => state.cards.every(c => statusOf(c) === 'saved'), 'shutdown');
    await confirm('resume all');
    await until(() => state.cards.every(c => snap(c)?.exists && !snap(c).dead), 'all started');
    for (const [i,c] of state.cards.entries()) {
      await cmd('b ' + (i + 1));
      const zoom = i === 1;
      if (zoom) await press('Z', { code:'KeyZ', shiftKey:true });
      else await press('i');
      await attached();
      if (c.agent === 'codex') await codexReady(c);
      await until(() => text().includes(prompt(i)) && text().includes('LOCAL_REPLY_OK'), 'original chat: ' + i, 30000);
      if (c.agent === 'codex') {
        const { reader } = window.__vc;
        assert(!text().includes(prompt(1 - i)), 'Codex switched history');
        assert(!document.getElementById('restore').textContent, 'loading screen obscures the CLI');
        if (zoom) document.querySelector('#tabs [data-conversation]').click();
        else await press('U', { code:'KeyU', metaKey:true, shiftKey:true });
        await until(() => rt.mode === 'read' && reader.source === 'log', 'saved chat');
        assert(reader.text.includes(prompt(i)) && !reader.text.includes(prompt(1 - i)), 'wrong saved chat');
        await press('i');
        await attached();
        assert(rt.view.id === c.id && rt.view.inCard === zoom, 'return to the same card and view');
        await until(() => text().includes('LOCAL_REPLY_OK'), 'live pane after reading');
      }
      await wait(850);
      await reply(c, 'Continue local test ' + i);
      await back();
    }
    const droid = await open('droid', 'Droid 登录');
    await expect(droid, 'waiting', () => /login with your Factory account/i.test(text()), 35000);
    assert(!droid.sid, 'no ID before sign-in');
    await log('Droid', 'login prompt detected; no model request');
    await back();
    await fit();
    await snapshot('04-real-resumed');
  }
}
