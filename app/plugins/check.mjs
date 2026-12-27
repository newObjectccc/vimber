#!/usr/bin/env node
// Offline authoring check. No application launch, file writes, imports from
// plugin files, service credentials or connection to the user's inbox.
import { lstatSync, readFileSync } from 'node:fs';
import { resolvePlugins } from '../src/plugins/registry.js';

function read(path, bytes) {
  const info = lstatSync(path);
  if (!info.isFile() || info.size > bytes) throw new Error('需要大小限制内的普通文件');
  return new TextDecoder('utf-8', {fatal:true}).decode(readFileSync(path));
}

function requireValue(condition, name) {
  if (!condition) throw new Error('请检查 ' + name);
}

function keys(obj, allowed, name) {
  requireValue(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).every(k => allowed.includes(k)), name);
}

function feed(path) {
  const raw = JSON.parse(read(path,4*1024*1024));
  keys(raw,['api','account','items'],'任务文件字段');
  const id = (s, max) => typeof s === 'string' && s.trim() && Buffer.byteLength(s) <= max;
  requireValue(raw.api === 1 && id(raw.account,200),'api / account');
  requireValue(Array.isArray(raw.items) && raw.items.length <= 2000,'items');
  const seen = new Set();
  raw.items.forEach((item,index) => {
    const where = `items[${index}]`;
    keys(item,['id','title','body','project','priority','url','updated','due'],where+' 的字段');
    requireValue(id(item.id,2048) && !seen.has(item.id),where+' 的唯一 ID');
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
  console.log('✓',path,raw.items.length,'项');
}

const paths = process.argv.slice(2);
if (!paths.length || paths.includes('--help')) {
  console.log('node plugins/check.mjs [插件.json …] [--feed 任务文件.json] …');
  console.log('自动载入内置 work-station.json 和 codediff.json，只读取指定文件。');
} else {
  const shipped = ['work-station.json','codediff.json'];
  const files = shipped.map(file => ({ file, builtin:true, content:read(new URL(file,import.meta.url),65536) }));
  const fail = (file,msg) => { console.error('✗',file,msg); process.exitCode=1; };
  while (paths.length) {
    const isFeed = paths[0] === '--feed';
    if (isFeed) paths.shift();
    const path = paths.shift();
    try {
      requireValue(path,'文件路径');
      if (isFeed) feed(path);
      else files.push({file:path,content:read(path,65536)});
    } catch (e) { fail(path || '--feed',e instanceof SyntaxError ? 'JSON 格式错误' : e.message); }
  }
  if (files.length > shipped.length + 64) fail('plugins','最多同时加载 64 个本地文件');
  const result = resolvePlugins(files);
  for (const p of result.plugins) {
    console.log(p.enabled ? '✓' : '·', p.id+'@'+p.version, ':'+p.command, p.keys.open || '', p.parent ? '← '+p.parent : '');
  }
  for (const issue of result.issues) fail(issue.file,issue.message);
}
