import { W, H } from './model.js';
import { drawRegion } from './canvas-dom.js';
import { createHighlight, motionStyle } from './motion-style.js';
import { createZoomMotion } from './card-zoom.js';

const EASE = motionStyle().ease;
const translate = (x, y) => 'translate(' + x + 'px,' + y + 'px)';

// Motion is presentation only. Every key commits its target immediately.
// Use the same timing for the camera and cursor so their translations cancel
// when the cursor moves along a screen edge. Never fly through another board.
export function travel(previous, next, gap, style = motionStyle()) {
  if (!previous || previous.ws !== next.ws || previous.width !== next.width || previous.height !== next.height) {
    return { camera: 0, cursor: 0 };
  }
  const ratio = Math.max(previous.scale / next.scale, next.scale / previous.scale);
  const zoom = ratio > 1.001;
  if (ratio > 3.5 || !previous.id || !next.id) return { camera: 0, cursor: 0 };
  const dx = previous.x - next.x, dy = previous.y - next.y;
  const distance = Math.max(Math.abs(previous.cx - next.cx) / W, Math.abs(previous.cy - next.cy) / H);
  const limit = distance <= 1.55 ? style.duration : Math.min(210, style.duration + 10 + distance * 12);
  const ms = zoom ? 180 : Math.round(Math.min(limit, Math.max(42, gap * 1.1)));
  const timing = { camera: ms, cursor: ms };
  if (!zoom && (Math.abs(dx) > next.width * .85 || Math.abs(dy) > next.height * .85)) {
    // The intervening viewports are culled. Bring in just the destination
    // along the direction of travel, starting the ring at its old screen
    // position. No intermediate cards or per-frame layout reads are needed.
    const fraction = 1 / Math.max(1, Math.hypot(dx, dy) / 180,
      Math.abs(dx) / (next.width * .2), Math.abs(dy) / (next.height * .2));
    const x = next.x + dx * fraction, y = next.y + dy * fraction;
    timing.arrival = { x, y,
      cx: (previous.x + previous.cx * previous.scale - x) / next.scale,
      cy: (previous.y + previous.cy * previous.scale - y) / next.scale };
  }
  return timing;
}

