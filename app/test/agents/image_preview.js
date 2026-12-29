// Injected after driver.js by image_preview.py. Click the real terminal link,
// including when the previous text contains double-width characters.
async function run() {
  const card = await open('codex', '图片预览');
  const text = () => term.text();
  const review = () => /Continue without trusting|Hooks need review/.test(text());
  const preview = () => document.querySelector('.codex-preview');
  const showing = (width, height) => {
    const img = preview()?.querySelector('img');
    return img?.naturalWidth === width && img.naturalHeight === height;
  };
  const sample = () => showing(config.width, config.height);
  const denied = async (client, label) => {
    const tab = { label, format:'PNG', width:128, height:128 };
    const reason = await invoke('codex_image_preview', { client, tab }).then(() => null, error => error);
    assert(reason === 'unavailable', 'unexpected file access ' + label);
  };
  const click = label => {
    const t = term.term, b = t.buffer.active;
    const screen = t.element.querySelector('.xterm-screen').getBoundingClientRect();
    const y = text().split('\n').findIndex(s => s.includes(label));
    assert(y >= 0, 'missing link ' + label);
    const row = b.getLine(b.viewportY + y);
    let x = 0;
    while (x < t.cols && !row.translateToString(true, x).startsWith(label)) x++;
    assert(x < t.cols, 'missing cell ' + label);
    const clientX = screen.left + (x + 1.5) * screen.width / t.cols;
    const clientY = screen.top + (y + .5) * screen.height / t.rows;
    const element = document.elementFromPoint(clientX, clientY);
    for (const type of ['mousemove', 'mousedown', 'mouseup', 'click']) {
      element.dispatchEvent(new MouseEvent(type, { bubbles:true, cancelable:true, clientX, clientY,
        button:0, buttons:type === 'mousedown' ? 1 : 0, view:window }));
    }
  };
  await until(() => review() || /Ask Codex|OpenAI Codex/.test(text()), 'CLI ready');
  await wait(650);
  if (review()) {
    term.send('\x1b');
    await until(() => !review(), 'skip optional hooks');
  }
  term.send('Image preview');
  await until(() => text().includes('Image preview'), 'input committed');
  await wait(650); // let the CLI's paste detector settle before Enter
  term.send('\r');
  await until(() => text().includes('下载高清原图') && card.sid, 'bound local reply');
  await snapshot('01-reply');
  click('下载高清原图');
  await until(sample, 'generated file preview');
  const session = term.client;
  await denied(session, 'unlinked.png');
  await log('PNG', [config.width, config.height, term.size()]);
  await snapshot('02-preview');
  await press('Enter', { metaKey:true });
  assert(preview()?.classList.contains('expanded'), '⌘Enter zoom');
  await snapshot('03-zoom');
  terminalKey('Escape', 27);
  await until(() => sample() && !preview().classList.contains('expanded'), 'first Esc only exits zoom');
  preview().click();
  assert(preview().classList.contains('expanded'), 'click zoom');
  preview().click();
  assert(document.activeElement === term.term.textarea, 'terminal focus');
  term.send('p');
  await until(() => !preview() && text().includes('File path'), 'native path action');
  await snapshot('04-path');
  terminalKey('Escape', 27);
  await until(sample, 'return from path');
  click('项目配图');
  await until(() => showing(128, 128), 'workspace Markdown image');
  await snapshot('05-project');
  terminalKey('ArrowLeft', 37);
  await until(sample, 'previous image');
  terminalKey('ArrowRight', 39);
  await until(() => showing(128, 128), 'next image');
  terminalKey('Escape', 27);
  await until(sample, 'close second tab');
  await log('keys', 'zoom, Esc, path, project link, arrows, close tab');

  for (const [width, mode] of [[728, 'wrapped'], [610, 'full'], [null, 'restored']]) {
    term.host.style.width = width ? width + 'px' : '';
    term.fit();
    await until(() => sample() && (mode === 'full' ? !text().split('\n')[0].includes('│') :
      mode === 'wrapped' ? /│\s+in this terminal/.test(text()) : text().includes('│')), mode);
    await snapshot('06-' + mode);
    assert(sample() && term.client === session, 'original client at ' + mode);
    await log(mode, term.size());
  }
  await back();
  assert(!preview(), 'no image on the canvas');
  await press('i');
  await attached();
  await until(sample, 'preview on reattach');
  assert(term.client !== session, 'fresh PTY client');
  await denied(session, 'diagram.png');
  await log('denied', 'unlinked local image and stale PTY client');
  await snapshot('07-reattach');
  terminalKey('Escape', 27);
  await until(() => !preview() && !text().includes('PNG ·'), 'native close');
  assert(text().includes('下载高清原图'), 'original transcript');
  await snapshot('08-close');
  await log('restored', 'same conversation after detach and Esc');
  await back();
}
