// Injected by the existing e2e-only driver in a throwaway HOME. The Python
// client uses stdio, while approvals and configuration exercise desktop UI.
async function run() {
  const { api } = await window.__vc.mcp;
  assert(api.service, api.failure || 'missing MCP');
  const { service } = api;
  const el = (s) => document.querySelector(s);
  const click = async (s) => {
    await until(() => el(s) && !el(s).disabled, s, 6500);
    el(s).click();
    await wait(80);
  };
  const close = async () => {
    if (el('#mcp-panel').open) await click('#mcp-panel header button');
    await until(() => !el('#mcp-panel').open, 'closed panel');
  };
  const settings = async () => {
    if (!el('#mcp-panel').open) await cmd('mcp');
    await until(() => el('#mcp-panel').open, 'MCP panel');
  };
  // Only disposable keys are passed to the external test harness. They never
  // enter a screenshot, the system clipboard, the repository or test output.
  const change = service.change;
  service.change = async (data) => {
    const key = await change(data);
    if (key?.key) await log('ISSUED', { key: key.key, role: data.role });
    return key;
  };
  async function issue(role, name) {
    await settings();
    await click('[data-mcp-tab=clients]');
    await click('[data-mcp-new]');
    const input = el('input[name=client]');
    input.value = name;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await click('[data-role=' + role + ']');
    assert(el('.mc-setup').innerText.includes('不会将回复标为已读'), 'grant explains how unread status is used');
    if (role === 'planner') {
      await click('input[name=history]');
      await snapshot('01-grant');
    }
    if (role === 'session') assert(el('.mc-setup select').value === 'c1', 'grant pinned to c1');
    if (config.phase === 'station') {
      await until(() => el('select[name=stationTeam]'), 'signed tools opt-in');
      const scope = el('select[name=stationTeam]');
      assert(scope.value === '', 'station access defaults off');
      input.focus();
      for (let i=0; i<24 && document.activeElement!==scope; i++) await press('Tab');
      assert(document.activeElement===scope,'keyboard can select a station team');
      await press('Tab',{shiftKey:true});
      assert(document.activeElement!==scope,'keyboard can return to the grant options');
      await press('Tab');
      assert(document.activeElement===scope,'station team focus restored');
      const selected = role==='planner' && config.source ? '示例公司 / AT' : 'Linear / AT';
      const option=[...scope.options].find(o=>o.textContent.startsWith(selected));
      assert(option,selected+' permission');
      scope.value=option.value;
      scope.dispatchEvent(new Event('change', { bubbles:true }));
      await wait(180);
      if (role === 'planner') {
        await click('[data-role=reader]');
        await click('[data-role=planner]');
        const again = el('select[name=stationTeam]');
        assert(again.value === '', 'changing roles requires fresh station consent');
        again.value = option.value;
        again.dispatchEvent(new Event('change', { bubbles:true }));
        again.focus();
        await snapshot(config.source?'station-source-opt-in':'station-opt-in');
      }
    }
    await click('.mc-setup button[type=submit]');
    await click('[data-mcp-key=m]');
    await until(() => el('[data-mcp-copy]'), 'config was issued');
    assert(!el('#mcp-panel').innerText.includes('vc_'), 'config masked');
    await close();
  }
  if (config.phase === 'station') {
    if (config.source) {
      const ui=window.__vc.plugins,s=ui.forSpec(ui.registry.byKey('w')).inspect();
      const invoke=ui.host.invoke;
      ui.host.invoke=(op,args)=>op==='choose_plugin_file'?Promise.resolve({content:config.source}):invoke(op,args);
      await press(' '); await press('w'); await press('s');
      await until(()=>s.sources.open,'sources');
      await press('a');
      // Newer Work Station versions offer signed providers and file import
      // in the same picker. Choose by ID regardless of language or ordering.
      if (s.sources.adding) await click('[data-op=source-choose][data-source-id=file]');
      await until(()=>ui.dialog.open,'install source');
      await press('Enter',{metaKey:true}); await until(()=>!ui.dialog.open && !s.busy,'installed');
      for (let i=0; i<s.sources.options.length && s.sources.current.id!=='source-company'; i++) await press('j');
      assert(s.sources.current.id==='source-company','choose company');
      await press('Enter'); await until(()=>!s.busy && !s.sources.open,'company feed');
      assert(s.row.item.code==='CO-1','external row selected');
      await press('Escape');
    }
    await issue('reader', '只读检查');
    await issue('planner', '本地值班建议');
  }
  if (config.phase === 1) {
    await issue('planner', 'Codex · 发布计划');
    await issue('session', '会话 · 接口回归');
    await issue('reader', '只读检查');
  }
  const active = s => document.activeElement?.matches(s);
  async function keys(...keys) {
    for (const key of keys) await press(key, { shiftKey: /^[A-Z]$/.test(key) });
  }
  const submit = () => press('Enter', { ctrlKey:true });
  const host = id => '[data-mcp-host="' + id + '"]';
  const loaded = () => until(() => el(host('codex') + ':enabled'), 'local CLI discovery');
  async function keyboard(action) {
    if (action === 'key-create') {
      await keys(' ', 'M');
      await until(() => active('[data-mcp-new]'), 'keyboard entry');
      await keys('n');
      const name = el('input[name=client]');
      assert(name && document.activeElement === name, 'focus the name field');
      const ime = new KeyboardEvent('keydown', { key:'Escape', bubbles:true, cancelable:true });
      // WKWebView can ignore KeyboardEventInit.isComposing on synthetic events.
      Object.defineProperty(ime, 'isComposing', { value:true });
      name.dispatchEvent(ime);
      assert(ime.defaultPrevented && document.activeElement === name, 'suppress dialog cancel during IME');
      for (const k of ['j','n','1']) {
        await press(k);
        assert(document.activeElement === name, 'focus left input after ' + k + ' · ' +
          [document.activeElement.tagName,document.activeElement.className,el('#mcp-panel main')?.dataset.page,name.isConnected]);
      }
      name.value = 'Atlas · 本机协作';
      name.dispatchEvent(new Event('input', { bubbles:true }));
      await keys('Enter', 'j', 'Enter');
      assert(active('[data-role=planner][aria-pressed=true]'), 'selected planner with j + Enter');
      await snapshot('keyboard-01-grant');
      await submit();
      await loaded();
      assert(active(host('claude')) && !el('[data-mcp-host]:checked'), 'no implicit grant to a CLI');
      assert(el(host('helper')).disabled, 'custom CLI not guessed');
      await keys('m','j','Enter');
      assert(el('.mc-snippet').innerText.includes('[mcp_servers.vim_canvas]'), 'manual setup still available');
      assert(!el('#mcp-panel').innerText.includes('vc_'), 'secret not displayed');
      await keys('Escape');
      await loaded();
      await keys('r');
      await loaded();
      await keys('j',' ');
      assert(active(host('codex')+':checked'), 'toggle one client');
      await keys('a','a');
      assert(!el('[data-mcp-host]:checked'), 'undo bulk selection without writing');
      await keys('a');
      assert(!el('[data-mcp-host]:disabled:checked'), 'skip unsupported and conflicting clients');
      await snapshot('keyboard-02-select');
      await submit();
      await until(() => el(host('codex') + ':enabled:checked') && !el('[data-mcp-submit]'), 'configuration applied');
      assert(!el('#mcp-panel [role=alert]'), 'no registration errors');
      assert(active(host('codex')), 'focus restored to previous row');
      await snapshot('keyboard-03-applied');
      await keys('Escape');
      assert(active('[data-mcp-connect]'), 'return to same grant');
      await snapshot('keyboard-04-clients');
      await keys('t');
      assert(active('.mc-inventory summary') && el('.mc-inventory select').value === service.settings.profiles[0].id,
        'tools for the focused grant');
      await keys('Enter', 'Tab', 'Enter');
      assert(el('.mc-inventory > details[open] details[open]'), 'nested tool details');
      await keys('f');
      assert(active('.mc-inventory select'), 'tool filter');
      await keys('Tab', 'l');
      assert(el('[data-mcp-tab=activity][aria-pressed=true]'), 'relative tab navigation');
      await keys('1', 'd');
      assert(active('[data-mcp-cancel]'), 'default action is safe');
      await press('Tab', { shiftKey:true });
      assert(active('.mc-danger'), 'backward tab is contained in confirmation');
      await keys('Escape');
      assert(active('[data-mcp-revoke]') && service.settings.profiles.length === 1, 'cancel revoke');
      await keys('Escape');
      assert(!el('#mcp-panel').open, 'keyboard exit');
    } else if (action === 'key-reject' || action === 'key-approve') {
      await keys(' ', 'M');
      await until(() => active('.mc-review aside button'), 'pending proposal auto-selected');
      const approve = action === 'key-approve';
      await keys('PageDown', approve ? 'y' : 'x');
      assert(active(approve ? '[data-mcp-approve]' : '[data-mcp-reject]') && service.queue.pending.length === 1,
        'shortcut only moves focus');
      if (approve) await snapshot('keyboard-05-review');
      await keys('Enter');
      await until(() => active('.mc-welcome[role=status]') && !service.queue.writing, 'decision receipt focus');
      await keys('4', 'Enter');
      assert(el('.mc-log details[open]') && el('.mc-log').innerText.includes('Codex'), 'receipt and CLI attribution');
      await keys('Escape');
    } else if (action === 'key-disconnect') {
      await keys(' ', 'M', 'c');
      await loaded();
      await keys('g', 'j');
      assert(active(host('codex')+':checked'), 'existing grant reconnect screen');
      assert(el(host('codex')).closest('.mc-host').innerText.includes('本次已调用'), 'successful calls attributed to this CLI');
      await snapshot('keyboard-06-called');
      await keys(' ');
      await submit();
      await until(() => el(host('codex') + ':enabled:not(:checked)') && !el('[data-mcp-submit]'), 'single disconnect');
      await keys('Escape', 'p', 'Tab', 'Enter');
      await until(() => service.settings.paused && active('[data-mcp-key=p]'), 'pause and restore focus');
    } else if (action === 'key-resume') {
      await keys('p');
      await until(() => !service.settings.paused && active('[data-mcp-key=p]'), 'resume and restore focus');
      await keys('Escape');
    } else if (action === 'key-revoke') {
      await keys(' ', 'M', 'd', 'Tab', 'Enter');
      await until(() => !service.settings.profiles.length && active('[data-mcp-new]'), 'revoke and return to setup');
      await keys('n');
      const suggestion = el('input[name=client]').placeholder;
      await submit();
      await loaded();
      const [defaultGrant] = service.settings.profiles;
      assert(suggestion && defaultGrant.name === suggestion && defaultGrant.role === 'reader' &&
        !defaultGrant.history && !defaultGrant.workstation && !el('[data-mcp-host]:checked'), 'quick setup is read-only and opt-in');
      await keys('Escape', 'd', 'Tab', 'Enter');
      await until(() => !service.settings.profiles.length && active('[data-mcp-new]'), 'remove default grant');
      await keys('Escape');
    } else throw Error('Unknown keyboard action');
  }
  let n = 0;
  await log('READY', { phase: config.phase });
  const timeout = Date.now() + 210000;
  while (Date.now() < timeout) {
    const mark = (await invoke('project_paths', { root: config.signals, input: 'step-' })).find((v) =>
      v.startsWith('step-' + (n + 1) + '-')
    );
    if (!mark) {
      await wait(85);
      continue;
    }
    const action = mark.split('-').slice(2).join('-');
    if (action === 'finish') {
      await close();
      return;
    }
    if (action.startsWith('key-')) await keyboard(action);
    else if (['approve', 'preview', 'reject', 'document', 'send'].includes(action)) {
      await settings();
      await click('[data-mcp-tab=review]');
      await until(() => el('[data-mcp-reject]'), 'proposal visible');
      if (action === 'send') {
        assert(el('.mc-summary').innerText.includes('#1 接口回归'), 'review shows the matching sidebar number');
        assert(el('.mc-summary code').textContent === 'c1', 'exact delivery target');
        await click('[data-mcp-attachment] summary');
        await until(
          () => el('[data-mcp-attachment] pre')?.textContent.includes('必须保留回滚方案'),
          'review attached Markdown'
        );
      }
      if (action === 'document') {
        const affected = el('[data-mcp-recipients]').innerText;
        assert(affected.includes('接口文档') && affected.includes('接口回归'), 'all affected sessions listed');
      }
      if (action === 'preview' || action === 'document' || action === 'send') await snapshot('02-' + action);
      if (action === 'preview') {
        await click('[data-mcp-expand]');
        assert(
          el('.mc-maps.large [data-changed] text').getBoundingClientRect().height > 12,
          'expanded diagram readable'
        );
        const focused = () => el('[data-mcp-focus] title')?.textContent;
        const first = focused();
        assert(first && el('.mc-map-target').textContent.includes(first), 'first changed title in full');
        await click('[data-mcp-next]');
        const second = focused();
        assert(second && first !== second && el('.mc-map-target').textContent.includes(second), 'next card');
        const frame = el('.mc-map-window').getBoundingClientRect();
        const box = el('[data-mcp-focus]').getBoundingClientRect();
        assert(
          box.left >= frame.left && box.right <= frame.right && box.top >= frame.top && box.bottom <= frame.bottom,
          'changed card in view'
        );
        await click('.mc-maps.large figcaption > button:first-child');
        assert(
          !focused() && el('.mc-map-target').textContent.includes('原图中无此卡'),
          'new target absent in original view'
        );
        await click('.mc-maps.large figcaption > button:nth-child(2)');
        assert(focused() === second, 'same target restored');
        await click('[data-mcp-prev]');
        assert(focused() === first, 'previous card');
        await snapshot('02-expanded');
        await click('[data-mcp-expand]');
      }
      await click(action === 'reject' ? '[data-mcp-reject]' : '[data-mcp-approve]');
      await until(() => !service.queue.writing, 'action settled', 30000);
      await log('RESULT', service.queue.records[0].status);
      await close();
      await window.__vc.persist();
      if (action === 'preview') await snapshot('03-applied');
    } else if (action === 'read-reply') {
      await press(']');
      await press('u');
      const stamp = () => el('.card[data-id="c1"] time')?.textContent;
      await until(() => state.cur === 'c1' && stamp()?.includes('未读'), 'unread after MCP inspection');
      await snapshot('03-unread');
      await press('Enter');
      assert(rt.mode === 'read', 'opened the reply on the desktop');
      await press('q');
      await until(() => rt.mode === 'normal' && stamp() && !stamp().includes('未读'), 'read with age intact');
      await snapshot('03-read');
    } else if (action === 'show-all') {
      await cmd('showall');
      assert(state.shownWorkspaces.length === 2, 'show both projects');
      const geometry = () => JSON.stringify(state.cards.map((c) => [c.id, c.ws, c.x, c.y, c.consensus]));
      const initial = geometry();
      const count = (s) => document.querySelectorAll(s).length;
      const full = count('#world .card');
      const wires = count('#edges .wire');
      assert(full === state.cards.length && wires >= 2, 'all cards and projected links');
      assert(count('#mini rect') === full + 1, 'minimap shows visible cards');
      const scale = rt.cam.s;
      const canvas = el('#canvas');
      const prior = canvas.style.cssText;
      const narrow = () => {
        canvas.style.width = Math.round(canvas.clientWidth * 0.55) + 'px';
        canvas.style.maxHeight = Math.round(canvas.clientHeight * 0.55) + 'px';
        window.dispatchEvent(new Event('resize'));
      };
      const restore = () => {
        canvas.style.cssText = prior;
        window.dispatchEvent(new Event('resize'));
      };
      narrow();
      assert(rt.cam.s < scale && rt.cam.fit, 'multi-project board refits a smaller viewport');
      restore();
      assert(rt.cam.s === scale, 'overview grows with the viewport');
      await press('z');
      await press('o');
      narrow();
      assert(rt.cam.s === 0.5 && !rt.cam.fit, 'manual zoom survives resize');
      restore();
      await press('z');
      await press('a');
      assert(rt.cam.s === scale && rt.cam.fit, 'za restores overview fitting');
      await click('#side .row.ws .project-fold');
      assert(count('#world .card') === full && count('#edges .wire') === wires, 'fold only affects sidebar');
      await click('#side .row.ws .project-fold');
      await press('h', { ctrlKey: true });
      await press('x');
      assert(state.ws !== config.cwd && count('#world .card') === 1 && !el('#edges .wire'), 'x hides project');
      await press('k');
      assert(state.ws !== config.cwd, 'sidebar cursor does not unhide project');
      await press('X', { shiftKey: true });
      assert(state.ws === config.cwd && count('#world .card') === full - 1, 'X only shows selected project');
      await press('G', { shiftKey: true });
      assert(rt.pane === 'side' && rt.sideKey === 'other' && state.cur === 'other' && count('#world .card') === 1,
        'X follows a sidebar jump without adding a layer');
      await press('k');
      await press('k');
      assert(state.ws === config.cwd && count('#world .card') === full - 1, 'k returns to the previous project');
      await cmd('showall');
      await press('x');
      assert(state.ws !== config.cwd, 'manual visibility overrides following');
      await cmd('only');
      assert(state.ws === config.cwd && state.cur === rt.sideKey, ':only starts on the highlighted hidden session');
      await press('j');
      assert(rt.sideKey === 'ws:' + byId('other').ws && state.ws === byId('other').ws &&
        count('#world .card') === 1 && !el('#edges .wire'), ':only follows j at the project heading');
      const headingHighlight = getComputedStyle(el('#side .row.ws.sel')).backgroundColor;
      await press('j');
      assert(rt.pane === 'side' && rt.sideKey === 'other' && state.cur === 'other', 'sidebar keeps keyboard focus');
      assert(getComputedStyle(el('#side .row.sel')).backgroundColor === headingHighlight,
        'the current project heading keeps the sidebar selection highlight');
      await press('k');
      await press('k');
      assert(state.ws === config.cwd && count('#edges .wire') === wires, ':only restores the previous layer and links');
      await press('q');
      await cmd('showall');
      assert(initial === geometry() && count('#edges .wire') === wires, 'geometry and links restored');
      await snapshot('04-all');
    } else if (action === 'hide-a') {
      await click('#side .row.ws .vc-eye');
      assert(state.ws !== config.cwd, 'active project changes on hide');
    } else if (action === 'hide-all') {
      await cmd('hideall');
      assert(!state.ws && !el('.card') && !el('#mini rect') && !el('#edges .wire'), 'all hidden');
      await press('h', { ctrlKey: true });
      await press('j');
      assert(!state.ws && !el('.card'), 'browsing keeps all layers hidden');
      await cmd('only');
      assert(state.ws === config.cwd && el('.card'), ':only can start from an all-hidden sidebar selection');
      await press('q');
      await cmd('hideall');
      await press('o');
      assert(rt.mode === 'normal' && rt.msg.includes(':showall'), 'restore action when all hidden');
      await snapshot('05-hidden');
    } else if (action === 'restore') {
      assert(!state.ws && !el('.card'), 'hidden state restored on restart');
      await click('#empty button');
      assert(state.ws === config.cwd && !!el('.card'), 'visible state restored');
    } else if (action === 'pause' || action === 'resume' || action === 'revoke') {
      await settings();
      await click('[data-mcp-tab=clients]');
      if (action === 'revoke') {
        const grant = [...document.querySelectorAll('.mc-profile')].find((p) =>
          p.querySelector('h4').textContent.includes('只读检查')
        );
        [...grant.querySelectorAll('button')].find((b) => b.textContent === '撤销').click();
      } else await click('.mc-clients > .mc-title button');
      if (action !== 'resume') await click('.mc-danger');
      await until(
        () =>
          action === 'revoke'
            ? !service.settings.profiles.some((p) => p.role === 'reader')
            : service.settings.paused === (action === 'pause'),
        'access changed'
      );
      await close();
    } else if (action === 'station-inbox') {
      await press(' '); await press('w'); await press('w');
      await until(() => el('.wd-detail')?.innerText.includes('检查验收条件'), 'MCP suggestion');
      assert(!state.cards.length && !state.linearDuty && state.stationSuggestions.length === 1, 'no implicit action');
      await snapshot(config.source?'station-source-mcp':'station-mcp');
      await press('Escape'); await press('Escape');
    } else if (action === 'disable-source' || action === 'enable-source') {
      const ui=window.__vc.plugins, view=ui.forSpec(ui.registry.byKey('w')).inspect();
      await view.sources.api.manage('toggle','source-company');
      assert(view.sources.all.find(p=>p.id==='source-company').enabled===(action==='enable-source'),'source toggled');
    } else if (action === 'disable-station') {
      await window.__vc.plugins.rpc('toggle', { plugin:'work-station', enabled:false });
      await window.__vc.plugins.reload();
      assert(!window.__vc.plugins.officialDrivers.has('work-station'), 'unmounted');
    } else if (action === 'history') {
      await settings();
      await click('[data-mcp-tab=activity]');
      await snapshot('06-history');
      await close();
    } else if (action === 'undo' || action === 'redo') {
      if (action === 'undo') await press('u');
      else await press('r', { ctrlKey: true });
      await until(() => !rt.savingLinks, 'undo saved');
    } else throw Error('Unknown test step');
    await window.__vc.persist();
    await log('ACK', ++n);
  }
  throw Error('Timed out waiting for the stdio harness');
}
