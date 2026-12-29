import { language, localize, tr } from './i18n.js';

// Capture only marked, static labels at startup. Never inspect or replace
// content added later, such as terminal output, card names or editor buffers.
export function bindShell(doc) {
  const labels = [...doc.querySelectorAll('[data-label]')].map(el => {
    const attr = el.dataset.label;
    const key = attr === 'text' ? el.textContent : el.getAttribute(attr);
    return attr === 'text' ? () => { el.textContent = tr(key); }
      : () => el.setAttribute(attr, tr(key));
  });
  localize(() => {
    doc.documentElement.lang = language;
    for (const update of labels) update();
  });
}
