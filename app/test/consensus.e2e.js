// Injected only by the isolated native test runner (cargo feature e2e).
(async ({ project, other, stage, output }) => {
  const delay = ms => new Promise(r => setTimeout(r, ms));
  const $ = selector => document.querySelector(selector);
  const until = async (predicate, label) => {
    const end = Date.now() + 9000;
    while (!predicate()) {
      if (Date.now() >= end) throw new Error('timeout: ' + label);
      await delay(50);
    }
  };
  const check = (ok, label) => { if (!ok) throw new Error(label); };
  const key = (key, mods = {}, target = window) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods }));
  const leave = () => key(';', { metaKey: true, code: 'Semicolon' });
  const cmd = async text => {
    key(':');
    const input = $('#cmdi');
    check(window.__vc.rt.mode === 'cmd', 'command mode for ' + text);
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    key('Enter', {}, input);
    await until(() => window.__vc.rt.mode !== 'cmd', text);
  };
  const log = line => window.__TAURI_INTERNALS__.invoke('e2e_log', { line });
  const snap = async name => {
    if (!output) return;
    await delay(280);
    // A hidden WebView also suspends CSS transitions at their starting point.
    if (document.hidden) $('#world').getAnimations().forEach(a => a.finish());
    if (name === 'nvim') {
      const { term } = window.__vc;
      // xterm reports a frame even when nothing of it is visible, so look at the pixels.
      const painted = () => {
        const renderer = term.term._core._renderService._renderer.value, gl = renderer._gl;
        if (!gl) return !!document.querySelector('#term .xterm-rows')?.textContent.trim();
        renderer.renderRows(0, term.term.rows - 1);
        const data = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
        gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, data);
        return data.filter((value, i) => i % 4 === 3 && value > 200).length > 500;
      };
      await until(() => term.text().includes('订单服务约定') && painted(), 'nvim painted in xterm');
      await log('PASS nvim rendered the saved title in the WebView');
    }
    await window.__vc.invoke('e2e_snapshot', { path: output + '/' + name + '.png' });
  };
  try {
    await until(() => window.__vc?.ready, 'application');
    // On an asleep display WebKit stops scheduling frames, while the PTY
    // still works. Only the isolated screenshot runner needs a frame clock.
    if (output && document.hidden) {
      window.requestAnimationFrame = fn => setTimeout(() => fn(performance.now()), 16);
      window.cancelAnimationFrame = id => clearTimeout(id);
      await log('Hidden WebView: using timers for screenshot frames');
    }
    const { state, rt, term, snaps, graph, reader } = window.__vc;
    if (state.language !== 'zh-CN') await cmd('language zh-CN');
    const activeNote = () => graph.notes.find(n => n.id === state.cur);
    const ready = () => rt.mode === 'session' && term.client !== null && term.text().trim().length;
    const links = () => [...document.querySelectorAll('.link-row')];
    const search = value => {
      if (!rt.links.searching) key('/');
      const input = $('#link-query');
      check(input === document.activeElement, 'link search focused');
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return input;
    };
    const toggle = async () => {
      key(' ');
      await until(() => !rt.savingLinks, 'link save');
    };
    const session = async args => {
      await cmd('new ' + args);
      await until(ready, 'agent terminal');
      check(term.text().includes('OFFLINE'), 'isolated agent');
      const pid = term.text().match(/PID=\d+/)?.[0];
      leave();
      return pid;
    };
    const first = () => graph.cards[0];
    const second = () => graph.cards[1];
    if (stage === 'create') {
      key(' '); key('d');
      check(!graph.notes.length && rt.msg.includes(':add'), 'requires workspace');
      await cmd('add ' + project);
      await until(() => state.ws === project, 'workspace');
      await session('claude 订单接口');
      const pid = await session('codex 验收用例');
      const camera = JSON.stringify(rt.cam), layout = state.cards.map(c => [c.x, c.y]).join();
      const target = 'vc-' + state.cur;
      key('Z', { shiftKey: true, code: 'KeyZ' });
      const surface = $('#session'), bounds = surface.getBoundingClientRect();
      check(!!$('.zoom-flight') === $('#win').classList.contains('motion')
        && getComputedStyle(surface).transform === 'none', 'only the preview moves, never xterm');
      await until(() => ready() && term.text().includes(pid), 'same process in card');
      const canvas = $('#canvas').getBoundingClientRect(), frame = $('#session').getBoundingClientRect();
      check(pid && rt.view.inCard && term.target === target && getComputedStyle($('#world')).display !== 'none'
        && frame.width > 340 && frame.width < canvas.width && frame.height > 204 && frame.height < canvas.height
        && frame.left >= canvas.left && frame.right <= canvas.right && frame.bottom <= canvas.bottom,
        'interactive card on the canvas, inside viewport');
      const attached = term.client, { cols:columns, rows } = term.size();
      term.send('inline-terminal-ok\r');
      await until(() => term.text().includes('inline-terminal-ok'), 'write through the real PTY');
      await until(() => !$('.zoom-flight'), 'terminal zoom settles');
      check(frame.width === bounds.width && frame.height === bounds.height && term.client === attached
        && term.size().cols === columns && term.size().rows === rows, 'stable PTY grid and client during zoom');
      await snap('card-terminal');
      $('#tabs [data-zoom="full"]').click();
      check(!rt.view.inCard && term.client === attached && term.size().cols > columns, 'maximize resizes the same client');
      leave();
      await cmd('zoom');
      await until(() => ready() && term.text().includes(pid) && term.text().includes('inline-terminal-ok'), 'reattach existing terminal');
      check(rt.view.inCard && term.target === target, ':zoom returns to original session');
      $('#tabs [data-zoom="close"]').click();
      check(rt.mode === 'normal' && term.client === null && JSON.stringify(rt.cam) === camera
        && state.cards.map(c => [c.x, c.y]).join() === layout, 'collapse keeps camera and layout');
      await log('PASS same CLI ' + pid + ' in full and enlarged card, real PTY input, resize, detach and resume');
      key(' '); key('d');
      await until(ready, 'nvim');
      check(rt.view.tool === 'markdown' && activeNote(), 'directly in note editor');
      await until(() => term.text().includes('VC-MARKDOWN'), 'nvim init.lua');
      term.send('i# 订单服务约定\r\r- 金额统一用整数分\r- 重试复用同一个幂等键\r- 下单成功后才扣减库存\x1b:w\r');
      await until(() => activeNote().title === '订单服务约定', 'saved title');
      await snap('nvim');
      term.send('o草稿不共享');
      await until(() => term.text().includes('草稿不共享'), 'unsaved edit');
      leave();
      await until(() => $('.md-excerpt')?.textContent.includes('幂等键'), 'preview');
      check(!$('.md-excerpt').textContent.includes('草稿'), 'draft must remain private');
      key('Z', { shiftKey: true, code: 'KeyZ' });
      await until(() => ready() && term.text().includes('草稿不共享'), 'reattach same nvim');
      check(rt.view.inCard && rt.view.tool === 'markdown' && $('.card.markdown').offsetWidth, 'edit Markdown in card');
      await snap('card-markdown');
      leave();
      key('e');
      await until(() => ready() && term.text().includes('草稿不共享'), 'resume from card to full nvim');
      check(!rt.view.inCard, 'regular e remains full window');
      term.send('\x1bdd:wq\r');
      await until(() => rt.mode === 'normal', 'nvim :wq');
      await until(() => $('.md-location')?.textContent === '已保存', 'closed editor status');
      await log('PASS create → actual nvim (custom init.lua) → :w → private draft → ⌘; → Z in card → ⌘; → e → :wq');
      key('Enter');
      await until(() => reader.source === 'markdown', 'read saved consensus');
      check(rt.mode === 'read' && reader.text.includes('幂等键') && !reader.text.includes('草稿'), 'saved Markdown only');
      check(!term.target, 'read-only never attaches a terminal');
      await snap('read-consensus');
      key('q');
      await log('PASS Enter reads saved Markdown without opening a terminal');
      await cmd('mdpath');
      check(rt.msg.includes('consensus/') && rt.msg.endsWith('.md'), 'path');
      check($('#md-path').selectionEnd === $('#md-path').value.length, 'path selected for copying');
      key('Escape');
      await until(() => graph.cards.every(c => snaps.get(c.id)?.contextReady), 'private tmux env');
      key(' '); key('l');
      check(rt.mode === 'links' && links().length === 2, 'both sessions in picker');
      const highlight = getComputedStyle($('.link-row.sel'));
      check(highlight.boxShadow === 'none' &&
        highlight.backgroundColor !== getComputedStyle($('.link-row:not(.sel)')).backgroundColor,
        'selected link uses a distinct fill without a side stripe');
      await toggle();
      check(first().consensus?.includes(activeNote().id) && !second().consensus?.length, 'only first');
      await snap('links');
      key('j'); key('k');
      const field = search('');
      key('n', { ctrlKey: true }, field);
      check($('.link-row.sel').dataset.target === second().id, 'Ctrl+n next result');
      key('p', { ctrlKey: true }, field);
      check($('.link-row.sel').dataset.target === first().id, 'Ctrl+p previous result');
      field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      field.value = 'yan';
      field.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
      key('Enter', { isComposing: true }, field);
      key('Escape', {}, field);
      check(!rt.savingLinks && rt.links.searching && links().length === 2 && first().consensus.length, 'IME keys stay in input');
      field.value = '验收';
      field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
      check(links().length === 1 && links()[0].dataset.target === second().id, 'filter after composition');
      search('不存在的会话');
      key('Enter', {}, field);
      check(!links().length && !$('.link-target') && !rt.savingLinks && !second().consensus?.length, 'empty search is inert');
      search('Codex 验收');
      check($('.link-target')?.dataset.id === second().id, 'canvas follows filtered result');
      field.setSelectionRange(2, 2);
      await snap('link-search');
      key('Enter', {}, field);
      await until(() => !rt.savingLinks, 'second save');
      check(document.activeElement === field && field.selectionStart === 2 && field.value === 'Codex 验收'
        && links().length === 1 && links()[0].getAttribute('aria-pressed') === 'true', 'save keeps field, caret and result');
      key('Escape', {}, field);
      check(rt.mode === 'links' && links().length === 2 && !field.value && !rt.links.searching
        && $('.link-row.sel').dataset.target === second().id, 'first Escape returns to same target');
      key('Escape');
      check(rt.mode === 'normal' && !$('.link-target'), 'second Escape closes links');
      await log('PASS link search with IME, Ctrl+n/p, empty result, filtered target, caret and two-step Escape');
      check(second().consensus?.includes(activeNote().id) && document.querySelectorAll('.wire').length === 2, 'both linked');
      key('u');
      await until(() => !rt.savingLinks, 'persist undo');
      check(first().consensus.length === 1 && !second().consensus?.length, 'undo link');
      key('r', { ctrlKey: true });
      await until(() => !rt.savingLinks, 'persist redo');
      check(second().consensus.length === 1, 'redo link');
      await snap('canvas');
      await log('PASS link both sessions → undo → redo with two visible wires');
      await cmd('add ' + other);
      await until(() => state.ws === other, 'different workspace');
      await cmd('md 发布清单');
      await until(ready, 'second editor');
      await until(() => term.text().includes('发布清单'), 'seed title');
      term.send(':wq\r');
      await until(() => rt.mode === 'normal', 'second :wq');
      await cmd('link');
      check(!links().length && !$('.wire'), 'other workspace has no targets');
      const isolated = search('codex');
      check(!links().length, 'search stays in workspace');
      key('Escape', {}, isolated);
      key('Escape'); key('g'); key('t');
      await until(() => state.ws === project, 'back to first workspace');
      check(activeNote()?.title === '订单服务约定' && document.querySelectorAll('.wire').length === 2, 'restore per workspace');
      await log('PASS :md title + isolated second workspace + return via gt');
    } else if (stage === 'reopen') {
      check(activeNote()?.title === '订单服务约定' && document.querySelectorAll('.wire').length === 2, 'relaunch persisted links');
      key('g'); key('l');
      check(links()[0].textContent.includes('已提供'), 'observation of CLI hook');
      await snap('receipt');
      await toggle();
      key('Escape');
      check(!first().consensus.length && second().consensus.length, 'independent unlink');
      await log('PASS relaunch with two wires, verify receipt, disconnect only first session');
      key('d'); key('d');
      check(rt.mode === 'confirm' && rt.confirm.title.includes('1 条'), 'archive warning');
      key('y');
      await until(() => !rt.savingLinks, 'save archive');
      check(!second().consensus.length && !$('.wire') && state.archive.filter(c => c.kind === 'markdown').length === 1, 'archive disconnects');
      key('u');
      await until(() => !rt.savingLinks, 'restore archive');
      check(second().consensus.length === 1 && $('.wire') && activeNote(), 'undo archive');
      key('Enter');
      await until(() => reader.source === 'markdown' && reader.text.includes('幂等键'), 'read after undo');
      key('e');
      await until(() => ready() && term.text().includes('幂等键'), 'open saved file');
      term.send('Go- 校验订单版本\x1b:wq\r');
      await until(() => rt.mode === 'normal' && $('.md-excerpt')?.textContent.includes('订单版本'), 'edited file');
      await until(() => $('.md-location')?.textContent === '已保存', 'saved revision on canvas');
      await snap('unlink');
      await log('PASS archive + undo → reopen and save same Markdown, one wire remains');
    } else if (stage === 'writeError') {
      key(' '); key('l');
      const filtered = search('codex');
      key('Enter', {}, filtered);
      await until(() => !rt.savingLinks, 'failed link save');
      check(rt.msg.includes('保存失败') && second().consensus.length && $('.wire'), 'failed unlink rolls back');
      check(filtered.value === 'codex' && links()[0].getAttribute('aria-pressed') === 'true', 'rollback restores filtered row');
      key('Escape', {}, filtered);
      key('Escape'); key('d'); key('d'); key('y');
      await until(() => !rt.savingLinks, 'failed archive');
      check(rt.msg.includes('保存失败') && activeNote() && $('.wire'), 'failed archive rolls back');
      await log('PASS failed atomic save rolls back unlink and archive with no graph changes');
    } else if (stage === 'missing') {
      check($('.markdown')?.textContent.includes('文件不可读'), 'missing file');
      key('e');
      await until(() => rt.mode === 'normal' && rt.msg.includes('找不到共识'), 'missing file feedback');
      await cmd('unlink');
      check(links().length === 1, 'unlink only offers connected sessions');
      const field = search('claude');
      check(!links().length, 'unlink search excludes disconnected sessions');
      search('验收');
      key('Enter', {}, field);
      await until(() => !rt.savingLinks, 'filtered unlink');
      check(!links().length && !$('.link-target'), 'unlink removes last search result');
      key('Escape', {}, field);
      key('Escape');
      check(!$('.wire') && !first().consensus.length && !second().consensus.length, 'unlink missing file');
      await log('PASS missing file feedback, no implicit recreation, disconnect final session');
    } else if (stage === 'noEditor') {
      $('.new-note').click();
      await until(() => !rt.creatingNote && rt.mode === 'normal', 'nvim not installed');
      check(rt.msg.includes('找不到 nvim') && activeNote() && !$('.wire'), 'retain new note without editor');
      await cmd('mdpath');
      check($('#md-path').value.endsWith(activeNote().id + '.md'), 'recoverable file path');
      await log('PASS + button retains blank file with recoverable path if nvim is absent');
    } else throw new Error('unknown stage');
    await delay(450);
    await log('DONE ' + stage);
  } catch (error) {
    await log('FAIL ' + stage + ': ' + String(error) + ' ' + error.stack + ' | ' + $('#cmdp')?.textContent + ' | ' + window.__vc?.term.text().trim().slice(-500));
    try { await snap('failure'); } catch {}
  }
})(window.consensusFixture);
