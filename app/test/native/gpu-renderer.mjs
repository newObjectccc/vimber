// macOS only. From app/, use a release build with e2e,tauri/custom-protocol.
// VC_TEST_BINARY=src-tauri/target/release/vim-canvas node test/native/gpu-renderer.mjs ../.e2e/runs
// Real WKWebView, tmux and Yazi in a private HOME. `cat` stands in for the agent.
import { spawn, execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const binary = resolve(process.env.VC_TEST_BINARY || 'src-tauri/target/release/vim-canvas');
const out = resolve(process.argv[2] || tmpdir());
mkdirSync(out,{recursive:true});
const home = realpathSync(mkdtempSync(out + '/vc-gpu-')), socket = 'gpu-' + randomUUID(), project = home + '/atlas';
console.log(home);
const env = { PATH:process.env.PATH, HOME:home, USER:process.env.USER, SHELL:'/bin/zsh', LANG:'en_US.UTF-8', TERM:'xterm-256color',
  VIM_CANVAS_HOME:home, VIM_CANVAS_SOCKET:socket, VIM_CANVAS_E2E:home + '/test.js' };
const tmux = (...args) => execFileSync('tmux',['-u','-L',socket,'-f','/dev/null',...args],{env,encoding:'utf8',stdio:['ignore','pipe','ignore']});
const write = (file,body) => writeFileSync(home + '/' + file,body);
const read = file => existsSync(home + '/' + file) ? readFileSync(home + '/' + file,'utf8') : '';
mkdirSync(project);
writeFileSync(project + '/a.txt','text\n');
copyFileSync(resolve('src-tauri/icons/128x128@2x.png'),project + '/picture.png');
write('.zshenv','export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n');
write('state.json',JSON.stringify({workspaces:[{path:project,name:'atlas',color:'#78dce8'}],ws:project,cur:'agent',
  cards:[{id:'agent',ws:project,agent:'droid',title:'Renderer',named:true,x:0,y:0,startedAt:100}]}));

async function drive(phase) {
  const wait = ms => new Promise(done => setTimeout(done,ms));
  const log = line => window.__TAURI_INTERNALS__.invoke('e2e_log',{line});
  const ok = (condition,label) => { if (!condition) throw Error(label); };
  const until = async (condition,label) => {
    for (let i = 0; i < 200; i++) { if (condition()) return; await wait(50); }
    throw Error('timeout ' + label);
  };
  const frames = async n => { while (n--) await new Promise(requestAnimationFrame); };
  const errors = [];
  addEventListener('error',e => errors.push(e.message + ' ' + e.error?.stack));
  addEventListener('unhandledrejection',e => errors.push(String(e.reason)));
  try {
    await until(() => window.__vc?.ready,'app startup');
    const {rt,term,invoke,plugins} = window.__vc;
    ok(plugins.host.home.includes('/vc-gpu-'),'private test home required');
    const snap = name => invoke('e2e_snapshot',{path:plugins.host.home + '/' + name + '.png'});
    const key = (key,code,options = {}) => (document.activeElement || document.body).dispatchEvent(
      new KeyboardEvent('keydown',{key,code,bubbles:true,cancelable:true,...options}));
    const renderer = () => term.term._core._renderService._renderer.value;
    const onGpu = () => !!renderer()._gl;
    const domText = () => document.querySelector('#term .xterm-rows')?.textContent;
    const canvases = () => document.querySelectorAll('canvas').length;
    const set = gpu => term.appearance({...term.values,gpu_acceleration:gpu});
    const visible = data => { let n = 0; for (let i = 3; i < data.length; i += 4) n += data[i] > 200; return n; };
    // Only valid in the task that drew them: WebKit clears the buffer after showing it.
    const pixels = () => {
      const gl = renderer()._gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, data = new Uint8Array(w * h * 4);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
      return data;
    };
    const gpuPixels = () => visible(pixels());
    const draw = () => { renderer().renderRows(0,term.term.rows - 1); return pixels(); };
    const equal = (a,b) => a.length === b.length && a.every((value,i) => value === b[i]);
    // Only a focused cursor blinks, and this window never gets the focus.
    document.hasFocus = () => true;
    const blinking = new Set(), {setInterval:start,clearInterval:end} = window;
    window.setInterval = (run,ms,...args) => { const id = start(run,ms,...args); if (ms === 600) blinking.add(id); return id; };
    window.clearInterval = id => { blinking.delete(id); end(id); };
    // tmux may redraw the screen in between, so make sure the sample is what is shown.
    const print = async (sample,plain = sample) => {
      do await new Promise(done => term.term.write('\x1b[?25l\x1b[H\x1b[2J' + sample + '\x1b[0m',done));
      while (term.text().trim() !== plain);
    };
    let typed = 0;
    const type = async label => {
      const text = '输入-' + ++typed + '-👩‍💻';
      term.term.input(text + '\r');
      // The tty echoes the line and `cat` repeats it.
      await until(() => term.text().split(text).length === 3,'typing ' + label);
      if (!onGpu()) await until(() => domText()?.includes(text),'painted ' + label);
    };
    const open = async (press,code,target,text) => {
      key(press,code);
      await until(() => term.target === target && term.client !== null && term.text().includes(text),'open ' + target);
    };
    const back = async () => {
      key(';','Semicolon',{metaKey:true});
      await until(() => rt.mode === 'normal' && !term.term,'canvas');
    };
    const agent = () => open('i','KeyI','vc-agent','READY');
    await frames(1);
    const before = canvases();

    if (phase === 2) {
      await agent();
      ok(!onGpu() && domText().includes('READY'),'the saved choice applies to the first terminal');
      await type('with the setting off');
      await log('PASS saved off after a restart');
      return await log('DONE 2');
    }

    await agent();
    ok(onGpu() && domText() === undefined,'an agent session uses the GPU by default');
    await type('on the GPU');
    const session = {term:term.term,client:term.client}, layers = canvases();
    const same = () => term.term === session.term && term.client === session.client;
    const once = draw();
    ok(visible(once) > 500,'visible text on the GPU');
    ok(equal(draw(),once),'drawing twice in one frame changes nothing');

    // New characters on every screen fill the glyph cache, which then starts over.
    let code = 0x4e00, filled = false;
    for (let screen = 0; screen < 14 && !filled; screen++) {
      const [first] = renderer()._charAtlas.pages;
      let text = '';
      for (let row = 1; row <= term.term.rows; row++) text += '\x1b[' + row + ';1H' + Array.from({length:term.term.cols >> 1},() => String.fromCharCode(code++)).join('');
      await new Promise(done => term.term.write(text,done));
      const shown = draw();
      filled = renderer()._charAtlas.pages[0] !== first;
      renderer()._clearModel(true);
      for (const texture of renderer()._glyphRenderer.value._atlasTextures) texture.version = -1;
      ok(equal(shown,draw()),'the right characters on screen ' + screen + (filled ? ', which filled the glyph cache' : ''));
    }
    ok(filled && !renderer()._charAtlas._requestClearModel,'the glyph cache filled up once and settled');
    await log('PASS the right characters after ' + (code - 0x4e00) + ' different ones, display scale ' + devicePixelRatio + ', ' + [term.term.cols,term.term.rows]);

    const cols = term.term.cols;
    for (const width of [640,647,654,661]) {
      term.host.style.width = width + 'px'; term.fit();
      const {canvas} = renderer()._gl;
      ok(term.term.cols < cols && gpuPixels() > 500,'resizing leaves no empty frame');
      ok(canvas.width === parseFloat(canvas.style.width) * devicePixelRatio && canvas.height === parseFloat(canvas.style.height) * devicePixelRatio,
        'sharp text at ' + term.term.cols + ' columns: ' + [canvas.width,canvas.style.width]);
    }
    term.host.style.width = ''; term.fit();
    ok(term.term.cols === cols,'the full width again');
    const scale = devicePixelRatio, own = Object.getOwnPropertyDescriptor(window,'devicePixelRatio');
    const room = () => term.host.clientWidth - renderer().dimensions.css.canvas.width;
    for (const value of [scale === 1 ? 2 : 1,scale]) {
      Object.defineProperty(window,'devicePixelRatio',{value,configurable:true});
      term.term._core._renderService.handleDevicePixelRatioChange();
      ok(room() >= 0 && room() < 40,'fitted to a display with scale ' + value + ': ' + room());
      const {cell} = renderer().dimensions.device, width = term.term._core._charSizeService.width * value;
      ok(cell.width === Math.round(width),'letters as wide as the font on a display with scale ' + value + ': ' + [cell.width,width]);
    }
    Object.defineProperty(window,'devicePixelRatio',own);
    ok(term.term.cols === cols,'back on the first display');
    await log('PASS GPU rendering by default, no empty or blurred frame after resizing');

    // Another font size starts another glyph cache. Its letters come from the page's fonts too.
    const sample = 'abc quick => 省略…破折—“引号” → ✓ • ● 订单';
    await print(sample);
    term.appearance({...term.values,font_size:17});
    const resized = draw();
    await back(); await agent(); await print(sample);
    ok(equal(resized,draw()),'the same fonts after changing the size as in a new terminal');
    term.appearance({...term.values,font_size:13});
    await back(); await agent();
    Object.assign(session,{term:term.term,client:term.client});
    await log('PASS the page fonts after changing the font size');

    const signs = 'a => 中 != b ' + '-'.repeat(9) + ' ';
    await print('\x1b[4m' + signs + '\x1b[31m<=\x1b[32m>|',signs + '<=>|');
    const joined = JSON.stringify(renderer()._characterJoinerService.getJoinedCharacters(term.term.buffer.active.viewportY));
    ok(joined === '[[2,4],[8,10],[23,25],[25,27]]','signs of coding fonts are drawn as one, per color: ' + joined);
    const {_gl:gl} = renderer();
    set('off');
    ok(!onGpu() && same(),'off switches the open session');
    await type('after switching off');
    await frames(3);
    ok(canvases() === before && gl.isContextLost(),'GPU memory released');
    set('on'); set('off'); await wait(120);
    ok(!onGpu() && canvases() === before,'the last of several quick changes wins');
    set('off'); set('on'); await until(onGpu,'on again');
    ok(same() && canvases() === layers,'one GPU view in the same session');
    await type('after switching back');
    await log('PASS live switching, released GPU memory and rapid changes');

    renderer()._gl.getExtension('WEBGL_lose_context').loseContext();
    await until(() => !onGpu(),'fallback after a lost context');
    ok(same() && domText().includes('输入-3'),'session and text survive a lost context');
    await type('after a lost context');
    await snap('lost-context');
    await back(); await frames(3);
    ok(canvases() === before,'nothing left behind on the canvas');
    await agent(); ok(onGpu(),'a reopened session tries the GPU again');
    await new Promise(done => term.term.write('\x1b[?12h',done)); // tmux turned blinking off
    await until(() => blinking.size,'a blinking cursor');
    await back(); await wait(1300);
    ok(!blinking.size,'the cursor timer stops with the session');
    const {getContext} = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function(type,...args) { return type === 'webgl2' ? null : getContext.call(this,type,...args); };
    await agent();
    ok(!onGpu(),'standard rendering without WebGL 2');
    await type('without WebGL 2');
    HTMLCanvasElement.prototype.getContext = getContext;
    await back();
    await log('PASS lost and unavailable GPU fall back without interrupting the session');

    const layer = () => document.querySelector('#term .xterm-image-layer');
    const shown = () => {
      const canvas = layer();
      return !!canvas?.width && visible(canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data) > 5000;
    };
    await open('-','Minus','vc-agent-yazi','picture.png');
    // tmux's first full redraw can cover a picture that Yazi starts on.
    await wait(300); term.send('j');
    await until(shown,'Yazi picture on the GPU');
    ok(onGpu(),'Yazi uses the GPU');
    const {left,top,width,height} = layer().getBoundingClientRect();
    const stack = document.elementsFromPoint(left + width / 2,top + height / 2);
    ok(stack.indexOf(layer()) >= 0 && stack.indexOf(layer()) < stack.indexOf(renderer()._gl.canvas),'picture above the GPU view');
    await wait(200); await snap('yazi-gpu');
    set('off'); ok(!onGpu(),'Yazi without the GPU');
    await until(shown,'picture after switching off');
    await wait(200); await snap('yazi-standard');
    set('on'); await until(() => onGpu() && shown(),'picture after switching back');
    await back(); await frames(3);
    ok(canvases() === before,'nothing left behind by Yazi');
    await log('PASS Yazi picture stays visible with either renderer');
    ok(!errors.length,errors.join(' / '));
    await log('DONE 1');
  } catch (error) {
    await log('FAIL ' + error + ' ' + JSON.stringify([error.stack,errors,window.__vc?.rt.msg,window.__vc?.term.text().slice(-400)]));
  }
}

try {
  tmux('new-session','-d','-x','110','-y','28','-s','vc-agent','-c',project,'--','/bin/sh','-c',"printf 'READY 订单 \\033[32m完成\\033[0m\\n'; exec cat");
  for (const phase of [1,2]) {
    if (phase === 2) write('config','gpu_acceleration off\n');
    write('test.js','(' + drive + ')(' + phase + ')');
    const child = spawn(binary,[],{env,cwd:home,stdio:'ignore'});
    try {
      for (let i = 0; i < 600 && child.exitCode === null && !/^(FAIL|DONE )/m.test(read('e2e.log').split('DONE ' + (phase - 1)).at(-1)); i++) await delay(100);
    } finally { if (child.exitCode === null) child.kill(); }
    if (!read('e2e.log').includes('DONE ' + phase)) throw Error(read('e2e.log') || 'no result');
    await delay(300);
  }
  console.log(read('e2e.log').trim());
} finally {
  try { tmux('kill-server'); } catch {}
}
