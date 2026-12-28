// Run only with a throwaway HOME, two verified test packages and an e2e build.
async function run() {
  const h=window.__vc.plugins, id='work-station';
  const row=()=>h.official.get(id);
  const driver=()=>h.officialDrivers.get(id).driver;
  const mounted=(version,mcp)=>{
    const {pack}=h.officialDrivers.get(id);
    assert(pack.version===version && pack.code===row().pack.code && pack.css===row().pack.css,
      'unexpected driver mounted '+version);
    assert((pack.mcp ?? null)===mcp && (mcp ? driver().mcp?.api===1 : !driver().mcp),
      'MCP capability differs from the signed release '+version);
  };
  const find=op=>h.page.querySelector('[data-op="driver-'+op+'"]');
  const confirm=async()=>{
    await until(()=>h.dialog.open,'confirmation');
    await press('Enter',{metaKey:true});
    await until(()=>!h.dialog.open || h.dialog.querySelector('.vc-dialog-error')?.innerText,'action');
    if (h.dialog.open) throw Error(h.dialog.querySelector('.vc-dialog-error').innerText);
  };
  await cmd('plugins');
  await until(()=>find('check') && !h.checking,'manager');
  if (config.phase==='damaged') {
    assert(!row().offer && row().updateError && row().pack.version===config.before,'tampered package rejected');
    await snapshot('updates-invalid');
  } else if (config.phase==='upgrade') {
    assert(row().offer?.pack.version===config.after && row().pack.version===config.before,'no unconfirmed install');
    await press('u');
    await until(()=>!h.checking && find('update'),'refresh');
    await snapshot('updates-ready');
    function busy() { return true; }
    driver().updateBusy=busy;
    await press('j');
    const list=[...h.page.querySelectorAll('button:not(:disabled),summary')];
    for (let i=0;i<list.length && document.activeElement!==find('update');i++) await press('j');
    assert(document.activeElement===find('update'),'keyboard navigation');
    await press('Tab');
    assert(h.page.contains(document.activeElement) && document.activeElement!==find('update'),'tab through operations');
    await press('Tab',{shiftKey:true});
    assert(document.activeElement===find('update'),'focus restored');
    find('update').click();
    await until(()=>h.dialog.open,'review update');
    const initial=document.activeElement;
    await press('Tab');
    assert(h.dialog.contains(document.activeElement) && document.activeElement!==initial,'tab through confirmation');
    assert(h.dialog.innerText.includes('空闲后更新'),'busy confirmation');
    await snapshot('updates-review');
    await confirm();
    await until(()=>find('cancel'),'queued');
    assert(row().pack.version===config.before && row().queued===config.after,'queued exact release');
    await snapshot('updates-queue');
  } else if (config.phase==='resume') {
    await until(()=>row()?.pack?.version===config.after && find('back') && !h.applyingUpdate,'installed from cache');
    mounted(config.after,config.afterMcp);
    assert(row().previous===config.before,'last known version');
    find('back').click();
    await confirm();
    await until(()=>row().updates.pinned && row().pack.version===config.before,'rolled back');
    mounted(config.before,config.beforeMcp);
  } else {
    await press('u'); await wait(200);
    assert(row().updates.pinned && !row().offer && row().pack.version===config.before,'pin survived restart');
    mounted(config.before,config.beforeMcp);
    await snapshot('updates-pin');
    find('pin').click();
    await until(()=>!row().updates.pinned && find('update'),'unlocked');
    find('update').click(); await confirm();
    mounted(config.after,config.afterMcp);
  }
  await press('Escape'); await until(()=>rt.mode==='normal','exit manager');
}
