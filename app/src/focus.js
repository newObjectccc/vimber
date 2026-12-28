// WKWebView on macOS may skip buttons, checkboxes and selects depending on
// system preferences. These panels expose every visible control in DOM order.
export function tabWithin(root, event) {
  if (event.key !== 'Tab' || event.defaultPrevented || event.isComposing ||
      event.metaKey || event.ctrlKey || event.altKey) return;
  const controls = [...root.querySelectorAll('button,input,select,textarea,summary,a[href],[tabindex="0"]')]
    .filter(el => !el.matches(':disabled,[tabindex="-1"]') && !el.closest('[inert]') && el.getClientRects().length);
  if (!controls.length) return;
  event.preventDefault();
  const active = controls.indexOf(document.activeElement);
  const start = event.shiftKey ? controls.length-1 : 0;
  const next = active < 0 ? start : (active + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
  const el = controls[next];
  el.focus({preventScroll:true});
  el.scrollIntoView({block:'nearest',inline:'nearest'});
  return true;
}
