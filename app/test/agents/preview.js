// Run the installed CLI in a disposable HOME. Wait for the fixture model
// and workspace in the status bar, not the initial splash screen.
async function openPreview(title, prompt, link) {
  const card = await open('codex', title);
  const text = () => term.text();
  await until(() => /gpt-5\.4.*~\//.test(text()) && !text().includes('Waiting for startup'), 'CLI ready', 35000);
  term.send(prompt);
  await until(() => text().includes('› ' + prompt), 'input committed');
  await wait(650); // let the CLI's paste detector settle before Enter
  term.send('\r');
  await until(() => text().includes(link) && card.sid, 'bound local reply');

  // Click the real terminal link, accounting for double-width characters.
  return terminalClick;
}

function terminalClick(label, metaKey = false) {
  const t = term.term, b = t.buffer.active;
  const screen = t.element.querySelector('.xterm-screen').getBoundingClientRect();
  const y = term.text().split('\n').findIndex(s => s.includes(label));
  assert(y >= 0, 'missing link ' + label);
  const row = b.getLine(b.viewportY + y);
  let x = 0;
  while (x < t.cols && !row.translateToString(true, x).startsWith(label)) x++;
  assert(x < t.cols, 'missing cell ' + label);
  const clientX = screen.left + (x + 1.5) * screen.width / t.cols;
  const clientY = screen.top + (y + .5) * screen.height / t.rows;
  const element = document.elementFromPoint(clientX, clientY);
  for (const type of ['mousemove', 'mousedown', 'mouseup', 'click']) {
    element.dispatchEvent(new MouseEvent(type, { bubbles:true, cancelable:true, metaKey, clientX, clientY,
      button:0, buttons:type === 'mousedown' ? 1 : 0, view:window }));
  }
}
