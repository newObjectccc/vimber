// What a user does on the canvas. context.py answers as the model and checks
// what every CLI really sent.
async function run() {
  const { graph } = window.__vc;
  const { agents, files, setup } = config;
  const cards = [], seen = new Set();
  let turn = 100;
  const go = async card => { await cmd('b ' + card.title); assert(state.cur === card.id, 'selected ' + card.title); };
  const row = card => document.querySelector(`.link-row[data-target="${card.id}"]`);
  const label = card => row(card)?.querySelector('.receipt').textContent;
  const hint = () => document.querySelector('#pop.md-links p').textContent;

  const vim = async (keys, title) => {
    await attached();
    await until(() => term.text().includes(title), 'nvim shows ' + title);
    term.send('\x1b' + keys + ':wq\r');
    await until(() => rt.mode === 'normal', 'saved ' + title);
  };
  const write = async (title, keys) => {
    await cmd('md ' + title);
    await vim(keys, title);
    return graph.notes.find(n => n.title === title);
  };
  const start = async (agent, title) => {
    const card = await open(agent, title);
    await back();
    await until(() => snaps.get(card.id)?.exists, 'started ' + title);
    return card;
  };
  const links = async note => {
    await go(note);
    await cmd('link');
    await until(() => document.querySelector('.link-row'), 'link picker');
  };
  // Clicking a row toggles it. The label must appear without reopening the list.
  const toggle = async (list, expected) => {
    for (const card of list) {
      row(card).click();
      await until(() => !rt.savingLinks, 'saved link');
      const text = expected(card);
      await until(() => label(card) === text, `${card.title}: ${text}, got ${label(card)}`, 6000);
    }
  };

  const ready = async card => {
    const input = /Type your message|Type a prompt|Ask anything|Ask Codex|输入消息|No session yet|auto mode on|\/ (for )?commands|\(fixture\)/;
    for (let i = 0; i < 150; i++) {
      const text = term.text();
      if (input.test(text)) return wait(1200);
      // First-run questions about our own empty folder and Vimber's own hook.
      if (/Hooks need review/.test(text)) { terminalKey('ArrowDown', 40); await wait(300); }
      if (/Hooks need review|Trust and continue|trust the files in this folder/i.test(text)) { terminalKey('Enter', 13); await wait(900); }
      await wait(200);
    }
    throw new Error('unknown start screen of ' + card.title);
  };
  const ask = async (card, step, extra = '') => {
    const n = ++turn;
    await go(card);
    await press('i');
    await attached();
    if (!seen.has(card.id)) await ready(card);
    seen.add(card.id);
    const question = 'VCQ-' + n + extra;
    term.send(question);
    await until(() => term.text().includes('VCQ-' + n), `typed in ${card.title}`);
    await wait(700);
    term.send('\r');
    await until(() => term.text().includes('VCA-' + n), `reply in ${card.title}`, 45000);
    await wait(500);
    await log('turn', { n, agent: card.agent, step });
    await back();
  };
  const round = async (step, list = cards) => { for (const card of list) await ask(card, step); };

  await cmd('add ' + config.cwd);
  await until(() => state.ws === config.cwd, 'workspace');
  const note = await write('接口约定', 'Go- 版本标记 ' + config.one + '\x1b');

  // Sessions that cannot receive anything yet say so, and say what to do.
  const early = [];
  for (const agent of agents.filter(a => setup.includes(a) || a === 'copilot')) early.push(await start(agent, '未接入 ' + agent));
  if (early.length) {
    await links(note);
    await toggle(early, c => setup.includes(c.agent) ? '需先配置一次 hook' : '未接入 · 需另开会话');
    for (const card of early) {
      while (rt.links.selected !== card.id) await press('j');
      await wait(80);
      assert(hint().includes('README'), 'hint for ' + card.title + ': ' + hint());
      await log('hint', [card.agent, label(card), hint()]);
    }
    const fits = async name => {
      for (const el of document.querySelectorAll('.link-row .receipt, .link-row .link-name')) {
        assert(el.scrollWidth <= el.clientWidth + 1, name + ' cuts off ' + el.textContent);
      }
      const p = document.querySelector('#pop.md-links p');
      assert(p.scrollHeight <= p.clientHeight + 1, name + ' cuts off ' + hint());
      await snapshot(name);
    };
    await fits('01-not-connected');
    await press('Escape');
    await cmd('language en');
    await links(note);
    for (const [agent, text] of [['copilot', 'check the CLI version listed in the README'], ['kimi', 'Add the hook from the README']]) {
      const card = early.find(c => c.agent === agent);
      if (!card) continue;
      while (rt.links.selected !== card.id) await press('j');
      await wait(80);
      assert(hint().includes(text), 'English hint: ' + hint());
      await fits('01-not-connected-en-' + agent);
    }
    await press('Escape');
    await cmd('language zh-CN');
    await log('setup');
    await wait(700);
    for (const card of early) {
      await go(card);
      await press('d'); await press('d');
      assert(rt.mode === 'confirm', 'confirm archive');
      await press('y');
      await until(() => !byId(card.id), 'archived');
    }
  }

  for (const agent of agents) cards.push(await start(agent, '接口 ' + agent));
  await until(() => cards.every(c => snaps.get(c.id)?.contextReady), 'connected: '
    + cards.filter(c => !snaps.get(c.id)?.contextReady).map(c => c.agent), 8000);
  await round('before');

  await links(note);
  await toggle(cards, c => files.includes(c.agent) ? '每次提问自动读取'
    : c.agent === 'codex' ? '首次需 /hooks 信任' : '下次提问生效');
  await snapshot('02-linked');
  await press('Escape');
  await round('linked');

  const received = c => files.includes(c.agent) ? '每次提问自动读取' : '已提供给 CLI';
  const check = async expected => {
    for (const card of cards) await until(() => label(card) === expected(card), `${card.title}: ${expected(card)}, got ${label(card)}`, 6000);
  };
  await links(note);
  await check(received);
  await snapshot('03-delivered');
  await press('Escape');

  await go(note);
  await press('e');
  await vim(`:%s/${config.one}/${config.two}/\r`, '接口约定');
  await until(() => window.__vc && document.querySelector('.md-excerpt')?.textContent.includes(config.two), 'preview of the edit');
  await links(note);
  await check(c => files.includes(c.agent) ? '每次提问自动读取' : '下次提问生效');
  await press('Escape');
  await round('edited');

  // Grow a linked document past the limit. The next question must follow.
  const long = await write('完整需求', `Go${config.head}\x1b`);
  await links(long);
  await toggle(cards, c => files.includes(c.agent) ? '每次提问自动读取' : '下次提问生效');
  await press('Escape');
  await go(long);
  await press('e');
  await vim(`:call append('$', map(range(1,1100), {i,_ -> printf('%04d 用于超过长度上限的正文', i)}) + ['${config.tail}'])\r`, '完整需求');
  await round('long');
  await links(long);
  await check(c => files.includes(c.agent) ? '内容较长 · 按需读取' : '已提供 · 含节选');
  await snapshot('04-long');
  await press('Escape');
  for (const card of cards.filter(c => files.includes(c.agent))) {
    await ask(card, 'read', ' read ' + long.id);
  }

  await fit();
  await snapshot('05-canvas');
  for (const doc of [note, long]) {
    await links(doc);
    await toggle(cards, () => '未连接');
    await press('Escape');
  }
  await round('unlinked');
}
