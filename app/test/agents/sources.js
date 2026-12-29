// Run with sources.py. Only the native file picker is replaced.
async function run() {
  if (config.phase === 'empty') return;
  const ui = window.__vc.plugins, driver = ui.forSpec(ui.registry.byKey('w'));
  assert(driver, 'Install signed Work Station 1.4 beside the binary');
  const s = driver.inspect(), menu = s.sources;
  const $ = q => document.querySelector(q);
  const company = 'ext.source-company';
  const current = () => menu.all.find(p=>p.source===company);
  const open = async () => {
    await Promise.all([press(' '),press('w')]);
    await until(() => s.visible,'open Work Station');
    assert(menu && menu.all.some(p=>p.source==='linear.mine' && p.active), 'bundled source available '+ui.sourceError);
  };
  const submit = async word => {
    await until(()=>ui.dialog.open,word+' confirmation');
    assert(ui.dialog.textContent.includes(word),word+' explanation');
    await press('Enter',{metaKey:true});
    await until(()=>!ui.dialog.open||ui.dialog.querySelector('.vc-dialog-error')?.innerText,word+' result');
    assert(!ui.dialog.open,ui.dialog.innerText);
  };
  let payload=config.package;
  const original=ui.host.invoke;
  ui.host.invoke=async (op,args)=>op==='choose_plugin_file'?{content:payload}:original(op,args);
  const importFile=async()=>{
    await press('a');
    if (!menu.adding) return; // Work Station 1.4.0 opens the file directly.
    for (let n=0;n<menu.options.length && menu.current.id!=='file';n++) await press('j');
    assert(menu.current.id==='file','file import is an explicit choice');
    await press('Enter');
  };
  await open();
  if (config.phase==='starter') {
    assert(!s.rows.length && !s.feed && $('.ls-welcome [data-op=source-menu]'),'new user can skip Linear');
    await press('s'); await importFile(); await submit('安装来源');
    const pick=async()=>{
      for (let n=0;n<menu.options.length && menu.current.id!=='source-my-company';n++) await press('j');
      assert(menu.current.id==='source-my-company','choose scaffold');
    };
    await until(()=>document.activeElement?.dataset.sourceId==='source-my-company','focus just-installed source');
    await press('Enter'); await until(()=>!s.busy,'missing export');
    assert(menu.open && menu.errors.size===1 && !menu.feeds.size,'no fabricated data for a missing file');
    assert(document.body.innerText.includes('source-my-company.json'),'show file destination');
    assert($('.ls-source-entry [role=alert] [data-op=source-folder]'),'offer a direct link to the data folder');
    await snapshot('source-kit-missing');
    await log('Sample');
    await wait(300);
    const connect=async()=>{
      await press('Enter');
      await until(()=>!s.busy,'read sample');
      assert(!menu.open && !menu.errors.size && s.rows.length===1 && s.row.item.title==='检查发布说明','starter sync');
      const scope=s.port.scopes().find(g=>g.source==='ext.source-my-company');
      assert(scope && scope.team==='' && s.port.accepts(scope),'ungrouped scope');
      return scope;
    };
    const grant=await connect();
    assert(!s.canFilter && !menu.hasAttachments && !$('.ls-thread') && !$('.ls-project-name'),'no undeclared capabilities');
    await snapshot('source-kit');
    await press('s'); await pick();
    await press('D',{shiftKey:true}); await submit('断开');
    const renewed=await connect();
    assert(grant.revision!==renewed.revision && !s.port.accepts(grant),'reconnecting cannot revive old grants');
    await press('Escape');
    return;
  }
  if (config.phase==='paired') {
    await press('s'); await importFile(); await submit('安装来源');
    for (let n=0;n<3 && menu.current.source!==company;n++) await press('j');
    await press('Enter');
    await until(()=>!s.busy && !menu.open,'import new export');
    const at=s.filtered.findIndex(r=>r.item.code==='OPS-25');
    assert(at>=0,'new task '+JSON.stringify({rows:s.filtered.map(r=>r.item.code),scope:menu.scope,err:[...menu.errors]}));
    const diff=at-s.filtered.findIndex(r=>r.id===s.row?.id);
    for (let i=0;i<Math.abs(diff);i++) await press(diff>0?'j':'k');
    assert(s.row?.item.code==='OPS-25','selected '+s.row?.item.code);
    await until(()=>s.docs||s.docError,'load third-party documents');
    assert(s.docs,s.docError);
    for (const [key,role] of [['e','work'],['a','check']]) {
      for (let i=0;i<s.available.length && s.agents[role]!=='gemini';i++) await press(key);
      assert(s.agents[role]==='gemini','fixture for '+role);
    }
    const input=async body=>{
      await until(()=>document.activeElement?.matches('.cm-content'),'Markdown focus');
      assert(document.execCommand('insertText',false,body),'enter Markdown');
      await wait(160);
      await press('Enter',{metaKey:true});
    };
    await press('c');
    await input('## 清单\n整理缺失信息。');
    await until(()=>s.edit?.doc==='acceptance','acceptance document');
    await input('## 依据\n逐条检查清单。');
    await until(()=>!s.edit && s.step==='launch','ready');
    assert(state.cards.length===1,'no automatic delegation');
    await press('Enter',{metaKey:true});
    await until(()=>!s.sending,'paired launch');
    assert(s.launch?.work.startedAt && s.launch?.check.startedAt && s.launch.source===company,'both roles '+(s.launch?.error||ui.toast.innerText));
    assert(state.cards.filter(c=>c.stationRun===s.launch.id).length===2,'two linked cards');
    await snapshot('source-paired');
    await press('v');
    assert(!s.visible,'go to pair');
    await snapshot('source-canvas');
    return;
  }
  if (config.phase==='updates') {
    assert(current()?.active && s.rows.filter(r=>!r.removed).length===6 && !s.count,'stable baseline after restart');
    const trigger = () => $('.ls-source-choice[data-source-id="source-company"]');
    const choose = async () => {
      for (let n=0;n<3 && menu.current.source!==company;n++) await press('j');
      assert(menu.current.source===company,'company cursor');
    };
    await press('s');
    await choose();
    await press('m');
    assert($('[data-cursor] .ls-source-actions'),'expand source controls');
    await snapshot('source-management');
    const stale = current();
    const envelope=JSON.parse(payload);
    const parsed=JSON.parse(envelope.payload);
    const originalVersion = parsed.manifest.version;
    const [major,minor,patch] = originalVersion.split('.').map(Number);
    const nextVersion = `${major}.${minor}.${patch+1}`;
    parsed.manifest.version=nextVersion;
    parsed.code=parsed.code.replace('t.subject,',"'新版 · '+t.subject,");
    envelope.payload=JSON.stringify(parsed);
    payload=JSON.stringify(envelope);
    await press('u'); await submit('更新来源');
    assert(current().version===nextVersion && current().previous.version===originalVersion,'independent revision');
    let rejected=false;
    try {await menu.api.sync(stale);} catch {rejected=true;}
    assert(rejected,'old worker refused');
    await press('r'); await until(()=>!s.busy,'sync update');
    assert(!menu.errors.size,JSON.stringify([...menu.errors]));
    const active = ()=>s.rows.filter(r=>r.item.source===company && !r.removed);
    assert(active().length===1 && active()[0].item.title==='新版 · 新清单' && active()[0].unread?.count===1,'read changed input and recognize new reply');
    await snapshot('source-updated');
    await press('b'); await submit('回退');
    assert(current().version===originalVersion,'rollback');
    await press('r'); await until(()=>!s.busy,'sync rollback');
    assert(active()[0].item.title==='新清单','original normalization');
    const version=active()[0].item.version;
    for (const input of ['Corrupt','Remove','Account','Restore']) {
      await log(input);
      await wait(300); // Parent writes the next fixture on the e2e channel.
      await press('r'); await until(()=>!s.busy,input);
      assert(active().length===1 && active()[0].item.version===version,'retain accepted snapshot '+input);
      assert(menu.errors.has(company)===(input!=='Restore'),input+' error handling '+JSON.stringify([...menu.errors]));
      if (input==='Corrupt') await snapshot('source-error');
    }
    await press('Enter');
    await press('u'); await until(()=>$('.ls-thread .ls-md strong') || s.discussion?.error,'read unread thread');
    assert($('.ls-thread .ls-md strong')?.textContent==='更新后的证据','read recovered reply '+$('.ls-discussion')?.innerText);
    await press('s'); await choose();
    await press('x'); await until(()=>!current()?.active,'disable');
    assert(!active().length && s.rows.some(r=>r.removed && r.launches.length),'hide data but keep dispatched history');
    await press('x'); await until(()=>current()?.active,'enable');
    assert(active().length===1,'restore after enable');
    await press('X',{shiftKey:true}); await submit('卸载来源');
    assert(!current() && !active().length && !trigger(),'uninstall');
    payload=config.package;
    await importFile(); await submit('安装来源');
    assert(!active().length && !menu.feeds.has(company),'reinstalled ID has no previous access');
    await choose(); await press('Enter'); await until(()=>!s.busy,'explicit reconnect');
    assert(!menu.open && active().length===1,'current snapshot after reconnect');
    await press('s'); await choose(); await press('D',{shiftKey:true}); await submit('断开');
    assert(!active().length && s.rows.some(r=>r.launches.length),'disconnect');
    await press('X',{shiftKey:true}); await submit('卸载来源');
    await press('Escape');
    await press('Escape');
    assert(!s.visible,'exit with keyboard');
    return;
  }
  assert(s.rows.length===4 && !s.count,'Linear baseline');
  await press('s');
  assert(menu.open,'source manager keyboard shortcut');
  await importFile();
  await until(()=>ui.dialog.open,'install dialog');
  assert(ui.dialog.innerText.includes('未核验发布者') && ui.dialog.innerText.includes('source-company.json'),'source access disclosure');
  await snapshot('source-install');
  await submit('安装来源');
  assert(current()?.active && s.rows.length===4 && !menu.feeds.has(company),'install without ambient access');
  await until(()=>document.activeElement?.dataset.sourceId==='source-company','keyboard focus after install');
  assert(menu.current.source===company,'keyboard cursor after install');
  await press('Enter');
  await until(()=>!s.busy,'synchronize demo dataset');
  assert(!menu.open || menu.errors.size,'connect activation '+ui.toast.innerText);
  assert(!menu.errors.size,JSON.stringify([...menu.errors]));
  assert(menu.scope===company && s.filtered.length===2 && s.rows.length===6 && !s.count,'isolated view and unread ledger');
  assert(s.row.item.code==='OPS-24','initial row');
  await press('d');
  await until(()=>s.discussion?.error || s.discussion?.comments?.length || $('.ls-thread code'),'load replies');
  assert(!s.discussion?.error && $('.ls-thread code')?.innerText==='验收证据','Markdown in local comment');
  await snapshot('source-comments');
  await press('A',{shiftKey:true});
  await until(()=>ui.dialog.open,'attachment picker');
  assert(ui.dialog.innerText.includes('https://example.com') && ui.dialog.textContent.includes('上线核对表.pdf') &&
    !ui.dialog.innerHTML.includes('checklist.pdf') && !JSON.stringify(s.row.item).includes('checklist.pdf'),
    'expose only name and destination origin');
  assert(document.activeElement===ui.dialog.querySelector('select[name=file]'),'focus attachments for keyboard use');
  await snapshot('source-attachment');
  ui.dialog.querySelector('[data-op=dismiss]').click();
  await until(()=>!ui.dialog.open,'cancel attachment');
  await press('s');
  await press('k'); await press('k');
  assert(!menu.current.id,'all sources');
  await press('Enter');
  assert(!menu.open && !menu.scope && s.filtered.length===6,'mixed source list');
  await snapshot('source-mixed');
  await press('s');
  await snapshot('source-menu');
  await press('Escape');
  await press('/');
  const search = $('[data-ls-search]');
  search.value='OPS-24';
  search.dispatchEvent(new Event('input',{bubbles:true}));
  await press('Enter');
  assert(s.filtered.length===1 && s.row.item.source===company,'search across providers');
  for (let i=0;i<s.available.length && s.agents.work!=='gemini';i++) await press('e');
  assert(s.agents.work==='gemini','use isolated CLI');
  await press('g');
  await until(()=>!s.sending,'send task');
  assert(s.launch?.work.startedAt && !s.launch.check && !s.launch.error,'single follow-up '+ui.toast.innerText);
  await snapshot('source-delivered');
  await press('v');
  assert(!s.visible,'open canvas');
}
