// Driven by linear_delegate.py with an isolated tmux server and synthetic issues.
async function run() {
  if (config.phase === 'empty') return;
  const ui = window.__vc.plugins;
  const s = ui.forSpec(ui.registry.byKey('w')).inspect();
  const $ = q => document.querySelector(q);
  const all = q => [...document.querySelectorAll(q)];
  const openStation = async () => {
    await Promise.all([press(' '),press('w')]);
    await until(() => s.visible && s.rows.length === 69,'open Work Station');
  };
  const pickAgent = async id => {
    assert(s.available.includes(id),'missing ' + id + ' in ' + s.available);
    for (let i=0;i<s.available.length && s.agents.work!==id;i++) await press('e');
    assert(s.agents.work===id,'select '+id);
  };
  await openStation();
  if (config.phase === 'reopen') {
    await until(() => s.launch?.work.startedAt && state.cards.length===1,'recover delegation');
    assert(!s.launch.check && s.launch.issue === s.row.id && s.launch.work.card === state.cards[0].id,'bound original');
    await press('Enter');
    await attached();
    assert(rt.view.id === s.launch.work.card,'enter original session');
    await back();
    await openStation();
    for (const agent of ['gemini','kimi']) {
      await press('n');
      await pickAgent(agent);
      if (agent==='kimi') assert($('.ls-direct').textContent.includes('手动'),'explain manual prompt before launch');
      await press('g');
      await until(() => s.launch?.work.agent===agent && !s.sending,'launch '+agent);
      assert(s.launch.work.startedAt && s.launch.manual===(agent==='kimi'),'correct pickup mode');
      const prompt = await ui.rpc('delegationPrompt',{id:s.launch.id});
      assert(prompt.includes('issue.json') && !prompt.includes('acceptance.md'),'single prompt');
    }
    assert(s.row.launches.length===3,'all delegations in history');
    await press('['); assert(s.launch.work.agent==='gemini','previous record');
    await press(']'); assert(s.launch.work.agent==='kimi','newer record');
    await snapshot('native-manual');
    await press('v');
    assert(!s.visible,'return to canvas');
    return;
  }

  assert(s.groups.length===5 && all('.ls-group').length===4,'four project groups');
  assert(s.groups[2].label!==s.groups[3].label && s.groups[4].label==='未归属项目','same names must not collide');
  assert(!s.count,'first sync baseline');
  assert(s.target?.workspace===config.cwd,'default workspace');
  await snapshot('native-groups');
  const queue = $('[data-ls-list]'), detail = $('[data-ls-detail]');
  await press('f');
  assert(s.picking==='filter' && all('.ls-picker button').length===5,'filter shortcut');
  const panel = $('.ls-picker>div'), list = $('.ls-picker [role=listbox]');
  await press('j'); await press('j',{repeat:true});
  assert(queue===$('[data-ls-list]') && detail===$('[data-ls-detail]') && panel===$('.ls-picker>div'),
    'moving between projects preserves the queue, detail and picker');
  assert(list && document.activeElement===list && list.getAttribute('aria-activedescendant')===$('.ls-picker [aria-selected=true]').id &&
    all('.ls-picker [aria-selected=true]').length===1,'one active choice, stable keyboard focus');
  assert(getComputedStyle(panel).animationName==='none','project picker does not replay entrance motion');
  await snapshot('native-picker');
  await press('Enter');
  assert(s.filtered.length===17 && s.filtered.every(r=>r.item.linearProject.id==='blue'),'precise project filter');
  await press('/'); await press('g');
  assert(!s.launch && !s.sending && s.searching,'g is safe while typing');
  const search = $('[data-ls-search]');
  const query = text => {search.value=text; search.dispatchEvent(new Event('input',{bubbles:true}));};
  query('IND-3203');
  assert(!s.row && !s.filtered.length && $('[data-ls-count]').innerText==='0','do not leak a different project');
  query('IND-3201');
  assert(s.filtered.length===1 && document.activeElement===search,'search within project');
  await press('Enter');
  await press('Escape');
  assert(s.filtered.length===17 && s.scope?.key==='id:blue','clearing search keeps scope');
  await press('f'); await press('j'); await press('j');
  await press(' ',{code:'Space',repeat:true});
  assert(s.picking==='filter','holding Space cannot confirm a choice');
  await press(' ',{code:'Space'});
  assert(!s.picking && s.filtered.length===17 && s.filtered.every(r=>!r.item.linearProject.id),'Space confirms unassigned only');
  assert(s.row.item.code==='IND-3203' && s.target.workspace===config.cwd,'independent directory');
  await press('p');
  assert(s.picking && s.picking!=='filter','p selects the local workspace');
  await press('Escape');
  await pickAgent('codex');
  assert(!s.docs?.consensus.body && !s.docs?.acceptance.body,'no Markdown required');
  await snapshot('native-direct');
  await press('g',{repeat:true}); await press('g',{isComposing:true});
  assert(!s.launch && !s.sending && !state.cards.length,'no launch from repeat or IME');
  await Promise.all([press('g'),press('g')]);
  await until(() => s.launch && !s.sending,'delegate');
  assert(!s.launch.check && !s.launch.flow && s.launch.work.startedAt && !s.launch.error,'one ordinary session');
  await press('g'); await press('Enter',{metaKey:true}); await press('2');
  assert(s.visible && all('.ls-session').length===1 && !$('.ls-docs,.ls-progress,[data-op="listener"]'),'no paired controls');
  assert(s.row.launches.length===1 && state.cards.length===1 && ui.canvas.rule(state.cards[0]).strict,'no duplication');
  await until(() => $('.ls-reply')?.innerText.includes('LOCAL_REPLY_OK'),'actual Codex reply',45000);
  await snapshot('native-result');
  await press('v');
  assert(!s.visible && rt.mode==='normal','return to original canvas');
  await snapshot('native-single-card');
}
