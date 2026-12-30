async function run() {
  const dock = selector => document.querySelector('.html-dock ' + selector);
  const button = () => dock('[data-action=choose]');
  const show = async () => {
    await press('p', { metaKey:true });
    await until(button, 'HTML chooser');
  };

  if (config.phase === 1) {
    await open('helper', 'Choosers');
    await show();
    button().click();
    assert(button().disabled, 'one chooser at a time');
    await until(() => !button().disabled, 'cancel');
    assert(document.activeElement === button() && !dock('.html-error'), 'cancel changes nothing');
    for (const name of ['first.html', 'second.html']) {
      button().click();
      await until(() => dock('.html-page.ready') && dock('strong').textContent === name, 'preview ' + name);
      const id = new URL(dock('iframe').src).pathname.split('/')[1];
      const source = await invoke('html_preview_source', { client:term.client, id });
      assert(source === '<h1>' + name + '</h1>', 'the chosen file');
      dock('[data-action=list]').click();
      await until(button, 'back to the list');
    }
    await press('Escape');
    assert(await invoke('choose_project') === null, 'no project');
    assert(await invoke('choose_project') === config.files, 'chosen project');
    assert(await invoke('choose_plugin_file', { bundle:true }) === null, 'no package');
    const file = await invoke('choose_plugin_file', { bundle:true });
    assert(file.name === 'panel.vimber' && file.content === '{}', 'chosen package');
    await log('choosers', 'cancel, repeat and all three kinds of file');
    return back();
  }

  await log('REPLACE');
  while (!(await invoke('complete_dir', { input:config.files + '/repl' })).length) await wait(50);
  for (const [language, advice] of [['zh-CN', '重新打开 Vimber'], ['en', 'reopen Vimber']]) {
    if (state.language !== language) await cmd('language ' + language);
    await press('i');
    await attached();
    await show();
    button().click();
    await until(() => dock('.html-error')?.textContent.includes(advice), 'advice in ' + language);
    assert(!button().disabled, 'can try again');
    await snapshot('html-' + language);
    await press('Escape');
    for (const [command, args] of [['choose_project'], ['choose_plugin_file', { bundle:true }]]) {
      const reason = await invoke(command, args).then(() => '', String);
      assert(reason.includes(advice), command + ' ' + reason);
    }
    await send('alive ' + language);
    await until(() => term.text().split('alive ' + language).length > 2, 'the session still answers');
    await back();
  }
  await log('replaced', 'clear advice, no crash');
}
