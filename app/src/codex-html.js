import { localize, tr } from './i18n.js';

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

function control(action) {
  const el = document.createElement('button');
  el.type = 'button';
  el.onclick = action;
  return el;
}

export function htmlViewer(term, screen, documents) {
  const pane = document.createElement('section');
  pane.className = 'codex-html';
  const bar = document.createElement('div');
  bar.className = 'codex-html-bar';
  const status = document.createElement('span');
  status.role = 'status';
  const source = control(() => {
    pane.classList.toggle('source');
    expand(false);
  });
  const scripts = control(() => {
    if (!current?.ticket?.interactive) return;
    interactive = !interactive;
    navigate();
    term.focus();
  });
  const zoom = control(() => expand(!expanded));
  const hint = document.createElement('kbd');
  const surface = document.createElement('div');
  surface.className = 'codex-html-surface';
  scripts.className = 'codex-html-interact';
  zoom.className = 'codex-html-zoom';
  bar.append(source, scripts, zoom);
  pane.append(bar, status, surface);

  let current, frame, port, timer, opening = false, expanded = false, interactive = false;
  const labels = () => {
    const code = pane.classList.contains('source');
    pane.setAttribute('aria-label', tr('HTML preview'));
    source.textContent = code ? tr('HTML preview') : tr('View source');
    source.title = code ? tr('HTML preview') + ' · ⌘Enter' : tr('View source');
    scripts.textContent = interactive ? tr('Stop scripts') : tr('Enable interaction');
    scripts.title = interactive ? tr('Stop scripts') : tr('Run JavaScript only if you trust this page');
    scripts.setAttribute('aria-pressed', String(interactive));
    zoom.textContent = expanded ? tr('Collapse') : tr('Expand');
    hint.textContent = expanded ? 'Esc' : '⌘↵';
    zoom.append(hint);
    zoom.title = (expanded ? tr('Collapse') + ' · Esc' : tr('Expand') + ' · ⌘Enter');
    zoom.setAttribute('aria-expanded', String(expanded));
    status.textContent = pane.classList.contains('ready')
      ? tr('Only local images and links within this page can open in preview') : tr('Reading…');
    if (frame) frame.title = tr('HTML preview');
  };
  const unlisten = localize(labels);

  function expand(value) {
    expanded = value;
    pane.classList.toggle('expanded', value);
    labels();
    term.focus();
  }

  function unload() {
    clearTimeout(timer);
    port?.close();
    port = null;
    frame?.remove();
    frame = null;
  }

  function clear() {
    const focused = pane.contains(document.activeElement);
    unload();
    pane.remove();
    if (current?.ticket) documents.close(current.ticket.id);
    current = null;
    if (focused) term.focus();
  }

  // The parent never touches the page's DOM. Only accept the initial port
  // from the displayed frame. No message can write to the terminal.
  function connect(event) {
    if (!frame || port || event.source !== frame.contentWindow ||
        event.data !== 'vimber:html' || event.ports.length !== 1) return;
    clearTimeout(timer);
    port = event.ports[0];
    port.onmessage = e => {
      if (typeof e.data?.paper === 'string') frame.style.backgroundColor = e.data.paper;
      if (e.data === 'escape') expand(false);
      if (e.data === 'zoom') expand(!expanded);
      if (e.data === 'blocked') {
        clearTimeout(timer);
        status.hidden = false;
        timer = setTimeout(() => { status.hidden = true; }, 3000);
      }
    };
    status.hidden = true;
    pane.classList.add('ready');
    labels();
  }

  function navigate() {
    unload();
    const { id, interactive: active } = current.ticket;
    frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'");
    frame.src = 'vimber-preview://localhost/' + (interactive ? active : id) + '/index.html';
    scripts.hidden = !active;
    status.hidden = false;
    pane.classList.remove('ready');
    labels();
    surface.append(frame);
    timer = setTimeout(() => {
      // Keep the failed tab recorded. A blinking cursor or new output in
      // the chat must not re-open a failed preview on every redraw.
      unload();
      pane.remove();
      documents.close(current.ticket.id);
      current.ticket = null;
    }, 5000);
  }

  async function open(request, attempt = 0) {
    if (opening) return;
    opening = true;
    try {
      const ticket = await documents.open(request.tab);
      if (request !== current) return documents.close(ticket.id);
      current.ticket = ticket;
      navigate();
    } catch (error) {
      if (request !== current) return;
      if (error === 'pending' && attempt < 4) {
        timer = setTimeout(() => open(request, attempt + 1), 300 * 2 ** attempt);
      } else {
        // Leave Codex's own source and controls when no file matches safely.
        pane.remove();
      }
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
      expanded = interactive = false;
      pane.className = 'codex-html';
      status.hidden = false;
      labels();
      screen.append(pane);
      open(current);
    }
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

  function keydown(e) {
    if (!frame || !port || e.defaultPrevented || e.isComposing || e.keyCode === 229 ||
        e.altKey || e.shiftKey || e.ctrlKey) return;
    if (!e.metaKey && !pane.classList.contains('source') &&
        ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      port.postMessage(e.key);
      return;
    }
    const toggle = e.metaKey && e.key === 'Enter';
    if (!toggle && !(expanded && !e.metaKey && e.key === 'Escape')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (pane.classList.contains('source')) return source.click();
    expand(!expanded);
  }

  pane.onmousedown = e => { e.preventDefault(); e.stopPropagation(); };
  pane.onmouseup = pane.onmousemove = pane.onwheel = pane.onclick = e => e.stopPropagation();
  window.addEventListener('message', connect);
  term.element.addEventListener('keydown', keydown, true);
  return { update, get active() { return !!current; }, dispose() {
    window.removeEventListener('message', connect);
    term.element.removeEventListener('keydown', keydown, true);
    unlisten();
    clear();
  } };
}
