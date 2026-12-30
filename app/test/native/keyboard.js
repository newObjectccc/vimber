(async () => {
  const stage = Number('FIXTURE_STAGE'),
    home = 'FIXTURE_HOME';
  const pause = (n) => new Promise((resolve) => setTimeout(resolve, n));
  async function wait(test, what, timeout = 12500) {
    const end = Date.now() + timeout;
    while (!test()) {
      if (Date.now() > end) throw Error('timeout ' + what);
      await pause(45);
    }
  }
  try {
    await wait(() => window.__vc?.ready, 'app init', 18000);
  } catch (e) {
    let reason = document.querySelector('#cmdp')?.textContent || String(e);
    const entry = document.querySelector('script[type=module][src]');
    if (entry) {
      try {
        await import(entry.src);
      } catch (error) {
        reason = String(error) + ' ' + error.stack;
      }
    }
    await window.__TAURI_INTERNALS__.invoke('e2e_log', { line: 'FAIL startup ' + reason });
    return;
  }
  const { invoke, state, rt, term, snaps, statusOf, byId, persist, refresh } = __vc;
  const log = (line) => invoke('e2e_log', { line });
  const shot = async (name) => {
    await pause(225);
    await invoke('e2e_snapshot', { path: home + '/canvas/' + name + '.png' });
  };
  const card = (id) => state.cards.find((c) => c.id === id);
  const $ = (q) => document.querySelector(q);
  const text = () => $('#kb-layer').innerText;
  const check = async (cond, label) => {
    if (!cond) throw Error(label);
    await log('PASS ' + label);
  };
  function key(k) {
    const a = k.split('+'),
      key = a.pop(),
      ctrlKey = a.includes('C'),
      metaKey = a.includes('M'),
      shiftKey = a.includes('S') || (key.toLowerCase() !== key && key.length === 1);
    const code = /^[a-z]$/i.test(key)
      ? 'Key' + key.toUpperCase()
      : /^\d$/.test(key)
        ? 'Digit' + key
        : key === ' '
          ? 'Space'
          : key === ';'
            ? 'Semicolon'
            : key;
    for (const type of ['keydown', 'keyup'])
      document.activeElement.dispatchEvent(
        new KeyboardEvent(type, {
          key,
          code,
          keyCode: { Escape: 27, Enter: 13, Tab: 9 }[key] || key.toUpperCase().charCodeAt(0),
          bubbles: true,
          cancelable: true,
          ctrlKey,
          metaKey,
          shiftKey,
        })
      );
  }
  const hit = async (...keys) => {
    for (const k of keys) {
      key(k);
      await pause(15);
    }
  };
  const insert = async (t) => {
    if (!document.execCommand('insertText', false, t)) throw Error('Could not insert ' + t);
    await pause(80);
  };
  const cmd = async (t) => {
    await hit(':');
    await insert(t);
    await hit('Enter');
  };
  const ready = () => wait(() => $('#kb-confirm') && !text().includes('检查中'), 'review');
  const complete = () => wait(() => $('#kb-confirm')?.textContent.includes('完成'), 'receipts', 20000);
  const errors = [];
  addEventListener('error', (e) => errors.push(e.message));
  addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
  try {
    const info = await invoke('init');
    if (info.userHome !== home || info.dataDir !== home + '/canvas' || !info.e2e) throw Error('fixture home');
    await log('START ' + stage + ' WKWebView ' + innerWidth + '×' + innerHeight);
    if (stage === 2) {
      await check(
        state.sideSessionsOnly && $('#side [data-side-filter="sessions"]').getAttribute('aria-pressed') === 'true' &&
          $('#side [data-side-filter="pending"]').getAttribute('aria-pressed') === 'false',
        '重启保留只看会话，清除临时状态筛选'
      );
      $('#side [data-side-filter="sessions"]').click();
      await check(
        card('c2').draft === '梳理表单状态。' && card('c5').draft === '汇报慢查询。',
        '重启后两份被拦截草稿保留'
      );
      await check(card('c1').draft === '折叠验证' && card('c1').deliveryPending, '结果不明标记与原草稿保留');
      await check(statusOf(card('c1')) === 'done' && statusOf(card('c2')) === 'waiting', '重启后接回原进程');
      await check(state.groups.length === 1 && Object.keys(state.macros).length > 0, '分组和宏持久化');
      await hit('g', 'g', ' ', 's');
      await ready();
      await check($('#kb-confirm').disabled && text().includes('待核对'), '避免重复提交');
      await hit('Escape');
      await cmd('checked');
      await hit('y');
      await check(!card('c1').deliveryPending && card('c1').draft === '折叠验证', '核对后仍保留原文');
      await cmd('stop');
      await hit('n');
      await check(statusOf(card('c1')) === 'done', '取消停止无副作用');
      await cmd('stop');
      await hit('y');
      await wait(() => statusOf(card('c1')) === 'saved', 'process stopped');
      await check(
        card('c1').sid === '00000000-0000-4000-8000-000000000001' && card('c1').draft === '折叠验证',
        '停止后保留卡、会话 ID 和草稿'
      );
      await cmd('delete');
      await hit('n');
      await check(!!card('c1'), '拒绝删除保留本地记录');
      await hit('d', 'd', 'C+h', 'G');
      const old = state.archive.find(c => c.id === 'c1');
      await check(old && rt.sideKey === old.id, '侧栏选中刚收起的会话');
      const retained = state.cards.map(c => c.id).join();
      await hit('r');
      await check(document.activeElement.value === old.title, 'r 修改侧栏目标标题');
      await insert('待清理的旧会话');
      await hit('Enter');
      await check(old.title === '待清理的旧会话' && !card(old.id), '改名后仍然收起');
      await hit('d');
      await check(rt.mode === 'confirm' && rt.confirm.title.includes(old.title), 'd 只请求确认选中项');
      await shot('sidebar-delete');
      $('#pop [data-confirm="n"]').click();
      await check(old.draft === '折叠验证' && state.archive.includes(old), '取消删除保留收起项及草稿');
      await hit('m', 'd', 'y');
      await wait(() => !state.archive.includes(old) && rt.mode === 'normal', 'removed');
      await check(!card(old.id) && rt.pane === 'side' && rt.sideKey === 'ws:' + old.ws, '删除最后一条收起项后停在项目标题');
      await hit('d', 'r', 'c');
      await check(rt.mode === 'normal' && state.cards.map(c => c.id).join() === retained, '项目行不会误操作画布会话');
      await persist();
      await log('DONE 2');
      return;
    }
    for (const c of state.cards.filter((c) => c.kind !== 'note')) {
      await invoke('spawn_agent', { item: { id: c.id, agent: c.agent, cwd: c.ws, sid: c.sid, startedAt: c.startedAt }, restart: false });
    }
    await wait(
      () =>
        state.cards
          .slice(0, 5)
          .every(
            (c) =>
              snaps.get(c.id)?.screen?.includes('>') ||
              snaps.get(c.id)?.screen?.includes('›') ||
              snaps.get(c.id)?.screen?.includes('❯')
          ),
      'mock terminals',
      20000
    );
    await refresh();
    await pause(150);
    await log(JSON.stringify(state.cards.map((c) => [c.id, c.sid, statusOf(c)])));
    await check(
      ['done', 'waiting', 'done', 'done', 'working', 'note'].every((s, i) => statusOf(state.cards[i]) === s),
      '五个隔离 TUI 和一张 Markdown 便签'
    );
    const tiles = [...document.querySelectorAll('#world .card')];
    await check(tiles.length === 6 && tiles.every((el) => {
      const style = getComputedStyle(el);
      return style.borderLeft === style.borderRight && style.borderLeftWidth === '1px';
    }), '画布卡片左右使用相同的细边框');
    const identities = tiles.filter(el => !el.classList.contains('note')).map(el => el.querySelector('.agent-name'));
    const identified = () => identities.length === 5 && identities.every(el =>
      el?.isConnected && el.offsetWidth > 0 && el.textContent === card(el.closest('.card').dataset.id).agent);
    await hit('z', 'a');
    await check(identified(), '每张会话卡显示对应 Agent 名称');
    await hit('z', 'o', 'z', 'o');
    await check($('#world').classList.contains('lod-map') && identified(), '缩小总览仍可辨认 Agent');
    await hit('z', 'a');
    const beforeZoom = JSON.stringify(rt.cam);
    await hit('Z');
    await wait(() => term.client != null && term.text().includes('24 个用例'), 'in-card Droid terminal');
    await check(rt.view.inCard && term.target === 'vc-c1' && tiles.every(el => el.isConnected && el.offsetWidth > 0),
      'Z 放大卡片并保留周围画布');
    await shot('card-droid');
    await hit('M+;', 'M+;');
    await wait(() => term.client != null && term.text().includes('24 个用例'), 'resume in-card Droid terminal');
    await check(rt.view.inCard && term.target === 'vc-c1', '⌘; 保持上次卡内交互方式');
    await hit('M+;');
    await check(rt.mode === 'normal' && JSON.stringify(rt.cam) === beforeZoom, '收起后视野未改变');
    const oldNote = card('c6').body;
    await hit('G', 'Z');
    await wait(() => $('#kb-layer.card-editor #kb-mode')?.textContent === 'INSERT', 'note on canvas');
    await insert(' · 放大编辑');
    await shot('card-note');
    await hit('M+;');
    await check(rt.mode === 'normal' && !term.target && card('c6').body.includes('放大编辑'), '卡内快改便签，收起保留正文');
    await hit('u', 'g', 'g');
    await check(card('c6').body === oldNote && state.cur === 'c1', '撤销卡内便签编辑');
    for (const c of state.cards.slice(0, 4)) {
      const answer = await invoke('latest_reply', { agent: c.agent, sid: c.sid });
      await check(answer === c.agent + ' 最新回答', c.agent + ' 按精确 ID 读取本地样例回答');
    }
    await hit('e');
    await wait(() => term.client != null && term.target === 'vc-c1-nvim', 'nvim client');
    await hit('M+;', '-');
    await wait(() => term.client != null && term.target === 'vc-c1-yazi', 'yazi client');
    await hit('M+;', 'd', 'd');
    await refresh();
    await check(state.archive[0].id === 'c1' && snaps.get('c1')?.exists, 'dd 收起时原 tmux 存活');
    const row = $('#side [data-side-card="c1"]');
    row.querySelector('.side-more').click();
    await check($('#side-menu').open && !card('c1') && $('#side-menu [data-action="l"]') &&
      $('#mode').textContent === 'MENU' && $('#hints').innerText.includes('执行'), '点更多操作不放回收起项，提示菜单按键');
    await shot('sidebar-menu');
    await hit('ArrowDown');
    await check(document.activeElement.dataset.action === 'c', '菜单方向键聚焦复制对话');
    await hit('Escape');
    await check(rt.pane === 'canvas' && !$('#side-menu').open, 'Esc 关闭菜单，画布焦点未变');
    $('#side [data-side-card="c1"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    $('#side-menu [data-action="s"]').click();
    await check(rt.mode === 'confirm' && rt.confirm.title.includes(state.archive[0].title), '右键菜单停止操作对准收起项');
    // WebKit can retain keyboard focus in a closed menu in the background.
    // Reproduce that dispatch target even when the window is foregrounded.
    $('#side-menu [data-action="r"]').dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
    }));
    await check(rt.mode === 'normal' && !rt.confirm, '已关闭的菜单不会截走确认框和画布按键');
    await hit('Escape');
    await check(rt.pane === 'canvas' && snaps.get('c1').exists && !card('c1'), '取消停止不影响进程和收起状态');
    await hit('u', 'C-r', 'u');
    await check(state.cur === 'c1' && snaps.get('c1').exists, '反复撤销与重做均无进程重启');
    const target = {
      id: 'c1',
      agent: 'droid',
      cwd: state.ws,
      sid: '00000000-0000-4000-8000-000000000001',
      text: '只测试预览状态',
      fresh: false,
    };
    const ticket = await invoke('review_delivery', { target });
    const reject = async (command, args) => {
      try {
        await invoke(command, args);
        return false;
      } catch (err) {
        return true;
      }
    };
    await check(
      await reject('deliver_draft', { target: { ...target, text: '修改后的消息' }, token: ticket }),
      '预览后修改载荷被拒绝'
    );
    await check(await reject('review_delivery', { target: { ...target, cwd: home } }), '不允许工作目录错配');
    await check(await reject('review_delivery', { target: { ...target, sid: 'mismatched' } }), '不允许会话 ID 错配');
    await check(
      await reject('review_delivery', {
        target: { ...target, id: 'c2', agent: 'claude', sid: '00000000-0000-4000-8000-000000000002' },
      }),
      '原生层拦截等待权限确认的终端'
    );
    const typed = { id: 'typed', agent: 'codex', cwd: state.ws, sid: null };
    await invoke('spawn_agent', { item: typed, restart: false });
    await pause(200);
    const oldMessage = await invoke('read_scrollback', { id: typed.id });
    await check(
      JSON.stringify(oldMessage).includes('Implement {feature}') &&
        (await reject('review_delivery', { target: { ...typed, text: '不得粘贴', fresh: false } })),
      '行首光标与占位提示相同的手写输入仍然受保护'
    );
    await invoke('kill_card', { id: typed.id });
    await check(
      !!(await invoke('review_delivery', { target: { ...target, id: 'c4', agent: 'codex', sid: card('c4').sid } })),
      '真实 tmux 的灰色占位提示可识别'
    );
    await hit('i');
    await wait(() => term.client != null && term.text().includes('24 个用例'), 'attach terminal');
    await check(await reject('deliver_draft', { target, token: ticket }), '预览后已有人接入，禁止写入');
    // WebKit can hand over what a macOS IME committed before the keydown it
    // belongs to, while the previous key or Shift is still down.
    const terminal = term.term, received = [];
    const listener = terminal.onData(data => received.push(data));
    const press = (type, key, code, keyCode, shiftKey = false, metaKey = false) => terminal.textarea.dispatchEvent(
      new KeyboardEvent(type, { key, code, keyCode, charCode: type === 'keypress' ? keyCode : 0, shiftKey, metaKey, bubbles: true, cancelable: true })
    );
    const commit = (text, code) => {
      document.execCommand('insertText', false, text);
      press('keydown', text, code, 229);
    };
    const arrives = async (expected, label) => {
      await pause(40);
      await check(received.splice(0).join('') === expected && !rt.help, label);
    };
    for (const [side, symbol, code, keyCode] of [['ShiftLeft', '？', 'Slash', 191], ['ShiftRight', '！', 'Digit1', 49]]) {
      press('keydown', 'Shift', side, 16, true);
      await insert(symbol);
      press('keyup', symbol, code, keyCode, true);
      press('keydown', '?', 'Slash', 191, true);
      press('keyup', '?', 'Slash', 191, true);
      press('keyup', 'Shift', side, 16);
    }
    await arrives('？?！?', '左右 Shift 的首次输入法标点和后续英文问号各输入一次');
    press('keydown', ' ', 'Space', 229);
    commit('，', 'Comma');
    press('keyup', ' ', 'Space', 32);
    press('keyup', '，', 'Comma', 188);
    commit('。', 'Period');
    press('keyup', '。', 'Period', 190);
    await arrives('，。', '空格没松开时的输入法逗号和随后的句号各输入一次');
    press('keydown', ' ', 'Space', 229);
    press('keydown', 'Shift', 'ShiftLeft', 16, true);
    commit('？', 'Slash');
    press('keyup', ' ', 'Space', 32, true);
    press('keyup', '？', 'Slash', 191, true);
    press('keyup', 'Shift', 'ShiftLeft', 16);
    await arrives('？', '空格没松开又按 Shift 的问号输入一次');
    const keyOf = letter => ['Key' + letter.toUpperCase(), letter.toUpperCase().charCodeAt(0), letter !== letter.toLowerCase()];
    const release = letters => { for (const letter of letters) press('keyup', letter, ...keyOf(letter)); };
    for (const letter of 'update') commit(letter, keyOf(letter)[0]);
    release('update');
    await arrives('update', '输入法英文模式快打，前键没松也不丢字');
    // Without an IME, xterm sends lowercase on keydown and capitals on
    // keypress. WebKit still inserts the capitals into the textarea.
    for (const letter of 'UPdate') {
      const [code, keyCode, shift] = keyOf(letter);
      if (press('keydown', letter, code, keyCode, shift) && press('keypress', letter, code, letter.charCodeAt(0), shift)) document.execCommand('insertText', false, letter);
    }
    commit('，', 'Comma');
    release('UPdate');
    await arrives('UPdate，', '系统英文键盘快打不重复，紧接的输入法逗号不丢');
    document.execCommand('insertText', false, '🙂');
    await arrives('🙂', '不经按键的文字输入一次');
    // WebKit fires keypress for Command shortcuts. xterm sends nothing for it.
    press('keydown', 'Meta', 'MetaLeft', 91, false, true);
    press('keypress', 'k', 'KeyK', 107, false, true);
    document.execCommand('insertText', false, '🎉');
    press('keyup', 'Meta', 'MetaLeft', 91);
    await arrives('🎉', '⌘ 快捷键之后选的表情输入一次');
    // xterm sends a composed word from a timer, after the text that follows it.
    for (const held of [false, true]) {
      press('keydown', ' ', 'Space', 229);
      if (!held) press('keyup', ' ', 'Space', 32);
      for (const type of ['compositionstart', 'compositionupdate', 'compositionend']) {
        if (type === 'compositionend') terminal.textarea.value += '你好';
        terminal.textarea.dispatchEvent(new CompositionEvent(type, { data: '你好', bubbles: true }));
      }
      commit('，', 'Comma');
      press('keyup', '，', 'Comma', 188);
      await arrives('你好，', '输入法先送字再单独送逗号，顺序不变' + (held ? '（空格没松开）' : ''));
    }
    listener.dispose();
    await hit('M+;');
    await check(rt.mode === 'normal', 'i 接入原终端，⌘; 返回画布');
    await hit('c', 'c');
    await wait(() => $('#kb-mode')?.textContent === 'INSERT', 'insert');
    await hit('Escape', '0', 'v', 'l');
    await check($('#kb-mode')?.textContent === 'VISUAL', 'Vim INSERT / NORMAL / VISUAL');
    await hit('Escape', 'A');
    await insert('额外要求');
    await wait(() => card('c1').draft.includes('额外要求'), 'inserted');
    await shot('composer');
    await hit('M+e');
    await wait(() => term.client != null && term.text().includes('额外要求'), 'real nvim');
    await shot('neovim');
    await hit('M+;');
    await check(!!state.external && rt.mode === 'normal', 'Neovim 暂离时保留编辑引用');
    await hit('y', 'd', 'p');
    await check(rt.msg.includes('draftedit'), '暂离时拦截同卡粘贴');
    await hit('M+;');
    await wait(() => term.client != null && term.text().includes('额外要求'), 'reattach nvim');
    term.send("\u001b:call setline(1, [g:vc_fixture, '中文回写']) | wq\r");
    await wait(() => !!$('#kb-mode') && !state.external, 'draft saved by nvim');
    await check(card('c1').draft === '已加载个人配置\n中文回写', '真实 Neovim 加载个人配置并 :wq 写回');
    await hit('M+p');
    await wait(() => text().includes('src/'), 'path choices');
    await hit('Tab');
    await wait(() => text().includes('entry.js'), 'subdirectory');
    await hit('Enter');
    await wait(() => !!$('#kb-mode'), 'editor restored');
    await check(card('c1').draft.endsWith('`src/entry.js`'), '⌘P 插入项目内相对路径');
    await hit('Escape', 'Escape');
    await check(rt.mode === 'normal', 'Esc 从 INSERT 返回 NORMAL 再收起，焦点留在原卡');
    await hit('"', 'a', 'y', 'y', 'j', '"', 'a', 'p');
    await wait(() => card('c4').draft.includes('droid 最新回答'), 'actual local transcript');
    await check(!card('c4').draft.includes('24 个用例'), 'yy 取真实会话记录，区分屏幕预览');
    await hit('u', 'g', 'g', 'c', 'c', 'Escape', 'g', 'g', 'd', 'G', 'i');
    await insert('第一行\n第二行。');
    await hit('M+s');
    await check(card('c1').draft === '第一行\n第二行。', 'Vim gg dG 后中文多行草稿');
    await hit('v', 'l', ' ', 'g');
    await insert('账号与登录');
    await hit('Enter', 'z', 'c');
    await check($('.folded')?.innerText.includes('待处理 1'), '分组折叠后保留等待数量');
    await shot('folded');
    await hit(']', 'a');
    await check(state.cur === 'c2' && !$('.folded'), '跨折叠组定位等待会话');
    await hit('g', 'g', 'q', 'a', 'H', 'q', '@', 'a', 'u', 'u');
    await check(card('c1').x === -550 && state.macros.a.length === 1, '本地宏可回放并一次撤销');
    await hit(' ');
    await wait(() => $('#pop')?.className === 'guide', 'which key');
    await shot('guide');
    await hit('Escape', 'C-v', 'l', 'j');
    await check(document.querySelectorAll('.picked').length === 4, '矩形框选四张卡片');
    await shot('visual');
    await hit('?', 'Escape');
    await check(rt.mode === 'visual' && document.querySelectorAll('.picked').length === 4, '选区帮助不丢选择');
    await hit('c');
    await insert('检查 {{agent}} · {{标题}}');
    await hit('M+Enter');
    await ready();
    await check(
      text().includes('检查 droid · 接口兼容性') && !card('c1').draft.includes('检查 droid'),
      '批量模板在预览展开，尚未覆盖原草稿'
    );
    await shot('batch');
    await hit('Escape');
    await check(!!$('#kb-mode') && text().includes('检查 {{agent}}'), '取消预览返回原稿');
    await hit('Escape', 'Escape');
    await hit('v', 'a', 'S');
    await ready();
    await log('REVIEW ' + text().split('\n').join(' '));
    await shot('review');
    await check(
      document.querySelectorAll('#kb-layer [aria-pressed=true]').length === 3,
      '仅空闲且目标可信的三张卡片可发'
    );
    await hit('Enter');
    await check(card('c1').draft !== '' && text().includes('确认发送 3 份'), '普通 Enter 不提交');
    await hit('M+Enter');
    await complete();
    await log('RESULT ' + text().split('\n').join(' '));
    await shot('result');
    await check(
      ['c1', 'c3', 'c4'].every((id) => card(id).draft === '') && card('c2').draft && card('c5').draft,
      '三份已投递，等待审批与忙碌草稿保留'
    );
    await hit('Escape', ' ', 'p', 'd');
    await insert('- [ ] 新会话\n确认末尾分号;');
    const next = state.cur;
    await check(statusOf(card(next)) === 'planned', '计划卡不提前启动进程');
    await hit('M+Enter');
    await ready();
    await hit('M+Enter');
    await complete();
    await check(!card(next).draft && card(next).startedAt, '新会话收到独立启动参数');
    await hit('Escape', 'g', 'g', 'c', 'c');
    await insert('折叠验证');
    await hit('M+Enter');
    await ready();
    await hit('M+Enter');
    await complete();
    await check(text().includes('已粘贴未回车') && card('c1').deliveryPending, '回显被折叠时拒绝自动回车');
    await hit('Escape');
    for (const agent of ['claude', 'pi', 'codex']) {
      const target = {
        id: 'fresh' + agent,
        agent,
        cwd: state.ws,
        sid: null,
        fresh: true,
        text: '独立启动 ' + agent + '\n中文正文;',
      };
      const token = await invoke('review_delivery', { target });
      const out = await invoke('deliver_draft', { target, token });
      await check(out.launched, agent + ' 单独启动并投递首条草稿');
      if (agent === 'claude') {
        const followUp = { ...target, sid: out.sid, fresh: false, text: '空闲会话的下一条' };
        const nextToken = await invoke('review_delivery', { target: followUp });
        const response = await invoke('deliver_draft', { target: followUp, token: nextToken });
        await check(!response.launched && response.sid === out.sid, 'Claude 空闲状态可继续投递到原会话');
        await pause(150);
      }
      await invoke('kill_card', { id: target.id });
    }
    $('#side [data-side-filter="sessions"]').click();
    $('#side [data-side-filter="pending"]').click();
    await check(
      state.sideSessionsOnly && $('#side [data-side-filter="pending"]').getAttribute('aria-pressed') === 'true',
      '退出前同时启用只看会话与待处理'
    );
    await check(errors.length === 0, '无未捕获的前端异常');
    await persist();
    await log('DONE 1');
  } catch (e) {
    await log(
      'DETAIL ' +
        JSON.stringify([
          Array.from(snaps.values()).map((s) => [s.id, s.dead, s.screen.trim().slice(-350), s.event]),
          e?.stack,
          rt.mode,
          rt.msg,
          state.cur,
          text(),
          errors,
          term.text().slice(-450),
          state.cards.map((c) => [c.id, c.draft]),
        ])
    );
    await shot('failure').catch(() => {});
    await log('FAIL ' + e);
  }
})();
