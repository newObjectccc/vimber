import { tr } from './i18n.js';
import MarkdownIt from 'markdown-it';

// A message never navigates the app WebView or loads remote images. Only a
// deliberate tap can hand a normal web URL to the isolated native viewer.
export function webURL(raw) {
  if (typeof raw !== 'string' || raw.length > 8192 || !/^https?:\/\//i.test(raw) ||
      /[\u0000-\u0020\u007f\\]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    return url.username || url.password || url.hostname === 'tauri.localhost' ||
      url.hostname === 'ipc.localhost' ? null : url.href;
  } catch { return null; }
}

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
const user = new MarkdownIt('zero', { html: false, linkify: true })
  .enable(['link', 'image', 'autolink', 'backticks', 'linkify']);
const escape = markdown.utils.escapeHtml;
for (const md of [markdown, user]) {
  // Avoid treating filenames like config.js and README.md as web pages.
  md.linkify.set({ fuzzyEmail: false, fuzzyLink: false });
  md.renderer.rules.link_open = (tokens, i) => {
    const url = webURL(tokens[i].attrGet('href'));
    for (let j = i + 1; j < tokens.length; ++j) {
      if (tokens[j].type === 'link_close') { tokens[j].meta = !!url; break; }
    }
    return url ? '<button type="button" role="link" class="webLink" data-web-url="' +
      escape(url) + '" title="' + escape(new URL(url).host) + '">' : '<span>';
  };
  md.renderer.rules.link_close = (tokens, i) => tokens[i].meta ? '</button>' : '</span>';
  md.renderer.rules.image = (tokens, i) => {
    const url = webURL(tokens[i].attrGet('src'));
    const label = escape(tokens[i].content || tr('Image'));
    return url ? '<button type="button" role="link" class="webLink" data-web-url="' +
      escape(url) + '">' + label + '</button>' : label;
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
export const renderUser = text => user.renderInline(text);
