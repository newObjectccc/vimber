// Real Work Station key handlers and native IPC, with a synthetic Linear feed.
// During the loop the panel is closed. Reopening must not drive a second send.
async function run() {
  const ui = window.__vc.plugins;
  const view = ui.forSpec(ui.registry.byKey('w')).inspect();
  const meta = key => press(key, {metaKey:true});
  const enter = async () => {
    await Promise.all([press(' '),press('w')]);
    await until(() => view.visible, 'open Work Station');
  };
  const leave = async () => {
    await press('Escape');
    await until(() => !view.visible, 'leave Work Station');
  };
  const type = async text => {
    await until(() => document.activeElement?.matches('.cm-content'), 'editor');
    assert(document.execCommand('insertText',false,text), 'insert Markdown');
    await wait(150);
    await meta('Enter');
  };
  if (config.phase === 'init') {
    await enter();
    await leave();
    return;
  }
  const current = () => ui.real.launches[0];
  const flow = () => current()?.flow;
  if (config.phase === 'start') {
    await enter();
    await until(() => view.docs && view.row, 'read drafts');
    for (const [role,key] of [['work','e'],['check','a']]) {
      const id = config[role];
      assert(view.available.includes(id), 'missing interactive agent ' + id + ' ' + view.available);
      for (let i=0; i<view.available.length && view.agents[role] !== id; i++) await press(key);
      assert(view.agents[role] === id,'select ' + id);
    }
    await press('-');
    assert(view.maxRounds === 2,'reduce limit');
    await press('+',{shiftKey:true});
    assert(view.maxRounds === 3,'default includes first review');
    await press('c');
    await type('# 共识\n清空搜索后保留最近会话，忽略上一条搜索请求。');
    await until(() => view.edit?.doc === 'acceptance', 'write acceptance');
    await type('# 验收用例\n- [ ] 输入后清空，过期的响应不会覆盖最近会话。\n- [ ] 按两次 Esc 后，焦点回到列表。');
    await until(() => !view.edit && view.step === 'launch', 'prepare');
    if (config.manual.includes(config.work) || config.manual.includes(config.check))
      assert(document.querySelector('.ls-plan').innerText.includes('需手动提交首条提示'), 'missing preflight hint');
    await snapshot('relay-ready');
    await meta('Enter');
    await press('Enter',{metaKey:true,repeat:true});
    await until(() => view.launch || !ui.toast.hidden, 'start');
    assert(view.launch?.check.startedAt, view.launch?.error || ui.toast.innerText);
    if (config.restart && config.outcome !== 'uncertain') {
      await until(() => !view.sending, 'finish saving both cards');
      await press('v');
      await until(() => {
        const canvas = document.getElementById('canvas').getBoundingClientRect();
        const cards = [...document.querySelectorAll('#world .card')];
        return !view.visible && cards.length === 2 && cards.every(card => {
          const box = card.getBoundingClientRect();
          return box.width > 0 && box.left >= canvas.left && box.right <= canvas.right &&
            box.top >= canvas.top && box.bottom <= canvas.bottom;
        });
      }, 'v frames both original sessions');
      await log('FRAMED', state.cards.map(c => c.id));
    } else await leave();
  }
  const joined = new Set();
  let previous = '', handled = false;
  const copy = async () => {
    let text = '';
    // Never write to the user's clipboard.
    Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{writeText:async x => {text = x;}}});
    await press('y');
    assert(text && text === flow().recovery?.text, 'recovery prompt did not match this step');
    return text;
  };
  const deadline = Date.now() + 68000;
  while (Date.now() < deadline) {
    const f = flow();
    if (!f) { await wait(150); continue; }
    const next = [f.role,f.round,f.stage,f.note].join('/');
    if (previous !== next) {
      await log('ROUTE',next);
      previous = next;
    }
    assert(state.cards.length === 2 && ui.real.launches.length === 1,'a third session was created');
    if (config.phase === 'start' && f.round === 2 && config.restart && f.stage === 'waiting') {
      await snapshot('relay-rework');
      return;
    }
    const target = f.recovery?.role;
    const agent = target && current()[target].agent;
    if (target && f.stage === 'waiting' && !joined.has(target) && (config.manual.includes(agent) ||
        agent === 'copilot' && config.installed.includes(agent))) {
      // Exercise the user's manual pickup in this private CLI. Never submit
      // arbitrary clipboard contents or send to a non-fixture session.
      await enter();
      await until(() => view.launch?.flow.recovery?.role === target, 'show matching prompt');
      const pickup = await copy();
      assert(pickup.includes(target + '.sh') && !/[\r\n]/.test(pickup),'unsafe pickup');
      await snapshot('relay-pickup-' + target);
      await press(target !== f.role ? 'Enter' : target === 'work' ? '1' : '2');
      await attached();
      assert(rt.view.id === current()[target].card, 'wrong terminal');
      if (config.installed.includes(agent) && config.manual.includes(agent)) {
        await log('PREPARE_TUI', target);
        await wait(4200);
        // Match a pasted prompt followed by a deliberate, separate Return.
        term.send('\x1b[200~' + pickup + '\x1b[201~');
        await wait(700);
        term.send('\r');
        await wait(350);
      } else await send(pickup);
      await back();
      joined.add(target);
      await log('JOINED', target);
      continue;
    }
    if (config.outcome === 'uncertain' && config.phase === 'start' && f.stage === 'missing') return;
    if (f.stage === 'uncertain' && config.outcome === 'uncertain' && !handled) {
      handled = true;
      await enter();
      await until(() => view.launch?.flow.stage === 'uncertain', 'show uncertain');
      await snapshot('relay-uncertain');
      assert((await copy()).includes(f.ticket + '.md'), 'wrong recovery ticket');
      await meta('Enter');
      await wait(2600);
      assert(flow().stage === 'uncertain' && flow().ticket === f.ticket, 'unconfirmed paste resent');
      const stop = async () => {
        await press('X',{shiftKey:true,code:'KeyX'});
        await until(() => ui.dialog.open, 'confirm stop');
      };
      await stop();
      await snapshot('relay-stop');
      await press('Escape');
      await until(() => !ui.dialog.open, 'cancel stop');
      assert(flow().stage === 'uncertain', 'cancel stopped relay');
      await stop();
      await meta('Enter');
      await until(() => flow().stage === 'stopped' && !ui.dialog.open,'stop without killing sessions');
      await leave();
    }
    if (f.stage === 'blocked' || f.stage === 'missing' && config.outcome === 'missing') {
      assert(f.round === 1 && f.role === 'check','blocker advanced the round');
      await enter();
      await until(() => !!view.launch, 'show original pair');
      await snapshot('relay-' + f.stage);
      await meta('Enter');
      await until(() => flow().ticket !== f.ticket,'resume in same session');
      await leave();
    }
    if (['passed','exhausted','stopped'].includes(f.stage)) {
      assert(f.stage === config.end, 'wrong terminal result');
      assert(f.round === config.rounds, 'wrong number of rounds');
      assert(f.maxRounds === 3, 'wrong limit');
      await snapshot('relay-canvas');
      await enter();
      await until(() => view.launch?.flow.stage === f.stage, 'open result');
      const bar = document.querySelector('.ls-progress');
      const label = {passed:'验收通过', exhausted:'已达上限', stopped:'已停止交接'}[f.stage];
      assert(bar.textContent.includes(label),'result missing');
      assert(!bar.innerText.includes('VIMBER'),'raw protocol shown');
      await until(() => document.querySelector('.ls-results').innerText.includes('第 ' + f.round + ' 次交付记录'), 'final handoff visible');
      await snapshot('relay-result');
      if (f.round > 1) {
        await press(',');
        await until(() => view.reviewRound === f.round - 1, 'earlier round');
        const sessionText = () => [...document.querySelectorAll('.ls-reply')].map(el=>el.innerText).join('');
        await until(() => sessionText().includes('复现步骤 A') && sessionText().includes('证据 B'), 'previous evidence');
        assert(!sessionText().includes('复验通过') && !sessionText().includes('VIMBER'), 'stale or raw reply');
        await snapshot('relay-previous');
        await press('.');
        assert(!view.reviewRound,'latest round');
        await press(',');
        await press('Escape');
        assert(view.visible && !view.reviewRound, 'escape from previous');
      }
      await meta('Enter');
      await wait(800);
      assert(flow().ticket === f.ticket && flow().stage === f.stage,'terminal result changed');
      await leave();
      return;
    }
    await wait(200);
  }
  throw new Error('relay stalled on ' + previous);
}
