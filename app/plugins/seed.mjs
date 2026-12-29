#!/usr/bin/env node
import { tr } from './driver-sdk/i18n.js';
// Copy explicitly supplied, verified releases into a new distribution. No
// sibling repositories, hidden downloads or private keys are required.
import { existsSync, mkdirSync, writeFileSync, lstatSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { read } from './author.mjs';
import { LIMIT } from './driver-sdk/protocol.js';
import { verifyDriver, driverEntry } from '../src/plugins/official/catalog.js';
import { resolvePlugins } from '../src/plugins/registry.js';

function seed(dir, paths) {
  const seen = new Set();
  if (existsSync(dir) && !lstatSync(dir).isDirectory()) throw Error(tr('Destination must be a regular directory', '目标必须是普通目录'));
  const releases = paths.map(path => {
    const content = read(path,LIMIT);
    const pack = verifyDriver(content);
    const file = join(dir,pack.id + '.vimber');
    if (seen.has(pack.id) || existsSync(file)) throw Error(tr('Refusing duplicate or overwrite · ', '拒绝重复或覆盖 ') + pack.id);
    seen.add(pack.id);
    return {file,content,pack};
  });
  const catalog = resolvePlugins(releases.map(({pack}) => driverEntry(pack)));
  if (catalog.issues.length) throw Error(catalog.issues.map(i => i.message).join(' · '));
  mkdirSync(dir, { recursive:true });
  for (const {file,content,pack} of releases) {
    writeFileSync(file,content,{flag:'wx'});
    console.log(pack.id,'v' + pack.version,'→',file);
  }
}

const [target,...paths] = process.argv.slice(2);
if (target === '--help' || !target || !paths.length) {
  console.log(tr('node plugins/seed.mjs <Plugins-folder> <plugin.vimber> [...]', 'node plugins/seed.mjs <Plugins 目录> <插件.vimber> [...]'));
  if (target !== '--help') process.exitCode = 1;
} else {
  try { seed(resolve(target),paths); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
