// Exercise the installed Codex reader and the actual WebKit custom protocol.
async function run() {
  const click = await openPreview('HTML 预览', 'HTML preview', '交互原型');
  const session = term.client;
  const pane = () => document.querySelector('.codex-html');
  const frame = () => pane()?.querySelector('iframe');
  const ready = () => pane()?.classList.contains('ready');
  const action = () => pane()?.querySelector('.codex-html-interact');
  const denied = async (client, label) => {
    const tab = { label, lines:[[1, '<!doctype html>']] };
    const reason = await invoke('codex_html_preview', { client, tab }).then(() => null, error => error);
    assert(reason === 'unavailable', 'unexpected file access ' + label);
  };
  let scripts = 0, proof, photo, y = 0;
  window.addEventListener('message', event => {
    if (event.source !== frame()?.contentWindow) return;
    if (event.data === 'page script') scripts++;
    if (event.data?.proof) proof = event.data;
    if (event.data?.photo) photo = event.data;
    if (Number.isFinite(event.data?.top)) y = event.data.top;
  });
  await snapshot('01-reply');
  click('交互原型');
  await until(ready, 'HTML preview');
  await denied(session, 'unlinked.html');
  const first = frame().src;
  assert(first.startsWith('vimber-preview://') && !first.includes(config.cwd), 'opaque preview');
  assert(frame().sandbox.value === 'allow-scripts', 'restricted sandbox');
  await snapshot('02-static');
  assert(!scripts && !proof && !action().hidden, 'script opt-in');
  assert(frame().style.backgroundColor === 'rgb(245, 246, 247)', 'scroll gutter matches page');
  action().click();
  await until(() => ready() && proof, 'page loaded its assets');
  await log('WebKit', proof);
  assert(scripts === 1 && frame().src !== first, 'separate interactive page');
  assert(proof.width === 128 && proof.color === 'rgb(22, 96, 82)', 'relative image and CSS');
  assert(!proof.parentAccess && !proof.ipc && !proof.network && proof.blocked.includes('connect-src'),
    'sandbox, no IPC or network');
  await snapshot('03-live');
  const live = frame();
  await press('Enter', { metaKey:true });
  assert(pane().classList.contains('expanded'), 'expand');
  live.contentWindow.postMessage('test-photo', '*');
  await until(() => photo, 'open original');
  assert(photo.photo === 128 && !photo.open && !photo.escaped && pane().classList.contains('expanded'),
    'one Escape closes only the local image');
  await log('photo', photo);
  term.focus();
  terminalKey('ArrowDown', 40);
  await until(() => y > 0, 'scroll HTML');
  terminalKey('End', 35);
  await until(() => y > 500, 'end of report');
  terminalKey('Home', 36);
  await until(() => y === 0, 'top of report');
  terminalKey('Escape', 27);
  assert(!pane().classList.contains('expanded') && frame() === live, 'collapse without reloading');
  pane().querySelector('button').click();
  assert(pane().classList.contains('source') && !live.offsetHeight, 'reveal native code');
  await snapshot('04-source');
  await press('Enter', { metaKey:true });
  assert(frame() === live && live.offsetHeight && scripts === 1, 'resume preview');
  action().click();
  await until(() => ready() && frame().src === first, 'stop scripts');
  await log('keys', 'read, scroll, expand, collapse, source, resume, stop scripts');

  term.send('p');
  await until(() => !pane() && term.text().includes('File path'), 'native path');
  terminalKey('Escape', 27);
  await until(ready, 'return from path');
  assert(frame().src !== first, 'new lease');
  click('项目验收报告');
  await until(() => ready() && action().hidden, 'other index.html');
  await snapshot('05-second');
  terminalKey('ArrowLeft', 37);
  await until(() => ready() && !action().hidden, 'first index.html');
  for (const [width, mode] of [[728, 'wrapped'], [610, 'full'], [null, 'restored']]) {
    term.host.style.width = width ? width + 'px' : '';
    term.fit();
    await until(() => ready() && (mode === 'full' ? !term.text().split('\n')[0].includes('│') :
      mode === 'wrapped' ? !term.text().includes('1 <!doctype') : term.text().includes('│')), mode);
    await snapshot('06-' + mode);
    assert(ready() && !action().hidden && scripts === 1, 'same page in reading mode');
    await log(mode, term.size());
  }
  await back();
  assert(!pane(), 'no preview on the canvas');
  await press('i');
  await attached();
  await until(() => ready() && !action().hidden, 'reattach');
  assert(term.client !== session, 'fresh client');
  await denied(session, 'index.html');
  terminalKey('Escape', 27);
  await until(() => ready() && action().hidden, 'close first tab');
  await snapshot('07-last-tab');
  assert(term.text().split('\n')[0].split('│').pop().includes('index.html'), 'one index.html remains');
  terminalKey('Escape', 27);
  await until(() => !pane() && !term.text().includes('doctype'), 'close HTML reader');
  assert(term.text().includes('交互原型'), 'back in same conversation');
  await log('restored', 'path, duplicate filenames, detach, stale client, two native closes');
  await back();
}
