// Apply mobile-only changes to the generated Android Studio project. Running
// this repeatedly is safe and avoids maintaining a fork of Tauri's template.
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const app = fileURLToPath(new URL('../src-tauri/gen/android/app/', import.meta.url));
const main = 'src/main';
const pkg = main + '/java/dev/peterpeng/vimcanvas/pocket';
// Tauri reuses the Android project across upgrades. Both labels are read by
// launchers, so refresh them even when the project was created before a rename.
const { productName } = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
const resources = join(app, main, 'res/values/strings.xml');
const label = productName.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
let strings = readFileSync(resources, 'utf8');
for (const id of ['app_name', 'main_activity_title']) {
  const tag = new RegExp(`(<string\\s+name="${id}"[^>]*>)[^<]*(</string>)`);
  if (!tag.test(strings)) throw Error('Missing Android label ' + id);
  strings = strings.replace(tag, (_, start, end) => `${start}"${label}"${end}`);
}
writeFileSync(resources, strings);

function update(file, marker, transform) {
  const path = join(app, file);
  const text = readFileSync(path, 'utf8');
  if (text.includes(marker)) return;
  const result = transform(text);
  if (!result.includes(marker)) throw Error('Check generated Android template: ' + file);
  writeFileSync(path, result);
}

copyFileSync(new URL('../native/PocketVaultPlugin.kt', import.meta.url), join(app, pkg, 'PocketVaultPlugin.kt'));
copyFileSync(new URL('../native/WebPage.kt', import.meta.url), join(app, pkg, 'WebPage.kt'));
update('proguard-rules.pro', 'vimcanvas.pocket.PageArgs', text =>
  text + '\n-keep class dev.peterpeng.vimcanvas.pocket.PageArgs { *; }\n');
// The ML Kit plugin uses the downloadable model. Include the bundled model too
// so first pairing doesn't depend on a Play Services download.
update('build.gradle.kts', 'com.google.mlkit:barcode-scanning:17.3.0', text =>
  text.replace('dependencies {', 'dependencies {\n    implementation("com.google.mlkit:barcode-scanning:17.3.0")'));
update(main + '/AndroidManifest.xml', 'android:allowBackup="false"', text =>
  text.replace('<manifest ', '<manifest xmlns:tools="http://schemas.android.com/tools" ')
    .replace('    <application', `    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />
    <uses-feature android:name="android.hardware.camera.any" android:required="false" tools:replace="android:required" />

    <application
        android:allowBackup="false"`)
    .replace('android:launchMode=', 'android:windowSoftInputMode="adjustResize"\n            android:launchMode='));
// A change of display scale can otherwise create a second WebView while
// the first is still paired. Let the responsive page and native insets resize.
update(main + '/AndroidManifest.xml', '|density"', text =>
  text.replace(/android:configChanges="([^"]+)"/,
    (_, flags) => `android:configChanges="${flags.split('|').filter(s => s !== 'density').join('|')}|density"`));
copyFileSync(new URL('../native/MainActivity.kt', import.meta.url), join(app, pkg, 'MainActivity.kt'));
update('proguard-rules.pro', 'vimcanvas.pocket.PocketVaultPlugin', text =>
  text + '\n-keep class dev.peterpeng.vimcanvas.pocket.PocketVaultPlugin { *; }\n-keep class dev.peterpeng.vimcanvas.pocket.PairingArgs { *; }\n');
// R8 full mode may keep the registrar classes while stripping the no-arg
// constructors that ML Kit discovers from manifest metadata at runtime.
update('proguard-rules.pro', 'com.google.firebase.components.ComponentRegistrar', text =>
  text + '\n-keep class * implements com.google.firebase.components.ComponentRegistrar { public <init>(); }\n');
