// Optional macOS end-to-end test with the installed CLI. The only provider
// lives on loopback. It supplies deterministic Responses events, never a real
// model or paid credential. Start after building with --features e2e.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, realpathSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const binary = resolve(app, process.env.VC_TEST_BINARY || 'src-tauri/target/debug/vim-canvas');
const isolated = process.env.VC_TEST_ISOLATED === '1';
const changes = process.env.VC_TEST_CHANGES === '1';
const out = resolve(process.argv[2] || process.env.TMPDIR || '/tmp');
mkdirSync(out, { recursive:true });
const home = realpathSync(mkdtempSync(out + '/vc-codex-'));
const cwd = home + '/checkout';
const station = home + '/canvas';
const codexHome = home + '/.codex';
for (const d of [cwd,station,codexHome]) mkdirSync(d);
// This regression exercises the optional v1 automatic review workflow.
mkdirSync(station+'/plugins');
writeFileSync(station+'/plugins/brief.json',JSON.stringify({extends:'work-station@0.1',view:{kind:'dailyBrief'}}));
const which = cmd => execFileSync('/usr/bin/which',[cmd],{encoding:'utf8'}).trim();
const cli = which('codex'), tmux = which('tmux'), socket = 'station-'+home.split('/').at(-1);
const path = [home+'/bin',dirname(cli),dirname(tmux),'/usr/bin','/bin','/usr/sbin'].join(':');
const env = { PATH:path, LANG:'en_US.UTF-8', HOME:home, SHELL:'/bin/zsh', TMPDIR:process.env.TMPDIR || '/tmp',
  CODEX_HOME:codexHome, NO_PROXY:'127.0.0.1,localhost' };
const git = (...args) => execFileSync('/usr/bin/git',args,{cwd,env,encoding:'utf8'}).trim();
console.log(home);
console.log(execFileSync(cli,['--version'],{env,encoding:'utf8'}).trim());
git('init','-q','-b','fixture');
writeFileSync(cwd + '/result.txt', 'before\n');
git('add','result.txt');
git('-c','user.name=Local Fixture','-c','user.email=test@example.invalid','commit','-qm','init');
if (isolated) writeFileSync(cwd + '/result.txt', 'personal change\n');
writeFileSync(station + '/state.json',JSON.stringify({language:'zh-CN',alpha:3,workspaces:[{path:cwd,name:'checkout',color:'#78dce8'}],ws:cwd}));

