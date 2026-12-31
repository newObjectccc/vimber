import { commandKey, keyLabel } from './platform.js';
import { localize, tr } from './i18n.js';

function control(action) {
  const el = document.createElement('button');
  el.type = 'button';
  el.onclick = action;
  return el;
}

// Shared by the Vimber side panel and the Codex file-tab adapter. Only the
// parent receives the two opaque tickets. Changing modes creates a new frame.
export function htmlPage({ ticket, focus, failed, close, resize, readSource, commands, focusTerminal }) {
  const pane = document.createElement('section');
  pane.className = readSource ? 'html-page' : 'html-page codex-html';
  const bar = document.createElement('div');
  bar.className = 'html-page-bar';
  const status = document.createElement('span');
  status.role = 'status';
  const code = document.createElement('pre');
  code.tabIndex = 0;
  const source = control(async () => {
    if (!readSource) {
      pane.classList.toggle('source');
      return expand(false);
    }
    if (code.hidden) {
      code.hidden = false;
      surface.hidden = true;
      if (!code.textContent) {
        try { code.textContent = await readSource(ticket.id); }
        catch { return failed(); }
      }
      if (!code.hidden && pane.isConnected) code.focus();
    } else {
      code.hidden = true;
      surface.hidden = false;
      focus();
    }
    labels();
  });
  code.hidden = true;
  const scripts = control(() => {
    if (!ticket.interactive) return;
    interactive = !interactive;
    navigate();
    focus();
  });
  const zoom = control(() => expand(!expanded));
  const hint = document.createElement('kbd');
  const surface = document.createElement('div');
  surface.className = 'html-page-surface';
  scripts.className = 'html-page-interact';
  zoom.className = 'html-page-zoom';
  bar.append(source, scripts, zoom);
  pane.append(bar, status, surface);
  if (readSource) pane.append(code);

  let frame, port, timer, expanded = false, interactive = false;
  const labels = () => {
    const showingSource = !code.hidden || pane.classList.contains('source');
    scripts.hidden = !ticket.interactive || showingSource;
    pane.setAttribute('aria-label', tr('HTML preview'));
    source.textContent = showingSource ? tr('HTML preview') : tr('View source');
    source.title = showingSource ? tr('HTML preview') + (readSource ? '' : keyLabel(' · ⌘Enter')) : tr('View source');
    scripts.textContent = interactive ? tr('Stop scripts') : tr('Enable interaction');
    scripts.title = interactive ? tr('Stop scripts') : tr('Run JavaScript only if you trust this page');
    scripts.setAttribute('aria-pressed', String(interactive));
    zoom.textContent = expanded ? tr('Collapse') : tr('Expand');
    hint.textContent = expanded ? 'Esc' : keyLabel('⌘↵');
    zoom.append(hint);
    zoom.title = (expanded ? tr('Collapse') + ' · Esc' : tr('Expand') + keyLabel(' · ⌘Enter'));
    zoom.setAttribute('aria-expanded', String(expanded));
    status.textContent = pane.classList.contains('ready')
      ? tr('Only local images and links within this page can open in preview') : tr('Reading…');
    if (frame) frame.title = tr('HTML preview');
  };
  const unlisten = localize(labels);

  function expand(value) {
    expanded = value;
    pane.classList.toggle('expanded', value);
    resize?.(value);
    labels();
    if (code.hidden) focus();
    else code.focus();
  }

  function unload() {
    clearTimeout(timer);
    port?.close();
    port = null;
    frame?.remove();
    frame = null;
  }

  // The parent never touches the page's DOM. Only accept the initial port
  // from the displayed frame. No message can write to the terminal.
  function connect(event) {
    if (!frame || port || event.source !== frame.contentWindow ||
        event.data !== 'vimber:html' || event.ports.length !== 1) return;
    clearTimeout(timer);
    port = event.ports[0];
    if (commands) port.postMessage({ commands });
    port.onmessage = e => {
      if (typeof e.data?.paper === 'string') frame.style.backgroundColor = e.data.paper;
      if (e.data === 'agent') focusTerminal?.();
      if (e.data === 'close') close?.();
      if (e.data === 'escape') expanded || !close ? expand(false) : close();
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
    const { id, interactive: active } = ticket;
    frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'");
    frame.src = 'vimber-preview://localhost/' + (interactive ? active : id) + '/index.html';
    status.hidden = false;
    pane.classList.remove('ready');
    labels();
    surface.append(frame);
    timer = setTimeout(failed, 5000);
  }

  function keydown(e) {
    if (!frame || !port || e.defaultPrevented || e.isComposing || e.keyCode === 229 ||
        e.altKey || e.shiftKey || e.ctrlKey) return;
    if (!commandKey(e) && code.hidden && !pane.classList.contains('source') &&
        ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      port.postMessage(e.key);
      return;
    }
    const toggle = commandKey(e) && e.key === 'Enter';
    if (!toggle && !((expanded || close) && !commandKey(e) && e.key === 'Escape')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (!toggle && !expanded) return close();
    if (pane.classList.contains('source')) return source.click();
    expand(!expanded);
  }

  window.addEventListener('message', connect);
  navigate();
  return { pane, keydown, dispose() {
    window.removeEventListener('message', connect);
    unlisten();
    unload();
    pane.remove();
  } };
}
