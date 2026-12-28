// Process fixtures for terminal-only CLI presets and the signed-out Factory
// path. These use the real tmux, inbox script, hook and dispatcher, no model.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const [name, ...args] = process.argv.slice(2);
const { HOME: home, VC_SESSION: session, VC_CARD_ID: card, VC_STATUS_DIR: status } = process.env;
if (args.includes('--help')) process.exit(0);
assert(session.startsWith(card + '-') && status.startsWith(home + '/'));
const manual = ['kimi','crush','zcode','dsh'].includes(name);
let initial = args.at(-1);
if (manual) {
  assert.deepEqual(args, name === 'dsh' ? ['tui'] : []);
  process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  initial = await new Promise(resolve => {
    let input = '';
    function type(chunk) {
      input += chunk;
      if (!input.includes('\r')) return;
      process.stdin.off('data', type);
      resolve(input.trim());
    }
    process.stdin.on('data', type);
  });
}
const role = /本次流程的(?:独立)?验收 Agent/.test(initial) ? 'check' : 'work';
const root = resolve(status, '../linear-runs');
const dir = join(root, initial.match(/linear-runs\/([a-f0-9-]{36})[\/']/)[1]);
const file = join(home, card + '.reports');
const helper = join(dir, role + '.sh');
const sh = (argv, input) => execFileSync('/bin/sh', [helper,...argv], {input,encoding:'utf8',timeout:40000});
function answer(text) {
  const [,n] = text.match(/第 (\d+)\/3 轮 ·/);
  const code = role === 'work' ? 'READY' : n === '1' ? 'REWORK' : 'PASS';
  if (role === 'work' && n !== '1') assert(text.includes('复现步骤 A') && text.includes('证据 B'));
  if (role === 'check') assert(text.includes('第 ' + n + ' 次交付记录'));
  const body = role === 'work' ? '第 ' + n + ' 次交付记录，测试记录 C。' :
    n === '1' ? '复现步骤 A，证据 B。' : '复验通过。';
  return {code, body};
}

if (name !== 'droid') {
  const flag = {opencode:'--prompt',mimo:'--prompt',copilot:'--interactive',gemini:'--prompt-interactive',
    qwen:'--prompt-interactive',devin:'--','cursor-agent':'--'}[name];
  if (!manual) assert.deepEqual(args,[flag,initial]);
  assert(initial.includes(' wait '));
  let text = '';
  let ticket = '';
  while (true) {
    if (!text) text = sh(['wait',ticket]);
    if (text.startsWith('END')) break;
    if (text.startsWith('WAIT')) { text = ''; continue; }
    if (manual && role === 'work' && existsSync(join(dir, 'check.sh'))) {
      // Keep work active until the user has set up the other terminal. The
      // pickup prompt should target the reviewer, without advancing the flow.
      const deadline = Date.now() + 35000;
      while (!existsSync(join(dir, 'check.online'))) {
        assert(Date.now() < deadline, 'reviewer was not connected during work');
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    }
    const {code, body} = answer(text);
    [,ticket] = text.match(/report ([a-f0-9]{16}) CODE/);
    sh(['report',ticket,code],body);
    appendFileSync(file, ticket + ' ' + code + '\n');
    text = '';
  }
  process.stdin.resume(); // keep the same interactive process after completion
} else {
  const settings = JSON.parse(readFileSync(args[args.indexOf('--settings') + 1]));
  const sid = randomUUID();
  const cwd = process.cwd();
  const path = join(home,'.factory/sessions/fixture',sid+'.jsonl');
  mkdirSync(dirname(path), {recursive:true});
  const row = v => appendFileSync(path, JSON.stringify(v)+'\n');
  row({type:'session_start',id:sid,cwd});
  const hook = (name,extra={}) => execFileSync('/bin/sh',['-c',settings.hooks[name][0].hooks[0].command],{
    input:JSON.stringify({session_id:sid,hook_event_name:name,cwd,...extra})});
  hook('SessionStart',{source:'startup'});
  const turn = prompt => {
    const next = prompt.match(/Vimber 请读资料目录内 ([a-f0-9]{16}\.md)/);
    const task = next ? readFileSync(join(dir,next[1]),'utf8') : prompt;
    const message = (role,content) => row({type:'message',message:{role,content}});
    hook('UserPromptSubmit',{prompt});
    message('user',prompt);
    let reply = '监听已就绪';
    if (role === 'work' || next) {
      const {code,body} = answer(task);
      const [,ticket] = task.match(/VIMBER ([a-f0-9]{16}) CODE/);
      reply = body + '\nVIMBER ' + ticket + ' ' + code;
      appendFileSync(file, ticket + ' ' + code + '\n');
    }
    message('assistant',reply);
    hook('Stop');
    process.stdout.write('\x1b[2J\x1b[H' + reply + '\x1b[999;1H> ');
  };
  process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  process.stdout.write('\x1b[?2004h');
  turn(initial);
  let buf = '';
  process.stdin.on('data',data => {
    if (data === '\r') { turn(buf); buf = ''; }
    else {
      buf += data.replaceAll(/\x1b\[20[01]~/g,'');
      process.stdout.write('\r\x1b[2K> ' + buf);
    }
  });
}
