import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Public certificate of the existing Pocket test install. Never distribute its signing key.
const signer = 'f7f79dd2e1f224848b49df5d20e5c852791147cc79fa326dbf9e798dac284f13';
const json = file => JSON.parse(readFileSync(new URL('../app/pocket/'+file,import.meta.url),'utf8'));
const {version} = json('package.json');
assert.match(version,/^\d+\.\d+\.\d+$/);
export const pocketTestName = 'Vimber-Pocket-'+version+'-arm64-test.apk';

export function verifyPocketTest(path) {
  const config = json('src-tauri/tauri.conf.json');
  assert.equal(config.version,version,'Pocket versions differ');
  const home = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  assert.ok(home,'Set ANDROID_HOME for the Pocket test APK');
  const tools = join(home,'build-tools');
  const latest = readdirSync(tools).filter(v => /^\d+\.\d+\.\d+$/.test(v))
    .sort((a,b) => a.localeCompare(b,'en',{numeric:true})).at(-1);
  assert.ok(latest,'Install Android SDK Build Tools');
  const run = (tool,...args) => execFileSync(join(tools,latest,tool),[...args,path],{encoding:'utf8'});
  const certs = run('apksigner','verify','--verbose','--print-certs');
  assert.match(certs,/^Number of signers: 1$/m);
  assert.match(certs,/^Verified using v2 scheme .*: true$/m);
  assert.match(certs,/^Verified using v3 scheme .*: true$/m);
  const fingerprints = [...certs.matchAll(/certificate SHA-256 digest: ([0-9a-f]{64})$/gm)];
  assert.deepEqual(fingerprints.map(m => m[1]),[signer],'Unexpected Pocket test signer');
  run('zipalign','-c','-P','16','4');
  const manifest = run('aapt','dump','badging').split('\n');
  const [major,minor,patch] = version.split('.').map(Number);
  const code = config.bundle.android.versionCode ?? major*1_000_000+minor*1_000+patch;
  const expected = "package: name='"+config.identifier+"' versionCode='"+code+"' versionName='"+version+"'";
  assert.ok(manifest[0].startsWith(expected),'Wrong Pocket package or version');
  assert.ok(manifest.includes("sdkVersion:'"+config.bundle.android.minSdkVersion+"'"),'Wrong Android minimum');
  assert.ok(manifest.includes("native-code: 'arm64-v8a'"),'Expected ARM64 Pocket APK');
  assert.ok(!manifest.includes('application-debuggable'),'Refusing a debuggable Pocket APK');
  const lib = execFileSync('unzip',['-p',path,'lib/arm64-v8a/libcanvas_pocket_lib.so'],{maxBuffer:64*1024*1024});
  for (const marker of ['/Users/','/home/','/private/tmp/','VIM_CANVAS_E2E','10.0.2.2'])
    assert.ok(!lib.includes(marker),'Pocket contains a local path or test marker: '+marker);
  console.log('✓',pocketTestName,'private test build, versionCode',code);
}
