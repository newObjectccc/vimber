// Runs in the sandbox before page scripts. The only messages the viewer
// understands concern its own display. No terminal input or native commands.
(() => {
  const { port1, port2 } = new MessageChannel();
  const send = port1.postMessage.bind(port1);
  let commands;
  // xterm keeps focus while reading, including its native tab & path keys.
  port1.onmessage = ({ data }) => {
    if (data?.commands) {
      commands = data.commands;
      return;
    }
    const page = Math.max(40, innerHeight - 48);
    if (data === 'Home') scrollTo(0, 0);
    if (data === 'End') scrollTo(0, document.documentElement.scrollHeight);
    if (data === 'PageUp' || data === 'PageDown') scrollBy(0, data === 'PageUp' ? -page : page);
    if (data === 'ArrowUp' || data === 'ArrowDown') scrollBy(0, data === 'ArrowUp' ? -40 : 40);
  };
  parent.postMessage('vimber:html', '*', [port2]);
  // WebKit leaves the scrollbar gutter transparent. Match the page's
  // opaque paper color, retaining white for unstyled documents.
  function paper() {
    for (const node of [document.documentElement, document.body]) {
      const color = node && getComputedStyle(node).backgroundColor;
      if (color?.startsWith('rgb(')) return send({ paper:color });
    }
    send({ paper:'white' });
  }
  addEventListener('load', paper, { once:true });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paper);
  // Reports often wrap screenshots in a "full size" link. Keep the image
  // inside the sandbox so closing it preserves the report and its scroll.
  const base = new URL('.', location.href).href;
  let picture;
  addEventListener('keydown', e => {
    // On WebKit the focused node can still be the document body. Do not
    // let the same Escape reach a drawer or selection in the report.
    if (!picture?.open || e.key !== 'Escape' || e.isComposing) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    picture.close();
  }, true);
  addEventListener('click', e => {
    const link = e.target.closest?.('a[href],area[href]');
    if (!link || link.getAttribute('href').startsWith('#')) return;
    e.preventDefault();
    const url = link.href;
    if (typeof url !== 'string' || !url.startsWith(base) || !/\.(png|jpe?g|gif|webp)(?:[?#]|$)/i.test(url)) {
      send('blocked');
      return;
    }
    const dialog = document.createElement('dialog');
    const image = new Image();
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Esc ×';
    close.style.cssText = 'position:fixed;top:8px;right:8px;padding:6px 10px;background:#222;color:white;border:0;border-radius:5px;cursor:pointer';
    dialog.style.cssText = 'padding:0;border:0;max-width:100%;max-height:100%;background:#222';
    image.style.cssText = 'display:block;width:auto;height:auto;max-height:none;max-width:none';
    image.alt = link.textContent.trim();
    image.onerror = () => { dialog.close(); send('blocked'); };
    image.src = url;
    dialog.append(image, close);
    dialog.onclick = () => dialog.close();
    dialog.onclose = () => {
      if (picture === dialog) picture = null;
      dialog.remove();
    };
    document.body.append(dialog);
    picture = dialog;
    dialog.showModal();
  }, true);
  addEventListener('keydown', e => {
    if (!e.isTrusted || e.defaultPrevented || e.isComposing || e.repeat ||
        e.altKey || e.ctrlKey || e.shiftKey) return;
    if (e.key === 'Escape' && !e.metaKey && !document.querySelector('dialog[open]')) send('escape');
    if (e.key === 'Enter' && e.metaKey) {
      e.preventDefault();
      send('zoom');
    }
    // Once the reader clicks inside the frame, these keys no longer bubble
    // to the host. Only return the two known actions, never the keystroke.
    if (e.metaKey && commands && /^[a-z]$/i.test(e.key)) {
      const key = '⌘' + e.key.toLowerCase();
      if (commands.agent === key || commands.close === key) {
        e.preventDefault();
        send(commands.agent === key ? 'agent' : 'close');
      }
    }
  });
})();
