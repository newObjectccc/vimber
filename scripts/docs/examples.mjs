/** Exercise the examples in both languages using a clean, exported Plugin Kit. */
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { runInNewContext } from 'node:vm'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { desktopFiles } from '../desktop-files.mjs'
import { runtime } from '../macos-tmux.mjs'
import { catalog } from '../../app/src/bindings/catalog.js'
import { compile, keyFile, parseMaps, resolve } from '../../app/src/bindings/map.js'
import { sequence } from '../../app/src/bindings/notation.js'
import { inspect } from './appearance.mjs'
import { appearanceFile, parseConfig, settings as fields } from '../../app/src/config.js'

const app = fileURLToPath(new URL('../../app/', import.meta.url))
const read = path => readFileSync(path, 'utf8')
function examples(name) {
  const blocks = lang => Array.from(
    read(new URL(`../../guides/${lang}/${name}.md`, import.meta.url)).matchAll(/^\x60{3}(\w+)\n([\s\S]*?)^\x60{3}$/gm),
    ([, kind, text]) => ({ kind, text })
  )
  const code = lang => {
    const all = blocks(lang)
    if (name !== 'start') return all
    const prompts = all.filter(b => b.kind === 'text')
    assert.equal(prompts.length, 1, 'expected a localized setup prompt')
    const readme = read(join(app, '..', lang === 'en' ? 'README.md' : 'README.zh-CN.md'))
    const prompt = prompts[0].text
    assert.ok(readme.includes('```text\n' + prompt + '```'), lang + ' setup prompt differs from README')
    for (const term of ['https://github.com/newObjectccc/vimber/releases', '-full-arm64.zip', '-x86_64.zip', '.deb', '.rpm', '.tar.gz', '-windows-wsl2-', 'WSLg', 'SHA256SUMS.txt', ':plugins'])
      assert.ok(prompt.includes(term), 'missing ' + term)
    return all.filter(b => b.kind !== 'text')
  }
  const english = code('en')
  assert.deepEqual(code('zh'), english, name + ' examples differ between translations')
  return kind => english.filter(b => b.kind === kind).map(b => b.text)
}

// Keep copyable install examples aligned with the desktop release and both READMEs.
const version = JSON.parse(read(join(app, 'package.json'))).version
const start = examples('start')
const archives = start('sh')
const linux = desktopFiles(version, 'amd64')
for (const file of [linux.deb, linux.rpm, linux.tar])
  assert.ok(archives.some(block => block.includes(file)), 'missing Linux installation example for ' + file)
for (const name of ['README.md', 'README.zh-CN.md']) {
  const readme = read(join(app, '..', name))
  for (const file of [linux.deb, linux.rpm])
    assert.ok(readme.includes(file), name + ' has no install command for ' + file)
}
const linuxBuild = archives.find(block => block.includes('npm run tauri -- build --bundles deb'))
assert.ok(linuxBuild?.includes("require('./package.json').version") &&
  linuxBuild.includes('Vimber_${version}_$(dpkg --print-architecture).deb'), 'Use the checkout version for the Debian build')
assert.ok(start('powershell').some(block => block.includes(linux.windows)), 'missing Windows checksum example')
const build = archives.find(block => block.includes('npm run tauri -- build --bundles app'))
assert.ok(build, 'missing desktop build instructions')
assert.ok(archives.some(block => block.includes('shasum -a 256 Vimber-' + version + '-full-arm64.zip')))
const settings = examples('settings')
const [appearance, , shortcuts] = settings('conf')
const [aider] = JSON.parse(settings('json')[0])
assert.deepEqual(aider, { id: 'aider', key: 'a', command: ['aider'], resume: [] })
const lines = (source, file) => source.trim().split('\n').map((text, i) =>
  ({ text, file, line: i + 1, included: false }))
