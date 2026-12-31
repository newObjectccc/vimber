import { commandKey, keyLabel } from './platform.js';
import { tr } from './i18n.js';
import { htmlPane, htmlViewer } from './codex-html.js';
// tmux doesn't forward local file links as OSC 8. Match the *visible* Codex
// document tab, including its selection attributes, and leave native images alone.
const MIME = { PNG: 'image/png', JPEG: 'image/jpeg', JPG: 'image/jpeg', GIF: 'image/gif', WEBP: 'image/webp' };

function selectedLabel(header, start, cols) {
  const tabs = [];
  let name = '', selected = false;
  for (let x = start; x < cols; x++) {
    const cell = header.getCell(x);
    const char = cell?.getChars() || ' ';
    if (char === '×' && name.endsWith(' ')) {
      tabs.push({ name: name.trim(), selected });
      name = '';
      selected = false;
    } else if (char !== '‹' && cell?.getWidth()) {
      name += char;
      if (char !== ' ' && (cell.isInverse() || cell.isBold())) selected = true;
    }
  }
  const active = tabs.length === 1 ? tabs : tabs.filter(t => t.selected);
  if (active.length !== 1) return;
  return active[0].name;
}

export function codexDocumentPane({ buffer, cols, rows }) {
  const b = buffer.active;
  const line = y => b.getLine(b.viewportY + y);
  const header = line(0);
  // xterm may retain cells to the right of the viewport after a resize.
  const strip = header?.translateToString(true, 0, cols);
  if (!strip?.includes('×') || !/\+\s+›\s*$/.test(strip)) return;
  // String offsets don't equal cell columns for wide characters on the left.
  let edge = cols - 1;
  while (edge >= 0 && header.getCell(edge)?.getChars() !== '│') edge--;
  // In a narrow card Codex dedicates the entire terminal to the document.
  if (cols - edge < 18 || (edge >= 0 && line(1)?.getCell(edge)?.getChars() !== '│')) return;
  const body = y => line(y)?.translateToString(true, edge + 1, cols).trim() || '';
  const label = selectedLabel(header, edge + 1, cols);
  if (!label) return;
  if (/(?:\.html?|…(?:html?|tml?|ml|tm))$/i.test(label)) return htmlPane(label, edge, body, rows);
  if (!/\.(?:png|jpe?g|gif|webp)$/i.test(label)) return;
  const match = /^(PNG|JPEG|JPG|GIF|WEBP) · ([1-9]\d{0,4}) × ([1-9]\d{0,4})$/.exec(body(1));
  if (!match) return;
  // The message can wrap. Reserve the footer and any native file actions
  // below it. Path popovers, help, copy mode etc. must reveal the real buffer.
  let message = '', end = 2;
  while (end < rows && end < 8 && !message.endsWith('terminal')) {
    const text = body(end++);
    if (text) message += (message ? ' ' : '') + text;
  }
  if (message !== 'Image preview unavailable in this terminal') return;
  let bottom = end;
  while (bottom < rows - 1 && !body(bottom)) bottom++;
  const tab = { label, format: match[1], width: +match[2], height: +match[3] };
  return { tab, edge, end, bottom };
}

export function mountCodexPreview(term, load, documents) {
  const screen = term.element.querySelector('.xterm-screen');
  const html = htmlViewer(term, screen, documents);
  const button = document.createElement('button');
  button.className = 'codex-preview';
  button.type = 'button';
  const caption = document.createElement('span');
  const shortcut = document.createElement('kbd');
  let current, url, timer, loading = false;

  function zoom(expanded) {
    button.classList.toggle('expanded', expanded);
    button.setAttribute('aria-expanded', String(expanded));
    caption.textContent = expanded ? tr('Collapse image') : tr('Enlarge image');
    shortcut.textContent = expanded ? 'Esc' : keyLabel('⌘Enter');
    caption.append(shortcut);
  }
  function clear() {
    current = null;
    clearTimeout(timer);
    button.remove();
    button.replaceChildren();
    if (url) URL.revokeObjectURL(url);
    url = null;
  }
  function position({ edge, end, bottom }) {
    const x = screen.clientWidth / term.cols, y = screen.clientHeight / term.rows;
    const width = (term.cols - edge - 3) * x;
    const { tab } = current;
    const preferred = Math.min(width, tab.width) * tab.height / tab.width + 30;
    const height = Math.min((bottom - 2) * y, Math.max((end - 2) * y, preferred));
    button.style.setProperty('--left', (edge + 2) * x + 'px');
    button.style.setProperty('--top', 2 * y + 'px');
    button.style.setProperty('--width', width + 'px');
    button.style.setProperty('--height', height + 'px');
  }
  async function show(request, attempt = 0) {
    // Holding an arrow key can change several tabs during a single IPC read.
    // Keep only one read in flight and skip intermediate selections.
    if (loading) return;
    loading = true;
    const { tab } = request;
    try {
      const data = await load(tab);
      if (request !== current) return;
      const img = new Image();
      img.alt = tab.label;
      img.draggable = false;
      url = URL.createObjectURL(new Blob([data], { type: MIME[tab.format] }));
      img.src = url;
      await img.decode();
      if (request !== current) return;
      if (img.naturalWidth !== tab.width || img.naturalHeight !== tab.height) throw Error('size');
      button.disabled = false;
      button.replaceChildren(img, caption);
    } catch (error) {
      if (request !== current) return;
      if (error === 'pending' && attempt < 4) {
        timer = setTimeout(() => show(request, attempt + 1), 300 * 2 ** attempt);
      } else {
        // Keep the CLI's own message and path actions if no match is safe.
        button.remove();
        if (url) URL.revokeObjectURL(url);
        url = null;
      }
    } finally {
      loading = false;
      if (current && current !== request) show(current);
    }
  }
  function update() {
    const pane = codexDocumentPane(term);
    html.update(pane?.html ? pane : null);
    if (!pane || pane.html) {
      if (current) clear();
      return;
    }
    const key = JSON.stringify(pane.tab);
    if (current?.key !== key) {
      clear();
      current = { key, tab: pane.tab };
      zoom(false);
      button.disabled = true;
      button.textContent = tr('Loading image…');
      screen.append(button);
      show(current);
    }
    const layout = [pane.edge, pane.end, pane.bottom, term.cols, term.rows].join('/');
    if (current.layout !== layout) {
      current.layout = layout;
      position(pane);
    }
  }

  // Keep terminal mouse reporting from turning a zoom into a second click
  // on a file link. All other agent input still belongs to xterm.
  button.onmousedown = e => { e.preventDefault(); e.stopPropagation(); };
  button.onmouseup = button.onmousemove = button.onwheel = e => e.stopPropagation();
  button.onclick = e => {
    e.stopPropagation();
    zoom(!button.classList.contains('expanded'));
    term.focus();
  };
  const keydown = e => {
    if (!button.isConnected || button.disabled || e.defaultPrevented || e.isComposing || e.keyCode === 229 ||
        e.altKey || e.shiftKey || e.ctrlKey) return;
    const expanded = button.classList.contains('expanded');
    const toggle = commandKey(e) && e.key === 'Enter';
    const dismiss = !commandKey(e) && e.key === 'Escape' && expanded;
    if (!toggle && !dismiss) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) zoom(!expanded);
  };
  term.element.addEventListener('keydown', keydown, true);
  const render = term.onRender(({ start }) => {
    if (start < 8 || current || html.active) update();
  });
  update();
  return { dispose() {
    render.dispose();
    html.dispose();
    term.element.removeEventListener('keydown', keydown, true);
    clear();
  } };
}
