import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chapters, templates } from './templates.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const out = join(root, 'docs')
const require = createRequire(join(root, 'app/package.json'))
const MarkdownIt = require('markdown-it')
const themes = require('./src/themes/palettes.json')
const { version } = require('./package.json')
const check = process.argv.includes('--check')
const read = path => readFileSync(path, 'utf8')
const pages = new Map()
const signatures = new Map()

function emit(name, body) {
  const path = join(out, name)
  if (name.endsWith('.html')) body = body.replace(/^[ \t]+$/gm, '')
  const content = body.trimEnd() + '\n'
  if (check) {
    if (!existsSync(path) || read(path) !== content) {
      throw new Error('Regenerate docs/' + name + ' with node scripts/docs/build.mjs')
    }
  } else {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  if (name.endsWith('.html')) pages.set(path, content)
}

function section(text) {
  const parts = text.match(/^(.+?) \{#([a-z0-9-]+)\}$/)
  if (!parts) throw new Error('A level-two heading needs a stable section ID: ' + text)
  return { name: parts[1], id: parts[2] }
}

const plain = str => str.replace(/!\[.*?\]\(.*?\)/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  .replace(/[*|\x60#]+/g, ' ').replace(/\s+/g, ' ').trim()

function article(file, lang, tpl, index) {
  const source = read(new URL(`../../guides/${lang}/${file}.md`, import.meta.url)).trim()
    .replace(/^<a id="([a-z0-9-]+)"><\/a>\n\n## (.+)$/gm, '## $2 {#$1}')
    .replace(/\]\(([a-z]+)\.md([#)])/g, ']($1.html$2')
    .replaceAll('](../../docs/', '](')
  const [head, lead, ...blocks] = source.split(/\n(?=## )/).flatMap((s, i) => i ? [s] : s.split(/\n\n/))
  if (!head.startsWith('# ') || !lead || !blocks.length) throw new Error('Invalid article ' + file)
  const md = new MarkdownIt({ html: false })
  const escape = md.utils.escapeHtml
  const title = head.slice(2)
  const sections = []
  md.renderer.rules.fence = (tokens, i) => tpl.code(escape(tokens[i].content.trimEnd()), escape(tokens[i].info)) + '\n'
  // Long action tables stack on narrow screens. Keep their labels in the
  // translated Markdown so the GitHub and offline versions stay in sync.
  md.renderer.rules.table_open = (tokens, i, options, env) => {
    env.labels = []
    env.cell = 0
    return '<div class="table-scroll"><table' + (env.stack ? ' class="actions-table"' : '') + '>'
  }
  md.renderer.rules.th_open = (tokens, i, options, env, renderer) => {
    if (env.stack) {
      env.labels.push(escape(tokens[i + 1].content))
      tokens[i].attrSet('scope', 'col')
    }
    return renderer.renderToken(tokens, i, options)
  }
  md.renderer.rules.td_open = (tokens, i, options, env, renderer) => {
    const open = renderer.renderToken(tokens, i, options)
    if (!env.stack) return open
    const col = env.cell++ % env.labels.length
    return col ? `${open}<span class="cell-label" aria-hidden="true">${env.labels[col]}</span>` : open
  }
  md.renderer.rules.table_close = () => '</table></div>\n'
  const body = blocks.map(block => {
    const [heading, ...rest] = block.split('\n')
    const part = section(heading.slice(3))
    if (sections.some(s => s.id === part.id)) throw new Error('Duplicate ID ' + part.id)
    sections.push(part)
    const text = rest.join('\n').trim()
    index.push([tpl.label(file), part.name, file + '.html#' + part.id, plain(text)])
    const stack = ['triage', 'recover', 'versions', 'rollback', 'mcp'].includes(part.id)
    const rendered = md.render(text, { stack }).replace(/href="(assets|media)\//g, 'href="@/$1/').replace(/<p><img src="((?:media|assets)\/[^"]+)" alt="([^"]*)"><\/p>/g,
      (_, src, alt) => {
        const loop = src.endsWith('.gif')
        const still = loop ? src.replace('.gif', '-still.webp') : src
        const control = loop
          ? `<button class="inline-play" data-loop="@/${src}">${lang === 'en' ? 'Play demo' : '播放演示'}</button>`
          : ''
        return `<figure><a href="@/${src}"${loop ? '' : ' data-zoom'}><img src="@/${still}" alt="${alt}" loading="lazy"></a>${control}<figcaption>${alt}</figcaption></figure>`
      })
    return `<section id="${part.id}"><h2><a href="#${part.id}">${escape(part.name)}</a></h2>\n${rendered}</section>`
  })
  const signature = sections.map(s => s.id).join(',')
  if (signatures.has(file) && signature !== signatures.get(file)) throw new Error('Section IDs must match: ' + file)
  signatures.set(file, signature)
  return {
    title: escape(title), description: escape(plain(lead)), intro: md.render(lead),
    sections, html: body.join('\n')
  }
}

for (const lang of ['en', 'zh']) {
  const prefix = lang === 'en' ? '' : 'zh/'
  const tpl = templates(lang, themes, version)
  const index = []
  emit(prefix + 'index.html', tpl.layout('index'))
  for (const id of chapters) {
    const record = article(id, lang, tpl, index)
    emit(prefix + id + '.html', tpl.layout(id, record))
  }
  for (const theme of themes)
    index.push([tpl.label('themes'), theme.name, 'themes.html?theme=' + theme.id + '#studio', ':colo ' + theme.id])
  emit('assets/search-' + lang + '.js', 'window.vimberDocs = ' + JSON.stringify(index) + ';\n')
}
emit('assets/theme-licenses.txt', read(join(root, 'app/public/theme-licenses.txt')))
emit('assets/license.txt', read(join(root, 'LICENSE')))

// The GitHub entry points are not rendered into docs/. Check their links
// against the same stable section IDs used by offline language switching.
const markdown = new MarkdownIt()
const entries = ['guides/README.md', ...['README', 'app/README', 'app/plugins/DRIVERS']
  .flatMap(name => [name + '.md', name + '.zh-CN.md'])]
for (const file of entries) {
  const path = join(root, file)
  for (const token of markdown.parse(read(path), {}).flatMap(block => block.children || [])) {
    if (token.type !== 'link_open') continue
    const href = token.attrGet('href')
    if (href.includes('://')) continue
    const [address, hash] = href.split('#')
    const target = resolve(dirname(path), address)
    const guide = relative(join(root, 'guides'), target).split(sep)
    if (!['en', 'zh'].includes(guide[0]) || !target.endsWith('.md')) continue
    const ids = signatures.get(guide[1].slice(0, -3))
    if (!existsSync(target) || !ids || (hash && !ids.split(',').includes(hash)))
      throw new Error('Bad handbook link ' + href + ' in ' + file)
  }
}

// File URLs cannot rely on module loading. Bundle just the app's appearance parser.
// Vite's source annotations use process.cwd(). Keep them stable for nested invocations.
process.chdir(root)
const { build } = await import(pathToFileURL(require.resolve('vite')))
const bundle = await build({
  configFile: false, envFile: false, publicDir: false, logLevel: 'error',
  root: join(root, 'app'),
  plugins: [{
    name: 'handbook-parser-labels',
    enforce: 'pre',
    load(id) {
      // The checker supplies its own bilingual hints. Leave the desktop UI's
      // translation table out of the web bundle, keeping all parsing rules.
      if (id === join(root, 'app/src/zh-CN.js')) return 'export default {}'
    }
  }],
  build: {
    write: false, minify: false,
    lib: { entry: join(root, 'scripts/docs/appearance.mjs'), formats: ['iife'], name: 'vimberAppearance' }
  }
})
const parser = bundle[0].output[0].code
if (parser.includes(root)) throw new Error('Local path in appearance bundle')
emit('assets/appearance.js', parser)

emit('assets/mark.svg', read(join(root, 'app/src-tauri/icons/source.svg')).replace('>\n', '>\n  <title>Vimber canvas</title>\n'))
for (const [path, html] of pages) {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1])
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate page ID in ' + path)
  for (const [, url] of html.matchAll(/\s(?:href|src|data-loop|data-slide)="([^"]+)"/g)) {
    if (url.startsWith('https://')) continue
    const [address, hash] = url.split('#')
    const target = resolve(dirname(path), address.split('?')[0] || path)
    if (!target.startsWith(out + sep) || !existsSync(target) ||
        (hash && !pages.get(target)?.includes(`id="${hash}"`)))
      throw new Error('Bad internal link ' + url + ' in ' + relative(root, path))
  }
}
for (const p of themes) {
  for (const locale of ['', 'en/']) {
    const preview = join('media/themes', locale, p.id + '.webp')
    if (!existsSync(join(out, preview))) throw new Error('Missing preview ' + preview)
  }
}
console.log(`${check ? 'Verified' : 'Built'} ${pages.size} pages, ${themes.length} palettes and all internal paths.`)
