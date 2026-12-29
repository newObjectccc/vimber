#!/usr/bin/env node
import { tr } from './driver-sdk/i18n.js';
// Ship the actual pure validators used by Vimber. Keep this export small,
// readable, free of native code, and usable with just Node.js.
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { builtinFiles } from './author.mjs';

const files = [
  'plugins/PANELS.md', 'plugins/PANELS.zh-CN.md', 'plugins/panel.schema.json', 'plugins/manifest.schema.json',
  'plugins/SOURCES.md', 'plugins/SOURCES.zh-CN.md', 'plugins/source-sdk/protocol.js', 'plugins/source-sdk/pack.mjs',
  'plugins/source-sdk/i18n.js', 'plugins/source-sdk/init.mjs', 'plugins/source-sdk/verify.mjs', 'plugins/source-sdk/source.d.ts',
  'plugins/official-keys.json', 'plugins/driver-sdk/i18n.js', 'plugins/driver-sdk/protocol.js', 'plugins/driver-sdk/verify.mjs',
  'plugins/pack.mjs', 'plugins/check.mjs', 'plugins/author.mjs',
  'plugins/examples/session-timeline/plugin.json', 'plugins/examples/session-timeline/main.js',
  ...builtinFiles().map(({file}) => 'plugins/' + file),
  'src/i18n.js', 'src/language.js', 'src/zh-CN.js',
  'src/plugins/contract.js', 'src/plugins/packages/manifest.js', 'src/plugins/registry.js',
  'src/plugins/contributions.js', 'plugins/driver-sdk/session.js',
];

function createKit(out) {
  const root = new URL('../',import.meta.url);
  mkdirSync(out);
  for (const file of ['LICENSE','NOTICE']) copyFileSync(new URL('../'+file,root),join(out,file));
  for (const path of files) {
    const target = join(out,path);
    mkdirSync(dirname(target),{recursive:true});
    copyFileSync(new URL(path,root),target);
  }
  writeFileSync(join(out,'package.json'),JSON.stringify({private:true,license:'Apache-2.0',type:'module'},null,2)+'\n');
  writeFileSync(join(out,'README.md'), [
    '# Vimber Plugin Kit · API v2', '', '[简体中文](README.zh-CN.md)', '',
    'Open a terminal here with Node.js 22 and follow the [panel guide](plugins/PANELS.md). No dependencies are needed.', '',
    '```sh',
    'node plugins/pack.mjs --init my-counter',
    'node plugins/pack.mjs my-counter',
    'node plugins/check.mjs my-counter.vimber',
    '```', '',
    'Vimber opens in English. Choose **Settings → Language** for Simplified Chinese. For Chinese terminal messages, run `export VIMBER_LANGUAGE=zh-CN`.', '',
    'In Vimber run `:plugins`, choose **Install plugin…**, select `my-counter.vimber` and run `:my-counter`.', '',
    'See the [Work Station source guide](plugins/SOURCES.md) for tickets or mail.', '',
    '```sh',
    'node plugins/source-sdk/init.mjs my-company',
    'cd vimber-source-my-company',
    'npm test && npm run build',
    'node ../plugins/check.mjs dist/*.vimber',
    '```', '',
    'Distributed under [Apache-2.0](LICENSE). Retain the license and [NOTICE](NOTICE) when reusing the SDK.', '',
  ].join('\n'));
  writeFileSync(join(out,'README.zh-CN.md'), [
    '# Vimber 插件开发包 · API v2', '', '[English](README.md)', '',
    '用 Node.js 22 在这里打开终端，按[开发指南](plugins/PANELS.zh-CN.md)开始。无需安装依赖。', '',
    '```sh',
    'node plugins/pack.mjs --init my-counter',
    'node plugins/pack.mjs my-counter',
    'node plugins/check.mjs my-counter.vimber',
    '```', '',
    'Vimber 默认使用英文。在 **Settings → Language** 选择「简体中文」。终端工具可运行 `export VIMBER_LANGUAGE=zh-CN` 切换中文。', '',
    '在 Vimber 输入 `:plugins`，点「安装插件…」选择 `my-counter.vimber`，再输入 `:my-counter`。', '',
    '要接入自己的工单或邮件，请看 [Work Station 来源指南](plugins/SOURCES.zh-CN.md)。', '',
    '```sh',
    'node plugins/source-sdk/init.mjs my-company',
    'cd vimber-source-my-company',
    'npm test && npm run build',
    'node ../plugins/check.mjs dist/*.vimber',
    '```', '',
    '开发包按 [Apache-2.0](LICENSE) 分发。复用 SDK 时请一并保留许可和 [NOTICE](NOTICE)。', '',
  ].join('\n'));
  console.log('✓',out,tr('· Share the whole directory with the author. Follow README.md.', '· 将整个目录交给作者，按 README.md 操作'));
}

const [target, ...extra] = process.argv.slice(2);
if (!target || target === '--help' || extra.length) {
  console.log(tr('node plugins/kit.mjs <new-folder>', 'node plugins/kit.mjs <新目录>'));
  if (target !== '--help') process.exitCode = 1;
} else {
  try { createKit(resolve(target)); }
  catch (e) {
    console.error('✗', e.code === 'EEXIST' ? tr('Destination exists. Choose a new directory.', '目标已存在，请使用新目录') : e.message);
    process.exitCode = 1;
  }
}