const options = parseConfig(lines(appearance, appearanceFile))
assert.deepEqual(options.errors, [])
assert.equal(options.values.background_opacity, 0.85)
assert.equal(options.values.sidebar_width, 320)
assert.deepEqual(inspect(appearance), { count: 6, issues: [] })
// The live editor serializes controls in DOM order. Missing or duplicate fields
// must fail the examples check even when the static config snippet is valid.
for (const page of ['settings.html', 'zh/settings.html']) {
  const html = read(join(app, '../docs', page))
  const template = html.match(/<template id="appearance-controls">([\s\S]*?)<\/template>/)[1]
  const controls = Array.from(template.matchAll(/<(?:input|select) name="([^"]+)"/g), m => m[1])
  assert.deepEqual(controls, appearance.trim().split('\n').map(line => line.split(' ')[0]), page)
}
// Execute our generated offline script with no browser APIs. Its diagnostics must
// match those obtained with the desktop module, including invalid input.
const script = read(new URL('../../docs/assets/appearance.js', import.meta.url))
const web = runInNewContext(script + '\nvimberAppearance', {}, { timeout: 1000 })
const check = (text, chinese = false) => {
  const result = inspect(text, chinese)
  assert.deepEqual(structuredClone(web.inspect(text, chinese)), result)
  return result
}
for (const chinese of [true, false]) {
  for (const width of [200, 250, 320, 480]) {
    assert.deepEqual(check('sidebar_width ' + width, chinese), { count: 1, issues: [] })
  }
  for (const width of [199, 320.5, 481, 'auto']) {
    const { count, issues } = check('sidebar_width ' + width, chinese)
    assert.equal(count, 0)
    assert.equal(issues.length, 1)
    assert.match(issues[0], chinese ? /200–480（整数）/ : /200–480 \(integer\)/)
  }
  for (const field of fields) {
    assert.deepEqual(check(field.id + ' ' + field.value, chinese), { count: 1, issues: [] }, field.id)
    for (const alias of field.aliases)
      assert.deepEqual(check(alias + ' ' + field.value, chinese), { count: 1, issues: [] }, alias)
  }
  const { count, issues } = check([
    '# notes', 'font_size 80', 'font_size 15', 'size 14', 'motion on', 'include theme.conf',
    'cursor #acf', 'background_blur 2.1', 'color16 #555', '__proto__ x'
  ].join('\n'), chinese)
  assert.equal(count, 3)
  assert.equal(issues.length, 7)
  assert.match(issues[0], /6–72/)
  assert.match(issues[1], /3/)
  assert.deepEqual(check('font_size auto\ncolor15 #f0f0ff\nblur 100', chinese), { count: 3, issues: [] })
}
console.log('Verified offline and desktop diagnostics for', fields.length, 'settings in both languages.')
for (const leader of ['<Space>', ',']) {
  const source = leader === ',' ? 'mapleader ,\n' + shortcuts : shortcuts
  const rows = catalog([aider, { id: 'codex', key: 'x' }], [])
  const map = compile(rows, parseMaps(lines(source, keyFile)))
  assert.deepEqual(map.errors, [])
  assert.equal(resolve(map, 'canvas', sequence(leader + 'j')).row.id, 'canvas.draft')
  assert.equal(resolve(map, 'read', sequence('J')).row.id, 'read.down')
}

const plugins = examples('plugins')
const pocket = JSON.parse(read(join(app, 'pocket/src-tauri/tauri.conf.json')))
const relay = JSON.parse(read(join(app, '../relay/package.json')))
const tmux = runtime.find(name => name.startsWith('tmux-'))
assert.ok(tmux, 'missing bundled tmux version')
const mobile = [
  'Pocket ' + pocket.version, 'iOS ' + pocket.bundle.iOS.minimumSystemVersion,
  'iPadOS ' + pocket.bundle.iOS.minimumSystemVersion, 'API ' + pocket.bundle.android.minSdkVersion
]
const desktop = ['Vimber ' + version, 'tmux', tmux.slice('tmux-'.length), 'WebKitGTK 4.1', 'Ubuntu 24.04',
  'Debian 12', 'Fedora 44', 'Arch', 'WSL 2', 'WSLg', 'Ctrl+Alt+;', 'Ctrl+Alt+K', 'Install-Vimber.cmd']
