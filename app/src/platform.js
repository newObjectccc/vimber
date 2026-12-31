// Desktop WebKitGTK reports Linux on both native Linux and WSLg. Do not
// infer a desktop from Node's navigator.platform or a Pocket webview.
export const linuxDesktop = typeof window !== 'undefined'
  && /^Linux\b/i.test(window.navigator?.platform || '')
  && !/Android/i.test(window.navigator?.userAgent || '');

// Reserve neither bare Ctrl (signals, Vim) nor Super (window managers).
// A layout's right Alt may produce printable text via AltGraph.
export function commandAlias(e) {
  return linuxDesktop && e.ctrlKey && e.altKey && !e.metaKey &&
    !e.isComposing && e.keyCode !== 229 && !e.getModifierState?.('AltGraph');
}

export const commandKey = e => e.metaKey || commandAlias(e);
export const onlyCommand = e => (e.metaKey && !e.altKey && !e.ctrlKey) || commandAlias(e);

// Only format app-owned shortcuts. Leave user input and config syntax intact.
export function keyLabel(label) {
  if (!linuxDesktop || typeof label !== 'string') return label;
  return label.replaceAll('⇧⌘', '⌘⇧').replaceAll('⌘', 'Ctrl+Alt+')
    .replaceAll('⇧', 'Shift+').replaceAll('⌃', 'Ctrl+').replaceAll('⌥', 'Alt+');
}
