import { htmlPage } from './html-page.js';

// Codex removes the number gutter in tight sidebars. In both layouts the
// last rows distinguish a file reader from a path picker or search prompt.
export function htmlPane(label, edge, body, rows) {
  let bottom = rows - 1;
  while (bottom >= Math.max(3, rows - 4) && !/^esc close · c copy path/.test(body(bottom))) bottom--;
  if (bottom < Math.max(3, rows - 4)) return;
  const lines = [], wrapped = [];
  for (let y = 1; y < Math.min(bottom, 13); y++) {
    const row = body(y).replace(/\s+[↑↓]$/, '').trim().slice(0, 120);
    if (!row) continue;
    const match = /^(\d{1,7})\s+(.+)$/.exec(row);
    if (match) lines.push([+match[1], match[2]]);
    else if (row.length >= 4) wrapped.push([0, row]);
  }
  if (!lines.length && !wrapped.length) return;
  return { html:true, tab:{ label, lines:lines.length ? lines : wrapped }, edge, bottom };
}

export function htmlViewer(term, screen, documents) {
  let current, view, timer, opening = false;
  function clear() {
    const focused = view?.pane.contains(document.activeElement);
    clearTimeout(timer);
    view?.dispose();
    view = null;
    if (current?.ticket) documents.close(current.ticket.id);
    current = null;
    if (focused) term.focus();
  }

  async function open(request, attempt = 0) {
    if (opening) return;
    opening = true;
    try {
      const ticket = await documents.open(request.tab);
      if (request !== current) return documents.close(ticket.id);
      current.ticket = ticket;
      // Keep the failed tab recorded. New output must not re-open it
      // on every redraw if the file or its frame cannot be displayed.
      view = htmlPage({ ticket, focus: () => term.focus(), failed() {
        if (current !== request) return;
        view.dispose();
        view = null;
        documents.close(ticket.id);
        current.ticket = null;
      } });
      const { pane } = view;
      pane.onmousedown = e => { e.preventDefault(); e.stopPropagation(); };
      pane.onmouseup = pane.onmousemove = pane.onwheel = pane.onclick = e => e.stopPropagation();
      screen.append(pane);
      layout();
    } catch (error) {
      if (request !== current) return;
      if (error === 'pending' && attempt < 4) {
        timer = setTimeout(() => open(request, attempt + 1), 300 * 2 ** attempt);
      }
      // Leave Codex's source and controls when no file matches safely.
    } finally {
      opening = false;
      if (current && current !== request) open(current);
    }
  }

  function update(documentPane) {
    if (!documentPane) {
      if (current) clear();
      return;
    }
    const { tab, edge, bottom } = documentPane;
    if (current?.tab.label !== tab.label) {
      clear();
      current = { tab };
      open(current);
    }
    current.edge = edge;
    current.bottom = bottom;
    layout();
  }

  function layout() {
    if (!view) return;
    const { pane } = view;
    const { edge, bottom } = current;
    const layout = [edge, bottom, term.cols, term.rows].join('/');
    if (current.layout === layout) return;
    current.layout = layout;
    const x = screen.clientWidth / term.cols, y = screen.clientHeight / term.rows;
    pane.style.setProperty('--left', (edge + 2) * x + 'px');
    pane.style.setProperty('--top', y + 'px');
    const width = (term.cols - edge - 3) * x;
    pane.style.setProperty('--width', width + 'px');
    // Below a typical phone width, prevent the page from wrapping a button
    // onto one line per character. Expansion restores the native scale.
    pane.style.setProperty('--page-scale', Math.min(1, Math.max(.72, width / 320)));
    pane.style.setProperty('--height', (bottom - 1) * y + 'px');
    pane.style.setProperty('--row', y + 'px');
  }

  const keydown = e => view?.keydown(e);
  term.element.addEventListener('keydown', keydown, true);
  return { update, get active() { return !!current; }, dispose() {
    term.element.removeEventListener('keydown', keydown, true);
    clear();
  } };
}
