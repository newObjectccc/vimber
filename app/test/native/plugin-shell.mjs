// macOS: exercise real AppKit menu actions and WKWebView on a private profile.
// Private tmux socket. No mailbox, model, developer account or system appearance changes.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { board } from './motion.mjs';

const base = dirname(fileURLToPath(import.meta.url));
const binary = process.env.VC_TEST_BINARY ? resolve(process.env.VC_TEST_BINARY)
  : resolve(base,'../../src-tauri/target/debug/vim-canvas');
const out = resolve(process.argv[2] || process.env.TMPDIR || '/tmp');
mkdirSync(out,{recursive:true});
const home = realpathSync(mkdtempSync(out+'/vc-shell-'));
console.log(home);
const write = (file,value)=>writeFileSync(home+'/'+file,typeof value === 'string' ? value : JSON.stringify(value));
const readLog = ()=>existsSync(home+'/e2e.log') ? readFileSync(home+'/e2e.log','utf8') : '';

async function drive() {
  const wait = ms=>new Promise(r=>setTimeout(r,ms));
  const until = async (f,name)=>{
    for (let n=0;n<120;n++) { if (await f()) return; await wait(60); }
    throw Error('timeout '+name);
  };
  const $ = s=>document.querySelector(s);
  const css = s=>getComputedStyle($(s));
  const key = (key,extra={},target=document.body)=>target.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...extra}));
  const chord = k=>{key(' ');key(k);};
  const log = line=>window.__TAURI_INTERNALS__.invoke('e2e_log',{line});
  const ok = (pass,msg)=>{if (!pass) throw Error(msg);};
  try {
    await until(()=>window.__vc?.ready,'app startup');
    const {plugins:h,rt,invoke,state} = window.__vc;
    ok(h.host.home.includes('/vc-shell-'),'private profile required');
    const snap = async name=>{await wait(290);await invoke('e2e_snapshot',{path:h.host.home+'/'+name+'.png'});};
    const menu = (select=null)=>invoke('e2e_plugin_menu',{select});
    const entries = async ()=> (await menu()).items.filter(x=>x.name);
    const active = async title=>{
      // AppKit toggles the check mark before the selection reaches the
      // webview. Wait for the two surfaces to agree on the same selection.
      let rows;
      await until(async ()=>{
        const checked = (await entries()).filter(x=>x.checked);
        rows = [...document.querySelectorAll('#side [aria-current="page"]')];
        return title ? checked.length===1 && checked[0].name.startsWith(title) &&
          rows.length===1 && rows[0].title.startsWith(title) : !checked.length && !rows.length;
      },'native menu and sidebar selection '+title);
      if (title) {
        ok(document.querySelectorAll('#side .on').length===1 && rows[0].classList.contains('on'),'duplicate selection '+title);
        const row = rows[0].getBoundingClientRect(), side = $('#side').getBoundingClientRect();
        ok(row.top>=side.top-1 && row.bottom<=side.bottom+1,'entry not visible '+title);
      }
    };
    const choose = async title=>{
      const index = (await menu()).items.findIndex(x=>x.name.startsWith(title));
      ok(index>=0,'missing '+title);
      await menu(index); await active(title);
    };
    const cmd = async text=>{
      key(':');
      const input = $('#cmdi');
      ok(rt.cmd===':' && document.activeElement===input,'command focus '+text);
      input.value=text;
      key('Enter',{},input);
      await until(()=>!rt.cmd,'run '+text);
    };
    const opacity = n=>Math.abs(parseFloat(css('#win').getPropertyValue('--window-opacity'))-n)<.001;
    const transparent = ()=>css('#station').backgroundColor==='rgba(0, 0, 0, 0)';
    const checkMotion = (auto=true)=>{
      const enabled = auto && !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches;
      ok($('#win').classList.contains('motion')===enabled,'motion state');
      ok(css('#station .vc-button').transitionDuration.split(',').some(d=>parseFloat(d)>0)===enabled,'plugin transition');
      if (!enabled) ok(!$('#station').getAnimations().length,'motion still running');
    };
    const initial = await menu();
    await log('NATIVE '+JSON.stringify(initial)+' '+(h.menuError || ''));
    ok(initial.roots.filter(x=>x==='插件').length===1 && initial.roots.length>=5,'missing system menus');
    ok(initial.items.some(x=>x.name==='My Focus    :focus    ␣ i') &&
      initial.items.some(x=>x.name==='提醒 & 决策    :decide'),'inherited name, binding or ampersand');
    ok(initial.items.some(x=>x.name==='Codediff    :diff    ␣ g'),'missing Codediff');
    ok((await entries()).length===6 && !h.registry.issues.length,'registration count');
    const manager = $('#side .vc-manage');
    const rect = (row, selector) => row.querySelector(selector).getBoundingClientRect();
    const titleLeft = rect(manager,'.t').left, iconLeft = rect(manager,'.vc-icon').left;
    const trailingRight = rect(manager,'.a').right;
    let previousBottom = manager.getBoundingClientRect().top;
    for (const row of [manager,...document.querySelectorAll('#side .vc-entry')]) {
      const button = row.getBoundingClientRect();
      const glyph = rect(row,'.vc-icon'), label = rect(row,'.t'), end = rect(row,'.a,.vc-count');
      const center = box => box.top + box.height / 2;
      // At the default scale, keep a full hit target and budget at most 35px per plugin including its gap.
      ok(button.height >= 28 && button.top >= previousBottom && button.bottom - previousBottom <= 35,'plugin spacing '+row.title);
      previousBottom = button.bottom;
      ok(glyph.left === iconLeft && label.left === titleLeft && end.right === trailingRight,'plugin columns '+row.title);
      ok([glyph,label,end].every(box => Math.abs(center(box)-center(button)) < .51),'plugin alignment '+row.title);
    }
    const side = css('#side').backgroundColor;
    await choose('Work Station');
    await until(()=>h.panel==='today' && $('.db-wrap'),'daily view');
    ok(!h.demo,'existing sessions should open the live view');
    await h.act('sandbox');
    await until(()=>h.demo && $('.db-first'),'example view');
    ok(side===css('#side').backgroundColor && transparent() && opacity(.5),'window or sidebar changed');
    ok(css('#station').fontFamily===css('#side').fontFamily,'font family mismatch');
    const sameAgentTint = () => css('#station .agent-name[data-agent="codex"]').color===css('#side .agent-name[data-agent="codex"]').color;
    ok(sameAgentTint(),'agent tint mismatch on dark');
    await snap('dark');
    checkMotion();
    await cmd('set motion=off');checkMotion(false);
    await cmd('set motion=auto');checkMotion();
    await cmd('set motion&');checkMotion();
    await log('PASS motion off, auto and reset, hidden='+document.hidden+' reduced='+matchMedia('(prefers-reduced-motion: reduce)').matches);
    key(' ');
    await until(()=>rt.guide && $('#pop').textContent.includes('My Focus'),'prefix guide');
    await snap('leader');
    key('Escape');
    ok(!h.pendingKey && !rt.guide && h.visible,'leader cancelled');
    chord('t');
    ok(opacity(.3) && h.visible && transparent(),'Space t ignored');
    await snap('transparent');
    chord('e');ok(state.sideHidden && css('#side').display==='none','Space e');
    chord('e');ok(!state.sideHidden && css('#side').display!=='none','Space e restore');
    await cmd('set opacity=0.72');
    ok(opacity(.72) && h.panel==='today','temporary opacity');
    await cmd('set opacity=0');
    ok(opacity(0) && transparent() && css('#win').backgroundColor==='rgba(0, 0, 0, 0)','zero opacity');
    for (const part of ['.vc-page','.vc-head','.db-scroll','.db-wrap']) {
      ok(css(part).backgroundColor.endsWith(', 0)') && css(part).backgroundImage==='none','opaque plugin layer '+part);
    }
    await snap('clear');
    await cmd('set opacity=1');
    ok(opacity(1) && transparent() && css('#win').backgroundColor==='rgb(0, 0, 0)','opaque');
    await snap('opaque');
    await cmd('set opacity&');ok(opacity(.3),'reset');
    await cmd('worrk');
    ok(h.panel==='today' && h.toast.textContent.includes('worrk'),'typo left plugin');
    key(' ',{isComposing:true});ok(!h.pendingKey,'IME captured by leader');
    key(':');key('Escape',{},$('#cmdi'));
    ok(!rt.cmd && rt.mode==='plugin' && h.panel==='today','cancel command');
    await cmd('set');ok(rt.pop==='set','settings list');
    key('Escape');ok(!rt.pop && h.panel==='today','settings return');
    await cmd('help');
    ok(rt.help && $('#pop').textContent.includes('My Focus'),'help');
    key('Escape');ok(!rt.help && h.panel==='today','help return');
    await log('PASS window opacity 0.5 → 0.3 → 0.72 → 0 → 1 → 0.3, sidebar, leader, help and settings');
    await h.act('add');
    const draft = $('dialog[open] textarea');
    draft.value='确认上线窗口前，请再核对一次。';draft.focus();
    await until(async()=> (await entries()).every(x=>!x.enabled),'disable menu');
    await menu(1);
    ok(h.dialog.open && h.spec.id==='work-station','native action during a modal');
    await log('LIGHT change include');
    await until(()=>opacity(.75) && css('#station').colorScheme==='light','live light theme');
    ok(document.activeElement===draft && draft.value==='确认上线窗口前，请再核对一次。','draft or focus lost');
    ok(css('#station').fontSize==='16px' && css('#station').fontFamily.startsWith('Menlo') &&
      css('#station').fontFamily===css('#side').fontFamily,'font update');
    ok(sameAgentTint() && css('#win').getPropertyValue('--agent-tint').trim()==='38%','agent tint mismatch on light');
    ok(css('#station').color==='rgb(23, 41, 67)' && css('dialog[open] textarea').colorScheme==='light' &&
      css('dialog[open] textarea').caretColor==='rgb(1, 100, 130)' && transparent(),'control color');
    ok(css('.db-wrap').paddingLeft==='26px' && rt.config.background_blur===8,'padding or blur');
    ok(rt.config.motion==='off' && css('dialog[open]').animationName==='none','modal motion not disabled');
    checkMotion(false);
    ok(css('#win').getPropertyValue('--selection').trim()==='#1994bf','selection');
    await invoke('set_blur',{radius:8});
    await log('PASS macOS window accepted native blur radius 8');
    await log('LIGHT STYLES '+JSON.stringify({bg:css('#win').backgroundColor,side:css('#side').backgroundColor,
      page:css('#station').backgroundColor,font:css('#station').fontFamily,size:css('#station').fontSize,
      selection:css('#win').getPropertyValue('--selection'),risk:css('#win').getPropertyValue('--orange')}));
    await snap('light-modal');
    h.dialog.close();
    await until(async()=> (await entries()).every(x=>x.enabled),'enable menu');
    await snap('light');
    await log('PASS included theme changed during modal, draft and focus preserved, protected menu');
    await cmd('mcp');
    await until(()=>$('#mcp-panel').open,'MCP command from a plugin');
    await until(async()=> (await entries()).every(x=>!x.enabled),'native menu during MCP review');
    await menu(1);
    ok($('#mcp-panel').open && !h.visible && rt.mode==='normal','MCP focus protected');
    ok(css('#mcp-panel').colorScheme==='light' && css('#mcp-panel').color===css('#station').color,'MCP light appearance');
    await snap('light-mcp');
    $('#mcp-panel').close();
    await until(async()=> (await entries()).every(x=>x.enabled),'menu restored after MCP');
    await log('PASS plugin command opens the shared MCP panel, light theme and modal menu isolation');
    chord('i');await active('My Focus');
    await until(()=>h.panel==='today' && h.spec.id==='focus','child daily');
    // A future template with no component styles should follow the host too.
    const sample=document.createElement('section');
    sample.innerHTML='<button aria-selected="true">Current</button><input><pre><code>Text</code></pre><div></div>';
    h.page.append(sample);
    const plain=getComputedStyle(sample);
    ok(plain.paddingLeft==='26px' && plain.fontSize==='16px' && plain.fontFamily===css('#station').fontFamily &&
      getComputedStyle(sample.querySelector('code')).fontFamily===plain.fontFamily &&
      plain.colorScheme==='light' && plain.backgroundColor.endsWith(', 0)'),'new template does not inherit appearance');
    ok(getComputedStyle(sample.querySelector('input')).caretColor==='rgb(1, 100, 130)' &&
      getComputedStyle(sample.querySelector('button')).backgroundColor!==plain.backgroundColor,'new template control theme');
    const tile=sample.querySelector('div');
    for (const name of ['--surface','--surface-inset','--vc-paper','--vc-base']) {
      tile.style.background='var('+name+')';
      const fill=getComputedStyle(tile).backgroundColor;
      ok(fill.startsWith('rgba(') && parseFloat(fill.split(',').pop())<.3,'opaque plugin surface '+name+' '+fill);
    }
    sample.remove();
    await log('PASS derived plugin and unstyled template inherit font, padding, caret, selection and translucent surfaces');
    await snap('focus');
    await choose('Team Triage');
    await until(()=>h.panel==='inbox' && $('.vc-inbox'),'list');
    ok(css('#station').fontSize==='16px' && transparent(),'legacy taskList theme');
    checkMotion(false);
    await snap('list');
    // Simulate a long catalog without relying on the machine's screen size.
    $('#side').style.maxHeight='120px';
    $('#side').scrollTop=$('#side').scrollHeight;
    ok($('#side').scrollTop>0,'scroll fixture');
    await cmd('decide');await active('提醒 & 决策');
    ok(h.panel==='today' && h.spec.id==='decide','command route');
    chord('P');await active('管理插件');
    $('#side').style.removeProperty('max-height');
    checkMotion(false);
    await log('PASS clipped sidebar reveals current plugin and manager, no stale card highlight');
    await snap('manager');
    await h.act('derive');
    const edit = (name,value)=>{
      const el = $('dialog [name='+name+']');
      el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));
    };
    ok($('dialog [name=id]').value==='focus-2' && $('dialog [name=key]').value!=='i','suggested duplicate');
    edit('parent','triage@1.0');
    ok($('[data-preview]').textContent.includes('资料列表') && $('[data-preview]').textContent.includes('triage') &&
      !$('[data-preview]').textContent.includes('Linear'),'wrong parent preview');
    edit('title','我的来信');
    edit('id','letters');
    edit('key','z');
    edit('parent','work-station@0.1');
    ok(['我的来信',':letters','Space z','飞书','Outlook','Linear'].every(s=>$('[data-preview]').textContent.includes(s)),'preview did not update');
    await snap('derive');
    $('dialog [name=custom]').click();
    for (const box of document.querySelectorAll('dialog [name=sources]')) box.checked=box.value==='outlook.flagged';
    edit('feed','inbox,archive');
    $('dialog form').requestSubmit();
    await until(()=>!h.dialog.open,'custom plugin write');
    ok(h.registry.byKey('z')?.opts.sources.join()==='outlook.flagged,file.inbox,file.archive','custom source selection');
    await choose('我的来信');ok(h.spec.id==='letters','generated menu');
    await choose('管理插件');
    await log('PASS derived source and icon inheritance, preview, free binding, custom providers and file feeds');
    await h.act('toggle',{id:'focus'});
    await until(async()=>!(await entries()).some(x=>x.name.includes(':focus')),'disable entry');
    ok(!h.registry.byKey('i') && !h.registry.byCommand('focus') && !$('[data-plugin="focus"]'),'stale shortcut');
    await h.act('reset-switch',{id:'focus'});
    await until(async()=> (await entries()).some(x=>x.name.includes(':focus')),'restore entry');
    await log('REBIND override');
    await wait(250);
    await h.act('reload');
    await until(async()=> (await entries()).some(x=>x.name==='发布跟进    :ship    ␣ v'),'reload entry');
    ok(!h.registry.byKey('i') && !h.registry.byCommand('focus') && h.registry.byKey('v').id==='focus','stale binding');
    await choose('发布跟进');
    ok(h.spec.id==='focus' && h.panel==='today','renamed target');
    chord('w');await active('Work Station');
    chord('v');await active('发布跟进');
    chord(',');
    await until(()=>rt.view?.tool==='config' && window.__vc.term.target==='vc-config-appearance-nvim','config in private nvim');
    key(';',{metaKey:true,code:'Semicolon'});
    await until(()=>rt.mode==='plugin' && h.panel==='today','return from config');
    await active('发布跟进');
    await log('PASS private Neovim config returns to renamed view, without sending keys to a user session');
    await log('RELOADED '+JSON.stringify(await menu()));
    ok((await menu()).roots.join()===initial.roots.join(),'duplicate native menu');
    await log('RESET remove theme');
    await until(()=>opacity(.3) && css('#station').colorScheme==='dark' && css('#station').fontSize==='14px','remove theme');
    checkMotion();
    ok(!css('#win').getPropertyValue('--ui-padding') && !css('#win').getPropertyValue('--selection'),'stale theme vars');
    key(';',{metaKey:true,code:'Semicolon'});
    await active(null);
    ok(!h.visible && rt.mode==='normal','canvas return');
    ok(state.cur==='s0' && $('#side .row.on:not(.ws)').textContent.includes('#1 核对退款入口'),'lost canvas selection');
    await choose('管理插件');
    await cmd('q');await active(null);
    await choose('发布跟进');
    await until(()=>!h.syncing && h.day.today.length===1,'load local issue');
    await h.act('prepare',{id:h.day.today[0].id});
    if (!h.form.adjusting) await h.act('adjust');
    if (h.form.workspace!==state.ws) {
      const ws=$('[data-field=workspace]');
      ws.value=state.ws; ws.dispatchEvent(new Event('change',{bubbles:true}));
    }
    await h.act('existing');
    const list = $('[data-field=card]');
    ok(list.querySelector('option[value=s0]').textContent.endsWith('#1 核对退款入口') &&
      list.querySelector('option[value=s1]').textContent.endsWith('#2 核对退款入口'),'ambiguous choices');
    list.value='s1';list.dispatchEvent(new Event('change',{bubbles:true}));
    ok(h.form.card==='s1','selection changed');
    await snap('identity-target');
    await h.act('adjust');
    ok($('.db-proposal').textContent.includes('继续「#2 核对退款入口」'),'identity lost on return from adjustments');
    await h.act('preview-plan');
    await until(()=>$('dialog[open] .vc-prompt'),'draft confirmation');
    ok($('.vc-summary').textContent.includes('接续「#2 核对退款入口」'),'ambiguous confirmation');
    ok(!$('dialog .vc-prompt').textContent.includes('#2 核对退款入口') && !h.real.runs.length,'label leaked into prompt or submitted early');
    await snap('identity-confirm');
    $('dialog form').requestSubmit();
    await until(()=>!h.dialog.open && h.panel==='flow' && h.run?.phase==='draft','draft saved');
    const saved = await h.rpc('snapshot');
    ok(saved.runs.length===1 && saved.runs[0].card==='s1' && saved.runs[0].attached && !saved.runs[0].auto &&
      saved.runs[0].sid===state.cards[1].sid && state.cards.length===2 &&
      state.cards.every(c=>c.title==='核对退款入口') && !window.__vc.term.target,'wrong attachment or mutated source');
    await h.act('canvas');
    await until(()=>state.cur==='s1' && !h.visible && $('#side .row.on:not(.ws)')?.textContent.includes('#2 核对退款入口'),'canvas selection #2');
    await snap('identity-canvas');
    await log('PASS chose #2, draft snapshot attached to s1 and its session ID, original titles and prompt intact, canvas focused #2');
    await log('PASS plugin shell, native checks, navigation, list/child, toggle, rebind, restore and canvas');
  } catch(e) {await log('FAIL '+String(e)+' '+(e.stack||'')+' '+($('#cmdp')?.textContent||''));}
}

