import { esc } from './ansi.js';
import { shortcut } from './bindings/runtime.js';
import { statusChip } from './canvas-dom.js';
import { createHighlight, motionStyle, motionStyles } from './motion-style.js';
import { icon } from './plugins/ui.js';
import './motion-picker.css';

const examples = [
  ['接口回归', 'done', '本轮结束'],
  ['登录页面', 'working', 'working'],
  ['索引优化', 'waiting', '等你确认'],
];

export function createMotionPicker(dialog, host) {
  const $ = selector => dialog.querySelector(selector);
  dialog.innerHTML = `
    <header><h2 id="motion-title">画布动效</h2><small></small>
      <button data-cancel aria-label="取消预览">${icon('x',18)}</button></header>
    <div class="motion-stage">
      <div class="motion-tools"><span>移动预览</span>
        <button data-slow aria-pressed="false">慢放</button>
        <button data-replay>${icon('sync',14)} 重播 <kbd></kbd></button>
      </div>
      <div class="motion-track" aria-hidden="true">
        <div class="focus-frame"><i></i><b></b><b></b></div>
        ${examples.map(([name,status,text]) =>
          `<div class="motion-sample"><strong>${name}</strong><span class="s-${status}">${statusChip(status,text)}</span>
            <i></i><i></i></div>`).join('')}
      </div>
    </div>
    <div class="motion-choices" role="radiogroup" aria-label="移动与选框高亮">
      ${motionStyles.map(s => `<button role="radio" data-style="${s.id}">
        <span><kbd></kbd>${s.name}${icon('check')}</span><small>${s.detail}</small>
      </button>`).join('')}
    </div>
    <p role="status" hidden></p><p role="alert" hidden></p>
    <footer><small></small><button data-cancel>取消</button><button data-apply></button></footer>`;
  const choices = [...dialog.querySelectorAll('[data-style]')];
  const frame = $('.focus-frame'), highlight = createHighlight(frame);
  const replay = $('[data-replay]'), slow = $('[data-slow]'), apply = $('[data-apply]');
  const note = $('[role=status]'), error = $('[role=alert]');
  let selected, previousFocus, saving = false, slide, index = 0, direction = 1;

  function stop() {
    slide?.cancel();
    highlight.stop();
  }
  function availability(enabled, reason) {
    if (!enabled) stop();
    note.hidden = !reason;
    note.textContent = reason === 'off' ? '动效已关闭。可保存方案，用 :set motion=auto 恢复跟随系统。'
      : reason === 'reduce' ? '系统已开启「减弱动态效果」。可保存方案，关闭系统选项后生效。' : '';
    slow.disabled = replay.disabled = !enabled;
  }
  function preview() {
    if (replay.disabled || saving) return;
    // Retarget from the visible position if the user changes presets during
    // a slow replay. Only the small preview ever needs a computed style.
    const from = slide?.playState === 'running' ? getComputedStyle(frame).transform : frame.style.transform || 'none';
    stop();
    if (index === 2 || index === 0) direction = index === 0 ? 1 : -1;
    index += direction;
    const to = 'translateX(calc(' + (index * 100) + '% + var(--gap) * ' + index + '))';
    frame.style.transform = to;
    const factor = slow.getAttribute('aria-pressed') === 'true' ? 3 : 1;
    slide = frame.animate([{ transform:from }, { transform:to }], { duration:selected.duration * factor, easing:selected.ease });
    highlight.play(selected, direction, 0, selected.duration, factor);
  }
  function select(style) {
    selected = style;
    choices.forEach((button,i) => {
      const on = style === motionStyles[i];
      button.setAttribute('aria-checked', String(on));
      button.tabIndex = on ? 0 : -1;
      if (on) button.focus();
    });
    preview();
  }
  function hints() {
    const hint = id => shortcut('motion.' + id,false,'');
    choices.forEach((button,i) => { button.querySelector('kbd').textContent = hint(motionStyles[i].id); });
    replay.querySelector('kbd').textContent = hint('replay');
    apply.innerHTML = '应用 <kbd>' + esc(hint('apply')) + '</kbd>';
    const arrows = [hint('previous'),hint('next')].filter(Boolean).join(' / ');
    $('footer small').textContent = [arrows && arrows + ' 预览',hint('cancel') && hint('cancel') + ' 取消'].filter(Boolean).join(' · ');
  }
  function open() {
    if (!host.available()) return;
    host.prepare();
    previousFocus = document.activeElement;
    const current = motionStyle(host.state.motionStyle);
    $('header small').textContent = '当前 · ' + current.name;
    error.hidden = true;
    hints();
    dialog.showModal();
    select(current);
  }
  function close() {
    if (saving) return;
    stop();
    dialog.close();
    host.restore(previousFocus);
    previousFocus = null;
  }
  async function save() {
    if (saving) return;
    saving = true;
    dialog.setAttribute('aria-busy','true');
    const before = host.state.motionStyle;
    host.state.motionStyle = selected.id;
    const ok = await host.persist();
    saving = false;
    dialog.removeAttribute('aria-busy');
    if (!ok) {
      host.state.motionStyle = before;
      error.hidden = false;
      error.textContent = '动效未保存，已保留原方案。请检查磁盘后重试。';
      return;
    }
    close();
    host.applied(selected);
  }
  function key(id) {
    if (saving) return;
    if (id === 'motion.cancel') return close();
    if (id === 'motion.apply') return save();
    if (id === 'motion.replay') return preview();
    if (id === 'motion.previous' || id === 'motion.next') {
      const n = motionStyles.length, step = id === 'motion.next' ? 1 : -1;
      return select(motionStyles[(motionStyles.indexOf(selected) + step + n) % n]);
    }
    select(motionStyle(id.slice('motion.'.length)));
  }
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('click', e => {
    if (saving) return;
    const button = e.target.closest('button');
    if (button?.hasAttribute('data-cancel')) return close();
    if (button === apply) return save();
    if (button === replay) return preview();
    if (button === slow) {
      slow.setAttribute('aria-pressed', String(slow.getAttribute('aria-pressed') !== 'true'));
      return preview();
    }
    if (button?.dataset.style) return select(motionStyle(button.dataset.style));
    if (e.target === dialog) {
      const box = dialog.getBoundingClientRect();
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) close();
    }
  });
  return { open, key, hints, availability, get saving() { return saving; } };
}
