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
  const watch=()=>state.linearDuty;
  const suggestions=()=>state.stationSuggestions || [];
  await press(' '); await press('w');
  await until(()=>s.visible && s.rows.length,'station');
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
  if (config.phase==='new') {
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
  await press('Escape');
  await until(()=>rt.mode==='normal','back to canvas');
}
