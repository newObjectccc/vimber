/* Progressive enhancements. The pages also work without a web server. */
(() => {
  'use strict'
  const $ = (q, root = document) => root.querySelector(q)
  const all = (q, root = document) => [...root.querySelectorAll(q)]
  const t = (en, zh) => document.documentElement.lang === 'zh-CN' ? zh : en
  const language = $('.language')
  document.documentElement.classList.add('js')

  function syncLanguage() {
    const link = new URL(language.href)
    link.hash = location.hash
    link.search = location.search
    language.href = link.href
  }
  syncLanguage()
  addEventListener('hashchange', syncLanguage)

  const menu = $('#nav-list')
  const toggle = $('.nav-switch')
  function openMenu(open) {
    menu.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
  }
  toggle.addEventListener('click', () => openMenu(menu.hidden))
  document.addEventListener('click', e => {
    if (!menu.hidden && !e.target.closest('.nav-switch')) openMenu(false)
  })
  matchMedia('(min-width:1061px)').addEventListener('change', () => openMenu(false))

  let timeout
  function announce(message) {
    const toast = $('.toast')
    toast.textContent = message
    clearTimeout(timeout)
    timeout = setTimeout(() => { toast.textContent = '' }, 2200)
  }

  for (const button of all('.copy')) {
    button.addEventListener('click', async () => {
      const code = $('code', button.closest('.command, .snippet'))
      const value = code.textContent.trimEnd()
      try {
        await navigator.clipboard.writeText(value)
      } catch {
        const selection = getSelection()
        selection.selectAllChildren(code)
        let copied = false
        try { copied = document.execCommand('copy') } catch { /* manual selection remains */ }
        if (!copied) return announce(t('Text selected. Use your Copy shortcut.', '已选中，请用系统复制快捷键。'))
        selection.removeAllRanges()
      }
      announce(t('Copied', '已复制'))
    })
  }

  function palettes(studio) {
    const cells = all('[data-theme]', studio)
    const ids = cells.map(el => el.dataset.theme)
    const main = $('.main-picture', studio)
    const description = main.alt
    const select = $('#choose', studio)
    const compare = $('.compare', studio)
    const target = $('#against', studio)
    const layer = $('.layer', studio)
    const gallery = $('.gallery-link', studio)
    const file = id => studio.dataset.asset + id + '.webp'
    const name = id => $('.theme-name', cells[ids.indexOf(id)]).textContent
    const url = new URL(location.href)
    const initial = url.searchParams.get('theme')
    const other = url.searchParams.get('compare')
    let primary = ids.includes(initial) ? initial : ids[0]
    let secondary = ids.includes(other) ? other : 'catppuccin-latte'
    let split = Boolean(compare && ids.includes(other))

    function refresh(updateAddress) {
      if (primary === secondary) {
        const mode = cells[ids.indexOf(primary)].dataset.mode
        secondary = mode === 'dark' ? 'catppuccin-latte' : ids[0]
      }
      for (const cell of cells) {
        if (cell.dataset.theme === primary) cell.setAttribute('aria-current', 'true')
        else cell.removeAttribute('aria-current')
      }
      const tile = cells[ids.indexOf(primary)]
      studio.style.setProperty('--tint', tile.dataset.color)
      main.src = main.parentElement.href = file(primary)
      main.alt = description + ' · ' + name(primary)
      select.value = primary
      $('.current-name', studio).textContent = name(primary)
      $('.bar code', studio).textContent = ':colo ' + primary
      if (gallery) gallery.href = 'themes.html?theme=' + primary + '#studio'
      if (compare) {
        compare.setAttribute('aria-pressed', String(split))
        $('.second-bar', studio).hidden = layer.hidden = !split
        main.parentElement.tabIndex = split ? -1 : 0
        target.value = secondary
        for (const option of target.options) option.disabled = option.value === primary
        $('.second-bar code', studio).textContent = ':colo ' + secondary
        if (split) {
          const second = $('.second-picture', studio)
          second.src = file(secondary)
          second.alt = name(secondary)
          const slider = $('input', layer)
          slider.setAttribute('aria-label', name(primary) + ' / ' + name(secondary))
        }
      }
      if (updateAddress) {
        const current = new URL(location.href)
        current.searchParams.set('theme', primary)
        if (split) current.searchParams.set('compare', secondary)
        else current.searchParams.delete('compare')
        try { history.replaceState(null, '', current) } catch { /* Some file viewers disallow history changes. */ }
        syncLanguage()
      }
    }
    function choose(id) {
      if (id === secondary) secondary = primary
      primary = id
      refresh(true)
    }
    function cycle(n) {
      choose(ids[(ids.indexOf(primary) + ids.length + n) % ids.length])
    }
    for (const tile of cells) {
      tile.addEventListener('click', e => {
        if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
        e.preventDefault()
        choose(tile.dataset.theme)
        const rect = main.getBoundingClientRect()
        if (compare && rect.bottom < innerHeight * .24)
          studio.scrollIntoView({ block: 'start' })
      })
      tile.addEventListener('keydown', e => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
        e.preventDefault()
        const i = cells.indexOf(tile)
        const offset = e.key === 'ArrowLeft' ? -1 : 1
        const index = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : (i + ids.length + offset) % ids.length
        cells[index].focus()
        choose(ids[index])
      })
    }
    $('#prev', studio).addEventListener('click', () => cycle(-1))
    $('#next', studio).addEventListener('click', () => cycle(1))
    select.addEventListener('change', () => choose(select.value))
    if (compare) {
      const slider = $('input', layer)
      compare.addEventListener('click', () => {
        split = !split
        refresh(true)
        if (split) slider.focus({ preventScroll: true })
      })
      target.addEventListener('change', () => {
        secondary = target.value
        refresh(true)
      })
      slider.addEventListener('input', () => layer.style.setProperty('--split', slider.value + '%'))
    }
    refresh(false)
  }
  const studio = $('#studio')
  if (studio) palettes(studio)

  for (const button of all('.step button')) {
    button.addEventListener('click', () => {
      for (const item of all('.step button')) {
        item.setAttribute('aria-pressed', String(button === item))
        item.parentElement.classList.toggle('active', item === button)
      }
      const img = $('.tour-image img')
      img.src = img.parentElement.href = button.dataset.slide
      img.alt = button.lastChild.textContent
    })
  }

  const finder = $('.finder')
  const field = $('input', finder)
  const results = $('nav', finder)
  const docs = window.vimberDocs || []
  let position = 0
  function highlight(index, scroll) {
    const links = all('a', results)
    if (!links.length) return
    position = (index + links.length) % links.length
    for (const link of links) link.removeAttribute('data-selected')
    const chosen = links[position]
    chosen.setAttribute('data-selected', '')
    if (scroll) chosen.scrollIntoView({ block: 'nearest' })
  }
  // Accept the shortcuts people type on a keyboard as well as the symbols in the guide.
  const shortcutQuery = value => value.trim().toLowerCase()
    .replace(/(?:\b(?:cmd|command)|⌘)\s*\+\s*/g, '⌘')
    .replace(/\bshift\s*\+\s*(?:arrow)?left\b/g, 'shift ←')
    .replace(/\bshift\s*\+\s*/g, 'shift ')
  const searchQuery = value => shortcutQuery(value)
    .replace(/插件\s*(?:升级|更新)|(?:升级|更新)\s*插件/g, ' 插件 更新 ')
    .replace(/\b(?:upgrade\s+plugins?|plugins?\s+upgrade)\b/g, 'plugin update')
  function filter() {
    const terms = searchQuery(field.value).split(/\s+/).filter(Boolean)
    results.replaceChildren()
    const hits = docs.map(([group, title, path, body]) => {
      const heading = (group + ' ' + title).toLowerCase()
      const haystack = heading + ' ' + path + ' ' + body.toLowerCase()
      if (!terms.every(q => haystack.includes(q))) return null
      const score = terms.reduce((n, q) => n + (heading.includes(q) ? 2 : path.includes(q) ? 1 : 0), 0)
      return { group, title, path, score }
    }).filter(Boolean).sort((a, b) => b.score - a.score)
    for (const { group, title, path } of hits) {
      const a = document.createElement('a')
      const small = document.createElement('span')
      a.href = path
      small.textContent = group
      a.append(small, document.createTextNode(title))
      a.addEventListener('click', () => finder.close())
      results.append(a)
    }
    if (!hits.length) {
      const p = document.createElement('p')
      p.textContent = t('No matches. Try “theme”, “CLI” or “:plugins”.', '没有找到结果，试试“主题”、“CLI”或“:plugins”。')
      results.append(p)
    }
    results.scrollTop = 0
    highlight(0, false)
  }
  function search() {
    openMenu(false)
    field.value = ''
    filter()
    finder.showModal()
    field.focus()
  }
  $('.search').addEventListener('click', search)
  field.addEventListener('input', filter)
  field.addEventListener('keydown', e => {
    if (e.isComposing) return
    if (['ArrowDown','ArrowUp'].includes(e.key)) {
      e.preventDefault()
      highlight(position + (e.key === 'ArrowDown' ? 1 : -1), true)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      $('[data-selected]', results)?.click()
    }
  })
  document.addEventListener('keydown', e => {
    if (e.isComposing || $('dialog[open]')) return
    if (e.key === 'Escape' && !menu.hidden) {
      openMenu(false)
      toggle.focus()
    }
    if (e.target.matches('select,input,textarea')) return
    if (e.key === '/' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) {
      e.preventDefault()
      search()
    }
  })

  for (const d of all('dialog')) {
    $('.close', d).addEventListener('click', () => d.close())
    d.addEventListener('click', e => { if (e.target === d) d.close() })
  }
  const lightbox = $('.lightbox')
  for (const link of all('[data-zoom]')) {
    link.addEventListener('click', e => {
      if (e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return
      e.preventDefault()
      const picture = $('img', lightbox)
      picture.src = picture.parentElement.href = link.href
      picture.alt = $('img', link).alt
      lightbox.showModal()
    })
  }
  lightbox.addEventListener('close', () => $('img', lightbox).removeAttribute('src'))

  for (const button of all('[data-loop]')) {
    const img = $('img', button.parentElement)
    const poster = img.src
    const setPlaying = play => {
      img.src = play ? button.dataset.loop : poster
      button.textContent = play ? t('Stop demo', '停止演示') : t('Play demo', '播放演示')
      button.setAttribute('aria-pressed', String(play))
    }
    const toggleDemo = () => setPlaying(button.getAttribute('aria-pressed') !== 'true')
    button.addEventListener('click', toggleDemo)
    img.parentElement.addEventListener('click', e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return
      e.preventDefault()
      toggleDemo()
    })
  }

  // Turn the very snippet used by the guide into an editable generator.
  const conf = all('#appearance .snippet code').find(code => code.textContent.startsWith('background_opacity '))
  const template = $('#appearance-controls')
  if (template && conf) {
    const snippet = conf.closest('.snippet')
    const controls = template.content.cloneNode(true)
    const form = $('form', controls)
    const defaults = Object.fromEntries(conf.textContent.trim().split('\n').map(s => s.split(' ')))
    const fields = all('input, select', form)
    function restore() {
      fields.forEach(field => { field.value = defaults[field.name] })
      updateConfig()
    }
    function updateConfig() {
      const rows = fields.map(field => {
        const value = field.value
        const output = $('output', field.parentNode)
        if (output) output.value = field.name === 'background_opacity' ? Math.round(value * 100) + '%' : value + ' px'
        return field.name + ' ' + value
      })
      conf.textContent = rows.join('\n')
    }
    form.addEventListener('input', updateConfig)
    form.addEventListener('change', updateConfig)
    form.addEventListener('submit', e => e.preventDefault())
    $('button', form).addEventListener('click', restore)
    snippet.prepend(controls)

    const reference = $('#reference')
    if (reference && window.vimberAppearance) {
      const checker = $('#appearance-check').content.cloneNode(true)
      const input = $('textarea', checker)
      const output = $('output', checker)
      function inspect() {
        const { count, issues } = window.vimberAppearance.inspect(input.value, document.documentElement.lang === 'zh-CN')
        const summary = issues.length
          ? t('Check these lines', '请检查以下内容')
          : !count ? t('Enter one setting per line.', '每行输入一项设置。')
          : t(count === 1 ? '1 valid setting' : count + ' valid settings', count + ' 行设置格式正确')
        output.classList.toggle('has-issues', Boolean(issues.length))
        const list = issues.slice(0, 6)
        const remaining = issues.length - list.length
        if (remaining) list.push(t(remaining === 1 ? '1 more issue below.' : remaining + ' more issues below.', '还有 ' + remaining + ' 项需要检查。'))
        output.textContent = [summary, ...list].join('\n')
      }
      input.addEventListener('input', inspect)
      $('[data-example]', checker).addEventListener('click', () => {
        input.value = conf.textContent
        inspect()
        input.focus()
      })
      $('[data-clear]', checker).addEventListener('click', () => {
        input.value = ''
        inspect()
        input.focus()
      })
      input.value = conf.textContent
      inspect()
      $('p', reference).after(checker)
    }
    restore()
  }

  const quick = $('.key-filter')
  if (quick) {
    const groups = all('.prose section')
    const field = $('input', quick)
    const instructions = $('output', quick)
    const normalize = s => shortcutQuery(s).replaceAll('command', '⌘').replaceAll('cmd', '⌘').replace(/[ +]/g, '')
    function filterKeys() {
      const query = normalize(field.value)
      let hits = 0
      for (const group of groups) {
        const rows = all('tbody tr', group)
        for (const row of rows) {
          row.hidden = !normalize(row.textContent).includes(query)
          if (!row.hidden) hits++
        }
        group.hidden = !rows.some(row => !row.hidden)
        for (const link of all('.toc a,.toc-small a')) {
          if (link.hash === '#' + group.id) link.hidden = group.hidden
        }
      }
      instructions.value = !hits ? t('Nothing found. Try “Space”.','没有匹配项，试试 Space。') :
        t(hits === 1 ? '1 shortcut' : hits + ' shortcuts', '匹配 ' + hits + ' 条')
    }
    $('button', quick).addEventListener('click', () => { field.value = ''; filterKeys(); field.focus() })
    field.addEventListener('input', filterKeys)
    field.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !e.isComposing) { field.value = ''; filterKeys() }
    })
    addEventListener('hashchange', () => { field.value = ''; filterKeys() })
    filterKeys()
  }

  const links = all('.toc a')
  if (links.length) {
    const targets = links.map(a => document.getElementById(a.hash.slice(1)))
    const update = () => {
      const index = Math.max(0, targets.findLastIndex(el => !el.hidden && el.getBoundingClientRect().top < 135))
      links.forEach((a, i) => {
        if (index === i) a.setAttribute('aria-current', 'location')
        else a.removeAttribute('aria-current')
      })
    }
    update()
    addEventListener('scroll', update, { passive: true })
  }
})()
