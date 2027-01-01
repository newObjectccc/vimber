/** Shared markup. All internal links must work from a folder or a Pages project path. */
const paths = {
  start: 'M4 5h16v14H4z M8 9l3 3-3 3 M13 15h3',
  sessions: 'M3 4h13v11H3z M7 8l2 2-2 2 M11 12h2 M8 18v2h13V9h-2',
  updates: 'M4 10a8 8 0 0 1 14-3l2 3 M20 5v5h-5 M20 14a8 8 0 0 1-14 3l-2-3 M4 19v-5h5',
  settings: 'M4 7h4m4 0h8M4 17h10m4 0h2 M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M18 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  keys: 'M3 6h18v12H3z M7 10h.1m3.3 0h.1m3.2 0h.1m3.2 0h.1M8 14h8',
  themes: 'M4 5h16v14H4z M9 5v14m6-14v14',
  plugins: 'M4 5h5v3a2 2 0 0 0 4 0V5h6v6h-2a2 2 0 0 0 0 4h2v5h-6v-2a2 2 0 0 0-4 0v2H4z',
  workflows: 'M3 4h7v6H3z M14 14h7v6h-7z M6 10v4q0 3 3 3h5 M10 7h5q3 0 3 3v4',
  pocket: 'M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1 M11 18h2',
  contribute: 'M8 6l-6 6 6 6m8-12 6 6-6 6 M14 4l-4 16',
  next: 'M4 12h16m-6-6 6 6-6 6',
  prev: 'M20 12H4m6 6-6-6 6-6',
  out: 'M5 19 18 6M6 6h12v12',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  close: 'M5 5l14 14M5 19 19 5',
  copy: 'M9 9h11v12H9zM5 15H3V3h11v2',
  fullscreen: 'M9 4H4v5m11-5h5v5M9 20H4v-5m11 5h5v-5',
  menu: 'M3 7h18M3 12h18M3 17h18',
  down: 'M6 10l6 6 6-6',
  compare: 'M4 4h16v16H4zM12 2v20m-4-8v-4m8 4v-4',
  play: 'M7 5l12 7-12 7z'
}

const icon = name => `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`
const github = 'https://github.com/newObjectccc/vimber'
const site = 'https://newobjectccc.github.io/vimber/'
const brand = `<a class="wordmark" href="index.html"><img alt="" width="38" height="38" src="@/assets/mark.svg">Vimber</a>`
const names = {
  start: ['Get started', '安装与入门'],
  sessions: ['Sessions', '会话管理'],
  settings: ['Configuration', '配置指南'],
  keys: ['Shortcuts', '快捷键'],
  themes: ['Themes', '主题画廊'],
  updates: ['Manage plugins', '插件管理'],
  workflows: ['Workflows', '工单与代码审阅'],
  plugins: ['Build a plugin', '开发插件'],
  pocket: ['Pocket', '手机与平板'],
  contribute: ['Contribute', '参与贡献']
}
export const chapters = Object.keys(names)
const num = n => String(n).padStart(2, '0')
const colors = p => [p.ansi[1], p.ansi[3], p.ansi[2], p.ansi[4], p.ansi[5]]
  .map(c => `<i style="background:${c}"></i>`).join('')

