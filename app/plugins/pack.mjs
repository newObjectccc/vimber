#!/usr/bin/env node
// The installed application is never involved in packaging.
import { resolve, join } from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';
import { read, builtinFiles, inspect } from './author.mjs';
import { BUNDLE_BYTES } from '../src/plugins/packages/manifest.js';
import { resolvePlugins } from '../src/plugins/registry.js';

function check(file, bundle) {
  const candidate = inspect(file, JSON.stringify(bundle));
  const catalog = resolvePlugins([...builtinFiles(),candidate]);
  if (catalog.issues.length) throw Error(catalog.issues[0].message);
}

function init(id) {
  const manifest = {
    api:2,id,version:'1.0.0',description:'一个独立面板。修改 main.js 即可自定义界面。',
    view:{ slot:'sidebar.top',kind:'panel',title:id.slice(0,36),icon:'plugin' },
    command:id,keys:{},permissions:[],events:[],
  };
  const code = `let count = 0;

function render({ event }) {
  if (event.type === 'action' && event.id === 'add') count++;
  return [
    { type:'heading', text:'我的第一个插件' },
    { type:'metric', label:'本次点击', value:count, tone:'accent' },
    { type:'button', label:'加一', action:'add', key:'a', primary:true },
  ];
}
`;
  check('plugin.json',{manifest,code});
  const dir = resolve(id);
  mkdirSync(dir);
  writeFileSync(join(dir,'plugin.json'), JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  writeFileSync(join(dir,'main.js'),code,{flag:'wx'});
  console.log('✓',dir,'· 编辑后运行 node plugins/pack.mjs',id);
}

function pack(directory, target) {
  const manifest = JSON.parse(read(join(directory,'plugin.json'),BUNDLE_BYTES));
  const code = read(join(directory,'main.js'),BUNDLE_BYTES);
  const bundle = { manifest, code };
  check('plugin.json',bundle);
  const out = resolve(target || manifest.id + '.vimber');
  if (!out.endsWith('.vimber')) throw Error('输出文件请使用 .vimber 扩展名');
  const source = JSON.stringify(bundle);
  writeFileSync(out, source, { flag:'wx', mode:0o600 });
  console.log('✓',out,'·',Buffer.byteLength(source),'bytes · 在 Vimber 中通过 :plugins 安装');
}

try {
  const [directory,target,...extra] = process.argv.slice(2);
  if (!directory || directory === '--help') {
    console.log('node plugins/pack.mjs --init my-panel\nnode plugins/pack.mjs <插件目录> [输出.vimber]');
  } else if (extra.length || directory === '--init' && !target) {
    throw Error('参数无效，请使用 --help');
  } else if (directory === '--init') init(target);
  else pack(directory,target);
} catch (e) {
  console.error('✗',e.code === 'EEXIST' ? '目标已存在，请使用新的目录或文件名' : e.message);
  process.exitCode = 1;
}
