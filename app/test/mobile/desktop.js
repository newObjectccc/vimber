async function run() {
  const panel = document.querySelector('#mobile-panel');
  const button = text => [...panel.querySelectorAll('button')].find(b => b.textContent.trim() === text);
  await cmd('add ' + config.cwd);
  await until(() => state.ws === config.cwd, 'fixture project');
  for (const agent of config.agents) {
    const card = await open(agent);
    if (config.installed && agent === 'claude') {
      const text = () => term.text();
      await until(() => /Yes, I trust this folder|1\. Yes, proceed|Claude Code v/.test(text()), 'Claude startup');
      if (/Yes, I trust this folder|1\. Yes, proceed/.test(text())) {
        assert(text().includes(config.cwd), 'only our temporary fixture project');
        await expect(card, 'waiting');
        await wait(800);
        if (/❯ (?:2\. )?No, exit/.test(text())) term.send('\x1b[B');
        await until(() => /❯ (?:Yes, I trust this folder|1\. Yes, proceed)/.test(text()), 'test workspace selected');
        term.send('\r');
      }
    }
    if (agent === 'codex') {
      // No consensus is linked in this fixture. Skip the optional hook review.
      const review = () => /Continue without trusting|Hooks need review/.test(term.text());
      await until(() => review() || /Ask Codex|OpenAI Codex/.test(term.text()), 'Codex ready');
      await wait(650);
      if (review()) {
        await expect(card, 'waiting');
        term.send('\x1b');
        await until(() => !review(), 'skip optional hooks');
      }
    } else await until(() => snaps.get(card.id)?.event === 'SessionStart', 'CLI ready');
    await wait(800);
    const prompt = 'Desktop ' + agent;
    term.send(prompt);
    await until(() => term.text().includes(prompt), 'initial draft');
    await wait(900);
    term.send('\r');
    await expect(card, 'done', () => !!card.sid && term.text().includes('LOCAL_REPLY_OK'), 35000);
    await back();
  }
  const saved = state.cards.map(c => c.sid);
  await cmd('mobile');
  await until(() => panel.open && button('设置中继'), 'mobile panel');
  button('设置中继').click();
  await wait(250);
  panel.querySelector('[name="relay"]').value = config.url;
  panel.querySelector('[name="hostKey"]').value = config.key;
  button('保存设置').click();
  await until(() => button('配对新设备'), 'relay settings');
  button('配对新设备').click();
  await until(() => panel.querySelector('img.qr')?.complete, 'QR');
  if (!config.installed) panel.querySelectorAll('[type=checkbox]')[1].click();
  const qr = panel.querySelector('img.qr').getBoundingClientRect();
  await snapshot('pair-qr');
  await log('QR', [qr.x, qr.y, qr.width, qr.height, innerWidth]);
  await until(() => panel.querySelector('.pair-code strong'), 'pair code', 35000);
  await log('CODE', panel.querySelector('.pair-code strong').textContent);
  await snapshot('pair-confirm');
  button('数字一致，允许配对').click();
  await until(() => panel.querySelector('.device .online'), 'phone connected', 22000);
  await snapshot('paired');
  button('完成').click();
  await wait(300);
  await until(() => state.cards.every(c => {
    const screen = snaps.get(c.id)?.screen || '';
    if (!config.installed) return screen.includes('Decision deny');
    return screen.includes('Pocket ' + c.agent) && statusOf(c) === 'done';
  }), 'mobile replies', 75000);
  await wait(2200);
  assert(state.cards.every((c, i) => c.sid === saved[i]), 'session ID changed');
  await snapshot('desktop-replies');
  await cmd('mobile');
  await until(() => button('撤销访问'), 'revoke access');
  button('撤销访问').click();
  await wait(200);
  button('确认撤销').click();
  await until(() => !panel.querySelector('.device'), 'revoked');
  await wait(1000);
  button('完成').click();
  await wait(250);
  await log('IDs', 'all original session IDs retained');
}
