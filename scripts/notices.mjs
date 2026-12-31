// Run from a checkout after npm ci in app/ and cargo fetch for the target.
// The release must carry the package notices, not just SPDX identifiers.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../',import.meta.url));
const read = file => readFileSync(file,'utf8').trim();
const fallback = file => read(join(root,'scripts/licenses',file));

function licenses(dir) {
  return readdirSync(dir,{withFileTypes:true}).filter(f => f.isFile() &&
    /^(licen[cs]e|notice|copying|copyright|unlicense)($|[-_.])/i.test(f.name))
    .map(f => f.name).sort().map(name => read(join(dir,name))).filter(Boolean);
}

function rustNotices(pkg) {
  const docs = licenses(dirname(pkg.manifest_path));
  if (docs.length) return docs;
  // Both crates omit their workspace license. The two .cargo_vcs_info.json
  // files point to OpenByteDev/dlopen2@cc80e4a0a90d499b677fdf7743699b4b3a43a989.
  if (pkg.repository === 'https://github.com/OpenByteDev/dlopen2' && pkg.license === 'MIT' &&
      ['dlopen2 0.8.2','dlopen2_derive 0.4.3'].includes(pkg.name+' '+pkg.version))
    return [fallback('dlopen2-MIT.txt')];
  if (pkg.name === 'alloc-stdlib' && pkg.version === '0.3.0') return [fallback('alloc-stdlib.txt')];
  if (pkg.name === 'selectors' && pkg.license === 'MPL-2.0') return [fallback('MPL-2.0.txt')];
  if (pkg.repository === 'https://github.com/madsmtm/objc2' && pkg.license.split(' OR ').includes('MIT'))
    return [fallback('objc2.md'),fallback('objc2-MIT.txt')];
  throw Error('Review missing license for ' + pkg.name + ' ' + pkg.version);
}

export function notices(target) {
  const entries = [], documents = new Map();
  const add = (name,spdx,url,docs) => {
    if (!spdx || !docs.length) throw Error('Missing license for ' + name);
    const ids = docs.map(text => {
      if (!documents.has(text)) documents.set(text,documents.size + 1);
      return '[' + documents.get(text) + ']';
    });
    entries.push(name + '  |  ' + spdx + '  |  ' + ids.join(' ') + '\n' + url);
  };
  const app = join(root,'app');
  const lock = JSON.parse(read(join(app,'package-lock.json')));
  for (const [path,pkg] of Object.entries(lock.packages)) {
    if (!path || pkg.dev) continue;
    const name = path.split('node_modules/').pop();
    const dir = join(app,path);
    if (JSON.parse(read(join(dir,'package.json'))).version !== pkg.version)
      throw Error('Run npm ci to restore ' + name);
    add('npm ' + name + '@' + pkg.version,pkg.license,
      'https://www.npmjs.com/package/' + name + '/v/' + pkg.version,licenses(dir));
  }

  const cwd = join(app,'src-tauri');
  const cargo = (...args) => execFileSync('cargo',[...args,'--locked','--features','tauri/custom-protocol'],
    {cwd,encoding:'utf8',maxBuffer:64*1024*1024});
  const triple = target || execFileSync('rustc',['-vV'],{encoding:'utf8'}).match(/^host: (.+)$/m)[1];
  const { packages } = JSON.parse(cargo('metadata','--format-version','1','--filter-platform',triple));
  const resolved = new Map(packages.map(p => [p.name+' v'+p.version,p]));
  const tree = cargo('tree','--target',triple,'-e','normal','--prefix','none','--format','{p}');
  const deps = new Set(tree.trim().split('\n').map(line => line.split(' (')[0]));
  for (const key of [...deps].sort()) {
    const pkg = resolved.get(key);
    if (pkg?.source === null && dirname(pkg.manifest_path) === cwd) continue;
    if (!pkg?.source?.startsWith('registry+')) throw Error('Review crate source ' + key);
    add('Rust ' + key,pkg.license,'https://crates.io/api/v1/crates/' + pkg.name + '/' +
      pkg.version + '/download',rustNotices(pkg));
  }
  const header = 'Vimber desktop dependencies • ' + triple + '\n' +
    'Includes the production npm dependency tree and normal Rust dependencies, including macros.\n' +
    'The unmodified crate sources, including MPL-2.0 components, are available at the URLs below.\n' +
    'See also theme-licenses.txt, plugin-runtime-licenses.txt and any included driver notices.';
  return [header,...entries.sort(),...[...documents].map(([text,n]) => '===== ['+n+'] =====\n'+text)]
    .join('\n\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) throw Error('node scripts/notices.mjs <new-file>');
  writeFileSync(process.argv[2],notices(),{flag:'wx'});
}
