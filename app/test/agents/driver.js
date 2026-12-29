// Injected only in a Tauri e2e build. Use the real keyboard handlers, xterm,
// IPC, and tmux process lifecycle. run.py supplies the isolated test paths.
// A covered WebView can pause transitions indefinitely between frames.
if (config.artifacts) {
  const style = document.createElement('style');
  style.textContent = '#world,.card{transition:none!important}';
  document.head.appendChild(style);
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (check, label, timeout = 18000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (check()) return;
    await wait(100);
  }
  throw new Error('timeout: ' + label);
};
await until(() => window.__vc?.ready, 'app ready', 45000);
const { state, rt, term, invoke, snaps, statusOf, byId } = window.__vc;
const log = (name, data = '') => invoke('e2e_log', { line:name + ' ' + JSON.stringify(data) });
const assert = (condition, label) => { if (!condition) throw new Error(label); };
const statuses = () => state.cards.map(c => [c.agent, statusOf(c), snaps.get(c.id)?.event, snaps.get(c.id)?.warning]);
const press = async (key, options = {}) => {
  const code = key === ';' ? 'Semicolon' : /^[a-z]$/.test(key) ? 'Key' + key.toUpperCase() : key;
  (document.activeElement || document.body).dispatchEvent(
    new KeyboardEvent('keydown', { key, code, bubbles:true, cancelable:true, ...options }));
  await wait(75);
};
const cmd = async text => {
  assert(rt.mode === 'normal', 'expected canvas before ' + text);
  await press(':');
  const input = document.getElementById('cmdi');
  await until(() => rt.mode === 'cmd' && document.activeElement === input, 'command input for ' + text);
  input.value = text;
  input.dispatchEvent(new Event('input'));
  await press('Enter');
  await until(() => rt.mode !== 'cmd', text);
};
const confirm = async text => {
  await cmd(text);
  assert(rt.mode === 'confirm', 'expected confirmation for ' + text);
  await press('y');
};
const back = async () => {
  await press(';', { metaKey:true });
  await until(() => rt.mode === 'normal', 'back to canvas');
};
const attached = async () => until(() => rt.mode === 'session' && term.client != null, 'attached terminal');
const open = async (agent, title = '') => {
  await cmd('new ' + agent + ' ' + title);
  await attached();
  return byId(state.cur);
};
const send = async text => { term.send(text); await wait(120); term.send('\r'); };
const terminalKey = (key, code) => {
  const event = new KeyboardEvent('keydown', { key, code:key, keyCode:code, bubbles:true, cancelable:true });
  if (event.keyCode !== code) Object.defineProperty(event, 'keyCode', { value:code });
  term.term.textarea.dispatchEvent(event);
};
const expect = async (card, value, extra = () => true, timeout) => {
  await until(() => statusOf(card) === value && extra(), card.agent + ' ' + value, timeout);
};
const snapshot = async name => {
  if (!config.artifacts) return;
  await wait(350);
  await invoke('e2e_snapshot', { path:config.artifacts + '/' + name + '.png' });
};
const fit = async () => {
  // Layout only: make all cards visible in a single evidence image.
  state.cards.forEach((card, i) => Object.assign(card, { x:(i % 3) * 370, y:Math.floor(i / 3) * 234 }));
  await press('z'); await press('a');
};
try {
  // The established agent workflows verify the Simplified Chinese UI.
  if (state.language !== 'zh-CN') await cmd('language zh-CN');
  await run();
  await cmd('w');
  await wait(350);
  await log('PASS', statuses());
} catch (err) {
  await log('FAIL', { reason:String(err), location:err.stack, mode:rt.mode, msg:rt.msg, statuses:statuses(),
    tail:term.text().trim().split('\n').slice(-8), last:snaps.get(state.cur)?.screen?.trim()?.slice(-280) });
}
