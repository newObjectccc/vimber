import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pocket = fileURLToPath(new URL('../pocket/', import.meta.url));

test('Vimber display names match the launchers and keep the existing app identities', () => {
  for (const [dir, name, id] of [
    [join(pocket, '..'), 'Vimber', 'dev.peterpeng.vimcanvas'],
    [pocket, 'Vimber Pocket', 'dev.peterpeng.vimcanvas.pocket'],
  ]) {
    const config = JSON.parse(readFileSync(join(dir, 'src-tauri/tauri.conf.json'), 'utf8'));
    assert.equal(config.productName, name);
    assert.equal(config.identifier, id);
    assert.equal(config.app.windows[0].title, name);
    assert.ok(readFileSync(join(dir, 'index.html'), 'utf8').includes(`<title>${name}</title>`));
    if (dir !== pocket) assert.equal(config.mainBinaryName, name);
  }
});

// Exercise the same scripts as native initialization without requiring an SDK
// or changing the developer's generated Xcode / Android Studio projects.
function template(t, platform) {
  const dir = mkdtempSync(join(tmpdir(), 'canvas pocket '));
  t.after(() => rmSync(dir, { recursive: true }));
  const generated = join(dir, 'src-tauri/gen', platform === 'ios' ? 'apple' : 'android/app');
  const run = join(dir, 'scripts', platform + '.mjs');
  cpSync(join(pocket, 'scripts'), join(dir, 'scripts'), { recursive: true });
  cpSync(join(pocket, 'native'), join(dir, 'native'), { recursive: true });
  mkdirSync(join(dir, 'src-tauri'), { recursive: true });
  cpSync(join(pocket, 'src-tauri/tauri.conf.json'), join(dir, 'src-tauri/tauri.conf.json'));
  const write = (file, text) => {
    mkdirSync(dirname(join(generated, file)), { recursive: true });
    writeFileSync(join(generated, file), text);
  };
  const read = file => readFileSync(join(generated, file), 'utf8');
  function twice(files) {
    execFileSync(process.execPath, [run]);
    const first = files.map(read);
    execFileSync(process.execPath, [run]);
    assert.deepEqual(files.map(read), first, 'local native initialization must be repeatable');
    return first;
  }
  return { write, twice };
}

test('Android initialization keeps the offline camera, vault, safe insets and ML Kit constructors in release', t => {
  const { write, twice } = template(t, 'android');
  const files = ['build.gradle.kts', 'src/main/AndroidManifest.xml', 'proguard-rules.pro', 'src/main/res/values/strings.xml'];
  const pkg = 'src/main/java/dev/peterpeng/vimcanvas/pocket/';
  write(files[0], 'dependencies {\n}\n');
  write(files[1], `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application>
        <activity android:configChanges="orientation|screenSize|uiMode" android:launchMode="singleTask"/>
    </application>
</manifest>`);
  write(files[2], '');
  write(files[3], '<resources><string name="app_name">"Vim Canvas"</string><string name="main_activity_title">"Vim Canvas"</string><string name="extra">Keep</string></resources>');
  write(pkg + 'MainActivity.kt', 'class MainActivity');
  const [build, manifest, rules, strings, activity, vault, viewer] = twice([...files, pkg + 'MainActivity.kt', pkg + 'PocketVaultPlugin.kt', pkg + 'WebPage.kt']);
  assert.equal(strings.match(/"Vimber Pocket"/g)?.length, 2);
  assert.match(strings, /<string name="extra">Keep<\/string>/);
  assert.match(build, /com\.google\.mlkit:barcode-scanning:/);
  assert.match(rules, /ComponentRegistrar \{ public <init>\(\); \}/);
  assert.match(rules, /PocketVaultPlugin/);
  assert.match(manifest, /android:allowBackup="false"/);
  assert.match(manifest, /camera.any" android:required="false"/);
  assert.match(manifest, /android:windowSoftInputMode="adjustResize"/);
  assert.match(manifest, /orientation\|screenSize\|uiMode\|density"/);
  assert.doesNotMatch(manifest, /networkSecurityConfig|usesCleartextTraffic="true"/);
  assert.match(activity, /FLAG_SECURE/);
  assert.match(activity, /WindowInsetsCompat\.Type\.ime\(\)/);
  assert.match(vault, /AndroidKeyStore/);
  assert.match(vault, /openWebPage/);
  assert.match(rules, /PageArgs/);
  assert.match(viewer, /allowFileAccess = false/);
  assert.match(viewer, /allowContentAccess = false/);
  assert.doesNotMatch(viewer, /addJavascriptInterface|startActivity\(/);
  assert.match(viewer, /if \(page.canGoBack\(\)\) page.goBack\(\) else dialog.dismiss\(\)/);
});

test('the iOS generator preserves iPhone and iPad families across both configurations', {
  skip: process.platform !== 'darwin' && 'uses the Xcode host plutil',
}, t => {
  const { write, twice } = template(t, 'ios');
  const files = ['canvas-pocket.xcodeproj/project.pbxproj', 'project.yml', 'canvas-pocket_iOS/Info.plist'];
  write(files[0], 'LaunchScreen.storyboard\n' + ['Debug', 'Release'].map(name =>
    `${name} = {\n  INFOPLIST_FILE = "canvas-pocket_iOS/Info.plist";\n};\n`).join(''));
  write(files[1], '        ENABLE_BITCODE: false\n        UILaunchStoryboardName: LaunchScreen\n');
  write(files[2], '<?xml version="1.0"?><plist version="1.0"><dict><key>UILaunchStoryboardName</key><string>LaunchScreen</string></dict></plist>');
  const [pbx, spec, plist] = twice(files);
  assert.match(plist, /<key>CFBundleDisplayName<\/key>\s*<string>Vimber Pocket<\/string>/);
  assert.equal(pbx.match(/TARGETED_DEVICE_FAMILY = "1,2"/g)?.length, 2);
  assert.equal(pbx.match(/ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon/g)?.length, 2);
  assert.match(spec, /TARGETED_DEVICE_FAMILY: "1,2"/);
  assert.match(plist, /<key>UILaunchScreen<\/key>/);
  assert.doesNotMatch(pbx + spec + plist, /LaunchScreen\.storyboard|UILaunchStoryboardName/);
});
