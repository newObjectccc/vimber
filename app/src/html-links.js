import { onlyCommand } from './platform.js';
// A terminal cell index is not a string offset. Preserve the column map for
// CJK, emoji, combining characters and soft wraps. This is only a UI hint.
// The host independently resolves and authorizes every file on activation.
export function htmlLinksAt(term, y) {
  const b = term.buffer.active;
  const row = n => b.getLine(b.viewportY + n);
  let start = y, end = y;
  while (start > 0 && y - start < 12 && row(start)?.isWrapped) start--;
  while (end + 1 < term.rows && end - start < 12 && row(end + 1)?.isWrapped) end++;
  const lines = [];
  for (let n = start; n <= end; n++) {
    const line = row(n);
    if (!line) return [];
    lines.push(line);
  }
  if (!/\.html?/i.test(lines.map(l => l.translateToString(false, 0, term.cols)).join(''))) return [];
  let text = '';
  const at = [];
  for (const [i, line] of lines.entries()) {
    for (let x = 0; x < term.cols; x++) {
      const cell = line.getCell(x);
      if (!cell?.getWidth()) continue;
      const s = cell.getChars() || ' ';
      for (let k = 0; k < s.length; k++) at.push({ x, y:start + i, width:cell.getWidth() });
      text += s;
    }
  }
  const links = [];
  const add = (index, link, length = link.length) => {
    if (!length || !/\.html?(?:[?#].*)?$/i.test(link) || /^(?:\/\/|[a-z][\w+.-]*:(?!\/\/\/))/i.test(link) ||
        (link.includes(':') && !link.startsWith('file:///'))) return;
    const a = at[index], b = at[index + length - 1];
    if (!a || !b || a.y > y || b.y < y) return;
    links.push({ link, left:a.y === y ? a.x : 0, right:b.y === y ? b.x + b.width : term.cols });
  };
  // A whole Markdown destination may include spaces. Never activate a
  // Markdown label which looks like a path but points somewhere else.
  for (const match of text.matchAll(/\[[^\]]*\]\(\s*<?((?:[^<>()]|\([^()]*\))*?)>?\s*\)/g)) {
    const start = match.index + match[0].indexOf(match[1], match[0].indexOf('](') + 2);
    add(start, match[1]);
    add(match.index + 1, match[1], match[0].indexOf('](') - 1);
    text = text.slice(0, match.index) + ' '.repeat(match[0].length) + text.slice(match.index + match[0].length);
  }
  for (const match of text.matchAll(/[^\s"'`<>()（）【】。，、；：]+/g)) {
    add(match.index, match[0].replace(/[,;.!]+$/, ''));
  }
  return links;
}

// Some CLIs render only a colored link label. Compare that exact run with
// Markdown titles recovered from the bound session, never infer a filename.
export function labelAt(term, x, y) {
  const b = term.buffer.active;
  const row = b.getLine(b.viewportY + y);
  const cell = row?.getCell(x);
  if (!cell || (!cell.isUnderline() && cell.isFgDefault())) return;
  const same = c => c && c.isUnderline() === cell.isUnderline() &&
    c.getFgColorMode() === cell.getFgColorMode() && c.getFgColor() === cell.getFgColor();
  let start = x, end = x + 1;
  while (start && same(row.getCell(start - 1))) start--;
  while (end < term.cols && same(row.getCell(end))) end++;
  const label = row.translateToString(true, start, end).trim();
  if (label.length >= 2 && label.length <= 120 && !label.includes('://')) return label;
}

export function mountHtmlLinks(term, codex, open, resolveLabel) {
  const host = term.element, screen = host.querySelector('.xterm-screen');
  const line = document.createElement('div');
  line.className = 'html-link-mark';
  let cached, press;
  function clear() {
    cached = null;
    line.remove();
    host.classList.remove('over-html');
  }
  function point(e) {
    if (e.shiftKey || (!onlyCommand(e) && (e.altKey || e.ctrlKey || codex)) ||
        e.target.closest?.('.html-page,.codex-preview')) return;
    const rect = screen.getBoundingClientRect();
    const width = rect.width / term.cols, height = rect.height / term.rows;
    const x = Math.floor((e.clientX - rect.left) / width), y = Math.floor((e.clientY - rect.top) / height);
    if (x < 0 || y < 0 || x >= term.cols || y >= term.rows) return;
    return { x, y, width, height };
  }
  function hit(e) {
    const cell = point(e);
    if (!cell) return;
    const { x, y, width, height } = cell;
    if (cached?.y !== y) cached = { y, links:htmlLinksAt(term, y) };
    const item = cached.links.find(l => x >= l.left && x < l.right);
    if (!item) return;
    line.style.cssText = 'left:' + item.left * width + 'px;top:' + ((y + 1) * height - 2) +
      'px;width:' + (item.right - item.left) * width + 'px';
    if (!line.isConnected) screen.append(line);
    host.classList.add('over-html');
    return item.link;
  }
  function click(e) {
    if (e.button || e.detail > 1 || term.hasSelection()) return;
    const cell = point(e);
    if (!cell) return;
    const label = labelAt(term, cell.x, cell.y);
    if (label) resolveLabel(label);
  }
  function pointer(e) {
    if (e.type === 'mousemove') {
      if (e.buttons || !hit(e)) {
        line.remove();
        host.classList.remove('over-html');
      }
      return;
    }
    if (e.button !== 0) return;
    if (e.type === 'mousedown') {
      cached = null;
      press = hit(e);
      if (!press) return;
    } else if (!press) return;
    // Keep a link click out of tmux mouse reporting, including mouseup.
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'mouseup') {
      const link = press;
      press = null;
      cached = null;
      const activate = link === hit(e);
      clear();
      if (activate) open(link);
    }
  }
  const render = term.onRender(({ start, end }) => {
    if (cached && start <= cached.y && end >= cached.y) clear();
  });
  for (const type of ['mousemove','mousedown','mouseup']) host.addEventListener(type, pointer, true);
  host.addEventListener('mouseleave', clear);
  host.addEventListener('click', click);
  return () => {
    clear();
    render.dispose();
    for (const type of ['mousemove','mousedown','mouseup']) host.removeEventListener(type, pointer, true);
    host.removeEventListener('mouseleave', clear);
    host.removeEventListener('click', click);
  };
}
