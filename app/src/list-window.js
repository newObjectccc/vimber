// Offsets are in scroll-content coordinates. Keep one viewport on either
// side to absorb trackpad bursts. An entirely offscreen group mounts no rows.
export function rowWindow(count, pitch, top, height) {
  if (!height || !pitch || !count) return [0, 0];
  if (top >= count * pitch + height || top <= -2 * height) return [0, 0];
  // Shift the spare rows to the other end at a boundary. Short reversals
  // then keep the very same window, particularly at the start of a list.
  const span = Math.min(count, Math.ceil(3 * height / pitch));
  const first = Math.max(0, Math.min(count - span, Math.floor((top - height) / pitch)));
  return [first, first + span];
}

// Growing a viewport can clamp the previous keyboard position at the end
// before ResizeObserver runs. Treat that clamp as part of the same jump.
export function followingRow(list, lastReveal) {
  if (lastReveal == null) return false;
  const top = list.scrollTop;
  return top === lastReveal || (top < lastReveal && list.scrollHeight - list.clientHeight - top <= 1);
}

// Keep an aligned row aligned across fractional CSS and device pixels.
export function rowPosition(offset, pitch) {
  const pos = offset / pitch;
  return Math.abs(offset - Math.round(pos) * pitch) < .5 ? Math.round(pos) : pos;
}

// Keyboard navigation reveals the nearest edge without scrolling the window
// or the other list. Reserve room for the project's sticky heading.
export function revealRow(list, top, height, inset = 0) {
  const offset = list.scrollTop, viewport = list.getBoundingClientRect().height;
  if (top < offset + inset) list.scrollTop = Math.floor(top - inset);
  else if (top + height > offset + viewport) {
    list.scrollTop = Math.ceil(top + height - viewport);
  }
}

// Reuse overlapping DOM nodes (including the menu anchor) as a window moves.
export function reconcile(parent, children) {
  const keep = new Set(children);
  for (let el = parent.firstElementChild; el;) {
    const next = el.nextElementSibling;
    if (!keep.has(el)) el.remove();
    el = next;
  }
  let next = parent.firstElementChild;
  for (const el of children) {
    if (el === next) next = el.nextElementSibling;
    else parent.insertBefore(el, next);
  }
}
