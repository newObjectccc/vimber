// Build from source. Never modify /Applications or a running user's installation.
import { tr } from '../app/plugins/driver-sdk/i18n.js';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { notices } from './notices.mjs';
import { desktopFiles, linuxArch, wslInstallers } from './desktop-files.mjs';
import { pocketTestName, verifyPocketTest } from './pocket-test.mjs';
import { buildTmux, runtime, verifyTmux } from './macos-tmux.mjs';
import { verifyDriver } from '../app/src/plugins/official/catalog.js';

const root = fileURLToPath(new URL('../',import.meta.url));
const app = join(root,'app');
const read = path => readFileSync(path,'utf8');
const config = JSON.parse(read(join(app,'src-tauri/tauri.conf.json')));
const { version } = config;
const [mode,target,...extra] = process.argv.slice(2);
const check = ['verify','verify-local','verify-linux'].includes(mode);
const linuxOnly = mode === 'linux' || mode === 'verify-linux';
const local = mode === 'local' || mode === 'verify-local';
const env = process.env;
const pocketInput = !check && env.VIMBER_POCKET_TEST_APK;
const privatePreview = linuxOnly && env.VIMBER_PRIVATE_RELEASE === 'true';
if (pocketInput) assert.ok(privatePreview,'Pocket test APK requires a private Linux/WSL release');
const team = env.VIMBER_TEAM_ID;
const identity = env.VIMBER_DEVELOPER_ID;
const profile = env.VIMBER_NOTARY_PROFILE;

const argCounts = check ? [1] : linuxOnly ? [0] : [0,2];
if ((!check && !['local','public','linux'].includes(mode)) || !target || !argCounts.includes(extra.length))
  throw Error(tr('macos-release.mjs local|public <new-folder> [driver driver], linux <new-folder> or verify|verify-local|verify-linux <folder> <vX.Y.Z>', 'macos-release.mjs local|public <新目录> [驱动包 驱动包]、linux <新目录> 或 verify|verify-local|verify-linux <目录> <v版本号>'));
assert.equal(process.platform,'darwin',tr('Requires macOS', '仅支持 macOS'));
assert.equal(process.arch,'arm64',tr('This release script requires Apple silicon', '当前发行脚本只覆盖 Apple 芯片的 Mac'));
assert.equal(JSON.parse(read(join(app,'package.json'))).version,version,tr('Desktop versions differ', '桌面版本不一致'));
assert.match(version,/^\d+\.\d+\.\d+$/);
const cargoVersion = read(join(app,'src-tauri/Cargo.toml')).split('[dependencies]')[0]
  .match(/^version\s*=\s*"([^"]+)"/m)?.[1];
assert.equal(cargoVersion,version,tr('Rust and desktop versions differ', 'Rust 和桌面版本不一致'));
if (check) assert.equal(extra[0],'v'+version,tr('Tag and app versions differ', '标签与应用版本不一致'));
if (mode === 'linux') assert.ok(env.VIMBER_LINUX_DIR,'Set VIMBER_LINUX_DIR');
if (!local && !linuxOnly) {
  assert.match(team || '',/^[A-Z0-9]{10}$/,tr('Set VIMBER_TEAM_ID', '必须设置 VIMBER_TEAM_ID'));
  if (!check) {
    assert.ok(identity?.startsWith('Developer ID Application: ') && identity.endsWith('('+team+')'),
      tr('Configure a Developer ID Application identity for the team', '请配置与团队相符的 Developer ID Application 签名身份'));
    assert.ok(profile,tr('Set VIMBER_NOTARY_PROFILE to a Keychain profile', '请指定 VIMBER_NOTARY_PROFILE 钥匙串配置'));
  }
}
const out = resolve(target);
if (!check) assert.ok(!existsSync(out),tr('Output directory already exists', '输出目录已存在'));
const temp = mkdtempSync(join(dirname(out),'.vimber-'));
const base = join(temp,'release');
const fsArgs = {cwd:root,stdio:'inherit'};
const run = (file,args,opts={}) => execFileSync(file,args,{...fsArgs,...opts});
const get = (file,args) => run(file,args,{stdio:'pipe',encoding:'utf8'}).trim();
const zip = (dir,path) => run('ditto',['-c','-k','--norsrc','--noextattr','--keepParent',dir,path]);
const stamp = 'build.json';
const sums = 'SHA256SUMS.txt';
const kitName = 'Vimber-Plugin-Kit';
const kitZip = kitName+'-'+version+'.zip';
const appZip = (full,arch='arm64') => 'Vimber-'+version+(full ? '-full' : '')+'-'+arch+(local ? '-local' : '')+'.zip';
const licenses = ['LICENSE','NOTICE','THIRD_PARTY_NOTICES.md'];
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const ids = ['codediff','work-station'];
const drivers = paths => paths.map(path => verifyDriver(read(path))).sort((a,b) => a.id.localeCompare(b.id));

