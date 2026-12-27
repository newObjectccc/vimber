// macOS only. From app/, use a release build with e2e,tauri/custom-protocol.
// VC_SCROLL_RENDERER=webgl node test/native/nvim-scroll.mjs ../.e2e/runs
// Use 'fallback' to simulate no WebGL2, omit for comparisons with older builds.
// VC_NVIM_RUNTIME optionally points to a local gruvbox.nvim + JS parser runtime.
// Timing is diagnostic. Real WKWebView, xterm, tmux and nvim, all in a private HOME.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { board } from './motion.mjs';

const binary = resolve(process.env.VC_TEST_BINARY || 'src-tauri/target/release/vim-canvas');
const out = resolve(process.argv[2] || tmpdir());
mkdirSync(out, { recursive:true });
const home = realpathSync(mkdtempSync(out + '/vc-scroll-'));
console.log(home);
const project = home + '/vim-canvas/app';
const env = { PATH:process.env.PATH, USER:process.env.USER, HOME:home, SHELL:'/bin/zsh', LANG:'en_US.UTF-8',
  TERM:'xterm-256color', VIM_CANVAS_HOME:home, VIM_CANVAS_E2E:home+'/drive.js', VIM_CANVAS_SOCKET:'scroll-'+randomUUID() };
const write = (f,s) => writeFileSync(home+'/'+f,s);
const read = f => existsSync(home+'/'+f) ? readFileSync(home+'/'+f,'utf8') : '';
mkdirSync(project+'/src', {recursive:true});
mkdirSync(home+'/.config/nvim', {recursive:true});
copyFileSync(resolve('src/app.js'),project+'/src/app.js');
const seed = board(project,4);
seed.cards.forEach(c=>{ c.agent='codex'; });
seed.workspaces[0].name='vim-canvas';
seed.appearance = { fixed:'gruvbox-dark', nvim:false };
seed.fps = true;
write('state.json',JSON.stringify(seed));
write('config','background_opacity 0.4\nbackground_blur 4\nfont_size 13\n');
write('.zshenv','export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n');
const files = [' plugins/',' 中文测试/','       ✓ ☑ •','👩‍💻 🔥 中 A Ｂ é ▼   ',' src/',...['bindings/','mcp/','mobile/','plugins/','themes/',
  'agent-picker.css','agent-picker.js','agent-status.js','ansi.js','app.js','canvas-dom.js','canvas.js',
  'card-zoom.css','card-zoom.js','composer.js','config.js','consensus.css','consensus.js','edit-dialogs.js',
  'fork-model.js','fork.css','fork.js','fps.js','keyboard.css','keyboard.js','keys.js','link-picker.js','model.js',
  'motion.js','reader.js','resources.css','resources.js','saver.js','send.js','session-switcher.css',
  'session-switcher.js','sidebar-menu.css','sidebar-menu.js','style.css','term.js','visibility.js'].map(s=>'  '+s),
  'src-tauri/','test/','MCP.md','README.md','THEMES.md','index.html','package-lock.json','package.json','vite.config.js'];
const runtime=process.env.VC_NVIM_RUNTIME;
write('fixture.json', JSON.stringify({files, runtime}));
write('.config/nvim/init.lua',`
local fixture = vim.json.decode(vim.fn.readfile(vim.env.HOME..'/fixture.json')[1])
vim.o.termguicolors = true
vim.o.background = 'dark'
vim.o.swapfile = false
vim.o.laststatus = 3
vim.g.moves = 0
vim.o.statusline = ' VIMBER:%l/%{g:moves}   main    %f     %=%p%%     %l:%c '
vim.o.scrolloff = 5
vim.o.showmode = false
vim.cmd('syntax enable')
if fixture.runtime then
  vim.opt.rtp:prepend(fixture.runtime .. '/lazy/gruvbox.nvim')
  vim.opt.rtp:prepend(fixture.runtime .. '/site')
  require('gruvbox').setup({transparent_mode=true})
  vim.cmd('colorscheme gruvbox')
else
  vim.cmd('colorscheme habamax')
end
vim.api.nvim_set_hl(0,'Normal',{bg='NONE'})
vim.api.nvim_create_autocmd('VimEnter',{once=true,callback=function()
  vim.cmd('edit src/app.js')
  vim.wo.number = true
  vim.wo.relativenumber = true
  vim.wo.cursorline = true
  vim.wo.wrap = false
  vim.wo.signcolumn = 'yes'
  vim.wo.foldenable = false
  if fixture.runtime then vim.treesitter.start(0,'javascript') end
  local ns = vim.api.nvim_create_namespace('hints')
  local lines = vim.api.nvim_buf_get_lines(0,0,1000,false)
  for row,line in ipairs(lines) do
    local _,col=line:find('local%s+[%a_]+')
    if not col then _,col=line:find('const%s+[%a_]+') end
    if col then vim.api.nvim_buf_set_extmark(0,ns,row-1,col,{virt_text={{': any','Comment'}},virt_text_pos='inline'}) end
  end
  vim.cmd('topleft 30vnew')
  vim.bo.buftype='nofile'
  vim.wo.wrap=false
  vim.wo.winfixwidth=true
  vim.api.nvim_buf_set_lines(0,0,-1,false,fixture.files)
  vim.cmd('syntax match Directory #.*/$#')
  vim.cmd('syntax match Function /.*[.]js$/')
  vim.cmd('syntax match String /.*[.]css$/')
  vim.cmd('wincmd l')
  vim.cmd('normal! 99Gzz')
  vim.on_key(function(key)
    if key == 'j' or key == 'k' then vim.g.moves = vim.g.moves + 1 end
  end,ns)
end})
`);

