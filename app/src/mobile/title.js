import { tr } from './i18n.js';
import MarkdownIt from 'markdown-it';

// Build a non-interactive label for rows, dialogs and notifications. Do this
// before truncation on a new card, and handle previously clipped Mac titles.
const inline = new MarkdownIt('zero', { html: false, linkify: true })
  .enable(['link', 'image', 'autolink', 'backticks', 'linkify']);
inline.linkify.set({ fuzzyEmail: false, fuzzyLink: false });

// URL.pathname escapes non-ASCII text. Restore just those characters for
// display, keeping escaped separators, line breaks and direction controls inert.
function displayPath(path) {
  if (path === '/') return '';
  return path.replace(/(?:%[89a-f][\da-f])+/gi, bytes => {
    try {
      const text = decodeURIComponent(bytes);
      return /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(text) ? bytes : text;
    } catch { return bytes; }
  });
}

export function mobileTitle(text) {
  const line = String(text || '').trim().split(/\r?\n/, 1)[0];
  if (!/https?:\/\//i.test(line)) return line;
  const clean = line
    .replace(/!?\[([^\]\n]+)\]\(https?:\/\/[^\s)]*(?:…|\.{3})$/i, '$1')
    .replace(/^[[<](https?:\/\/[^\s\]]+(?:…|\.{3}))$/i, '$1');
  const tokens = inline.parseInline(clean, {})[0].children;
  return tokens.map(token => {
    if (token.type === 'image') return token.content || tr('Image');
    if (token.type === 'text' && /^https?:\/\//i.test(token.content)) {
      try {
        const url = new URL(token.content);
        return url.host + displayPath(url.pathname);
      } catch { return token.content.replace(/^https?:\/\//i, ''); }
    }
    return token.content;
  }).join('').trim() || line;
}
