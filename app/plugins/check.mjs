#!/usr/bin/env node
import { tr } from './driver-sdk/i18n.js';
// Offline authoring check. No application launch, file writes, imports from
// plugin files, service credentials or connection to the user's inbox.
import { signed } from './source-sdk/protocol.js';
import { read, builtinFiles, inspect } from './author.mjs';
import { resolvePlugins } from '../src/plugins/registry.js';

function requireValue(condition, name) {
  if (!condition) throw new Error(tr('Check ', '请检查 ') + name);
}

function keys(obj, allowed, name) {
  requireValue(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).every(k => allowed.includes(k)), name);
}

function feed(path) {
  const raw = JSON.parse(read(path,4*1024*1024));
  keys(raw,['api','account','items'],tr('task file fields', '任务文件字段'));
  const id = (s, max) => typeof s === 'string' && s.trim() && Buffer.byteLength(s) <= max;
  requireValue(raw.api === 1 && id(raw.account,200),'api / account');
  requireValue(Array.isArray(raw.items) && raw.items.length <= 2000,'items');
  const seen = new Set();
  raw.items.forEach((item,index) => {
    const where = `items[${index}]`;
    keys(item,['id','title','body','project','priority','url','updated','due'],where+tr(' fields', ' 的字段'));
    requireValue(id(item.id,2048) && !seen.has(item.id),where+tr(' unique ID', ' 的唯一 ID'));
    seen.add(item.id);
    requireValue(typeof item.title === 'string' && item.title.trim(),where+'.title');
    for (const [key,max] of Object.entries({title:300,body:16000,project:100,updated:160})) {
      if (key in item) requireValue(typeof item[key] === 'string' && [...item[key]].length <= max, where+'.'+key);
    }
    if ('priority' in item) requireValue(Number.isInteger(item.priority) && item.priority >= 0 && item.priority <= 4,where+'.priority');
    if ('due' in item && item.due !== '') {
      const date = typeof item.due === 'string' && item.due.slice(0,10);
      requireValue(date && /^[1-9]\d{3}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/.test(item.due) &&
        Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date),where+'.due');
    }
    if ('url' in item && item.url !== '') {
      const url = typeof item.url === 'string' && URL.canParse(item.url) && new URL(item.url);
      requireValue(url && url.protocol === 'https:' && url.host && !url.username && !url.password && Buffer.byteLength(item.url)<=4096,where+'.url');
    }
  });
  console.log('✓',path,raw.items.length,tr('items', '项'));
}

const paths = process.argv.slice(2);
if (!paths.length || paths.includes('--help')) {
  console.log(tr('node plugins/check.mjs [plugin.json …] [plugin.vimber …] [--feed tasks.json] …', 'node plugins/check.mjs [插件.json …] [插件.vimber …] [--feed 任务文件.json] …'));
  console.log(tr('Simulates two official entries by default. Signed packages replace matching templates. Checks files without running them.', '默认模拟两份官方入口。传入签名包时替换相应模板，只校验文件，不运行代码。'));
} else {
  const files = builtinFiles(), shipped = files.length, drivers = new Set();
  const fail = (file,msg) => { console.error('✗',file,msg); process.exitCode=1; };
  while (paths.length) {
    const isFeed = paths[0] === '--feed';
    if (isFeed) paths.shift();
    const path = paths.shift();
    try {
      requireValue(path,tr('file path', '文件路径'));
      if (isFeed) feed(path);
      else if (path.endsWith('.vimber')) {
        const entry = inspect(path);
        if (entry.source) {
          const {id,version} = entry.source;
          requireValue(!drivers.has(id),tr('duplicate source ', '重复来源 ')+id);
          drivers.add(id);
          console.log('✓',id,'v'+version,tr('Work Station source', 'Work Station 来源'),signed(id)?tr('signature verified', '签名已验证'):tr('sandboxed', '隔离运行'));
        } else if (entry.builtin) {
          const {id} = JSON.parse(entry.content);
          requireValue(!drivers.has(id),tr('duplicate official plugin ', '重复的官方插件 ') + id);
          drivers.add(id);
          files[files.findIndex(f => f.file === id+'.json')] = entry;
          console.log('✓',id,'v'+entry.release,tr('signature verified', '签名已验证'));
        } else files.push(entry);
      }
      else files.push({file:path,content:read(path,65536)});
    } catch (e) { fail(path || '--feed',e instanceof SyntaxError ? tr('Invalid JSON', 'JSON 格式错误') : e.message); }
  }
  if (files.filter(f => !f.package).length > shipped + 64) fail('plugins',tr('Up to 64 local files can be loaded at once', '最多同时加载 64 个本地文件'));
  if (files.filter(f => f.package).length > 32) fail('plugins',tr('Up to 32 standalone plugins can be installed', '最多同时安装 32 个独立插件'));
  const result = resolvePlugins(files);
  for (const p of result.plugins) {
    console.log(p.enabled ? '✓' : '·', p.id+'@'+p.version, ':'+p.command, p.keys.open || '', p.parent ? '← '+p.parent : '');
  }
  for (const issue of result.issues) fail(issue.file,issue.message);
}
