import { tr } from './i18n.js';
import { build as bundle } from 'esbuild';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FORMAT, LIMIT, validatePayload } from './protocol.js';

export async function build(dir = process.cwd()) {
  const read = name => JSON.parse(readFileSync(join(dir, name), 'utf8'));
  const manifest = read('plugin.json');
  const { version } = read('package.json');
  const result = await bundle({
    absWorkingDir: resolve(dir), entryPoints: ['src/driver.js'], outfile: 'driver.js',
    platform: 'browser', target: 'safari16', format: 'esm', bundle: true, minify: true,
    charset: 'utf8', legalComments: 'inline', write: false, metafile: true,
  });
  if (Object.values(result.metafile.outputs).some(f => f.imports.length) ||
      Object.keys(result.metafile.inputs).some(file => relative(dir, resolve(dir, file)).startsWith('..')))
    throw Error(tr('Bundle the plugin independently. Files outside the repository are not allowed.', '插件必须独立打包，不能引用仓库外的文件'));
  const output = ext => result.outputFiles.find(f => f.path.endsWith('/driver.' + ext))?.text;
  const noticesFile = join(dir, 'THIRD_PARTY_NOTICES.md');
  const notices = existsSync(noticesFile) ? readFileSync(noticesFile,'utf8') : undefined;
  const payload = JSON.stringify(validatePayload({
    ...manifest, version, code: output('js'), css: output('css') || '', notices,
  }));
  if (Buffer.byteLength(JSON.stringify({ format: FORMAT, payload, signature: 'x'.repeat(88) })) + 1 > LIMIT)
    throw Error(tr('Signed package exceeds 512 KiB', '签名包超过 512 KiB'));
  const base = join(dir, 'dist', manifest.id + '-' + version);
  mkdirSync(join(dir, 'dist'), { recursive: true });
  writeFileSync(base + '.json', payload);
  return { base, payload };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log((await build()).base + '.json');
}
