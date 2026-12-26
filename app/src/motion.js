import { W, H } from './model.js';
import { drawRegion } from './canvas-dom.js';

const EASE = 'cubic-bezier(.2,.82,.22,1)';

// Motion is presentation only. Every key commits its target immediately.
// Use the same timing for the camera and cursor so their translations cancel
// when the cursor moves along a screen edge. Never fly through another board.
export function travel(previous, next, gap) {
  if (!previous || previous.ws !== next.ws || previous.width !== next.width || previous.height !== next.height) {
    return { camera: 0, cursor: 0 };
  }
  const ratio = Math.max(previous.scale / next.scale, next.scale / previous.scale);
  const zoom = ratio > 1.001;
  const far = zoom ? ratio > 3.5 :
    Math.abs(next.x - previous.x) > next.width * .85 || Math.abs(next.y - previous.y) > next.height * .85;
  const adjacent = Math.abs(previous.cx - next.cx) <= W * 1.35 && Math.abs(previous.cy - next.cy) <= H * 1.55;
  const movingCard = next.id && previous.id === next.id && (previous.cx !== next.cx || previous.cy !== next.cy);
  if (far || (previous.id !== next.id && !adjacent)) return { camera: 0, cursor: 0 };
  const ms = zoom ? 180 : Math.round(Math.min(136, Math.max(42, gap * 1.1)));
  return { camera: ms, cursor: movingCard || adjacent ? ms : 0 };
}

export function createMotion(doc) {
  const $ = id => doc.getElementById(id);
  const world = $('world'), cursor = $('cursor'), win = $('win');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const effects = new Map();
  win.style.setProperty('--motion-ease', EASE);
  let configured = true, enabled, previous, lastMove = -Infinity, surface, priorRegion, region, panUntil, moveTime;
  function update() {
    enabled = configured && !reduce.matches && !doc.hidden;
    win.classList.toggle('motion', enabled);
    if (!enabled) {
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
  function enter(el, from, duration) {
    cancel(el);
    if (!enabled) return;
    const effect = el.animate([from, { opacity: 1, transform: 'none' }], { duration, easing: EASE });
    effects.set(el, effect);
    effect.onfinish = () => {
      if (effects.get(el) === effect) effects.delete(el);
    };
  }
  function place(el, transform, ms) {
    if (el.destination === transform) return;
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
    const timing = travel(previous, next, now - lastMove);
    // Retain the outgoing viewport through a zoom or half-page pan. There is
    // no timer: the next input or snapshot retires the old cells.
    priorRegion = enabled && timing.camera ? region : null;
    panUntil = now + timing.camera;
    region = drawRegion(cam, size);
    moveTime = timing.cursor;
    if (previous) lastMove = now;
    previous = next;
    place(world, 'translate(' + x + 'px,' + y + 'px) scale(' + cam.s + ')', timing.camera);
    if (card) {
      cursor.hidden = false;
      place(cursor, 'translate(' + card.x + 'px,' + card.y + 'px)', timing.cursor);
    }
  }

  function position(el, card) {
    // Changing the focused project rebases every visible layer at once.
    // Move cards in lockstep with the camera on that coordinate change.
    const ms = el.destination && previous && el.surface === previous.ws
      ? (card.id === previous.id ? moveTime : 136) : 0;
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
    previous = null;
    lastMove = -Infinity;
    for (const el of [world, cursor, world.querySelector('.card.cur')]) {
      if (!el) continue;
      for (const a of el.getAnimations()) a.finish();
    }
  }
  return { canvas, position, nearby, panel, changePage, scroll, stopScroll, snap, configure(value) { configured = value !== 'off'; update(); } };
}
