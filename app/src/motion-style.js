import { tr, localize } from './i18n.js';
// The camera, card and focus frame share one travel curve. Only the small
// decorations of the frame can overshoot or lag behind the selection.
export let motionStyles;
localize(() => {
  motionStyles = [
    { id:'glide', name:tr('Glow'), detail:tr('A light sweeps along the focus border'), duration:136, ease:'cubic-bezier(.2,.82,.22,1)' },
    { id:'spring', name:tr('Bounce'), detail:tr('The corners spring into place around the card'), duration:174, ease:'cubic-bezier(.32,.9,.28,1)' },
    { id:'echo', name:tr('Trail'), detail:tr('Two outlines fade out in sequence'), duration:116, ease:'cubic-bezier(.14,.68,.22,1)' },
  ];
});

export const motionStyle = id => motionStyles.find(s => s.id === id) || motionStyles[0];

// Used by both the live cursor and the settings preview. Percentage offsets
// follow the frame size at every zoom. No card geometry is measured here.
export function createHighlight(frame) {
  const [rim, a, b] = frame.children;
  const running = new Set();
  function stop() {
    for (const effect of running) effect.cancel();
    running.clear();
  }
  function play(style, dx, dy, ms, slow = 1) {
    stop();
    // Key repeat still moves the solid rim. Do not queue a train of flares.
    if (ms < 80 || (!dx && !dy)) return;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const sign = Math.sign(horizontal ? dx : dy);
    const type = style.id === 'glide' ? (horizontal ? 'glide-x' : 'glide-y') : style.id;
    if (frame.dataset.effect !== type) frame.dataset.effect = type;
    function animate(el, frames, duration, easing = 'linear') {
      const effect = el.animate(frames, { duration:duration * slow, easing });
      running.add(effect);
      effect.onfinish = () => running.delete(effect);
    }
    if (style.id === 'glide') {
      const beam = (p, opacity) => ({
        transform: (horizontal ? 'translateX(' : 'translateY(') + sign * p + '%)', opacity,
      });
      const streak = [beam(-90, 0), beam(-45, .95), beam(50, 1), beam(96, 0)];
      animate(a, streak, ms + 126, 'ease-out');
      animate(b, streak, ms + 166, 'ease-out');
    } else if (style.id === 'spring') {
      const stretch = (along, across) => horizontal ? 'scale(' + along + ',' + across + ')' : 'scale(' + across + ',' + along + ')';
      animate(rim, [
        { transform:'none' }, { transform:stretch(1.056, 1.006), offset:.32 },
        { transform:stretch(1, 1.034), offset:.54 }, { transform:stretch(1.014, 1.002), offset:.75 },
        { transform:'none' },
      ], ms + 135);
      const corners = [
        { opacity:0, transform:'scale(1)', offset:.18 },
        { opacity:1, transform:stretch(1.042, 1.085), offset:.46 },
        { opacity:.88, transform:'scale(1)', offset:.7 },
        { opacity:0, transform:'scale(1.02,1.03)' },
      ];
      for (const el of [a,b]) animate(el, corners, ms + 166);
    } else {
      const d = Math.hypot(dx,dy);
      // Fit both outlines in the gutter between adjacent 340 × 204 cards.
      const trail = (el, step, opacity, duration) => animate(el, [
        { transform:'none', opacity:0 },
        { transform:'translate(' + (-dx / d * step * 4.5) + '%,' + (-dy / d * step * 7.5) + '%)', opacity, offset:.36 },
        { transform:'none', opacity:0 },
      ], duration);
      trail(a, 1, .68, ms + 116);
      trail(b, 2, .4, ms + 182);
    }
  }
  return { play, stop };
}