mkdirSync(home+'/plugins');
mkdirSync(home+'/feeds');
mkdirSync(home+'/atlas');
const seed = board(home+'/atlas',2);
for (const c of seed.cards) Object.assign(c,{agent:'codex',title:'核对退款入口',sid:randomUUID()});
write('state.json',{...seed,alpha:0,language:'zh-CN'});
// Exercise the v1 dailyBrief view's modal editing and theme changes.
write('plugins/classic.json',{extends:'work-station@0.1',view:{kind:'dailyBrief'}});
for (const name of ['focus','triage']) write('plugins/'+name+'.json',readFileSync(base+'/../../plugins/examples/'+name+'.json','utf8'));
write('plugins/decide.json',{extends:'work-station@0.1',id:'decide',version:'1.0',command:'decide',view:{title:'提醒 & 决策'}});
write('config','include palette.conf\n');
write('.zshenv','export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n');
write('palette.conf','# default');
write('feeds/triage.json',{api:1,account:'local',items:[{id:'WEB-91',title:'核对支付页的退款入口',project:'WEB',priority:1,body:'确认小屏也能看清退款说明，提交前附上验证截图。'}]});
write('test.js','('+drive.toString()+')()');
const env = {PATH:process.env.PATH,HOME:home,USER:process.env.USER,LANG:'en_US.UTF-8',SHELL:'/bin/zsh',TERM:'xterm-256color',
  VIM_CANVAS_HOME:home,VIM_CANVAS_SOCKET:'shell-'+randomUUID(),VIM_CANVAS_E2E:home+'/test.js'};
