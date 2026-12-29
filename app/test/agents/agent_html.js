async function run() {
  const dock = () => document.querySelector('.html-dock');
  const toggle = () => document.querySelector('[data-html-preview]');
  const frame = () => dock()?.querySelector('iframe');
  const ready = () => dock()?.querySelector('.html-page.ready');
  const choices = () => [...document.querySelectorAll('.html-files [data-index]')];
  const denied = async (name, args) => {
    const ok = await invoke(name, args).then(() => true, () => false);
    assert(!ok, 'forbidden ' + name);
  };
  let scripts = 0, stale;
  addEventListener('message', e => {
    if (e.data?.test === 'interactive') scripts += e.data.ipc ? 1000 : 1;
  });

  if (config.installed) {
    for (const agent of ['pi', 'claude']) {
      const c = await open(agent);
      if (agent === 'claude') {
        await until(() => /Yes, I trust this folder|1\. Yes, proceed|Claude Code v/.test(term.text()), 'Claude ready');
        if (/Yes, I trust this folder|1\. Yes, proceed/.test(term.text())) {
          assert(term.text().includes(config.cwd), 'our disposable workspace');
          await expect(c, 'waiting');
          // Recent CLIs redraw the trust screen once during startup.
          await wait(1200);
          if (/❯ (?:2\. )?No, exit/.test(term.text())) term.send('\x1b[B');
          await until(() => /❯ (?:Yes, I trust this folder|1\. Yes, proceed)/.test(term.text()), 'workspace');
          term.send('\r');
        }
      }
      await until(() => snaps.get(c.id)?.event === 'SessionStart', agent + ' session');
      await wait(900);
      term.send('Show local HTML report');
      await wait(750);
      term.send('\r');
      await until(() => c.sid && term.text().includes('REVIEW_OK'), agent + ' reply', 35000);
      await expect(c, 'done');
      const files = await invoke('list_html_previews', { client:term.client });
      await log(agent, files.map(file => [file.label, file.link]));
      assert(files.length === 1 && files[0].label === '发布检查', agent + ' verified link');
      await press('p', { metaKey:true });
      await until(() => choices().length === 1, 'list ' + agent);
      choices()[0].click();
      await until(ready, agent + ' page');
      assert(document.getElementById('mode').textContent === 'HTML', 'keyboard guide for page');
      await snapshot('installed-' + agent);
      await press('Escape');
      assert(!dock() && rt.mode === 'session' && !scripts, 'back to ' + agent);
      await until(() => term.text().includes('发布检查'), 'link visible');
      await wait(350);
      terminalClick('发布检查');
      await until(ready, agent + ' rendered link');
      await log('label', agent);
      await back();
    }
    return;
  }

  for (const agent of config.agents) {
    const card = await open(agent, '发布检查 · ' + agent);
    const client = term.client, link = '.report/' + agent + '/index.html';
    await until(() => term.text().includes(link), 'plain text ' + agent);
    assert(toggle() && !dock(), agent + ' HTML entry');
    const items = await invoke('list_html_previews', { client });
    await log('offers', [agent, items.map(f => [f.link, f.label])]);
    assert(items.length === 2 && items.some(f => f.link === link), 'only visible local files');
    await denied('open_html_preview', { client, id:config.cwd + '/unlinked.html' });
    if (stale) await denied('open_html_preview', { client, id:stale });
    stale = items[0].id;
    terminalClick(link, agent === 'codex');
    await until(ready, 'terminal path ' + agent);
    const src = frame().src, key = new URL(src).pathname.split('/')[1];
    assert(src.startsWith('vimber-preview://') && !src.includes(config.cwd) && !scripts, 'static, opaque');
    await denied('html_preview_source', { client:client + 1, id:key });
    assert((await invoke('html_preview_source', { client, id:key })).includes(agent + ' ·'), 'correct source');
    if (agent === 'helper') {
      await snapshot('01-cli');
      dock().querySelector('.html-page-interact').click();
      await until(() => scripts === 1 && ready(), 'explicit interaction');
      const live = frame();
      await press('Enter', { metaKey:true });
      assert(dock().classList.contains('expanded') && frame() === live, 'expand without reload');
      await snapshot('02-expanded');
      await press('Escape');
      assert(!dock().classList.contains('expanded') && frame() === live, 'collapse');
      const session = document.getElementById('session');
      const width = session.style.width;
      session.style.width = '650px';
      const stacked = () => {
        const terminal = document.getElementById('term').getBoundingClientRect();
        const preview = dock().getBoundingClientRect();
        return terminal.height > 0 && terminal.bottom <= preview.top && preview.height > 100;
      };
      await until(stacked, 'narrow layout');
      await snapshot('05-narrow');
      await press('Enter', { metaKey:true });
      await press('i', { metaKey:true });
      assert(stacked() && document.activeElement === term.term.textarea, 'reveal terminal on focus');
      assert(ready() && frame() === live && scripts === 1, 'layout preserves interaction');
      session.style.width = width;
      await wait(350);
      dock().querySelector('.html-page-bar button').click();
      await until(() => dock()?.querySelector('pre')?.textContent.includes('<script>'), 'source');
      await snapshot('03-source');
      dock().querySelector('.html-page-bar button').click();
      assert(frame() === live && scripts === 1, 'view same page');
      const unrelated = await invoke('list_html_previews', { client, label:'unrelated' });
      assert(unrelated.length === 0, 'unrelated style must not change the reload handle');
      dock().querySelector('[data-action=reload]').click();
      await until(() => ready() && frame().src !== src, 'reloaded page');
      await denied('html_preview_source', { client, id:key });
      assert(scripts === 1, 'reload resets permission');
      scripts = 0;
      await press('i', { metaKey:true });
      assert(document.activeElement === term.term.textarea, 'focus terminal next to preview');
      await send('keep-working');
      await until(() => term.text().includes('received keep-working'), 'still interactive');
      assert(ready(), 'preview survives new output');
      dock().querySelector('[data-action=close]').click();
    } else {
      await press('Escape');
    }
    assert(!dock() && term.client === client && document.activeElement === term.term.textarea, 'terminal focus');
    await denied('html_preview_source', { client, id:key });
    await press('p', { metaKey:true });
    await until(() => choices().length === 2, 'chooser');
    await press('j');
    assert(document.activeElement === choices()[1], 'keyboard selection');
    if (agent === 'helper') await snapshot('04-choices');
    await press('k');
    assert(document.activeElement === choices()[0], 'keyboard selection up');
    choices()[0].click();
    await until(ready, 'other file');
    assert(dock().querySelector('.html-page-interact').hidden, 'static file');
    dock().querySelector('[data-action=list]').click();
    await until(() => choices().length === 2, 'return to list');
    await press('Escape');
    assert(!dock() && term.client === client && byId(state.cur) === card, 'same session');
    toggle().click();
    await until(() => choices().length === 2, 'open before detach');
    await back();
    assert(!dock(), 'detach removes preview');
    await denied('list_html_previews', { client });
    if (agent === 'helper') {
      await press('Z', { code:'KeyZ', shiftKey:true });
      await attached();
      await until(() => toggle() && rt.view?.inCard, 'zoomed card entry');
      toggle().click();
      await until(() => choices().length === 2, 'zoomed card pages');
      choices()[0].click();
      await until(ready, 'zoomed card preview');
      await snapshot('06-card');
      await press('Escape');
      await send('titles');
      await until(() => term.text().includes('more.html'), 'three rendered links');
      terminalClick('同名报告');
      await until(() => choices().length === 2, 'narrow down two pages with the same label');
      assert(choices().every(el => el.querySelector('b').textContent === '同名报告'), 'only matching labels');
      assert(new Set(choices().map(el => el.title)).size === 2, 'distinct file destinations');
      await snapshot('07-duplicate');
      choices()[0].click();
      await until(ready, 'selected by path');
      terminalClick('新的页面');
      await until(() => ready() && dock().querySelector('strong').textContent === 'more.html', 'open next link in place');
      await log('labels', 'duplicate names disambiguated and switched without closing');
      await back();
      assert(!dock(), 'zoom detach');
    }
    await log('ok', agent);
  }
}