async function exercise({home, steps, hz, capture, expected}) {
  const wait=ms=>new Promise(done=>setTimeout(done,ms));
  const log=line=>window.__TAURI_INTERNALS__.invoke('e2e_log',{line});
  const ok=(test,msg)=>{ if (!test) throw Error(msg); };
  const until=async (fn,msg,ms=11000)=>{
    const start=performance.now();
    while(!fn()) { if(performance.now()-start>ms) throw Error(msg); await wait(20); }
  };
  const errors=[];
  addEventListener('error',e=>errors.push(e.message));
  addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
  try {
    await until(()=>window.__vc?.ready,'app startup');
    const {rt,term,invoke,plugins}=window.__vc;
    ok(plugins.host.home===home && home.includes('/vc-scroll-'),'private test home required');
    const press=(key,repeat=false)=>{
      const code='Key'+key.toUpperCase();
      const target=document.activeElement;
      const dispatch=(type,keyCode)=>target.dispatchEvent(new KeyboardEvent(type,{
        key,code,keyCode,which:keyCode,charCode:type==='keypress'?keyCode:0,repeat,bubbles:true,cancelable:true
      }));
      if(dispatch('keydown',key.toUpperCase().charCodeAt(0)) && target.closest('#term')) dispatch('keypress',key.charCodeAt(0));
    };
    const release=key=>document.activeElement.dispatchEvent(new KeyboardEvent('keyup',{
      key,code:'Key'+key.toUpperCase(),bubbles:true,cancelable:true
    }));
    const getContext=HTMLCanvasElement.prototype.getContext;
    if(expected==='fallback') HTMLCanvasElement.prototype.getContext=function(type,...args) {
      return type==='webgl2' ? null : getContext.call(this,type,...args);
    };
    press('e');release('e');
    await until(()=>term.client!==null && rt.view?.tool==='nvim','attached Neovim');
    HTMLCanvasElement.prototype.getContext=getContext;
    const t=term.term;
    const renderer=()=>t._core?._renderService?._renderer?.value;
    const dom=()=>t.element.querySelector('.xterm-rows');
    const backend=renderer()?._gl ? 'webgl' : dom() ? 'dom' : 'unknown';
    if(expected)ok(backend===(expected==='fallback'?'dom':expected),'renderer '+backend);
    const status=()=>{
      const b=t.buffer.active;
      for(let y=t.rows-1;y>=t.rows-4;y--) {
        const m=b.getLine(b.viewportY+y)?.translateToString(true,0,30).match(/VIMBER:(\d+)\/(\d+)/);
        if(m)return {line:+m[1], moves:+m[2], row:y};
      }
      return {line:-1,moves:-1};
    };
    const current=()=>status().line;
    const snap=async name=>{if(capture)await invoke('e2e_snapshot',{path:home+'/'+name+'.png'});};
    ok(!document.hidden,'keep the benchmark window visible');
    await log(JSON.stringify({viewport:[innerWidth,innerHeight],screen:[screen.width,screen.height],hidden:document.hidden,
      scale:devicePixelRatio,grid:[t.cols,t.rows],backend,hz,steps,mode:rt.mode,frameMeter:!!window.__vc.state.fps}));
    await until(()=>current()>0,'nvim status line');
    const jump=async (n,pos)=>{
      term.send('\x1b:normal! '+n+'G'+pos+'\r');
      await until(()=>current()===n,'move to line '+n);
      await wait(210);
    };
    await jump(99,'zz');
    await snap('start');
    const target=term.target,client=term.client;
    const frame=()=>new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('no visible native frame')),1400);
      requestAnimationFrame(ts=>{clearTimeout(timeout);resolve(ts);});
    });
    const stats=arr=>{
      if(!arr.length)return {};
      const sorted=[...arr].sort((a,b)=>a-b);
      const p=q=>+sorted[Math.ceil(q*sorted.length)-1].toFixed(2);
      return {n:arr.length,median:p(.5),p95:p(.95),max:p(1),mean:+(arr.reduce((s,v)=>s+v,0)/arr.length).toFixed(2)};
    };
    // Measure rendered frames, not merely input throughput. Count coalesced
    // steps separately, using the status line rendered by nvim itself.
    function slowestWindow(intervals) {
      let first=0, time=0, min=Infinity;
      intervals.forEach((dt,i)=>{
        time+=dt;
        while(time-intervals[first]>=500) time-=intervals[first++];
        if(time>=500) min=Math.min(min,(i-first+1)*1000/time);
      });
      return Number.isFinite(min)?+min.toFixed(1):null;
    }
    async function run(name,keys,from) {
      const times=[],lines=[],latencies=[],intervals=[],cost=[],keyCost=[],rows=[],bytes=[];
      await until(()=>current()===from && status().moves>=0,'initial status '+name);
      const base=status().moves;
      let next=0,received='',changed=0,rendered=from;
      const onData=t.onData(key=>{if(key==='j'||key==='k')received+=key;});
      const rawWrite=t.write;
      t.write=function(data,callback){bytes.push(data.length);return rawWrite.call(t,data,callback);};
      const view=renderer(),render=view.renderRows;
      // The public viewport event can omit redraw-only frames. Observe
      // actual renderer calls and only count paints covering the status row.
      view.renderRows=function(...args) {
        const ts=performance.now(), result=render.apply(this,args), when=performance.now();
        cost.push(when-ts);
        const [start,end]=args;
        rows.push(end-start+1);
        const {line,moves,row}=status();
        // A line can be visited twice at a reversal. Match Neovim's input
        // counter, not just the most recent occurrence of the same line.
        const processed=moves-base;
        if(row>=start && row<=end && processed>next && processed<=times.length && line===lines[processed-1]) {
          changed++;
          for(;next<processed;next++)latencies.push(when-times[next]);
          rendered=line;
        }
        return result;
      };
      const first=await frame();
      let previous=first, id;
      const tick=ts=>{intervals.push(ts-previous);previous=ts;id=requestAnimationFrame(tick);};
      id=requestAnimationFrame(tick);
      const start=performance.now();
      let n=from;
      if(!keys.length) await wait(700);
      for(let j=0;j<keys.length;j++){
        const ms=start+j*1000/hz-performance.now();
        if(ms>0)await wait(ms);
        const key=keys[j];
        if(j>0 && key!==keys[j-1])release(keys[j-1]);
        n+=key==='j'?1:-1;
        const now=performance.now();
        lines.push(n);
        times.push(now);
        press(key,j>0 && key===keys[j-1]);
        keyCost.push(performance.now()-now);
      }
      if(keys.length)release(keys.at(-1));
      const sendMs=performance.now()-start;
      try {
        await until(()=>next===keys.length && current()===n,'settled '+name+' expected '+n+' after '+received.length+' inputs',5000);
      } catch(e) {
        await log(JSON.stringify({name,base,next,rendered,status:status(),hidden:document.hidden,
          sameRenderer:renderer()===view,frames:intervals.length,paints:cost.length,chunks:bytes.length}));
        await snap('failed');
        throw e;
      }
      await frame();
      cancelAnimationFrame(id);
      view.renderRows=render;
      t.write=rawWrite;
      onData.dispose();
      const result={name,presses:received.length,changed,line:current(),rendered,minFps:slowestWindow(intervals),elapsedMs:Math.round(sendMs),
        fps:+(intervals.length*1000/(previous-first)).toFixed(1),slow25:intervals.filter(x=>x>=25).length,
        slow40:intervals.filter(x=>x>=40).length,frameMs:stats(intervals),inputMs:stats(keyCost),
        renderMs:stats(cost),keyToRenderMs:stats(latencies),rowCount:stats(rows),
        chunks:bytes.length,bytes:bytes.reduce((s,b)=>s+b,0)};
      await log(JSON.stringify(result));
      ok(received===keys && status().moves-base===keys.length && current()===n && rendered===n,'input order/count '+name);
      ok(term.target===target && term.client===client,'session replaced');
      await wait(140);
    }
    await run('idle','',99);
    await run('cursor',('j'.repeat(10)+'k'.repeat(10)).repeat(Math.ceil(steps/20)),99);
    await jump(99,'zb');
    await run('scroll-j','j'.repeat(steps),99);
    await snap('down');
    await jump(99+steps,'zt');
    await run('scroll-k','k'.repeat(steps),99+steps);
    await snap('up');

    if(expected){
      term.send('\x1b0iVIMBER_UNSAVED_\x1b');
      await until(()=>term.text().includes('VIMBER_UNSAVED_'),'unsaved edit');
      const columns=()=>Array.from({length:6},(_,y)=>{
        const b=t.buffer.active,row=b.getLine(b.viewportY+y);
        for(let x=0;x<t.cols;x++) if(row.getCell(x)?.getChars()==='│')return x;
        return -1;
      });
      const bars=columns();
      ok(bars.every(x=>x===30),'misaligned ZWJ, Chinese or icons '+bars);
      const before=[t.cols,t.rows], look=term.values;
      term.appearance({...look,font_size:15,foreground:'#d8dee9'});
      await until(()=>t.cols!==before[0]&&current()===99,'font change');
      await wait(190);
      ok(columns().every(x=>x===30),'columns after resize');
      const first=t.buffer.active.getLine(t.buffer.active.viewportY).translateToString(true);
      t.select(0,0,25);
      ok(t.getSelection().includes('plugins/') && first.includes('plugins/'),'text selection');
      await frame();
      await frame();
      await snap('select');
      t.clearSelection();
      term.appearance(look);
      await until(()=>t.cols===before[0]&&current()===99,'restore grid');
      await wait(200);
      let loss='unavailable';
      if(expected==='webgl') {
        const gl=renderer()._gl;
        ok(gl && renderer()._charAtlas._tmpCanvas.isConnected,'connected font rasterizer');
        const ext=gl.getExtension('WEBGL_lose_context');
        if(ext){loss='WEBGL_lose_context';ext.loseContext();}
        else {loss='event';gl.canvas.dispatchEvent(new Event('webglcontextlost',{cancelable:true}));}
      }
      await until(()=>dom()?.textContent.includes('VIMBER:99/'),'DOM recovery',1500);
      await run('recovery','jjk',99);
      await until(()=>dom()?.textContent.includes('VIMBER:100/'),'DOM cursor after recovery');
      ok(dom().textContent.includes('VIMBER_UNSAVED_'),'unsaved edit lost on fallback');
      await snap('dom');
      ok(t.cols===before[0] && t.rows===before[1], 'grid changed');
      await log(JSON.stringify({bars,loss,gridRestored:[t.cols,t.rows],sameClient:term.client===client}));

      document.body.dispatchEvent(new KeyboardEvent('keydown',{
        key:';',code:'Semicolon',metaKey:true,bubbles:true,cancelable:true
      }));
      await until(()=>rt.mode==='normal' && !term.term,'leave editor');
      press('e');release('e');
      await until(()=>term.client!==null && term.text().includes('VIMBER:100/'),'resume same editor');
      ok(term.target===target && term.term!==t,'wrong resumed session');
      ok(term.text().includes('VIMBER_UNSAVED_'),'unsaved edit lost on resume');
      if(expected==='webgl')ok(term.term._core._renderService._renderer.value._gl,'GPU on fresh view');
      press('k');release('k');
      await until(()=>term.text().includes('VIMBER:99/'),'keyboard after resume');
      await log('PASS unsaved edit, resume at line 100 and move up once');
    }
    ok(!errors.length,errors.join(', '));
    await log('PASS nvim scroll');
  } catch(e) {
    await log('FAIL '+String(e)+' '+(e.stack||'')+' '+JSON.stringify(errors)+' '+(window.__vc?.term?.text()?.slice(-400)||''));
  }
}
const opts={home,steps:Number(process.env.VC_SCROLL_STEPS||90),hz:Number(process.env.VC_SCROLL_HZ||30),
  capture:process.env.VC_SCROLL_CAPTURE==='1',expected:process.env.VC_SCROLL_RENDERER};
if(!Number.isInteger(opts.steps)||opts.steps<1||opts.steps>850||!(opts.hz>0))throw Error('invalid scroll options');
write('drive.js','('+exercise+')('+JSON.stringify(opts)+')');
const app=spawn(binary,[],{env,cwd:home,stdio:'ignore'});
try{
  for(let i=0;i<1200;i++){
    await delay(80);
    const log=read('e2e.log');
    if(log.includes('FAIL')||app.exitCode!==null)throw Error(log||'application exited');
    if(log.includes('PASS nvim scroll')){console.log(log);break;}
  }
  if(!read('e2e.log').includes('PASS nvim scroll'))throw Error('timeout '+read('e2e.log'));
}finally{
  if(app.exitCode===null)app.kill();
  spawnSync('tmux',['-u','-L',env.VIM_CANVAS_SOCKET,'-f','/dev/null','kill-server'],{env,stdio:'ignore'});
}