function checksum(dir,files) {
  return [...files].sort().map(file => digest(join(dir,file))+'  '+file+'\n').join('');
}
function metadata(full,packages,architecture) {
  return {version,architecture,channel:local ? 'local' : 'public',
    commit:local ? null : get('git',['rev-parse','HEAD']),
    ...(full ? {runtime} : {}),
    drivers:full ? packages.map(({id,version})=>({id,version})) : []};
}
function licenseFiles(packages) {
  const files = Object.fromEntries(licenses.map(name => [name,read(join(root,name))]));
  for (const file of ['theme-licenses.txt','plugin-runtime-licenses.txt'])
    files[file] = read(join(app,'public',file));
  for (const p of packages) {
    files[p.id+'-NOTICE'] = 'Vimber '+p.entry.view.title+'\nCopyright 2026 newObjectccc\n';
    if (p.notices) {
      files[p.id+'-NOTICE'] += '\nSee '+p.id+'-dependencies.txt for bundled third-party notices.\n';
      files[p.id+'-dependencies.txt'] = p.notices;
    }
  }
  return files;
}

function signCode(path) {
  if (local) return run('codesign',['--force','--sign','-','--timestamp=none',path]);
  run('codesign',['--force','--sign',identity,'--options','runtime','--timestamp',path]);
}
function verifyCode(path) {
  run('codesign',['--verify','--strict','--deep',path]);
  if (!local)
    run('codesign',['--verify','-R=anchor apple generic and certificate leaf[subject.OU] = "'+team+'" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists',path]);
}
function sign(path) {
  signCode(path);
  if (local) return;
  const submission = path + '.zip';
  zip(path,submission);
  run('xcrun',['notarytool','submit',submission,'--keychain-profile',profile,'--wait']);
  run('xcrun',['stapler','staple',path]);
}
function build() {
  if (!local) {
    assert.equal(get('git',['rev-parse','--show-toplevel']),resolve(root),tr('Use a release checkout of this repository', '请使用本仓库的发布检出'));
    assert.equal(get('git',['status','--porcelain']),'',tr('Public releases require a clean checkout', '正式构建需要干净的检出'));
  }
  const paths = extra.map(p => resolve(p));
  const packs = drivers(paths);
  if (packs.length) assert.deepEqual(packs.map(p => p.id),ids,tr('Supply both official drivers', '需要两个不同的官方驱动'));
  const targetDir = resolve(env.CARGO_TARGET_DIR || join(app,'src-tauri/target'));
  const buildEnv = {...env,CARGO_TARGET_DIR:targetDir,CARGO_PROFILE_RELEASE_STRIP:'symbols',
    CARGO_ENCODED_RUSTFLAGS:['--remap-path-prefix='+homedir()+'=/build',
      '--remap-path-prefix='+resolve(root)+'=/vimber'].join('\x1f')};
  // Tauri's automatic signing would run before our drivers and notices are sealed.
  for (const k of Object.keys(buildEnv)) if (k.startsWith('APPLE_')) delete buildEnv[k];
  mkdirSync(base);
  if (!linuxOnly) {
    bundle('arm64',packs);
    if (env.VIMBER_WITH_INTEL === '1') bundle('x86_64',[]);
  }
  if (env.VIMBER_LINUX_DIR) {
    const dir = resolve(env.VIMBER_LINUX_DIR);
    for (const arch of Object.keys(linuxArch)) {
      const source = join(dir,arch);
      if (!existsSync(source)) continue;
      const files = Object.values(desktopFiles(version,arch));
      assert.deepEqual(readdirSync(source).sort(),[...files,sums].sort());
      for (const file of [...files,sums]) {
        const stat = lstatSync(join(source,file));
        assert.ok(stat.isFile() && stat.size > 0 && stat.size <= 100*1024*1024);
      }
      assert.equal(read(join(source,sums)),checksum(source,files));
      for (const name of files) copyFileSync(join(source,name),join(base,name));
    }
    assert.ok(Object.keys(linuxArch).some(arch=>existsSync(join(dir,arch))), 'No Linux packages found');
  }
  if (pocketInput) {
    assert.ok(lstatSync(pocketInput).isFile(),'Supply a regular Pocket test APK');
    copyFileSync(pocketInput,join(base,pocketTestName));
  }
  const kit = join(temp,kitName);
  run(process.execPath,['plugins/kit.mjs',kit],{cwd:app});
  zip(kit,join(base,kitZip));
  for (const name of licenses) writeFileSync(join(base,name),readFileSync(join(root,name)));
  writeFileSync(join(base,sums),checksum(base,readdirSync(base)));

  function bundle(arch,packs) {
    const intel = arch === 'x86_64';
    const triple = (intel ? arch : 'aarch64')+'-apple-darwin';
    const args = intel ? ['--target',triple,'--config','{"bundle":{"macOS":{"minimumSystemVersion":"11.0"}}}'] : [];
    run('npm',['run','tauri','--','build','--bundles','app',...args,'--','--locked'],{cwd:app,env:buildEnv});
    const built = join(targetDir,intel ? triple : '','release/bundle/macos/Vimber.app');
    const binary = readFileSync(join(built,'Contents/MacOS/Vimber'));
    assert.ok(!binary.includes(Buffer.from('VIM_CANVAS_E2E')),tr('Cannot sign a test binary', '禁止签发测试二进制'));
    assert.ok(!binary.includes(Buffer.from(homedir()+'/')),tr('The build contains local user paths', '构建中包含本机用户路径'));
    const deps = notices(triple);
    for (const full of packs.length ? [false,true] : [false]) {
      const folder = join(temp,arch+(full ? '-full' : '-bare'));
      mkdirSync(folder);
      const copy = join(folder,'Vimber.app');
      run('ditto',['--norsrc','--noextattr',built,copy]);
      const resources = join(copy,'Contents/Resources');
      assert.ok(!existsSync(join(resources,'Plugins')),tr('Build already contains bundled plugins', '构建目录已有预装插件'));
      if (full) run(process.execPath,['plugins/seed.mjs',join(resources,'Plugins'),...paths],{cwd:app});
      const dir = join(resources,'Licenses');
      mkdirSync(dir);
      if (full) buildTmux(join(copy,'Contents'),signCode);
      for (const [name,value] of Object.entries(licenseFiles(full ? packs : [])))
        writeFileSync(join(dir,name),value);
      writeFileSync(join(dir,'dependencies.txt'),deps);
      writeFileSync(join(resources,stamp),JSON.stringify(metadata(full,full ? packs : [],arch),null,2)+'\n');
      sign(copy);
      zip(copy,join(base,appZip(full,arch)));
    }
  }
}

