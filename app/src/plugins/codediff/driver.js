import { contribution } from './contribution.js';
import { errorBox } from '../ui.js';

export default {
  ...contribution,
  create(h) {
    let view, generation = 0, card;
    return {
      open({ resume }) {
        if (!resume) card = h.host.currentSession?.();
        const request = ++generation;
        h.page.innerHTML = '<div class="vc-blank" role="status">正在读取会话改动…</div>';
        import('./view.js').then(({ Codediff }) => {
          if (request !== generation) return;
          view = new Codediff(h);
          h.diff = view; // Kept for the native review test inspector.
          view.start(card);
        }).catch(() => {
          if (request === generation) h.page.innerHTML = errorBox('加载 Codediff 失败，按 Esc 返回后重试。');
        });
      },
      close() {
        ++generation;
        if (view) card = view.card;
        view?.destroy();
        view = h.diff = null;
      },
      back: () => h.exit(),
      key: e => view?.key(e),
      dialogKey: e => view?.dialogKey(e),
      dialogClosed() { view?.focus(); h.host.guide(); },
      submitted: () => h.host.guide(),
      shortcut(id, key) {
        if (id !== 'station.back' || key !== 'q') return false;
        h.exit();
        return true;
      },
      guide: () => view?.guide(),
      where: () => view?.where() || '会话改动',
      help: () => view?.help() || [],
      helpTitle: 'Codediff · 代码审阅',
    };
  },
};
