// Loaded by run.py's WKWebView driver. No access to the user's Linear or CLI accounts.
async function run() {
  const $ = q => document.querySelector(q);
  const css = q => getComputedStyle($(q));
  // Like the settings fixture, let CodeMirror draw actual caret layers
  // when WKWebView suspends the frame clock on a sleeping display.
  if (document.hidden) {
    window.requestAnimationFrame = fn => setTimeout(() => fn(performance.now()),16);
    window.cancelAnimationFrame = id => clearTimeout(id);
    await log('Hidden WebView: using timers for screenshot frames');
  }
  const ui = window.__vc.plugins;
  if (config.phase === 'remove-driver' || config.phase === 'without-driver') {
    if (config.phase === 'remove-driver') {
      await cmd('plugins');
      const selector = '[data-op="driver-remove"][data-id="work-station"]';
      await until(() => $(selector),'remove control');
      $(selector).click();
      await until(() => ui.dialog.open,'uninstall confirmation');
      ui.dialog.querySelector('form').requestSubmit();
      await until(() => !ui.dialog.open && !ui.registry.byCommand('work'),'uninstalled');
      await press('Escape');
    }
    assert(!ui.registry.byCommand('work') && !ui.drivers.has('linearPipeline'),'driver still mounted');
    assert(state.cards.length === 2 && state.cards.every(c => ui.canvas.linked(c) && ui.canvas.rule(c).strict),
      'removing a plugin must preserve both card links and strict resume policy');
    const selected = state.cur;
    const card = byId(selected);
    assert(card?.sid, 'selected session ID required');
    await press('i');
    await attached();
    assert(rt.view.id === selected && byId(selected).sid === card.sid, 'incorrect session after uninstall');
    await back();
    await snapshot('native-' + config.phase);
    return;
  }
  const s = ui.forSpec(ui.registry.byKey('w')).inspect();
  // Full discussions use a separate read. Keep this synthetic account local.
  const rpc = ui.rpc.bind(ui);
  ui.rpc = (op,args) => op === 'linearComments'
    ? Promise.resolve([{id:'fixture',author:'Fixture',body:s.row.item.lastComment || '',createdAt:s.row.item.updated}])
    : rpc(op,args);
  const meta = key => press(key, {metaKey:true});
  const text = () => $('#station').innerText;
  const enterStation = async () => {
    // Dispatch both keys before a background WKWebView can receive a blur
    // from another test window and legitimately cancel the pending leader.
    await Promise.all([press(' '),press('w')]);
    await until(() => s.visible, 'Space w');
  };
  const type = async body => {
    await until(() => document.activeElement?.matches('.cm-content'), 'Markdown focus');
    assert(document.execCommand('insertText',false,body), 'keyboard text input');
    await wait(160);
  };
  await enterStation();
  assert(css('.ls-station').backgroundColor==='rgba(0, 0, 0, 0)', 'extra background over the shared page');
  if (config.phase === 'first') {
    assert(text().includes('授权 Linear') && !/Outlook|飞书|API Key|粘贴|示例/.test(text()), 'unexpected first actions');
    await snapshot('native-welcome');
    await press('Escape');
    return;
  }
  await until(() => s.rows.length > 0, 'assigned issues');
  if (config.phase === 'baseline') {
    assert(!s.count,'initial import was marked unread');
    await press('j');
    assert(s.row.item.code === 'AT-420', 'select fixture');
    await press('l');
    assert($('.ls-body h2')?.textContent === '目标和范围' && $('.ls-body ul ul') && $('.ls-body pre code') &&
      $('.ls-body table') && $('.ls-body .ls-task') && $('.ls-discussion .ls-md strong'), 'rich issue and comment');
    assert(!/linear-image|signature=/.test(text()) && !$('.ls-body img'), 'no raw metadata or third-party request');
    await snapshot('native-issue-markdown');
    const detail = $('[data-ls-detail]');
    if (detail.scrollHeight > detail.clientHeight) {
      await press('d',{ctrlKey:true});
      assert(detail.scrollTop > 0, 'scroll expanded Markdown');
    }
    await press('j');
    const preview = $('.ls-body.compact');
    assert(!s.expanded && preview && !$('[data-ls-detail]').scrollTop, 'switching Issue resets reading position');
    const previewHeight = preview.clientHeight;
    assert(preview.querySelectorAll('tbody tr').length === 12 &&
      previewHeight < parseFloat(css('.ls-body').lineHeight) * 5, 'long tables respect the preview clamp');
    await press('l');
    assert($('.ls-body.expanded').clientHeight > previewHeight * 2 && $('.ls-body tbody tr:last-child').innerText.includes('12'),
      'the expanded table shows every row');
    await press('k'); await press('l');
    await press('p'); await press('j'); await press('Enter');
    const field = $('[data-ls-folder]');
    const change = value => {
      field.value = value;
      field.dispatchEvent(new Event('input',{bubbles:true}));
    };
    const selected = () => $('#ls-folders [aria-selected=true] span')?.textContent;
    change('~/Wor');
    change('~/Workspace');
    await until(() => $('#ls-folders')?.children.length === 7, 'folder suggestions without slash');
    assert(!selected() && !/notes.md|hidden/.test($('#ls-folders').innerText), 'only visible directories');
    await press('p',{ctrlKey:true});
    assert(selected() === '工程 A' && document.activeElement === field, 'previous wraps and keeps focus');
    assert($('.ls-dir-help span').textContent === selected(), 'show Enter target');
    await snapshot('native-folders');
    await log('ADD_FOLDER');
    await until(() => {
      // A covered CI window resumes its directory refresh on focus.
      if (!document.hasFocus()) window.dispatchEvent(new Event('focus'));
      return $('#ls-folders').innerText.includes('Another project');
    }, 'observe a folder created outside Vimber', 6000);
    assert(selected() === '工程 A' && document.activeElement === field, 'a live refresh keeps the chosen path');
    await log('LIVE_FOLDER', {count:$('#ls-folders').children.length, selected:selected()});
    await press('Tab');
    await until(() => $('#ls-folders')?.innerText.includes('示例'), 'enter a directory');
    await press('w',{ctrlKey:true});
    await until(() => field.value === '~/Workspace/' && $('#ls-folders')?.children.length === 8, 'parent folder');
    change('~/Workspace/notes.md');
    await meta('Enter');
    await until(() => $('.vc-dialog-error')?.textContent.includes('不是目录'), 'reject a file');
    change('~/Workspace/工程');
    await until(() => selected() === '工程 A', 'Chinese prefix');
    await press('Enter',{metaKey:true,isComposing:true});
    assert(ui.dialog.open && state.workspaces.length === 1, 'composition must not confirm a project');
    await meta('Enter');
    await until(() => !ui.dialog.open && s.target?.workspace.endsWith('/工程 A') && s.docs, 'choose the selected folder');
    assert(state.linearProjects[s.row.id] === s.target.workspace && !state.cards.length, 'bind only this issue');
    await press('k');
    assert(s.target.workspace === config.cwd, 'original project is unchanged');
    await press('Escape');
    return;
  }
  if (config.phase === 'partial') {
    await until(() => s.launch?.work.startedAt && !s.launch.check.startedAt, 'recover previous work');
    assert(state.cards.length === 1 && text().includes('只启动验收'),'only one missing session');
    const work = s.launch.work.card;
    await snapshot('native-retry');
    await meta('Enter');
    await press('Enter', {metaKey:true, repeat:true});
    await until(() => s.launch?.check.startedAt && !s.sending && !s.launch.error, 'retry only listener');
    await until(() => state.cards.length === 2 && text().includes('验收记录'), 'reply after retry',50000);
    assert(s.launch.work.card === work, 'changed existing executor');
    await press('Escape');
    return;
  }
  if (config.phase === 'reopen') {
    await until(() => s.launch && text().includes('验收记录'), 'previous result');
    assert(s.launch.issue === 'a'.repeat(64), 'lost issue after removal');
    assert(state.cards.length === 2 && s.launch.check.startedAt && !s.launch.error, 'duplicate or missing sessions');
    await snapshot('native-return');
    await press('Escape');
    return;
  }
  await until(() => s.docs,'Markdown drafts');
  const listTint = css('.ls-list').backgroundColor;
  assert(css('.ls-list').borderRightWidth==='0px' && css('.ls-discussion').borderLeftWidth==='0px', 'queue and comment dividers');
  assert(s.count === 2 && text().includes('高 → 紧急') && text().includes('1 条新评论'), 'missing Linear delta');
  await snapshot('native-activity');
  await press('j'); assert(s.row.item.code === 'AT-420','select next');
  await press('k'); assert(s.row.item.code === 'AT-421','select previous');
  await press('/');
  const input = $('[data-ls-search]');
  input.value = '420'; input.dispatchEvent(new Event('input',{bubbles:true}));
  assert(document.activeElement === input && s.filtered.length === 1,'live filtering focus');
  await press('Escape');
  await press('k');
  await until(() => s.docs && s.row.item.code === 'AT-421', 'clear query');
  await press('p');
  await press('Enter');
  await press('e'); await press('a');
  assert(s.agents.work !== 'codex' && s.agents.check !== 'codex','switch agents');
  for (const k of ['e','a']) for (let i=1; i<s.available.length; i++) await press(k);
  assert(s.agents.work === 'codex' && s.agents.check === 'codex','choose Codex');
  await press('c');
  await type('## 目标\n清空搜索后只保留最近会话，取消上次请求。');
  await press('Enter', {metaKey:true, isComposing:true});
  assert(s.edit?.doc === 'consensus', 'composition submitted draft');
  await wait(520);
  assert(text().includes('已保存到本机'), 'draft autosave');
  await snapshot('native-consensus');
  assert(css('.cm-editor').fontSize===css('#station').fontSize &&
    css('.cm-scroller').fontFamily===css('#station').fontFamily, 'plugin editor font');
  assert(css('.ls-editor').backgroundColor===listTint, 'editor tint');
  assert(css('.cm-cursor').borderLeftColor===css('#station').caretColor, 'insert cursor must use the app cursor');
  await press('Escape');
  assert(s.edit && s.mode === 'normal','Esc should first enter Vim normal mode');
  await until(() => $('.cm-fat-cursor'), 'Vim block cursor');
  const focused = !!$('.cm-editor.cm-focused');
  assert(focused || !document.hasFocus(), 'the editor lost focus inside an active window');
  const cursor = css('.cm-fat-cursor');
  const color = focused ? cursor.backgroundColor : cursor.outlineColor;
  assert(color === css('#station').caretColor && (focused || cursor.outlineStyle === 'solid'),
    'Vim block cursor must use the app cursor ' + JSON.stringify({focused,color,caret:css('#station').caretColor}));
  await log('CURSOR',focused ? 'focused fill' : 'inactive outline');
  await press('Escape');
  assert(!s.edit && s.visible,'second Esc should return to the flow');
  await press('c'); await meta('Enter');
  await until(() => s.edit?.doc === 'acceptance', 'second document');
  await type('## 全键盘验收\n- [ ] 快速输入后清空，旧请求不能覆盖列表。\n- [ ] 连按两次 Esc，焦点回到搜索前的位置。');
  await meta('i');
  assert(s.referencing && $('[data-ls-reference]').innerText.includes('取消上次请求'), 'reference focus and consensus');
  assert($('.ls-reference .ls-md h2')?.textContent === '目标', 'Markdown in read-only reference');
  assert(css('.ls-reference').boxShadow==='none' && css('.ls-reference').borderLeftWidth==='0px', 'reference focus stripe');
  await press('j'); await press('Escape');
  assert(document.activeElement.matches('.cm-content') && s.mode === 'insert', 'reference returns focus');
  await snapshot('native-acceptance');
  await meta('Enter');
  await until(() => !s.edit && s.step === 'launch', 'ready');
  assert(state.cards.length === 0, 'editor key sent a prompt');
  assert($('.ls-doc-body').innerText.includes('取消上次请求'), 'heading obscured real content');
  await snapshot('native-ready');
  await meta('Enter');
  await press('Enter', {metaKey:true, repeat:true});
  await until(() => !!s.launch || $('#station .vc-toast:not([hidden])')?.innerText, 'launch pair');
  assert(!s.launch?.error && s.launch, text().slice(-350));
  await log('SENT', [s.launch.work.card,s.launch.check.card]);
  await press('Escape');
  assert(!s.visible, 'leave Work Station');
  await until(() => state.cards.length === 2 && state.cards.every(c=>c.sid && statusOf(c)==='done'), 'two CLI sessions',50000);
  assert(state.cards[0].sid!==state.cards[1].sid,'reused rollout');
  await snapshot('native-canvas');
  await enterStation();
  await until(() => text().includes('验收记录') && text().includes('执行记录'), 'both answers', 9000);
  assert(!text().includes('已验收'), 'turn completion is not user acceptance');
  await snapshot('native-results');
  await press('2');
  await attached();
  assert(rt.view.id === s.launch.check.card, 'wrong acceptance terminal');
  await back();
  await enterStation();
  await press('1');
  await attached();
  assert(rt.view.id === s.launch.work.card, 'wrong execution terminal');
  await back();
  await enterStation();
  await press('v');
  assert(!s.visible && rt.mode==='normal','show both cards');
  await log('PAIR',state.cards.map(c=>[c.id,c.sid]));
}
