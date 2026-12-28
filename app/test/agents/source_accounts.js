// Exercise signed offline offers or explicit imports against a loopback provider.
// Count every native file request, even when the fixture has no file selected.
async function run() {
  const ui=window.__vc.plugins, s=ui.forSpec(ui.registry.byKey('w')).inspect(), menu=s.sources;
  const dialog=ui.dialog, original=ui.host.invoke;
  let payload, files=0;
  ui.host.invoke=async(op,args)=>{
    if (op!=='choose_plugin_file') return original(op,args);
    files++;
    return payload?{content:payload}:null;
  };
  await Promise.all([press(' '),press('w')]);
  await until(()=>s.visible,'Work Station');
  const source = id=>'ext.source-'+id;
  const pick = async id=>{
    if (!menu.open) await press('s');
    const index=menu.options.findIndex(p=>p.source===source(id));
    assert(index>=0,id+' installed');
    for (let n=0;n<menu.options.length && menu.current.source!==source(id);n++)
      await press(index>menu.options.indexOf(menu.current)?'j':'k');
    assert(menu.current.source===source(id),'cursor '+id);
  };
  const submit = async word=>{
    await until(()=>dialog.open,word);
    assert(dialog.textContent.includes(word),word+' summary');
    await press('Enter',{metaKey:true});
    await until(()=>!dialog.open || dialog.querySelector('.vc-dialog-error')?.innerText,word+' response');
    assert(!dialog.open,dialog.innerText);
  };
  if (config.phase==='restart') {
    assert(menu.connected.length===0 && s.rows.filter(r=>!r.removed).length===1,'memory tokens gone, cache retained');
    for (const id of ['outlook','feishu']) {
      await pick(id);
      await press('D',{shiftKey:true});
      await submit('断开');
      await until(()=>!menu.feeds.has(source(id)),'forget '+id);
      assert(s.rows.length===(id==='outlook'?1:0),'disconnect one feed');
    }
    await press('Escape'); await press('Escape');
    return;
  }
  if (!config.outlook) {
    await press('s');
    const selected=menu.current.id;
    const row=document.querySelector('.ls-source-entry[data-cursor]');
    const button=row.querySelector('.ls-source-choice');
    assert(document.activeElement===button && getComputedStyle(button).outlineStyle==='none',
      'primary focus belongs to the full source row');
    assert(button.getBoundingClientRect().width < row.getBoundingClientRect().width,'separate management column');
    await snapshot('source-border');
    await press('a');
    assert(menu.adding && menu.current.id==='source-outlook' && !files,'A opens service choices');
    await snapshot('source-add');
    // Leave in the same tick, before the asynchronous import can show its prompt.
    await Promise.all([press('Enter'),press('Escape')]);
    await until(()=>!menu.opening || dialog.open,'settle abandoned offer');
    assert(!dialog.open && !menu.adding && menu.current.id===selected,'late offer cannot reopen after Esc');
    await press('a');
    await press('j'); await press('j'); await press('Enter');
    assert(files===1 && menu.adding && menu.current.id==='file' && !dialog.open,'cancel file import');
    await press('Escape');
    assert(menu.open && !menu.adding && menu.current.id===selected,'Esc restored source selection');
  }
  for (const id of ['outlook','feishu']) {
    if (!menu.open) await press('s');
    payload=config[id];
    const before=files;
    await press('a');
    if (payload) {
      if (menu.adding) {
        for (let n=0;n<menu.options.length && menu.current.id!=='file';n++) await press('j');
        assert(menu.current.id==='file','custom package entry');
        await press('Enter');
      }
      await submit('已核验官方签名');
      assert(files===before+1,'exactly one file request');
      await pick(id);
      await press('Enter');
    } else {
      assert(menu.adding && menu.current.id==='source-'+id,'first available offer '+id);
      await press('Enter');
      await until(()=>dialog.open,'official install prompt');
      assert(dialog.innerText.includes('已核验官方签名') && dialog.innerText.includes('安装并继续'),'disclose signed source');
      if (id==='outlook') {
        await snapshot('source-review');
        dialog.querySelector('[data-op=dismiss]').click();
        await until(()=>!dialog.open && !menu.opening,'cancel install');
        assert(menu.adding && menu.current.id==='source-outlook' && !menu.all.some(p=>p.id==='source-outlook'),'cancel leaves no package');
        await press('Enter');
        await until(()=>dialog.open,'retry installation');
      }
      await press('Enter',{metaKey:true});
    }
    await until(()=>dialog.open && dialog.querySelector('[name=token]'),'token form');
    assert(menu.current.official && !menu.feeds.has(source(id)),'explicit opt-in '+id);
    assert(files===before+Number(!!payload),'no file requests for catalog');
    assert(document.activeElement?.name==='token' &&
      !dialog.querySelector('[name=remember]').checked,'focus and no persistence');
    if (id==='outlook') {
      assert(dialog.querySelector('[name=folder]').value==='inbox','default folder');
      await snapshot('source-authorize');
      dialog.querySelector('[data-op=dismiss]').click();
      await until(()=>!s.busy,'cancel');
      assert(!menu.feeds.has(source(id))&&!menu.errors.size,'cancelled without sync');
      if (!payload) {
        await press('a');
        assert(menu.adding && menu.current.id==='source-outlook','return to installed, unconnected source');
      }
      await press('Enter');
      await until(()=>dialog.open && dialog.querySelector('[name=token]'),'retry');
      assert(menu.all.filter(p=>p.id==='source-outlook').length===1 && files===before+Number(!!payload),'reuse installed source');
    } else assert(!dialog.querySelector('[name=folder]'),'no folder for tasks');
    dialog.querySelector('[name=token]').value='test-token';
    await submit('连接并同步');
    await until(()=>!s.busy,'sync');
    assert(!menu.open && menu.feeds.get(source(id))?.connected && !menu.errors.size,JSON.stringify([...menu.errors]));
    assert(!JSON.stringify(s.h.real).includes('test-token')&&!JSON.stringify(s.h.real).includes('/next'),'private cursor and token');
    assert(s.filtered.length===1 && s.row.item.source===source(id),'scoped tasks');
    assert(s.row.item.code===(id==='outlook'?'重要邮件':'T-37'),'mapped title and importance');
    const meta=document.querySelector('.ls-meta').innerText;
    assert(!meta.includes('未归属项目') && meta.includes(id==='feishu'?'2026-12-29':'2026-12-30'),'readable deadline '+meta);
    await snapshot('source-'+id);
  }
  assert(s.rows.length===2 && s.rows[0].id!==s.rows[1].id,'same external ID in two services');
  await pick('outlook');
  await press('m');
  await snapshot('source-addons');
  const grant=id=>s.port.scopes().find(g=>g.source===source(id));
  const old=grant('outlook'), other=grant('feishu');
  assert(old.label.includes('inbox') && s.port.accepts(old),'initial Outlook grant');
  await press('L',{shiftKey:true});
  await until(()=>dialog.open,'select another folder');
  assert(dialog.innerText.includes('重新选择范围'),'folder change warning');
  dialog.querySelector('[name=token]').value='test-token';
  dialog.querySelector('[name=folder]').value='archive';
  await submit('连接并同步');
  await until(()=>!s.busy,'change folder');
  const next=grant('outlook');
  assert(next.label.includes('archive') && old.revision!==next.revision && !s.port.accepts(old) &&
    s.port.accepts(next) && s.port.accepts(other),'folder change invalidates only Outlook');
  const check=({source,revision,account})=>ui.rpc('sourceAccess',{source,revision,account});
  await check(next);
  let denied=false;
  try { await check(old); } catch { denied=true; }
  assert(denied,'stale grant rejected natively');
  await press('r');
  await until(()=>!s.busy,'read delta');
  await check(next);
  assert(s.rows.length===2 && s.rows.some(r=>r.removed && r.item.source===source('outlook')) &&
    s.rows.some(r=>!r.removed && r.item.source===source('feishu')),'flag removal preserves other service '+JSON.stringify({rows:s.rows.map(r=>[r.item.source,r.removed]),err:[...menu.errors],cursor:menu.cursor}));
  assert(!state.cards.length,'no automatic delegation');
  await press('Escape'); await press('Escape');
}
