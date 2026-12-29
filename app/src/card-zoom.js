import { tr } from './i18n.js';
import { W, H } from './model.js';
import { esc } from './ansi.js';
import { icon } from './plugins/ui.js';
import { ariaKeys } from './bindings/notation.js';
import { keymap, shortcut } from './bindings/runtime.js';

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
  // Only the panel is clamped. Preserve even a partially visible card's
  // fractional position, but don't fly in from several screens away.
  const sw = W * cam.s, sh = H * cam.s;
  const sx = cx - sw / 2, sy = cy - sh / 2;
  const visible = w > 0 && h > 0 && sx < width && sy < height && sx + sw > 0 && sy + sh > 0;
  return { x, y, w, h, source: visible ? { x:sx, y:sy, w:sw, h:sh } : null };
}

export function positionZoom(host, card, cam, bounds, editor = false) {
  const frame = cardFrame(card, cam, bounds);
  const { x, y, w, h } = frame;
  // The note editor lives in #win, the single terminal lives in #canvas.
  const vars = {
    left: x + (editor ? bounds.left : 0), top: y + (editor ? bounds.top : 0),
    width: w, height: h,
  };
  for (const [name, value] of Object.entries(vars)) {
    const key = '--zoom-' + name, px = value + 'px';
    if (host.style.getPropertyValue(key) !== px) host.style.setProperty(key, px);
  }
  return frame;
}

// The layer lives in canvas coordinates, even for an editor mounted in #win.
// Interpolate only the compositor transform. xterm and CodeMirror must see
// their final, unscaled cell measurements from the first frame.
export function zoomTransform({ x, y, w, h, source }, progress) {
  const t = 1 - progress;
  const dx = (source.x - x) * t, dy = (source.y - y) * t;
  const sx = progress + t * source.w / w, sy = progress + t * source.h / h;
  return `translate(${dx}px,${dy}px) scale(${sx},${sy})`;
}

export function createZoomMotion(canvas) {
  const layer = canvas.ownerDocument.createElement('div');
  const preview = canvas.ownerDocument.createElement('div');
  layer.appendChild(preview);
  layer.className = 'zoom-flight';
  layer.setAttribute('aria-hidden', 'true');
  let open, flight;

  function stop() {
    if (!flight) return;
    flight.move.cancel();
    flight.text.cancel();
    flight.fade?.cancel();
    layer.remove();
    preview.textContent = preview.dataset.title = '';
    flight = null;
  }

  function sync(card, panel, frame, style) {
    const id = card?.dataset.id;
    const previous = open;
    if (!panel && !previous) {
      if (flight && flight.id !== id) stop();
      return;
    }
    open = panel ? { id, panel, frame } : null;
    if (previous && panel) {
      // Polls update the surface in place. A resize or a different tool
      // should settle at the new bounds without replaying the entrance.
      const old = previous.frame;
      if (previous.panel !== panel || previous.id !== id || old.x !== frame.x ||
          old.y !== frame.y || old.w !== frame.w || old.h !== frame.h) stop();
      return;
    }
    const bounds = frame ?? previous.frame;
    if (!style || !bounds.source || !id || (previous && previous.id !== id)) return stop();
    const target = panel ? 1 : 0;
    let from = 1 - target;
    if (flight?.id === id) {
      // Sample just once on reversal, including the easing already applied.
      const progress = flight.move.effect.getComputedTiming().progress ?? 0;
      from = flight.from + (flight.target - flight.from) * progress;
    }
    stop();
    const distance = Math.abs(target - from);
    if (distance < .01) return;
    const { x, y, w, h } = bounds;
    Object.assign(layer.style, { left:x+'px', top:y+'px', width:w+'px', height:h+'px' });
    // Carry only the visible card preview, never clone a running terminal,
    // editor, input, or a canvas full of previews.
    preview.dataset.title = card.querySelector('.title')?.textContent.slice(0, 160) ?? '';
    const body = card.querySelector('.body, .md-excerpt');
    const lines = [];
    for (let line = body?.firstElementChild; line && lines.length < 10; line = line.nextElementSibling)
      lines.push(line.textContent.slice(0, 140));
    preview.textContent = lines.join('\n');
    canvas.appendChild(layer);
    const duration = Math.round((style.duration + (panel ? 42 : 12)) * Math.sqrt(distance));
    const easing = panel ? style.ease : 'cubic-bezier(.32,.1,.24,1)';
    // Blend into the original card at the small end of the path, even
    // when a reversal starts halfway through that blend.
    const revealAt = .12;
    const pose = p => ({ transform: zoomTransform(bounds, p), opacity: Math.min(1, p / revealAt) });
    const frames = [pose(from), pose(target)];
    const reveal = (revealAt - from) / (target - from);
    if (reveal > 0 && reveal < 1) frames.splice(1, 0, { ...pose(revealAt), offset:reveal });
    const move = layer.animate(frames, { duration, easing, fill:'both' });
    // Hand off at the same bounds without superimposing two sets of glyphs.
    const text = preview.animate([{ opacity:1 }, { opacity:0 }],
      { delay:duration * (panel ? .52 : .47), duration:duration * .14, fill:'forwards' });
    const fade = panel?.animate([{ opacity:0 }, { opacity:1 }],
      { delay:duration * .66, duration:duration * .34, fill:'backwards' });
    flight = { id, move, text, fade, from, target };
    move.onfinish = () => { if (flight?.move === move) stop(); };
  }
  return { sync, stop };
}

function keyAttrs(id) {
  const names = keymap.byId.get(id).keys.map(ariaKeys).filter(Boolean).join(' ');
  return names ? ` aria-keyshortcuts="${esc(names)}"` : '';
}

export function zoomButton() {
  const label = esc(shortcut('canvas.zoom',false,''));
  return `<button class="card-expand" type="button" tabindex="-1" aria-label="${tr('Zoom card')}"${keyAttrs('canvas.zoom')} title="${tr('Zoom card{0}', label ? ' · ' + label : '')}">${icon('expand', 14)} ${label}</button>`;
}

export function zoomHeader(title, label, status, preview = '') {
  return `<span class="zoom-tool">${icon('terminal', 15)}${esc(label)}</span>
    <strong class="zoom-title" title="${esc(title)}">${esc(title)}</strong><span class="spacer"></span>
    <span class="zoom-status">${status}</span>${preview}
    <button type="button" data-zoom="full" title="${tr('Switch to full view')}" aria-label="${tr('Switch to full view')}">${icon('expand', 15)}</button>
    <button type="button" data-zoom="close" title="${tr('Collapse to canvas')}"${keyAttrs('app.back')}>${tr('{0}Collapse', icon('contract', 15))} <kbd>${esc(shortcut('app.back',false,''))}</kbd></button>`;
}
