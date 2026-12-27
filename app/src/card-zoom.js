import { W, H } from './model.js';
import { esc } from './ansi.js';
import { icon } from './plugins/ui.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// The terminal needs actual CSS pixels, independent of canvas zoom. Project
// only the anchor; never move a card, pan the camera or scale the PTY surface.
export function cardFrame(card, cam, { width, height }) {
  const margin = Math.min(14, Math.floor(Math.min(width, height) / 12));
  const top = Math.min(68, Math.floor(height / 6));
  const w = Math.min(width - 2 * margin, clamp(Math.round(width * .63), 714, 900));
  const h = Math.min(height - top - margin, clamp(Math.round(height * .61), 408, 576));
  const cx = width / 2 + (card.x + W / 2 - cam.x) * cam.s;
  const cy = height / 2 + (card.y + H / 2 - cam.y) * cam.s;
  const x = clamp(Math.round(cx - w / 2), margin, width - margin - w);
  const y = clamp(Math.round(cy - h / 2), top, height - margin - h);
  const inset = (gap, extent) => Math.round(clamp(gap, 0, extent * .9));
  return { x, y, w, h, clip: [
    inset(cy - y - H * cam.s / 2, h), inset(x + w - cx - W * cam.s / 2, w),
    inset(y + h - cy - H * cam.s / 2, h), inset(cx - x - W * cam.s / 2, w),
  ] };
}

export function positionZoom(host, card, cam, bounds, editor = false) {
  const { x, y, w, h, clip } = cardFrame(card, cam, bounds);
  // The note editor lives in #win, the single terminal lives in #canvas.
  const vars = {
    left: x + (editor ? bounds.left : 0), top: y + (editor ? bounds.top : 0),
    width: w, height: h, clip: clip.join('px '),
  };
  for (const [name, value] of Object.entries(vars)) {
    const key = '--zoom-' + name, px = value + 'px';
    if (host.style.getPropertyValue(key) !== px) host.style.setProperty(key, px);
  }
}

export const zoomButton = `<button class="card-expand" type="button" tabindex="-1" aria-label="放大卡片" aria-keyshortcuts="Shift+Z" title="放大卡片 · Shift+Z">${icon('expand', 14)} Z</button>`;

export function zoomHeader(title, label, status) {
  return `<span class="zoom-tool">${icon('terminal', 15)}${esc(label)}</span>
    <strong class="zoom-title" title="${esc(title)}">${esc(title)}</strong><span class="spacer"></span>
    <span class="zoom-status">${status}</span>
    <button type="button" data-zoom="full" title="切换到完整视图" aria-label="切换到完整视图">${icon('expand', 15)}</button>
    <button type="button" data-zoom="close" title="收起回到画布" aria-keyshortcuts="Meta+;">${icon('contract', 15)}收起 <kbd>⌘;</kbd></button>`;
}
