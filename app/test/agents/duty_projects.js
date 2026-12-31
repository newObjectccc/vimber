// Run with duty_projects.py and the signed Work Station driver. Never contact a real account.
async function run() {
  if (config.phase==='empty') return;
  const h=window.__vc.plugins, s=h.forSpec(h.registry.byKey('w')).inspect();
  const dialog=h.dialog, $=q=>dialog.querySelector(q);
  if (config.phase==='pick') await cmd('only');
  const original=state.ws;
  await press(' '); await press('w');
  await until(()=>s.visible && s.rows.length,'synthetic tasks');
  await press('w'); await press(config.phase==='pick'?'Enter':'e');
  await until(()=>dialog.open,'settings');
  const input=$('[data-wd-project]'), menu=$('.wd-menu'), list=$('#wd-folders');
  const fields=$('form').elements, ws=fields.workspace;
  const type=value=>{
    input.focus(); input.value=value;
    input.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const current=()=>list.querySelector('[aria-selected=true]');
  const target=title=>until(()=>current()?.title===title,'selected '+title);
  const leave=async()=>{await press('Escape'); await press('Escape');};
  const selected=async suffix=>{
    await until(()=>menu.hidden && ws.value.endsWith(suffix),'selected '+suffix);
    assert(dialog.open && state.ws===original && document.activeElement===fields.session,'no implicit shift or focus change');
  };
  assert(input && document.activeElement===fields.session,'keyboard starts on session');
  if (config.phase==='reopen') {
    assert(input.value.endsWith('/收件箱') && state.linearDuty.card===fields.session.value,'restore project and session');
    type('Client'); await target('~/Workspace/Client'); await press('Enter'); await selected('/Client');
    assert(fields.session.querySelector('option[value=c123456]'),'previous project session');
    dialog.close(); await wait(100);
    assert(state.linearDuty.workspace===original && state.ws===original,'cancel leaves active shift intact');
    return leave();
  }
  await snapshot('project-initial');
  await press('Tab',{shiftKey:true});
  assert(document.activeElement===input && list.children.length===5 && state.workspaces.length===5,'all projects in :only');
  await snapshot('project-all');
  await press('Escape');
  assert(dialog.open && menu.hidden && ws.value===original,'first escape only closes the menu');
  const invoke=h.host.invoke, calls=[];
  let release;
  h.host.invoke=(op,args)=>{
    if (op==='create_project_dir') calls.push(args.input);
    if (op==='project_dirs' && args.input==='earlier') return new Promise(resolve=>{release=resolve;});
    return invoke(op,args);
  };
  type('earlier'); type('Cli'); await target('~/Workspace/Client');
  release({items:[],create:true}); await wait(75);
  assert(current().title==='~/Workspace/Client','late result ignored');
  await snapshot('project-filter');
  await press('Enter',{metaKey:true});
  assert(dialog.open && !state.linearDuty && !calls.length,'dirty path blocks submit');
  await press('Enter'); await selected('/Client');
  assert(fields.session.querySelector('option[value=c123456]'),'preview hidden eligible session');
  await snapshot('project-hidden');
  type('~/Workspace/Alias'); await target('~/Workspace/Alias');
  current().click(); await selected('/Client');
  assert(state.workspaces.length===5,'canonical alias not added twice');
  input.focus(); input.dispatchEvent(new Event('compositionstart'));
  type('~/Not committed'); await press('Enter',{isComposing:true});
  assert(!calls.length && dialog.open,'IME does not accept or create');
  input.dispatchEvent(new Event('compositionend'));
  await target('~/Not committed'); await press('Tab');
  assert(!calls.length && dialog.open && input.value==='~/Not committed' && document.activeElement===input,'Tab does not create');
  input.focus(); await press('Escape');
  assert(input.value==='~/Workspace/Client','Esc restores committed path');
  type('~/Workspace/notes.md');
  await until(()=>$('.wd-feedback').textContent.includes('不是目录'),'invalid path');
  assert(!list.children.length && $('[type=submit]').disabled,'file blocked');
  await snapshot('project-error');
  type('~/Workspace/Many/'); await target('~/Workspace/Many');
  await press('p',{ctrlKey:true}); await target('~/Workspace/Many/0999');
  assert(list.children.length<=33 && list.scrollTop>0,'bounded large directory');
  await snapshot('project-long');
  await press('n',{ctrlKey:true}); await target('~/Workspace/Many');
  list.scrollTop=list.scrollHeight;
  // WKWebView suppresses scroll events for covered windows even though
  // scrollTop has changed. Exercise the same listener in a headless run.
  if (document.hidden) {
    assert(list.scrollTop>0,'hidden WebView applied the requested scroll');
    list.dispatchEvent(new Event('scroll'));
    await log('OK','dispatched scroll for hidden WebView');
  }
  await until(()=>list.querySelector('[title$="/0999"]'),'scrolled option');
  list.querySelector('[title$="/0999"]').click(); await selected('/0999');
  assert(!fields.session.querySelector('option[value=c123456]'),'no stale session');
  type('~/Workspace/工程'); await target('~/Workspace/工程 A');
  await press('Tab'); await target('~/Workspace/工程 A');
  await press('Tab'); await target('~/Workspace/工程 A/示例');
  assert(input.value==='~/Workspace/工程 A/示例/','consecutive Tab');
  await press('w',{ctrlKey:true}); await target('~/Workspace/工程 A');
  const path='~/Workspace/工程 A/值班 目录/收件箱';
  type(path); await target(path); await snapshot('project-create');
  assert(!calls.length,'browsing is read-only');
  current().click(); await selected('/收件箱');
  assert(calls.length===1 && calls[0]===path && !state.linearDuty,'one explicit create, no early dispatch');
  fields.mode.value='notify'; fields.mode.dispatchEvent(new Event('change',{bubbles:true}));
  fields.first.checked=false;
  await snapshot('project-ready');
  const flush=h.host.flush;
  h.host.flush=async()=>{throw Error('Test save failure');};
  await press('Enter',{metaKey:true});
  await until(()=>$('.vc-dialog-error')?.textContent.includes('Test save failure'),'recoverable error');
  assert(state.ws===original && !state.linearDuty && state.cards.length===1,'failed save restores original board');
  assert(input.value===path && fields.mode.value==='notify','selection preserved for retry');
  await log('OK','restored canvas, session list and project after simulated save failure');
  h.host.flush=flush;
  await press('Enter',{metaKey:true}); await until(()=>!dialog.open,'save');
  assert(state.ws===ws.value && state.linearDuty.workspace===state.ws,'show target at start');
  await snapshot('project-start');
  await leave();
}
