import { tr } from './i18n.js';
import { conversationTag } from '../../src/mobile/wire.js';
import MarkdownIt from 'markdown-it';

// A message never navigates the app WebView or loads remote images. Only a
// deliberate tap can hand a normal web URL to the isolated native viewer.
export function webURL(raw) {
  if (typeof raw !== 'string' || raw.length > 8192 || !/^https?:\/\//i.test(raw) ||
      /[\u0000-\u0020\u007f\\]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    return url.username || url.password || url.hostname === 'tauri.localhost' ||
      url.hostname === 'ipc.localhost' || url.hostname === 'vimbervideo.localhost' ? null : url.href;
  } catch { return null; }
}

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
const user = new MarkdownIt('zero', { html: false, linkify: true })
  .enable(['link', 'image', 'autolink', 'backticks', 'linkify']);
const escape = markdown.utils.escapeHtml;
export const localFile = href => !!href && href.length <= 4096 && !href.startsWith('//') &&
  !/[\u0000-\u001f\u007f\\]/.test(href) && (!href.includes(':') || href.startsWith('file:///'));
const raster = href => /\.(?:png|webp|gif|jpe?g)(?:[?#].*)?$/i.test(href);
const thread = /^codex:\/\/threads\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/?$/i;
export const threadId = href => thread.exec(href)?.[1].toLowerCase();
// Compare the opaque session tag against only the conversations that the
// selected project already shares. Never launch or reveal a new Mac session.
export function linkedSession(cards, url) {
  const sid = threadId(url);
  if (!sid) return null;
  const matches = cards.filter(c => c.agent === 'codex' && c.tag === conversationTag({ ...c, sid }));
  return matches.length === 1 ? matches[0] : null;
}
export function readablePath(raw) {
  if (!localFile(raw) || raw.startsWith('file:')) return raw;
  try {
    const decoded = decodeURI(raw);
    return localFile(decoded) ? decoded : raw;
  } catch { return raw; }
}
const loopback = url => url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);

function action(href, env, image = false) {
  const url = webURL(href);
  const index = env.offers?.get(href);
  const path = !url && localFile(href);
  const picture = path && raster(href);
  const video = path && /\.(?:mp4|m4v|mov|webm)(?:[?#].*)?$/i.test(href);
  const button = (style, attrs) => '<button type="button" role="link" class="webLink' + style + '" ' + attrs + '>';
  if (index !== undefined || (env.offers && (loopback(url) || picture || video || (path && /\.html?(?:[?#].*)?$/i.test(href))))) {
    if (index !== undefined) env.inlined.add(index);
    return button(video ? ' videoLink' : picture ? ' pictureLink' : ' pageLink',
      (video ? 'data-video="' + escape(href) + '" ' : picture ? 'data-picture="' + escape(href) + '" ' : '') + 'data-page="' + (index ?? -1) + '"');
  }
  if (url && !loopback(url)) return button(image ? ' pictureLink' : '',
    'data-web-url="' + escape(url) + '" title="' + escape(new URL(url).host) + '"');
  // Custom URI schemes are never handed to the OS. A Codex link can only
  // select a verified, already-shared session, and a file can be copied.
  if (path || loopback(url) || threadId(href) || /^(mailto:|tel:)/i.test(href)) {
    return button(image ? ' pictureLink' : ' referenceLink', 'data-reference="' + escape(href) + '"');
  }
  return '';
}

for (const md of [markdown, user]) {
  const validate = md.validateLink;
  md.validateLink = url => validate(url) || (url.startsWith('file:///') && localFile(url));
  // Avoid treating filenames like config.js and README.md as web pages.
  md.linkify.set({ fuzzyEmail: false, fuzzyLink: false });
  md.linkify.add('codex:', {
    validate(text, pos) {
      return /^\/\/threads\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\/?(?![a-z0-9/?#_-])/i.exec(text.slice(pos))?.[0].length || 0;
    },
  });
  md.renderer.rules.link_open = (tokens, i, options, env) => {
    const open = action(tokens[i].attrGet('href'), env);
    for (let j = i + 1; j < tokens.length; ++j) {
      if (tokens[j].type === 'image') tokens[j].meta = { insideLink: true };
      if (tokens[j].type === 'link_close') { tokens[j].meta = !!open; break; }
    }
    return open || '<span>';
  };
  md.renderer.rules.link_close = (tokens, i) => tokens[i].meta ? '</button>' : '</span>';
  md.renderer.rules.image = (tokens, i, options, env) => {
    const token = tokens[i];
    const label = escape(token.content || tr('Image'));
    if (token.meta?.insideLink) return label;
    const open = action(token.attrGet('src'), env, true);
    return open ? open + label + '</button>' : label;
  };
}
function codePanel(tokens, index) {
  const token = tokens[index];
  const language = token.info.trim().split(/\s+/)[0];
  const label = /^[\w.+#-]{1,24}$/.test(language) ? escape(language) : tr('Code');
  return '<div class="codePanel"><div><span>' + label + '</span>' +
    `<button type="button" data-copy-code>${tr('Copy code')}</button></div>` +
    '<pre dir="ltr"><code>' + escape(token.content) + '</code></pre></div>\n';
}
markdown.renderer.rules.fence = codePanel;
markdown.renderer.rules.code_block = codePanel;
export const renderReply = text => markdown.render(text);
export function replyPages(text, pages = []) {
  const offers = new Map(pages.map((p, i) => [markdown.normalizeLink(p.link), i]));
  const inlined = new Set();
  const html = markdown.render(text, { offers, inlined });
  return { html, extra: pages.filter((_, i) => !inlined.has(i)) };
}
export const renderUser = text => user.renderInline(text);