const calls = [];
let briefs = 0;
let issue;
const server = createServer(async (req,res) => {
  try {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/responses');
    assert.equal(req.headers.authorization, undefined);
    let text = '';
    req.setEncoding('utf8');
    for await (const part of req) text += part;
    const request = JSON.parse(text);
    assert.equal(request.text.format.type, 'json_schema');
    const brief = !!request.text.format.schema.properties.suggestions;
    const review = !brief && request.text.format.schema.properties.status.enum.includes('pass');
    const messages = JSON.stringify(request.input);
    assert.ok(messages.includes('STATION-248'));
    const toolOutput = request.input.find(i => i.type === 'function_call_output');
    if (!brief) assert.ok(request.tools.some(i => i.name === 'exec_command'), 'fixture requires local exec_command');
    if (review) {
      assert.ok(messages.includes('+handled once') && messages.includes('verification-248'));
      assert.ok(!messages.includes('private developer statement'), 'review inherited earlier context');
    }
    const n = calls.length;
    assert.ok(n < 4, 'duplicate call');
    if (!brief) {
      calls.push([review ? 'review' : 'implement', toolOutput ? 'receipt' : 'tool']);
      console.log('local provider', ...calls[n]);
    }
    const cmd = review ? "cat result.txt" : "printf 'handled once\\n' > result.txt";
    let item;
    if (brief) {
      const tools = request.tools.map(t => t.name || t.type);
      console.log('local provider, brief tools:',tools.join(','));
      assert.ok(!tools.some(x => /exec_command|shell|web_search|mcp|image_gen|view_image|goals/.test(x)));
      assert.ok(messages.includes('优先核对回调') && !messages.includes(cwd) && !messages.includes('fixture-never-send') &&
        !messages.includes('跳过这份材料') && !messages.includes('私人备忘'));
      assert.ok(!toolOutput);
      briefs++;
      if (changes && briefs > 1) {
        assert.equal(briefs,2,'unexpected call');
        return; // exercise cancellation while awaiting an answer
      }
      if (briefs > 1) assert.ok(!isolated && briefs === 2, 'duplicate call');
      const suggestions = [{ topic:1, source:1, intent:'delegate', action:'先验证回调能否只执行一次',
        why:'重复回调需要在本轮核对，先检查本地文件。',quote:'改为 handled once',risk:true,order:'first',draft:'完成后检查 result.txt 只有一行。' }];
      if (briefs > 1) suggestions[0].quote = '原文根本没有这个要求';
      item = {type:'message',id:'msg_brief',role:'assistant',status:'completed',
        content:[{type:'output_text',text:JSON.stringify({suggestions}),annotations:[]}]};
    } else if (!toolOutput) {
      item = {type:'function_call',name:'exec_command',arguments:JSON.stringify({cmd,login:false}),call_id:'call_'+n,id:'fc_'+n,status:'completed'};
    } else {
      assert.ok(toolOutput.output.includes('code 0'), 'tool did not complete');
      if (review) assert.ok(toolOutput.output.includes('handled once'));
      const receipt = review
        ? {status:changes ? 'changes' : 'pass',summary:changes ? '缺少并发回调的回归用例' : '核对修改与验收条件一致',verification:'已检查 result.txt'}
        : {status:'delivered',summary:'private developer statement',verification:'verification-248'};
      item = {type:'message',id:'msg_'+n,role:'assistant',status:'completed',
        content:[{type:'output_text',text:JSON.stringify(receipt),annotations:[]}]};
    }
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache',Connection:'close'});
    const response = {id:'resp_'+n,object:'response',model:request.model,status:'completed',created_at:Math.floor(Date.now()/1000),
      output:[item],usage:{input_tokens:24,output_tokens:15,total_tokens:39}};
    const frame = (type,data) => res.write('event: '+type+'\ndata: '+JSON.stringify({ type,...data })+'\n\n');
    frame('response.created',{response:{...response,status:'in_progress',output:[]}});
    frame('response.output_item.added',{item:toolOutput || brief ? {...item,content:[],status:'in_progress'} : {...item,arguments:'',status:'in_progress'},output_index:0});
    if (toolOutput || brief) frame('response.output_text.delta',{item_id:item.id,content_index:0,output_index:0,delta:item.content[0].text});
    frame('response.output_item.done',{item,output_index:0});
    frame('response.completed',{response}); res.end();
  } catch (e) {
    issue = e;
    console.error(e.message);
    res.writeHead(400); res.end('{}');
  }
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const port = server.address().port;
writeFileSync(codexHome + '/config.toml',`model_provider = "station-fixture"
model = "gpt-5"
check_for_update_on_startup = false
cli_auth_credentials_store = "file"
[analytics]
enabled = false
[model_providers.station-fixture]
name = "Local Work Station fixture"
base_url = "http://127.0.0.1:${port}/v1"
wire_api = "responses"
requires_openai_auth = false
supports_websockets = false
request_max_retries = 0
stream_max_retries = 0
`);
// The app builds agent environments from a login shell. Supply our own
// isolated login environment, including a private CODEX_HOME and no secrets.
const shell = home + '/fixture-shell';
const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
// Let both non-interactive calls go to the real installed binary. Observe the
// interactive resume argv and cwd with a local stand-in, without a third turn.
mkdirSync(home+'/bin');
// The planner deliberately ignores user config. Supply the same loopback
// provider with explicit test-only arguments instead. Never use real auth.
const local = readFileSync(codexHome+'/config.toml','utf8').split('[model_providers.station-fixture]\n')[1]
  .trim().split('\n').map(line => '-c '+quote('model_providers.station-fixture.'+line)).join(' ');
writeFileSync(home+'/bin/codex', `#!/bin/sh
case " $* " in
  *" --ignore-user-config "*) exec ${quote(cli)} -c 'model_provider="station-fixture"' -c 'model="gpt-5"' ${local} "$@" 2>"$HOME/brief-error" ;;
esac
if test "$1" = exec; then exec ${quote(cli)} "$@"; fi
if test "$1" = -c; then
  case "$2" in hooks.UserPromptSubmit=*) shift 2;; *) exit 42;; esac
fi
test "$#" = 2 && test "$1" = resume || exit 42
printf '%s\\n%s\\n' "$2" "$PWD" > "$HOME/resume-request"
echo "RESUME_OK $2"
exec /bin/cat
`, {mode:0o700});
writeFileSync(shell, '#!/bin/sh\nexport PATH='+quote(path)+'\nexport CODEX_HOME="$HOME/.codex"\nexport NO_PROXY="127.0.0.1,localhost"\nexport SHELL=/bin/zsh\nexec /bin/sh -c "$2"\n', {mode:0o700});

const driver = async (isolated,changes) => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const until = async f => { for (let i=0;i<400;i++) { if (f()) return; await wait(100); } throw new Error('timeout'); };
  const log = line => window.__TAURI_INTERNALS__.invoke('e2e_log',{line:String(line)});
  const $ = s => document.querySelector(s);
  try {
    await until(() => window.__vc?.ready);
    const {plugins:h,invoke,state} = window.__vc;
    if (!h.host.home.includes('/vc-codex-') || h.real.runs.length) throw new Error('invalid fixture');
    h.open(h.registry.byKey('w'),true);
    await until(() => h.views);
    await h.rpc('manual',{title:'跳过这份材料',body:'私人备忘',project:'',url:''});
    await h.rpc('manual',{title:'STATION-248 · 修复重复回调',body:'把 result.txt 改为 handled once，并核对文件。',project:'PAY',url:'https://example.invalid/fixture-never-send'});
    await h.refresh();
    if (h.day.today.length || h.day.rest.length !== 2) throw new Error('invented a deadline');
    const arrange = async () => {
      await h.act('arrange');
      if (!$('dialog [name=goal]') || !$('dialog .db-scope')?.textContent.includes('STATION-248') ||
          $('dialog .db-scope').textContent.includes('fixture-never-send')) throw new Error('brief preview missing or too broad: ' + h.toast.textContent);
      $('dialog [name=goal]').value='优先核对回调';
      const excluded = [...document.querySelectorAll('dialog .db-scope')].find(el=>el.textContent.includes('跳过这份材料'));
      excluded.querySelector('input').click();
      if ($('dialog input[name=include]:checked') === null) throw new Error('lost selected source');
      $('dialog form').requestSubmit();
      await until(() => !$('dialog[open]'));
    };
    await h.act('arrange');
    if (!$('dialog [name=goal]')) throw new Error('open planner: ' + h.toast.textContent);
    $('dialog [name=goal]').value='优先核对回调';
    $('dialog details').open = true;
    await wait(300);
    await invoke('e2e_snapshot',{path:h.host.home+'/brief-consent.png'});
    $('dialog [data-op=dismiss]').click();
    if (h.organizing || h.insights.size) throw new Error('cancelled preview invoked planner');
    await arrange();
    await until(() => !h.organizing);
    if (h.briefError || !$('.db-first h2')?.textContent.includes('回调能否') || h.real.runs.length || state.cards.length) {
      throw new Error('brief failed ' + h.briefError + ' ' + h.toast.textContent);
    }
    await log('PASS real Codex single-turn advice, only selected excerpts, no automatic dispatch');
    await wait(300);
    await invoke('e2e_snapshot',{path:h.host.home+'/brief-result.png'});
    if (changes) {
      await arrange(); await wait(2300);
      if (!h.organizing) throw new Error('no in-flight request');
      await h.act('stop-brief');
      await until(() => !h.organizing);
      await wait(500);
      if (h.briefError || !$('.db-first h2')?.textContent.includes('回调能否')) throw new Error('cancel replaced valid plan');
      await log('PASS cancelled planner, previous suggestions retained');
    } else if (!isolated) {
      await arrange();
      await until(() => !h.organizing);
      if (!h.briefError?.includes('原文依据') || !$('.db-first h2')?.textContent.includes('回调能否') ||
          h.real.runs.length || state.cards.length) throw new Error('unsupported advice replaced plan');
      await wait(280);
      await invoke('e2e_snapshot',{path:h.host.home+'/brief-rejected.png'});
      await log('PASS fabricated quote discarded without replacing earlier plan');
    }
    await h.act('prepare',{id:h.day.today[0].id});
    if (h.form.notes || !h.form.suggestion.includes('只有一行') || h.form.auto) throw new Error('suggested handoff mismatch');
    await h.act('adopt');
    $('dialog form').requestSubmit();
    await until(() => !$('dialog[open]'));
    if (!h.form.notes.includes('只有一行')) throw new Error('adoption lost edited notes');
    if (isolated) {
      if (!$('[data-op=quick-auto]') || !$('details .vc-prompt')?.textContent.includes('只有一行')) {
        throw new Error('reviewed instructions missing from simple proposal');
      }
      await h.act('quick-auto');
      if (!h.dialog.open || h.real.runs.length || state.cards.length) throw new Error('quick auto started before consent');
      h.dialog.close();
      await h.act('quick-auto');
      await log('PASS quick isolated path, dismiss, consent still required');
    } else {
      if (!h.form.adjusting) await h.act('adjust');
      const toggle = $('[data-field=auto]');
      if (!toggle) throw new Error('Codex option not available');
      toggle.click();
      if (!$('[data-field=isolated]') || $('[data-field=isolated]').checked) throw new Error('unexpected isolation default');
      await h.act('adjust');
      if (!h.form.auto || !$('[data-op=dispatch]')) throw new Error('missing consent button');
      await h.act('dispatch');
    }
    await until(() => $('dialog[open]') || !h.toast.hidden);
    if (!$('dialog[open]')) throw new Error(h.toast.textContent);
    if (isolated && !$('.vc-summary').innerText.includes('vim-canvas/')) throw new Error('no branch in preview');
    if (isolated && !$('.vc-summary').innerText.includes('/worktrees/')) throw new Error('no directory in preview');
    if (!$('dialog [name=confirm]').required || $('dialog [name=confirm]').checked) throw new Error('missing affirmative consent');
    await wait(300);
    await invoke('e2e_snapshot',{path:h.host.home+'/codex-preview.png'});
    $('dialog [name=confirm]').click(); $('dialog form').requestSubmit();
    await until(() => h.run || $('.vc-dialog-error')?.innerText);
    if (!h.run) throw new Error($('.vc-dialog-error').innerText);
    await until(() => ['verdict','uncertain','paused','cancelled'].includes(h.run?.phase));
    const r = h.run;
    await log(JSON.stringify({phase:r.phase, steps:r.history.map(e => e.phase), files:r.evidence.files, message:r.message,
      separate:!!r.sid && !!r.reviewSid && r.sid !== r.reviewSid, cards:state.cards.length}));
    if (r.phase !== 'verdict' || r.reviewStatus !== (changes ? 'changes' : 'pass') || !r.sid || !r.reviewSid || r.sid === r.reviewSid || state.cards.length!==2) {
      throw new Error('missing independent review');
    }
    if (isolated !== !!r.worktree || state.cards.some(c => c.ws !== r.workspace || (c.cwd || null) !== r.worktree)) {
      throw new Error('wrong physical checkout on the canvas');
    }
    if (isolated && (!$('[data-op=reveal]') || !r.worktree.startsWith(h.host.home+'/worktrees/'))) throw new Error('worktree navigation missing');
    await wait(300);
    await invoke('e2e_snapshot',{path:h.host.home+'/codex-verdict.png'});
    await h.act('canvas'); await wait(450);
    await invoke('e2e_snapshot',{path:h.host.home+'/codex-canvas.png'});
    const key = key => document.body.dispatchEvent(new KeyboardEvent('keydown', {key,bubbles:true,cancelable:true}));
    const {rt,reader,term} = window.__vc;
    key('Enter');
    await until(() => rt.mode === 'read' && !reader.loading);
    if (reader.source !== 'log' || !reader.text.includes('STATION-248') || term.target || reader.card.id !== r.card) {
      throw new Error('original Codex transcript unavailable in reader: '+reader.source+' '+reader.note);
    }
    await invoke('e2e_snapshot',{path:h.host.home+'/codex-read.png'});
    key('q');
    await log('PASS Enter reads saved Codex transcript with no new session');
    if (changes) {
      if (!$('.edge-tag.alert')?.innerText.includes('需修改')) throw new Error('review looked successful');
      $('.edge-tag.alert').click();
      await until(() => h.panel === 'flow');
      await h.act('accept');
      if (!$('dialog[open] [name=summary]')?.required) throw new Error('missing review override reason');
      $('dialog[open] [data-op=dismiss]').click();
      await h.act('sendBack');
      $('dialog form').requestSubmit();
      await until(() => h.run?.phase === 'draft' || $('.vc-dialog-error')?.innerText);
      const next = h.run;
      if (next?.origin !== r.id || next.card !== r.card || next.sid !== r.sid || next.worktree !== r.worktree ||
          next.auto || next.reviewCard || state.cards.length!==2 || !next.feedback.includes('并发回调')) {
        throw new Error('send back failed '+$('.vc-dialog-error')?.innerText);
      }
      await wait(300);
      await invoke('e2e_snapshot',{path:h.host.home+'/returned-draft.png'});
      await log('PASS review concerns and guarded override, one unsent draft on the original card');
      await h.act('open-session');
      await until(() => window.__vc.snaps.get(next.card)?.screen.includes('RESUME_OK '+r.sid));
      await log('PASS exact resume arguments reached private tmux with original Codex ID');
    }
    await log('PASS codex');
  } catch (err) {
    await log('FAIL '+err+' '+document.body.innerText.slice(-500));
  }
};
const script = home + '/codex.js';
writeFileSync(script,'('+driver.toString()+')('+isolated+','+changes+')');
const child = spawn(binary,[],{cwd,env:{...env, SHELL:shell, VIM_CANVAS_E2E:script, VIM_CANVAS_HOME:station, VIM_CANVAS_SOCKET:socket},stdio:'ignore'});
let result = '';
try {
  for (let i=0;i<300;i++) {
    if (existsSync(station+'/e2e.log')) result = readFileSync(station+'/e2e.log','utf8');
    if (/^(FAIL|PASS codex)/m.test(result) || child.exitCode !== null) break;
    await delay(200);
  }
  console.log(result.trim());
  if (issue) throw issue;
  assert.match(result,/^PASS codex/m);
  assert.equal(briefs,changes || !isolated ? 2 : 1);
  assert.deepEqual(calls,[['implement','tool'],['implement','receipt'],['review','tool'],['review','receipt']]);
  assert.equal(git('diff','--name-only'), 'result.txt');
  const trees = git('worktree','list','--porcelain').split('\n').filter(l => l.startsWith('worktree ')).map(l => l.slice(9));
  assert.equal(trees.length,isolated ? 2 : 1);
  if (isolated) {
    assert.ok(trees[1].startsWith(station+'/worktrees/'));
    assert.equal(readFileSync(cwd+'/result.txt','utf8'), 'personal change\n');
    console.log('PASS original personal change preserved, separate local branch and checkout');
  }
  assert.equal(readFileSync(trees.at(-1)+'/result.txt','utf8'), 'handled once\n');
  if (changes) {
    const [id,dir] = readFileSync(home+'/resume-request','utf8').trim().split('\n');
    assert.match(id,/^[a-f0-9-]{36}$/);
    assert.equal(dir,trees.at(-1));
  }
  console.log('PASS local-only provider, four requests, two real CLI sessions, one patch');
} finally {
  child.kill();
  try { execFileSync(tmux, ['-L',socket,'kill-server'],{env,stdio:'ignore'}); } catch {}
  server.close();
}
