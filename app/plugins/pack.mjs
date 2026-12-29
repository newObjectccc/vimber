#!/usr/bin/env node
import { tr } from './driver-sdk/i18n.js';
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
    api:2,id,version:'1.0.0',description:'A standalone panel. Edit main.js to customize it.',
    view:{ slot:'sidebar.top',kind:'panel',title:id.slice(0,36),icon:'plugin' },
    locales:{'zh-CN':{title:id.slice(0,36),description:'独立面板。编辑 main.js 即可自定义。'}},
    command:id,keys:{},permissions:[],events:[],
  };
  const code = `let count = 0;

function render({ event, language }) {
  const zh = language === 'zh-CN';
  if (event.type === 'action' && event.id === 'add') count++;
  return [
    { type:'heading', text:zh ? '我的第一个插件' : 'My first plugin' },
    { type:'metric', label:zh ? '本次点击' : 'Clicks this run', value:count, tone:'accent' },
    { type:'button', label:zh ? '加一' : 'Add one', action:'add', key:'a', primary:true },
  ];
}
`;
  check('plugin.json',{manifest,code});
  const dir = resolve(id);
  mkdirSync(dir);
  writeFileSync(join(dir,'plugin.json'), JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  writeFileSync(join(dir,'main.js'),code,{flag:'wx'});
  console.log('✓',dir,tr('· After editing, run node plugins/pack.mjs', '· 编辑后运行 node plugins/pack.mjs'),id);
}

function pack(directory, target) {
  const manifest = JSON.parse(read(join(directory,'plugin.json'),BUNDLE_BYTES));
  const code = read(join(directory,'main.js'),BUNDLE_BYTES);
  const bundle = { manifest, code };
  check('plugin.json',bundle);
  const out = resolve(target || manifest.id + '.vimber');
  if (!out.endsWith('.vimber')) throw Error(tr('Use the .vimber extension for the output file', '输出文件请使用 .vimber 扩展名'));
  const source = JSON.stringify(bundle);
  writeFileSync(out, source, { flag:'wx', mode:0o600 });
  console.log('✓',out,'·',Buffer.byteLength(source),tr('bytes · Install with :plugins in Vimber', 'bytes · 在 Vimber 中通过 :plugins 安装'));
}

try {
  const [directory,target,...extra] = process.argv.slice(2);
  if (!directory || directory === '--help') {
    console.log('node plugins/pack.mjs --init my-panel\nnode plugins/pack.mjs <plugin-folder> [output.vimber]');
  } else if (extra.length || directory === '--init' && !target) {
    throw Error(tr('Invalid arguments. See --help.', '参数无效，请使用 --help'));
  } else if (directory === '--init') init(target);
  else pack(directory,target);
} catch (e) {
  console.error('✗',e.code === 'EEXIST' ? tr('Destination exists. Choose a new folder or filename.', '目标已存在，请使用新的目录或文件名') : e.message);
  process.exitCode = 1;
}
