import { tr } from './i18n.js';
// Counts animation frames while shown. Watching asks for a redraw every frame,
// which costs power, so it is off by default.
export function fpsMeter(el) {
  let raf = 0, last = 0, since = 0, frames = 0, worst = 0;
  const tick = t => {
    if (since) { frames++; worst = Math.max(worst, t - last); } else since = t;
    last = t;
    if (t - since >= 500) {
      el.textContent = tr('{0} fps · slowest {1}ms', Math.round(frames * 1000 / (t - since)), Math.round(worst));
      since = t; frames = 0; worst = 0;
    }
    raf = requestAnimationFrame(tick);
  };
  return on => {
    if (on === !!raf) return;
    el.classList.toggle('on', on);
    if (on) { since = 0; el.textContent = '… fps'; raf = requestAnimationFrame(tick); }
    else { cancelAnimationFrame(raf); raf = 0; el.textContent = 'FPS'; }
  };
}
