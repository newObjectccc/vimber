// Generated projects stay out of Git. Keep the two Xcode configurations and
// the XcodeGen spec in sync, including native (non-compatibility-mode) iPad UI.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const apple = fileURLToPath(new URL('../src-tauri/gen/apple/', import.meta.url));
const file = name => join(apple, name);
const pbx = file('canvas-pocket.xcodeproj/project.pbxproj');
const spec = file('project.yml');
const info = file('canvas-pocket_iOS/Info.plist');
const settings = {
  TARGETED_DEVICE_FAMILY: '"1,2"',
  ASSETCATALOG_COMPILER_APPICON_NAME: 'AppIcon',
};

let project = readFileSync(pbx, 'utf8');
let yaml = readFileSync(spec, 'utf8');
// iOS 16+ supports a launch screen via Info.plist without a storyboard.
project = project.replace(/^.*LaunchScreen\.storyboard.*\n/gm, '');
yaml = yaml.replace(/^.*- path: LaunchScreen\.storyboard.*\n/gm, '')
  .replace('UILaunchStoryboardName: LaunchScreen', 'UILaunchScreen: {}');
for (const [key, value] of Object.entries(settings)) {
  project = project.replace(new RegExp('^\\s*' + key + ' = [^;]+;\\n', 'gm'), '')
    .replace(/^(\s*)INFOPLIST_FILE = "canvas-pocket_iOS\/Info.plist";/gm, `$&\n$1${key} = ${value};`);
  yaml = yaml.replace(new RegExp('^ *' + key + ': .*\\n', 'gm'), '')
    .replace('ENABLE_BITCODE: false', `ENABLE_BITCODE: false\n        ${key}: ${value}`);
  if (!yaml.includes(`${key}: ${value}`) || project.split(`${key} = ${value};`).length !== 3) {
    throw new Error('Unexpected Tauri Xcode template. Check ' + key);
  }
}
writeFileSync(pbx, project);
writeFileSync(spec, yaml);
const plist = (...args) => execFileSync('/usr/bin/plutil', [...args, info], { encoding: 'utf8' });
const { productName } = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
plist('-replace', 'CFBundleDisplayName', '-string', productName);
if (plist('-p').includes('UILaunchStoryboardName')) plist('-remove', 'UILaunchStoryboardName');
plist('-replace', 'UILaunchScreen', '-json', '{}');
plist('-lint');
