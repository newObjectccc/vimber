/** Exercise the examples in both languages using a clean, exported Plugin Kit. */
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { runInNewContext } from 'node:vm'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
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
  const english = blocks('en')
  assert.deepEqual(blocks('zh'), english, name + ' examples differ between translations')
  return kind => english.filter(b => b.kind === kind).map(b => b.text)
}

const settings = examples('settings')
const [appearance, , shortcuts] = settings('conf')
const [aider] = JSON.parse(settings('json')[0])
assert.deepEqual(aider, { id: 'aider', key: 'a', command: ['aider'], resume: [] })
const lines = (source, file) => source.trim().split('\n').map((text, i) =>
  ({ text, file, line: i + 1, included: false }))
const options = parseConfig(lines(appearance, appearanceFile))
assert.deepEqual(options.errors, [])
assert.equal(options.values.background_opacity, 0.85)
assert.deepEqual(inspect(appearance), { count: 5, issues: [] })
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