// The verification path consumes downloaded archives. Allow only ordinary files
// inside the expected top-level directory, with a bounded total extracted size.
function unpack(path,top) {
  const dir = mkdtempSync(join(temp,'unpack-'));
  run('python3',['-c',`
import sys,zipfile,stat,pathlib
with zipfile.ZipFile(sys.argv[1]) as z:
    entries=z.infolist()
    if len(entries)>2000 or sum(f.file_size for f in entries)>200*1024*1024:
        raise ValueError("unexpected archive size")
    seen=set()
    for f in entries:
        parts=f.filename.rstrip("/").split("/")
        mode=stat.S_IFMT(f.external_attr>>16)
        key=f.filename.casefold()
        if (key in seen or parts[0]!=sys.argv[2] or any(x in (".","..","") for x in parts)
            or mode not in (0,stat.S_IFDIR,stat.S_IFREG)):
            raise ValueError("unexpected archive entry")
        seen.add(key)
`,path,top]);
  run('ditto',['-x','-k','--norsrc','--noextattr',path,dir]);
  return join(dir,top);
}
function verifyLinux(dir,arch) {
  const { deb, rpm, tar, windows } = desktopFiles(version,arch);
  const path = join(dir,deb);
  const installers = wslInstallers(arch,deb,digest(path));
  // Never run the downloaded installer. Compare the three ZIP entries in
  // memory to the standalone DEB and the scripts generated from this tag.
  run('python3',['-c',`
import json, pathlib, stat, sys, zipfile
deb, rpm, tar, windows = map(pathlib.Path, sys.argv[1:5])
for path, magic in [(deb, b'!<arch>\\n'), (rpm, bytes.fromhex('edabeedb')), (tar, bytes.fromhex('1f8b'))]:
    with path.open('rb') as f:
        if f.read(len(magic)) != magic:
            raise ValueError("Invalid package format: " + path.name)
expected = {name: text.encode() for name, text in json.loads(sys.argv[5]).items()}
expected[deb.name] = deb.read_bytes()
with zipfile.ZipFile(windows) as z:
    if sorted(z.namelist()) != sorted(expected):
        raise ValueError("Unexpected WSL ZIP inventory")
    for item in z.infolist():
        content = expected[item.filename]
        if (stat.S_IFMT(item.external_attr >> 16) not in (0,stat.S_IFREG)
            or item.file_size != len(content) or z.read(item) != content):
            raise ValueError("WSL package or installer mismatch: " + item.filename)
`,path,join(dir,rpm),join(dir,tar),join(dir,windows),JSON.stringify(installers)]);
  console.log('✓',deb,rpm,tar,windows);
}
function verify(dir) {
  const files = [kitZip,...licenses];
  const hasPocket = privatePreview && existsSync(join(dir,pocketTestName));
  if (hasPocket) files.push(pocketTestName);
  // A Linux-only release has a closed inventory. Never admit a Mac ZIP
  // without the normal Developer ID, notarization and metadata checks.
  if (!linuxOnly) {
    files.push(appZip(false));
    if (existsSync(join(dir,appZip(true)))) files.push(appZip(true));
    if (existsSync(join(dir,appZip(false,'x86_64')))) files.push(appZip(false,'x86_64'));
  }
  const arches = Object.keys(linuxArch).filter(arch =>
    Object.values(desktopFiles(version,arch)).some(name => existsSync(join(dir,name))));
  if (linuxOnly) assert.ok(arches.length,'No Linux packages found');
  for (const arch of arches) files.push(...Object.values(desktopFiles(version,arch)));
  assert.deepEqual(readdirSync(dir).sort(),[...files,sums].sort(),tr('Missing or extra release files', '发行文件不完整或存在额外文件'));
  for (const f of [...files,sums]) {
    const info = lstatSync(join(dir,f));
    assert.ok(info.isFile() && info.size > 0 && info.size <= 100*1024*1024,tr('Invalid file type or size · ', '文件类型或大小不符 ')+f);
  }
  assert.equal(read(join(dir,sums)),checksum(dir,files),tr('Downloaded checksums do not match', '下载校验值不匹配'));
  for (const f of licenses) assert.equal(read(join(dir,f)),read(join(root,f)));
  if (hasPocket) verifyPocketTest(join(dir,pocketTestName));
  for (const arch of arches) verifyLinux(dir,arch);
  const kit = unpack(join(dir,kitZip),kitName);
  const expectedKit = join(temp,'expected');
  run(process.execPath,['plugins/kit.mjs',expectedKit],{cwd:app});
  run('diff',['-qr',expectedKit,kit]);
  for (const [arch,full] of [['arm64',false],['arm64',true],['x86_64',false]]) {
    if (!files.includes(appZip(full,arch))) continue;
    const copy = unpack(join(dir,appZip(full,arch)),'Vimber.app');
    const contents = join(copy,'Contents');
    const plist = join(contents,'Info.plist');
    const exe = join(contents,'MacOS/Vimber');
    const resources = join(contents,'Resources');
    const plugins = join(resources,'Plugins');
    assert.equal(get('plutil',['-extract','CFBundleShortVersionString','raw',plist]),version);
    assert.equal(get('plutil',['-extract','CFBundleIdentifier','raw',plist]),config.identifier);
    assert.equal(get('lipo',['-archs',exe]),arch);
    assert.ok(!readFileSync(exe).includes(Buffer.from('VIM_CANVAS_E2E')),tr('Cannot publish a test binary', '禁止发布测试二进制'));
    verifyCode(copy);
    verifyTmux(contents,full,verifyCode);
    if (!local) {
      run('xcrun',['stapler','validate',copy]);
      run('spctl',['--assess','--type','execute',copy]);
    }
    let packs = [];
    if (full) {
      assert.deepEqual(readdirSync(plugins).sort(),ids.map(id => id+'.vimber'));
      packs = ids.map(id => verifyDriver(read(join(plugins,id+'.vimber')),id));
    } else assert.ok(!existsSync(plugins));
    assert.deepEqual(JSON.parse(read(join(resources,stamp))),metadata(full,packs,arch));
    const licensesDir = join(resources,'Licenses');
    for (const [file,text] of Object.entries(licenseFiles(packs)))
      assert.ok(read(join(licensesDir,file)) === text,tr('License notices do not match · ', '声明不符 ')+file);
    const triple = (arch === 'arm64' ? 'aarch64' : 'x86_64')+'-apple-darwin';
    assert.ok(read(join(licensesDir,'dependencies.txt')).startsWith('Vimber desktop dependencies • '+triple+'\n'));
    console.log('✓',appZip(full,arch),packs.map(p => p.id+'@'+p.version).join(', '));
  }
}

try {
  if (!check) build();
  verify(check ? out : base);
  if (!check) renameSync(base,out);
  console.log('✓',linuxOnly ? tr('Verified Linux and WSL 2 packages', '已核对 Linux 和 WSL 2 安装包')
    : local ? tr('For local testing only', '仅供本机测试') : tr('Verified Developer ID and notarization', '已核对 Developer ID 和公证'),out);
} finally {
  rmSync(temp,{recursive:true,force:true});
}
