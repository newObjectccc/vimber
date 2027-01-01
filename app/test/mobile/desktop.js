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
      // The banner can appear several seconds before the interactive review.
      // Only send Esc once its explicit skip action is visible.
      const review = () => /Continue without trusting|Hooks need review/.test(term.text());
      const input = () => !review() && /for shortcuts|context left|Ask Codex|^(?:›|>)\s+/m.test(term.text());
      await until(() => review() || input(), 'Codex interactive prompt or hook review', 30000);
      await wait(1500);
      if (review()) {
        await expect(card, 'waiting');
        await until(() => /esc\s+skip/i.test(term.text()), 'Codex skip action');
        term.send('\x1b');
        await until(input, 'continue without trusting optional hooks', 18000);
        await log('Codex', 'skipped optional hook review');
      }
    } else if (agent === 'grok') await until(() => /Ctrl\+[x.]:shortcuts/.test(term.text()), 'Grok ready', 30000);
    else await until(() => snaps.get(card.id)?.event === 'SessionStart', 'CLI ready');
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
  await until(() => panel.querySelector('img.qr')?.naturalWidth > 0, 'QR image');
  // WKWebView can report a loaded image before its pixels enter a snapshot.
  // Allow it to paint, but don't hang if the window is covered and frames pause.
  const image = panel.querySelector('img.qr');
  await image.decode();
  await Promise.race([
    new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    wait(750),
  ]);
  assert(image.isConnected && image.complete, 'pairing image is still visible');
  if (!config.installed || config.approval) panel.querySelectorAll('[type=checkbox]')[1].click();
  const qr = image.getBoundingClientRect();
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
    if (config.approval) return screen.includes('review deny') && statusOf(c) === 'done';
    if (!config.installed && c.agent === 'claude') return screen.includes('Decision deny');
    return (config.installed ? screen.includes('Pocket ' + c.agent) : screen.includes('LOCAL_REPLY_OK')) && statusOf(c) === 'done';
  }), 'mobile replies', 75000);
  if (config.features || config.turns) {
    await cmd('mobile');
    await until(() => button('权限'), 'edit device permissions');
    button('权限').click();
    await until(() => button('保存权限'), 'permissions');
    const grant = text => [...panel.querySelectorAll('.grants label')]
      .find(label => label.textContent.trim().startsWith(text)).querySelector('input');
    for (const text of config.turns ? ['中断回复与立即发送', '发送图片和文件'] : ['发送图片和文件', '下载 Agent 回复中的 APK', '新建、收起', '删除卡片', '预览 Agent 回复中的 HTML', '预览会话图片']) {
      const flag = grant(text);
      assert(!flag.checked && !flag.disabled, 'new permission defaults to off');
      flag.click();
      await wait(100);
    }
    if (config.projectRoot) {
      const flag = grant('允许添加项目');
      assert(!flag.checked, 'a paired device must not inherit directory access');
      flag.click();
      await until(() => panel.querySelector('[aria-label="允许添加项目的文件夹"]'), 'project grant path');
      const field = panel.querySelector('[aria-label="允许添加项目的文件夹"]');
      field.value = config.projectRoot;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(100);
    }
    await snapshot('permissions');
    button('保存权限').click();
    await until(() => button('完成'), 'saved');
    button('完成').click();
  }
  // Desktop completion can precede the phone's last transcript refresh.
  // Revoke only after the phone has verified the reply and any hook result.
  const deadline = Date.now() + (config.features || config.turns || config.questions ? 180000 : 30000) + config.extraTime * 1000;
  const verified = async () => (await invoke('project_paths', { root: config.cwd, input: '.phone-verified' }))
    .includes('.phone-verified');
  while (!(await verified())) {
    assert(Date.now() < deadline, 'phone did not verify the last reply');
    if ((config.features || config.turns || config.questions) && Date.now() % 2500 < 180) await log('waiting for mobile checks');
    await wait(150);
  }
  assert(state.cards.every((c, i) => c.sid === saved[i]), 'session ID changed');
  if (config.projectRoot) {
    assert(state.ws === config.cwd, 'mobile must not change desktop project');
    assert(state.workspaces.length === 2 && state.workspaces[1].name === '旅行相册', 'registered one project');
  }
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
