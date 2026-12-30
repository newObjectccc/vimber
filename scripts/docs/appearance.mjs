// Shared parser, deliberately no filesystem, storage, accounts or IPC.
import { keyOf, KEYS, parseConfig } from '../../app/src/config.js'

const limits = {
  background_opacity: '0–1',
  background_blur: '0–100',
  font_size: '6–72',
  sidebar_width: '200–480',
  window_padding_width: '0–200',
  motion: 'auto / off',
  gpu_acceleration: 'on / off'
}

export function inspect(source, chinese = false) {
  const t = (en, zh) => chinese ? zh : en
  const seen = new Map()
  const issues = []
  let count = 0
  for (const [index, text] of source.split(/\r?\n/).entries()) {
    const name = text.match(/^\s*([^\s#]+)/)?.[1]
    if (!name) continue
    const line = index + 1
    const key = keyOf(name)
    const note = message => issues.push(t('Line ' + line + ' · ', '第 ' + line + ' 行 · ') + message)
    if (name === 'include') {
      note(t('Check included files on your Mac.', '请在 Mac 上检查引用文件。'))
    } else if (!Object.hasOwn(KEYS, key)) {
      note(t('Unknown setting. Check the name in the table.', '没有这个设置，请核对下表中的名称。'))
    } else if (parseConfig([{ text, line, file: 'appearance.conf' }]).errors.length) {
      let hint = limits[key] || '#rgb / #rrggbb'
      if (key === 'font_family') hint = t('font family name', '字体名')
      if (key === 'background_blur' || key === 'sidebar_width') hint += t(' (integer)', '（整数）')
      if (['background_blur', 'font_size', 'window_padding_width', 'selection_background'].includes(key))
        hint += ' / auto'
      note(key + ' · ' + t('Use ', '可填 ') + hint)
    } else {
      if (seen.has(key)) note(t('Overrides line ' + seen.get(key), '覆盖了第 ' + seen.get(key) + ' 行'))
      seen.set(key, line)
      count++
    }
  }
  return { count, issues }
}
