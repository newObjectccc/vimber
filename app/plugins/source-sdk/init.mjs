#!/usr/bin/env node
// Standalone scaffold. Never install dependencies or run a downloaded plugin.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { manifest, POINT, signed } from './protocol.js';

const [name,...rest]=process.argv.slice(2);
if (rest.length || !/^[a-z][a-z0-9-]{0,32}$/.test(name || '') || signed('source-'+name))
  throw Error('请提供一个小写短名称，如 node plugins/source-sdk/init.mjs my-company');
const id='source-'+name, dir=resolve('vimber-'+id);
const config=manifest({
  api:1,id,name,description:'从本机读取 '+id+'.json 中分给我的任务',version:'1.0.0',
  dependencies:{'work-station':'^1.4.0'},
  contributes:{[POINT]:{api:1,input:'snapshot',noun:'任务',capabilities:[]}},
});
const {version,...entry}=config;
mkdirSync(dir);
for(const part of ['src','sdk','test']) mkdirSync(join(dir,part));
// The SDK may be used from the standalone kit or from the application repo.
const licenseRoot = existsSync(new URL('../../LICENSE',import.meta.url)) ? '../../' : '../../../';
for(const file of ['LICENSE','NOTICE'])
  copyFileSync(new URL(licenseRoot+file,import.meta.url),join(dir,'sdk',file));
for(const file of ['pack.mjs','protocol.js','source.d.ts'])
  copyFileSync(new URL('./'+file,import.meta.url),join(dir,'sdk',file));
const write=(file,str)=>writeFileSync(join(dir,file),str+'\n',{flag:'wx'});
const json=(file,obj)=>write(file,JSON.stringify(obj,null,2));
json('plugin.json',entry);
json('package.json',{name:'vimber-'+id,version,type:'module',private:true,engines:{node:'>=22'},
  scripts:{build:'node sdk/pack.mjs',test:'node --test test/*.test.js'}});
json('sample.json',{account:'demo',tasks:[{id:'42',title:'检查发布说明',description:'核对 **版本号** 和回退步骤。'}]});
write('src/source.js',`// @ts-check
/** @param {import('../sdk/source').SourceContext<{account:string,tasks:Array<{id:string,title:string,description?:string}>}>} ctx */
function* sync({snapshot}) {
  if (!snapshot) throw '请将导出文件保存到 feeds/${id}.json，再连接。';
  if (!Array.isArray(snapshot.tasks)) throw '导出文件缺少 tasks';
  const items = snapshot.tasks.map(t => ({
    external:t.id, code:'#'+t.id, title:t.title, body:t.description || ''
  }));
  yield {account:snapshot.account,items};
}`);
write('test/adapter.test.js',String.raw`import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('mapping a local export',()=>{
  const snapshot=JSON.parse(readFileSync('sample.json','utf8'));
  const code=readFileSync('src/source.js','utf8');
  const packs=runInNewContext(code+'\nArray.from(sync({snapshot}))',{snapshot});
  assert.equal(packs[0].account,'demo');
  assert.equal(packs[0].items[0].external,'42');
});`);
write('.gitignore','dist/\nnode_modules/\n*.vimber\n*.pem\n*.key\n*.p8\n*.p12\n.env\n.env.*\n!.env.example\n'+id+'.json');
write('README.md',`# ${entry.name}

编辑 src/source.js 的 sync 和 plugin.json 中的名称、说明。字段见 sdk/source.d.ts。
运行 npm test 和 npm run build。在工作台按 s、a 安装 dist 下的来源包。
展开「管理」，按 f 打开数据目录。把 sample.json 复制为 ${id}.json，再按 Enter 连接。
每次同步提供完整任务列表。请勿把真实任务和凭据提交到仓库。\nSDK 自带 Apache-2.0 许可，分发时请保留 sdk/LICENSE 和 sdk/NOTICE。`);
console.log(dir);