const relayNode = 'Node.js ' + relay.engines.node.replace(/^>=/, '') + '+'
function checkRequirements(file, terms) {
  const text = read(join(app, '..', file))
  for (const term of terms) assert.ok(text.includes(term), file + ' is missing ' + term)
  return text
}
for (const [lang, file] of [['en', 'README.md'], ['zh', 'README.zh-CN.md']]) {
  const readme = checkRequirements(file, [...desktop, ...mobile, relayNode])
  checkRequirements('guides/' + lang + '/start.md', desktop)
  checkRequirements('guides/' + lang + '/pocket.md', [...mobile, 'Relay ' + relay.version, relayNode])
  checkRequirements('app/pocket/' + file, mobile)
  assert.ok(readme.includes(plugins('sh')[0]), file + ' counter instructions differ from the tutorial')
  assert.ok(readme.includes(build), file + ' build instructions differ from the tutorial')
}

function checkPanel(source, action, english, chinese) {
  for (const [language, label] of [[undefined, english], ['en', english], ['zh-CN', chinese]]) {
    const render = runInNewContext(source + '\nrender', {}, { timeout: 1000 })
    const view = event => render({ event, language })
    const initial = view({ type: 'open' })
    const button = initial.find(component => component.type === 'button')
    assert.equal(button.action, action)
    assert.equal(button.key, 'a')
    assert.equal(button.label, label)
    const count = components => components.find(c => c.type === 'metric').value
    assert.equal(count(initial), 0)
    assert.equal(count(view({ type: 'action', id: action })), 1)
    assert.equal(count(view({ type: 'refresh' })), 1)
  }
}
const tmp = mkdtempSync(join(tmpdir(), 'vimber-docs-'))
const kit = join(tmp, 'kit')
const write = (file, value) => writeFileSync(join(kit, file), value)
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit' })
const node = (...args) => run(process.execPath, args, kit)
try {
  run(process.execPath, ['plugins/kit.mjs', kit], app)
  node('plugins/pack.mjs', '--init', 'my-counter')
  node('plugins/pack.mjs', 'my-counter')
  node('plugins/check.mjs', 'my-counter.vimber')
  const manifest = JSON.parse(read(join(kit, 'my-counter/plugin.json')))
  assert.equal(manifest.version, '1.0.0')
  assert.ok(manifest.locales['zh-CN'].description)
  assert.deepEqual(manifest.permissions, [])
  checkPanel(read(join(kit, 'my-counter/main.js')), 'add', 'Add one', '加一')
  checkPanel(plugins('js')[0], 'review', 'Mark reviewed', '标记为已审阅')
  write('my-counter/plugin.json', JSON.stringify({ ...manifest, version: '1.0.1' }))
  write('my-counter/main.js', plugins('js')[0])
  node('plugins/pack.mjs', 'my-counter', 'my-counter-1.0.1.vimber')
  node('plugins/check.mjs', 'my-counter-1.0.1.vimber')
  write('triage.json', plugins('json')[0])
  node('plugins/check.mjs', 'triage.json', '--feed', join(app, 'plugins/examples/triage.feed.json'))
  node('plugins/source-sdk/init.mjs', 'my-company')
  const src = join(kit, 'vimber-source-my-company')
  // Use the second tutorial's standalone sync implementation with the real adapter test.
  write('vimber-source-my-company/src/source.js', plugins('js')[1])
  run('npm', ['test'], src)
  run('npm', ['run', 'build'], src)
  node('plugins/check.mjs', join(src, 'dist/source-my-company-1.0.0.vimber'))
  console.log('Verified bilingual settings, keymaps, two panel releases, JSON view and source kit.')
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
