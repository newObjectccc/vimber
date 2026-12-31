import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { notices } from './notices.mjs';
import { desktopFiles, linuxArch } from './desktop-files.mjs';

// Build on the target architecture. A host build used with --target can
// accidentally mix WebKit or OpenSSL versions from two distributions.
const root = fileURLToPath(new URL('../',import.meta.url));
const app = join(root,'app');
const text = path => readFileSync(path,'utf8');
const {version} = JSON.parse(text(join(app,'package.json')));
assert.match(version,/^\d+\.\d+\.\d+$/);
assert.equal(JSON.parse(text(join(app,'src-tauri/tauri.conf.json'))).version,version);
const arch = Object.keys(linuxArch).find(a => linuxArch[a].node === process.arch);
assert.ok(process.platform === 'linux' && arch, 'Run on x86_64 or ARM64 Linux');
if (process.argv.length !== 3) throw Error('node scripts/linux-release.mjs <new-output-folder>');
const out = resolve(process.argv[2]);
assert.ok(!existsSync(out),'Choose a new output folder');
const names = desktopFiles(version,arch);
const get = (cmd,args) => execFileSync(cmd,args,{encoding:'utf8'}).trim();
const run = (cmd,args,opts) => execFileSync(cmd,args,{stdio:'inherit',...opts});
const sha = filename => createHash('sha256').update(readFileSync(filename)).digest('hex');
const {rpm,triple} = linuxArch[arch];
assert.equal(get('rustc',['-vV']).match(/^host: (.+)$/m)[1],triple);
const target = resolve(process.env.CARGO_TARGET_DIR || join(app,'src-tauri/target'));
const release = join(target,'release');
const tmp = mkdtempSync(join(dirname(out),'.vimber-'));
const bundle = join(tmp,'release');
const tar = join(tmp,'Vimber');
const windows = join(tmp,'windows');

try {
  mkdirSync(bundle);
  mkdirSync(windows);
  const docs = join(tar,'Licenses');
  mkdirSync(docs,{recursive:true});
  for (const name of ['LICENSE','NOTICE','THIRD_PARTY_NOTICES.md'])
    copyFileSync(join(root,name),join(docs,name));
  for (const name of ['theme-licenses.txt','plugin-runtime-licenses.txt'])
    copyFileSync(join(app,'public',name),join(docs,name));
  writeFileSync(join(docs,'dependencies.txt'),notices(triple));
  const files = Object.fromEntries(readdirSync(docs).map(name=>['/usr/share/doc/vimber/'+name,join(docs,name)]));
  const config = {bundle:{linux:{deb:{files},rpm:{files}}}};
  const env = {...process.env,CARGO_TARGET_DIR:target,CARGO_PROFILE_RELEASE_STRIP:'symbols',
    CARGO_ENCODED_RUSTFLAGS:['--remap-path-prefix='+homedir()+'=/builder',
      '--remap-path-prefix='+resolve(root)+'=/vimber'].join('\x1f')};
  run('npm',['run','tauri','--','build','--bundles','deb,rpm','--config',JSON.stringify(config),'--','--locked'],{cwd:app,env});
  const copy = (file,name) => copyFileSync(join(release,'bundle',file),join(bundle,name));
  copy('deb/Vimber_'+version+'_'+arch+'.deb',names.deb);
  copy('rpm/Vimber-'+version+'-1.'+rpm+'.rpm',names.rpm);
  const deb = join(bundle,names.deb);
  const packageRpm = join(bundle,names.rpm);
  for (const [field,value] of Object.entries({Package:'vimber',Version:version,Architecture:arch}))
    assert.equal(get('dpkg-deb',['-f',deb,field]),value);
  assert.equal(get('rpm',['-qp','--queryformat','%{NAME} %{VERSION} %{ARCH}',packageRpm]),'vimber '+version+' '+rpm);
  // Tauri treats "tmux >= 3.2" as a literal RPM package name.
  assert.ok(get('rpm',['-qp','--queryformat','[%{REQUIRENAME}\n]',packageRpm]).split('\n').includes('tmux'));
  const debRoot = join(tmp,'deb');
  run('dpkg-deb',['-x',deb,debRoot]);
  const list = get('rpm',['-qpl',packageRpm]).split('\n');
  assert.ok(list.includes('/usr/bin/vimber'));
  for (const [path,file] of Object.entries(files)) {
    assert.equal(sha(join(debRoot,path)),sha(file));
    assert.ok(list.includes(path),'Missing RPM notice '+path);
  }
  for (const bin of [join(release,'vimber'),join(debRoot,'usr/bin/vimber')]) {
    const bytes = readFileSync(bin);
    assert.equal(bytes.readUInt16LE(18),arch==='amd64'?62:183,'ELF architecture mismatch');
    assert.ok(!bytes.includes('VIM_CANVAS_E2E'),'Refusing to package an e2e binary');
    assert.ok(!bytes.includes(homedir()+'/'),'Binary contains a local home path');
    assert.doesNotMatch(get('ldd',[bin]),/not found/);
  }
  copyFileSync(join(release,'vimber'),join(tar,'vimber'));
  run('tar',['-czf',join(bundle,names.tar),'-C',tmp,'Vimber']);

  // WSL uses exactly the tested Debian package. Bind the installer to its
  // digest and keep all Linux paths out of the Windows command interpreter.
  copyFileSync(deb,join(windows,names.deb));
  const template = name => text(join(root,'scripts/windows',name)).replaceAll('\r\n','\n');
  writeFileSync(join(windows,'Install-Vimber.cmd'),template('Install-Vimber.cmd').replaceAll('\n','\r\n'));
  writeFileSync(join(windows,'Install-Vimber.sh'),template('Install-Vimber.sh')
    .replace('@PACKAGE@',names.deb).replace('@SHA256@',sha(deb)).replace('@ARCH@',arch));
  run('bash',['-n',join(windows,'Install-Vimber.sh')]);
  run('zip',['-qX',join(bundle,names.windows),...readdirSync(windows).sort()],{cwd:windows});
  run('unzip',['-tq',join(bundle,names.windows)]);
  const sums = Object.values(names).sort().map(file=>sha(join(bundle,file))+'  '+file+'\n').join('');
  writeFileSync(join(bundle,'SHA256SUMS.txt'),sums);
  run('sha256sum',['-c','SHA256SUMS.txt'],{cwd:bundle});
  renameSync(bundle,out);
  console.log('Verified Linux and WSL 2 packages in',out);
} finally {
  rmSync(tmp,{recursive:true,force:true});
}
