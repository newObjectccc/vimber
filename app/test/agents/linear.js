// Loaded by run.py's WKWebView driver. No access to the user's Linear or CLI accounts.
async function run() {
  const $ = q => document.querySelector(q);
  const css = q => getComputedStyle($(q));
  const ui = window.__vc.plugins;
  const s = ui.linear;
  const meta = key => press(key, {metaKey:true});
  const text = () => $('#station').innerText;
  const enterStation = async () => {
    await press(' '); await press('w');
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
  assert(css('.ls-list').borderRightWidth==='0px' && css('.ls-comment').borderLeftWidth==='0px', 'queue and comment dividers');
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
  assert(css('.cm-fat-cursor').backgroundColor===css('#station').caretColor, 'Vim block cursor must use the app cursor');
  await press('Escape');
  assert(!s.edit && s.visible,'second Esc should return to the flow');
  await press('c'); await meta('Enter');
  await until(() => s.edit?.doc === 'acceptance', 'second document');
  await type('## 全键盘验收\n- [ ] 快速输入后清空，旧请求不能覆盖列表。\n- [ ] 连按两次 Esc，焦点回到搜索前的位置。');
  await meta('i');
  assert(s.referencing && $('[data-ls-reference]').innerText.includes('取消上次请求'), 'reference focus and consensus');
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