const child = spawn(binary,[],{env,cwd:home,stdio:'ignore'});
try {
  const steps = new Set();
  for (let i=0;i<620;i++) {
    await delay(60);
    const log = readLog();
    if (/^(FAIL|PASS plugin shell)/m.test(log) || child.exitCode!==null) break;
    for (const step of ['LIGHT','REBIND','RESET']) if (log.includes(step+' ') && !steps.has(step)) {
      steps.add(step);
      if (step==='LIGHT') write('palette.conf',`background #f5f1e7
foreground #172943
color6 #158eaf
color4 #dd7529
color1 #dc4355
color2 #2d9c72
font_family Menlo
font_size 16
window_padding_width 26
background_opacity 0.75
background_blur 8
motion off
cursor #016482
selection_background #1994bf
`);
      if (step==='REBIND') write('plugins/personal.json',{extends:'focus@1.0',view:{title:'发布跟进'},keys:{open:'<Space>v'},command:'ship'});
      if (step==='RESET') write('palette.conf','# defaults');
    }
  }
  const result=readLog();console.log(result.trim());
  assert.match(result,/^PASS plugin shell/m);
} finally {
  if (child.exitCode===null) child.kill();
  spawnSync('tmux',['-u','-L',env.VIM_CANVAS_SOCKET,'-f','/dev/null','kill-server'],{env,stdio:'ignore'});
}