export function createMotion(doc, availability) {
  const $ = id => doc.getElementById(id);
  const world = $('world'), cursor = $('cursor'), win = $('win');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const highlight = createHighlight(cursor);
  const cardZoom = createZoomMotion($('canvas'));
  let style = motionStyle();
  const effects = new Map();
  win.style.setProperty('--motion-ease', EASE);
  let configured = true, enabled, previous, lastMove = -Infinity, surface, priorRegion, region, panUntil, moveTime;
  function update() {
    enabled = configured && !reduce.matches && !doc.hidden;
    win.classList.toggle('motion', enabled);
    availability(enabled, !configured ? 'off' : reduce.matches ? 'reduce' : '');
    if (!enabled) {
      cardZoom.stop();
      highlight.stop();
      for (const effect of effects.values()) effect.cancel();
      effects.clear();
      previous = null;
      priorRegion = null;
      lastMove = -Infinity;
    }
  }
  reduce.addEventListener('change', update);
  doc.addEventListener('visibilitychange', update);
  update();

  function cancel(el) {
    effects.get(el)?.cancel();
    effects.delete(el);
  }
  function enter(el, from, duration, transform = 'none', easing = EASE) {
    cancel(el);
    if (!enabled) return;
    const to = from.opacity == null ? { transform } : { opacity: 1, transform };
    const effect = el.animate([from, to], { duration, easing });
    effects.set(el, effect);
    effect.onfinish = () => {
      if (effects.get(el) === effect) effects.delete(el);
    };
  }
  function place(el, transform, ms) {
    if (el.destination === transform) return;
    if (effects.has(el)) cancel(el);
    el.destination = transform;
    el.style.transitionDuration = (enabled ? ms : 0) + 'ms';
    el.style.transform = transform;
  }

  function canvas(ws, cam, size, card) {
    const { width, height } = size;
    const x = width / 2 - cam.x * cam.s, y = height / 2 - cam.y * cam.s;
    const next = { ws, width, height, x, y, scale: cam.s, id: card?.id, cx: card?.x, cy: card?.y };
    if (!card) cursor.hidden = true;
    const now = performance.now();
    if (previous && previous.ws === ws && previous.width === width && previous.height === height &&
        previous.x === x && previous.y === y && previous.scale === cam.s &&
        previous.id === next.id && previous.cx === next.cx && previous.cy === next.cy) {
      if (now >= panUntil) priorRegion = null;
      return;
    }
    // Once the camera or selection moves, a returning layer has no valid anchor.
    if (previous) cardZoom.stop();
    const timing = travel(previous, next, now - lastMove, style);
    if (enabled && timing.cursor && previous.scale === next.scale) {
      cancel(cursor.firstElementChild);
      highlight.play(style, next.cx - previous.cx, next.cy - previous.cy, timing.cursor);
    } else highlight.stop();
    // Retain the outgoing viewport through a zoom or half-page pan. There is
    // no timer: the next input or snapshot retires the old cells.
    const arrival = enabled && timing.arrival;
    priorRegion = enabled && timing.camera && !arrival ? region : null;
    panUntil = now + timing.camera;
    region = drawRegion(cam, size);
    moveTime = arrival ? 0 : timing.cursor;
    if (previous) lastMove = now;
    previous = next;
    const scale = ' scale(' + cam.s + ')';
    place(world, translate(x, y) + scale, arrival ? 0 : timing.camera);
    if (card) {
      cursor.hidden = false;
      place(cursor, translate(card.x, card.y), moveTime);
      if (arrival) {
        // Keep the board transform-only. Fading the entire layer can force
        // an offscreen composite of every terminal preview in the viewport.
        enter(world, { transform: translate(arrival.x, arrival.y) + scale }, timing.camera, world.destination, style.ease);
        enter(cursor, { transform: translate(arrival.cx, arrival.cy), opacity: .65 }, timing.cursor, cursor.destination, style.ease);
      }
    }
  }

  function position(el, card) {
    // Changing the focused project rebases every visible layer at once.
    // Move cards in lockstep with the camera on that coordinate change.
    const ms = el.destination && previous && el.surface === previous.ws
      ? (card.id === previous.id ? moveTime : style.duration) : 0;
    el.surface = previous?.ws;
    place(el, 'translate(' + card.x + 'px,' + card.y + 'px)', ms);
  }

  function nearby(card) {
    return region(card) || !!priorRegion?.(card);
  }

  function panel(next, card) {
    if (surface === next) return;
    const old = surface;
    surface = next;
    highlight.stop();
    if (next !== 'canvas') { previous = null; lastMove = -Infinity; }
    for (const el of effects.keys()) cancel(el);
    if (!enabled || !old) return;
    if (next === 'canvas') {
      if (card) enter(cursor.firstElementChild, { opacity: .5, transform: 'scale(1.035)' }, 142);
      return;
    }
    if (next === 'read' && old === 'canvas') {
      enter($('reader'), { opacity: .58, transform: 'translateY(7px) scale(.986)' }, 148);
    } else if (next === 'read') {
      changePage(0);
    } else if (next === 'station') {
      enter($('station'), { opacity: .72, transform: 'translateY(6px)' }, 138);
    } else {
      // Do not transform xterm: its cell measurements control the real PTY.
      enter($('tabs'), { opacity: .7, transform: 'translateY(-4px)' }, 104);
    }
  }

  function changePage(direction) {
    cancel($('reader'));
    stopScroll();
    enter($('readScroll'), { opacity: .72, transform: 'translateX(' + direction * 16 + 'px)' }, 114);
  }

  // scrollTop and follow/search state are final before this runs. Interpolate
  // only the pixels, carrying the unfinished distance into the next motion.
  const output = $('readOutput'), body = $('readScroll');
  const stopScroll = () => cancel(output);
  body.addEventListener('wheel', stopScroll, { passive: true });
  body.addEventListener('pointerdown', stopScroll);
  function scroll(from) {
    if (!enabled || body.scrollTop === from) return;
    const height = body.clientHeight, top = body.scrollTop, end = body.scrollHeight - height;
    // Avoid compositing an enormous layer for very long terminal histories.
    if (end > 32768 || !CSS.supports('overflow', 'clip')) return stopScroll();
    const running = effects.has(output);
    const matrix = running ? getComputedStyle(output).transform : 'none';
    const carry = matrix === 'none' ? 0 : new DOMMatrixReadOnly(matrix).m42;
    const limit = Math.min(400, height / 2);
    const distance = Math.max(top - end, -limit, Math.min(top, limit, top - from + carry));
    cancel($('reader'));
    cancel(body);
    enter(output, { transform: 'translateY(' + distance + 'px)', opacity: 1 }, running ? 62 : Math.abs(distance) > 48 ? 136 : 88);
  }

  function snap() {
    highlight.stop();
    previous = null;
    lastMove = -Infinity;
    for (const el of [world, cursor, world.querySelector('.card.cur')]) {
      if (!el) continue;
      for (const a of el.getAnimations()) {
        if (a.effect?.getTiming().iterations !== Infinity) a.finish();
      }
    }
  }
  function configure(value, id) {
    const next = motionStyle(id);
    if (style !== next) highlight.stop();
    style = next;
    win.style.setProperty('--travel-ease', style.ease);
    configured = value !== 'off';
    update();
  }
  function zoom(card, surface, frame, requested) {
    // An editor restored after a template or file picker is already open.
    // Register its bounds for the return without replaying its entrance.
    const animate = enabled && (!surface || requested);
    cardZoom.sync(card, surface, frame, animate ? style : null);
  }
  return { canvas, position, nearby, panel, zoom, changePage, scroll, stopScroll, snap, configure };
}
