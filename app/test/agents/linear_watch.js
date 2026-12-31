// Injected only by the e2e feature with synthetic issues and a private home.
async function run() {
  if (config.phase === 'empty') return;
  const h=window.__vc.plugins, $=q=>document.querySelector(q);
  const s=h.forSpec(h.registry.byKey('w')).inspect();
  const modal=()=>h.dialog.open;
  const select=(name,value)=>{
    const node=h.dialog.querySelector('[name='+name+']');
    node.value=value;
    node.dispatchEvent(new Event('change',{bubbles:true}));
  };
  const save=async()=>{
    await press('Enter',{metaKey:true});
    if (modal()) {
      await until(()=>!modal() || $('.vc-dialog-error')?.textContent,'close settings');
      assert(!modal(),$('.vc-dialog-error')?.textContent);
    }
  };
  const watch=()=>state.linearDuty || state.sourceDuty;
  const suggestions=()=>state.stationSuggestions || [];
  await press(' '); await press('w');
  await until(()=>s.visible && s.rows.length,'station');
  if (config.phase==='source') {
    const invoke=h.host.invoke;
    h.host.invoke=(op,args)=>op==='choose_plugin_file'?Promise.resolve({content:config.source}):invoke(op,args);
    await press('s'); await press('a');
    await until(modal,'install source');
    await save();
    await press('j'); await press('Enter');
    await until(()=>!s.busy && !s.sources.open,'company connected');
    if (s.row.item.code!=='OPS-24') await press('j');
    assert(s.row.item.code==='OPS-24','company ticket');
  }
  if (config.phase==='forward') {
    await press('/');
    const search=$('[data-ls-search]');
    search.value='AT-901';
    search.dispatchEvent(new Event('input',{bubbles:true}));
    await press('Enter');
    assert(s.row.item.code==='AT-901','selected next assignment');
  }
  await press('w');
  await until(()=>$('.wd-panel'),'AI duty');
  const waitFor=async n=>{
    try {
      await until(()=>suggestions().length>=n || watch().queue[0]?.note || watch().warning,'response '+n,36000);
      assert(suggestions().length>=n,JSON.stringify(watch().queue[0]) || watch().warning);
      await until(()=>!watch().queue.length,'checkpoint');
    } catch(e) {
      await log('diagnostic',{status:statuses(),screen:snaps.get(watch().card)?.screen?.trim().slice(-650),
        info:$('.wd-summary')?.innerText});
      await snapshot('watch-error');
      throw e;
    }
  };
  if (config.phase==='source') {
    await press('Enter'); await until(modal,'choose source');
    const range=$('[name=team]');
    assert(range.selectedOptions[0].textContent==='示例公司 / OPS','defaults to selected ticket');
    const option=$('option[value=rule]');
    assert(option.disabled,'rule unavailable for external tasks');
    const company=range.value,linear=[...range.options].find(x=>x.textContent==='Linear / AT');
    select('team',linear.value);
    assert(!option.disabled && $('input[name=first]').disabled,'Linear can opt in, external sample hidden');
    select('team',company);
    select('session','new:codex');
    await snapshot('source-watch-options');
    await save();
    assert(!state.linearDuty && watch().source==='ext.source-company','watch namespace');
    await waitFor(1);
    assert(suggestions()[0].source===watch().source && watch().revision===suggestions()[0].revision,'bound suggestion');
    assert(state.cards.length===1,'no implicit delegation');
    await snapshot('source-watch-result');
    await press('Enter'); await until(modal,'review dispatch');
    select('target','new:codex');
    await save();
    await until(()=>state.cards.length===2 && suggestions()[0].status==='sent','confirmed dispatch');
    await press('p');
    assert(watch().paused,'paused correctly');
  } else if (config.phase==='new') {
    await snapshot('watch-start');
    await press('t');
    assert(modal() && h.dialog.innerText.includes('不调用 CLI'),'local trial');
    h.dialog.close();
    await wait(100);
    assert(!state.cards.length && !watch(),'trial did not bind a CLI');
    await press('Enter'); await until(modal,'watch modal');
    assert(document.activeElement.name==='session','keyboard starts on session');
    await press('Tab'); assert(document.activeElement.name==='mode','tab to mode');
    await press('Tab',{shiftKey:true}); assert(document.activeElement.name==='session','backtab');
    select('session','new:codex');
    await snapshot('watch-choose');
    await save();
    assert(watch().mode==='ask' && state.cards.length===1 && state.cards[0].id===watch().card,'new CLI');
    await waitFor(1);
    await snapshot('watch-suggestion');
    await press('p');
    assert(watch().paused,'pause watcher');
    await log('OK','started and persisted first recommendation');
  } else if (config.phase==='existing') {
    const id=watch().card;
    assert(watch().paused && suggestions().length===1,'pause survives restart');
    await press('e'); await until(modal,'change shift');
    select('session',id);
    assert(document.activeElement.value===id,'existing card');
    select('mode','rule');
    $('input[name=consent]').click();
    $('input[name=first]').click();
    await snapshot('watch-rules');
    await save();
    assert(watch().card===id && state.cards.length===1,'reuse same card');
    await waitFor(2);
    await press('p');
    await log('OK','received ticket in the same existing CLI');
  } else if (config.phase==='forward') {
    const id=watch().card;
    const origin=byId(id).sid;
    const issue=s.row.id;
    const suggestion=()=>suggestions().find(t=>t.issueId===issue);
    await press('e'); await until(modal,'change mode');
    select('session',id);
    select('mode','ask');
    $('input[name=first]').click();
    await save();
    await waitFor(4);
    // A previous dispatch can finish during this shift and add a newer
    // workflow suggestion. Select the requested issue by ID, not recency.
    await until(()=>suggestion() && !watch().queue.length,'AT-901 suggestion',36000);
    await press('1');
    for(let i=0;i<s.duty.list.length && s.duty.current?.s.id!==suggestion().id;i++) await press('j');
    assert(s.duty.current?.row.id===issue,'current suggestion');
    const stop=$('[data-op="watch-stop"]');
    for(let i=0;i<12 && document.activeElement!==stop;i++) await press('Tab');
    assert(document.activeElement===stop,'keyboard can end duty');
    stop.click();
    await until(modal,'stop confirmation');
    await save();
    assert(!watch() && state.cards.length===2,'end preserves cards');
    await press('Enter'); await until(modal,'existing delivery');
    select('target',id);
    const message=$('textarea[name=message]');
    assert(!message.disabled && message.value.includes('AT-901'),'editable follow-up');
    message.value='请继续跟进 AT-901，只核对列顺序。';
    await snapshot('watch-forward');
    assert(suggestion().status==='suggested','not sent before submit');
    await save();
    await until(()=>suggestion().status==='sent','sent to existing');
    assert(state.cards.length===2 && byId(id).sid===origin,'same session, no extra card');
    await until(()=>statusOf(byId(id))==='done','follow-up reply');
    await press('2');
    assert($('.wd-detail').innerText.includes('已派发'),'history after ending duty');
    await snapshot('watch-reused');
  } else {
    assert(watch().paused && watch().mode==='rule','rule persisted');
    await wait(1200);
    assert(!watch().queue.length && suggestions().length===2,'paused changes not sent');
    await press('p');
    await waitFor(3);
    await press('p');
    await press('k'); await press('k');
    await log('Rule result', {row:s.duty.current?.row.item.code,draft:!!suggestions()[2]?.meta?.draft,extra:suggestions()[2]?.meta?.extra});
    await until(()=>$('.wd-draft strong'),'isolated draft',2500);
    await snapshot('watch-draft');
    await press('j');
    assert($('.wd-detail [data-op="watch-handle"]'),'keyboard select suggestion');
    await press('Enter'); await until(modal,'review destination');
    select('target','new:codex');
    await snapshot('watch-confirm');
    assert(state.cards.length===1,'no execution before confirmation');
    await save();
    await until(()=>state.cards.length===2 && suggestions().some(x=>x.status==='sent'),'confirmed dispatch');
    await press('2');
    assert($('.wd-detail').innerText.includes('已派发'),'history');
    await snapshot('watch-sent');
    await press('1');
    await press('k');
  }
  await press('Escape'); assert(!$('.wd-panel') && s.visible,'back to issues');
  if (config.phase==='forward') {
    assert(s.query==='AT-901','return preserved the selected search');
    await press('Escape');
    assert(!s.query && s.visible,'cleared issue filter');
  }
  await press('Escape');
  await until(()=>rt.mode==='normal','back to canvas');
}
