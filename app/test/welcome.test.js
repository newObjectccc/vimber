import test from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../src/language.js';
import { welcome, setupPrompt } from '../src/welcome.js';

test('first run distinguishes a missing terminal, missing CLI, and a ready project', () => {
  const empty = { agents:[], tmux:false };
  const first = welcome(empty);
  assert.match(first,/data-start="folder"/);
  assert.match(first,/data-start="path"/);
  assert.match(first,/data-start="plugins"/);
  assert.match(first,/brew install tmux/);
  assert.match(first,/data-start="copy"/);
  const project = { project:'~/<private>', agents:[{id:'client',available:false}], tmux:true };
  const noCLI = welcome({...project, scanning:true});
  assert.match(noCLI,/data-start="scan" disabled/);
  assert.match(noCLI,/&lt;private&gt;/);
  assert.doesNotMatch(noCLI,/brew install|<private>|data-start="session"/);
  const ready = welcome({...project, agents:[{id:'client',available:true}]});
  assert.match(ready,/data-start="session"/);
  assert.doesNotMatch(ready,/data-start="copy"|data-start="folder"/);
});

test('setup instructions describe only missing dependencies and omit local information', () => {
  for (const lang of ['en','zh-CN']) {
    setLanguage(lang);
    const prompt = setupPrompt(true,false);
    assert.doesNotMatch(prompt,/tmux|\/Users|sudo|xattr/i);
    assert.match(prompt,/CLI/);
    assert.match(prompt,lang === 'en' ? /sign-in/ : /自己登录/);
    assert.match(setupPrompt(false,true),/tmux/);
    assert.doesNotMatch(setupPrompt(false,true),/CLI/);
  }
  setLanguage('en');
});