export function templates(lang, themes, version) {
  const zh = lang === 'zh'
  const t = (en, cn) => zh ? cn : en
  const label = id => t(...names[id])
  const nav = (id, current) => `<a href="${id}.html"${id === current ? ' aria-current="page"' : ''}>${icon(id)}${label(id)}</a>`
  const all = current => chapters.map(id => nav(id, current)).join('\n')
  const copy = `<button class="copy icon" type="button" title="${t('Copy', '复制')}" aria-label="${t('Copy', '复制')}">${icon('copy')}</button>`
  const code = (html, kind) => {
    const bar = kind ? `<div class="code-kind"><small>${kind === 'sh' ? 'Shell' : kind.toUpperCase()}</small>${copy}</div>` : ''
    return `<div class="snippet">${bar}<pre><code>${html}</code></pre>${kind ? '' : copy}</div>`
  }

  function viewer(extended) {
    const desc = t('Vimber canvas with six sample agent sessions', 'Vimber 画布上的六个演示会话')
    const options = themes.map(p => `<option value="${p.id}">${p.name}</option>`).join('')
    const first = themes[0]
    const base = zh ? '@/media/themes/' : '@/media/themes/en/'
    const cells = themes.map((p, index) =>
      `<a class="palette" data-theme="${p.id}" data-color="${p.accent}" data-bg="${p.background}" data-mode="${p.mode}" href="themes.html?theme=${p.id}#studio"${index ? '' : ' aria-current="true"'} title="${p.name}" style="--paper:${p.background};--ink:${p.foreground}">
        <span class="swatch" aria-hidden="true">${colors(p)}</span>
        <span class="theme-name">${p.name}</span>${extended ? `<small>:colo ${p.id}</small>` : ''}
      </a>`).join('\n')
    return `<section id="studio" class="studio ${extended ? 'gallery' : 'preview'}" aria-label="${t('Theme preview', '主题预览')}" data-asset="${base}">
      <div class="screen">
        <div class="desktop">
          <a href="${base}${first.id}.webp" class="expand" data-zoom>
            <img class="main-picture" src="${base}${first.id}.webp" width="2880" height="1800" alt="${desc}" fetchpriority="high">
            <span class="magnifier">${icon('fullscreen')}</span>
          </a>
          ${extended ? `<div class="layer" hidden>
            <img alt="" class="second-picture">
            <span class="divider" aria-hidden="true"></span>
            <input type="range" min="0" max="100" value="50" aria-label="${t('Reveal the second palette', '调整第二套主题的显示范围')}">
          </div>` : ''}
        </div>
        <div class="bar">
          <div class="current">
            <button type="button" class="icon" id="prev" aria-label="${t('Previous theme','上一套主题')}">${icon('prev')}</button>
            <span class="select-wrap"><span class="current-name" aria-live="polite">${first.name}</span>${icon('down')}
              <select id="choose" aria-label="${t('Choose a theme','选择主题')}">${options}</select>
            </span>
            <button type="button" class="icon" id="next" aria-label="${t('Next theme','下一套主题')}">${icon('next')}</button>
          </div>
          <div class="action">
            ${extended ? `<button class="compare" aria-pressed="false">${icon('compare')}${t('Compare','对比')}</button>` : ''}
            <div class="command"><code>:colo ${first.id}</code>${copy}</div>
          </div>
        </div>
        ${extended ? `<div class="second-bar" hidden>
          <label>${t('On the right','右侧主题')} <select id="against">${options}</select></label>
          <div class="command"><code></code>${copy}</div>
          <span>${t('Drag the line or use ← →','拖动分界线或按 ← →')}</span>
        </div>` : ''}
      </div>
      <div class="palette-row">${cells}</div>
      ${extended ? '' : `<a class="gallery-link" href="themes.html?theme=${first.id}#studio">${t('Compare all 12 themes', '对比全部 12 套配色')} ${icon('next')}</a>`}
    </section>`
  }

  function home() {
    const features = [
      ['workflows#ticket',t('station-en','station'),'Space w',t('Assign the ticket','分配工单'),t('Choose the project folder in Work Station. Give one agent the change and another the acceptance criteria.','在 Work Station 核对本地目录，给一个会话写执行要求，给另一个写验收条件。')],
      ['keys#canvas',t('zoom-en','zoom'),'Shift Z',t('Answer a question','原地答复'),t('Zoom in to answer a question about rollback. The test suite keeps running on the next card.','放大卡片，回答是否补充回滚步骤。旁边的测试继续运行。')],
      ['keys#reports',t('report-en','report-zh-CN'),'⌘P',t('Read the local report','查看验收报告'),t('Open the saved HTML page beside any agent. Keep it visible while you ask a follow-up.','在任意 Agent 旁打开本地 HTML 报告，保留分栏继续追问。')],
      ['workflows#diff',t('partial-en','partial'),'Space g',t('Stage one hunk','逐块暂存'),t('Check both edits in Codediff. Stage the one you want and leave the other in your working tree.','在 Codediff 对照两处改动，只暂存要提交的那一处。')]
    ]
    const firstSlide = '@/media/' + features[0][1] + '.webp'
    const topic = (id, text) => `<a class="topic" href="${id}.html">${icon(id)}<strong>${label(id)}</strong><span>${text}</span>${icon('next')}</a>`
    return `<main id="main">
      <section class="hero wrap">
        <div class="intro">
          <div class="eyebrow"><i></i>macOS &nbsp; / &nbsp; Linux &nbsp; / &nbsp; WSLg</div>
          <h1>${t('Your agents.', '所有 Agent，')}<br><em>${t('One canvas.', '一张画布。')}</em></h1>
          <p>${t('See which terminal needs you, jump in with Vim keys, then pick up the same session later. Your CLIs keep running in tmux.', '哪个终端在等你，一眼就能看见。用 Vim 键位切进去，处理完再回来。离开画布时，会话仍在 tmux 里运行。')}</p>
          <div class="actions">
            <a class="btn primary" href="start.html">${label('start')} ${icon('next')}</a>
            <a class="btn ghost" href="https://youtu.be/MI81TkvhYgs">${t('Watch the 36s demo', '看 36 秒演示')} ${icon('next')}</a>
          </div>
          <small class="meta">v${version} &nbsp; / &nbsp; Vim + tmux &nbsp; / &nbsp; Apache 2.0</small>
        </div>
        ${viewer(false)}
      </section>
      <div class="workflow">
        <section class="wrap walkthrough">
          <div class="chapter-mark">01 &nbsp; / &nbsp; ${t('In practice','日常操作')}</div>
          <h2>${t('From ticket to commit.', '从工单到提交。')}</h2>
          <div class="tour">
            <div class="steps">
              ${features.map(([link, id, key, heading, text], i) => {
                const [page, hash] = link.split('#')
                return `<div class="step${i ? '' : ' active'}">
                  <button data-slide="@/media/${id}.webp" aria-pressed="${!i}"><kbd>${key}</kbd>${heading}</button>
                  <p>${text}</p>
                  <a href="${page}.html#${hash}">${label(page)} ${icon('next')}</a>
                </div>`
              }).join('')}
            </div>
            <figure>
              <a class="tour-image" data-zoom href="${firstSlide}"><img loading="lazy" width="2880" height="1800" src="${firstSlide}" alt="${features[0][3]}"></a>
              <figcaption>${t('Sample tasks and simulated terminals. Work Station and Codediff are separate plugins.', '演示工单与模拟终端。Work Station 和 Codediff 是单独分发的可选插件。')}</figcaption>
            </figure>
          </div>
        </section>
      </div>
      <section class="wrap builder">
        <div>
          <div class="chapter-mark">02 &nbsp; / &nbsp; ${t('Plugin kit','插件开发')}</div>
          <h2>${t('Make it yours.', '写下第一个插件。')}</h2>
          <p>${t('Build a panel with no permissions. Use Node.js 22 in the kit root or in the app directory, then install your package locally.', '一个零权限面板，三条命令。用 Node.js 22 在开发包根目录或主仓 app 目录运行，再把生成的包安装到本机。')}</p>
          <a href="plugins.html#panel">${t('Build the counter','动手做一个计数器')} ${icon('next')}</a>
        </div>
        <div class="terminal"><span><i></i><i></i><i></i> &nbsp; plugins / my-counter</span>
          ${code('node plugins/pack.mjs --init my-counter\nnode plugins/pack.mjs my-counter\nnode plugins/check.mjs my-counter.vimber')}
        </div>
      </section>
      <section class="wrap learn">
        <div class="chapter-mark">03 &nbsp; / &nbsp; ${t('Field guide','使用手册')}</div>
        <div class="topics">
          ${topic('sessions', t('Catch up on unread replies, group cards and send drafts.', '找未读回复、整理卡片，给选中的会话发送草稿。'))}
          ${topic('updates', t('Check versions, install a signed file or roll back an update.', '核对版本、从签名包更新，或回退到上一次安装。'))}
          ${topic('workflows', t('Assign a ticket, set up on-call monitoring and review a diff.', '委派工单、设置 AI 值班，逐块核对代码改动。'))}
          ${topic('settings', t('Resize the sidebar, remap keys and share context across CLIs.', '调侧栏宽度、改键，了解各 CLI 如何接收共识。'))}
          ${topic('pocket', t('Pair a phone, queue a follow-up or read a report from your Mac.', '配对手机、排队追问，或查看 Mac 上的报告。'))}
          ${topic('contribute', t('Find the right repository for a change.', '看看七个仓库分别维护什么。'))}
        </div>
      </section>
    </main>`
  }

  function extras(id) {
    if (id === 'keys') {
      const placeholder = t('Key or action, e.g. paste','查按键或操作，如粘贴')
      return `<div class="key-filter">${icon('keys')}<input aria-label="${placeholder}" placeholder="${placeholder}"><button class="icon" aria-label="${t('Clear','清空')}">${icon('close')}</button><output></output></div>`
    }
    if (id !== 'settings') return ''
    const range = (key, min, max, step, text) => `<label>${text}<output></output><input name="${key}" type="range" min="${min}" max="${max}" step="${step}"></label>`
    return `<template id="appearance-controls">
      <form class="config-widget">
        <strong>appearance.conf</strong><button type="button">${t('Reset example','还原示例')}</button>
        <p>${t('Tune the example, then copy the text below. Changes stay on this page.', '调整参数后复制下方的配置。这些调整只在本页生效。')}</p>
        ${range('background_opacity', 0, 1, .01, t('Opacity','不透明度'))}
        ${range('background_blur', 0, 100, 1, t('Blur','模糊半径'))}
        ${range('font_size', 6, 72, 1, t('Font size','字号'))}
        ${range('window_padding_width', 0, 200, 1, t('Padding','四边留白'))}
        ${range('sidebar_width', 200, 480, 1, t('Sidebar width','侧栏宽度'))}
        <label>${t('Motion','动效')}
          <select name="motion"><option value="auto">${t('Follow system','跟随系统')}</option><option value="off">${t('Off','关闭')}</option></select>
        </label>
      </form>
    </template>
    <template id="appearance-check">
      <div class="inspector">
        <div class="check-head">
          <label for="check-text">appearance.conf</label>
          <button type="button" data-example>${t('Load example above', '载入上方示例')}</button>
          <button type="button" data-clear>${t('Clear', '清空')}</button>
        </div>
        <textarea id="check-text" autocomplete="off" autocapitalize="none" spellcheck="false" rows="6" aria-describedby="privacy"></textarea>
        <output for="check-text" aria-live="polite" aria-atomic="true"></output>
        <small id="privacy">${t('Local check only. No upload, storage or file access. Omit private values.', '仅在本页检查，不上传、不存储、不读文件。请略去私密内容。')}</small>
      </div>
    </template>`
  }

  function article(id, { title, intro, html, sections }) {
    const index = chapters.indexOf(id)
    const pageLink = key => `<a href="${key}.html">${label(key)}</a>`
    const toc = sections.map(s => `<a href="#${s.id}">${s.name}</a>`).join('')
    const isGallery = id === 'themes'
    return `<main class="reading wrap${isGallery ? ' full' : ''}" id="main">
      <aside class="side"><span class="nav-label">${t('Handbook', '使用手册')}</span><nav>${all(id)}</nav></aside>
      <article>
        <div class="chapter-mark">${num(index+1)} &nbsp; / &nbsp; ${label(id)}</div>
        <h1>${title}</h1>
        <div class="dek">${intro}</div>
        <details class="toc-small"><summary>${t('On this page', '本页目录')}</summary>${toc}</details>
        ${isGallery ? viewer(true) : ''}
        ${extras(id)}
        <div class="prose">${html}</div>
        <div class="pager">
          <span>${index ? icon('prev') + pageLink(chapters[index-1]) : ''}</span>
          <span>${index+1 < chapters.length ? pageLink(chapters[index+1]) + icon('next') : ''}</span>
        </div>
      </article>
      ${isGallery ? '' : `<aside class="toc"><span class="nav-label">${t('On this page','本页目录')}</span><nav>${toc}</nav></aside>`}
    </main>`
  }

  // Link previews are fetched outside the page. Keep the handbook itself usable offline.
  function shareCard(title, description) {
    const image = site + t('canvas-en.png', 'canvas.png')
    const alt = t('Six Vimber session cards with status indicators and a project sidebar.', 'Vimber 画布上六个会话的状态和左侧项目栏。')
    return `
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Vimber">
  <meta property="og:locale" content="${t('en_US', 'zh_CN')}">
  <meta property="og:url" content="${site}${zh ? 'zh/' : ''}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:image" content="${image}">
  <meta property="og:image:alt" content="${alt}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${title}">
  <meta name="twitter:description" content="${description}">
  <meta name="twitter:image" content="${image}">
  <meta name="twitter:image:alt" content="${alt}">`
  }

  function layout(id, data = {}) {
    const title = data.title ? label(id) + ' · Vimber' : t('Vimber · Manage coding agents on one canvas with Vim keys', 'Vimber · 在一张画布上用 Vim 键位管理多个编程 Agent')
    const description = data.description || t(
      'See which Codex or Claude Code session needs you. Jump to unread replies, share Markdown notes and review changes with the Codediff plugin.',
      '一眼看出哪个 Codex 或 Claude Code 会话需要答复。用快捷键找到未读回复，共用 Markdown 说明，用 Codediff 插件审阅代码改动。'
    )
    const search = t('Search the docs', '搜索文档')
    const other = (zh ? '../' : 'zh/') + id + '.html'
    const close = `<button class="close icon" aria-label="${t('Close', '关闭')}">${icon('close')}</button>`
    return `<!doctype html>
<html lang="${zh ? 'zh-CN' : 'en'}" data-page="${id}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">${id === 'index' ? shareCard(title, description) : ''}
  <link rel="alternate" hreflang="${zh ? 'en' : 'zh-CN'}" href="${other}">
  <link rel="icon" href="@/assets/mark.svg" type="image/svg+xml">
  <link rel="stylesheet" href="@/assets/site.css">
  <script defer src="@/assets/search-${lang}.js"></script>
  ${id === 'settings' ? '<script defer src="@/assets/appearance.js"></script>' : ''}
  <script defer src="@/assets/site.js"></script>
</head>
<body>
  <a class="skip" href="#main">${t('Skip to content','跳到正文')}</a>
  <header class="mast">
    <div class="wrap">
      ${brand}
      <nav class="wide-nav">${['start','sessions','settings','keys','themes','updates'].map(k => nav(k, id)).join('')}</nav>
      <div class="tools">
        <button type="button" class="search" aria-label="${search}">${icon('search')}<span>${t('Search','搜索')}</span><kbd>⌘ K</kbd></button>
        <a class="language" href="${other}" lang="${zh ? 'en' : 'zh-CN'}">${t('中文','EN')}</a>
        <a class="repo" href="${github}">GitHub ${icon('out')}</a>
        <button type="button" class="nav-switch icon" aria-expanded="false" aria-label="${t('Menu','菜单')}" aria-controls="nav-list">${icon('menu')}</button>
      </div>
    </div>
    <nav id="nav-list" hidden>${all(id)}<a href="${github}">${icon('out')}GitHub</a></nav>
  </header>
  <noscript><nav class="wrap fallback">${all(id)}</nav></noscript>
  ${id === 'index' ? home() : article(id, data)}
  <footer class="wrap">
    ${brand}
    <span>Vimber &nbsp; · &nbsp; v${version}</span>
    <a href="contribute.html">${label('contribute')}</a>
    <a href="@/assets/license.txt">Apache 2.0</a>
    <a href="@/assets/theme-licenses.txt">${t('Theme credits', '主题许可')}</a>
    <a href="${github}">GitHub ${icon('out')}</a>
  </footer>
  <dialog class="finder" aria-label="${search}">
    <div>${icon('search')}<input type="search" autocomplete="off" autofocus placeholder="${search}" aria-label="${search}">${close}</div>
    <nav></nav><small>↑ ↓ &nbsp; ${t('Move','选择')}　 Enter &nbsp; ${t('Open','打开')}　 Esc &nbsp; ${t('Close','关闭')}</small>
  </dialog>
  <dialog class="lightbox" aria-label="${t('Full-size image','查看大图')}">${close}<a title="${t('Open original','打开原图')}"><img alt=""></a></dialog>
  <div class="toast" role="status" aria-live="polite"></div>
</body>
</html>`.replaceAll('@/', zh ? '../' : '')
  }
  return { layout, code, label }
}
