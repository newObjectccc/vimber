import MarkdownIt from 'markdown-it';
import { esc } from '../../ansi.js';
import { icon } from '../ui.js';

// Linear refreshes the signature on an unchanged upload. Use the asset path
// for comparison only. The original description stays intact for the Agent.
export const stableText = (text = '') => text.replace(/(https:\/\/uploads\.linear\.app\/[^\s"<>?)]*)\?[^\s"<>)]*/gi, '$1');

const md = new MarkdownIt({ html:false, breaks:true, linkify:true });
md.linkify.set({ fuzzyEmail:false, fuzzyLink:false });

// MCP embeds image metadata, not an HTML element. Read only the image fields
// at an inline token boundary, leaving literal markup in code spans and fences.
const openImage = '<linear-image', closeImage = '</linear-image>';
md.inline.ruler.before('autolink', 'linear_image', (state, silent) => {
  const { src, pos, posMax } = state;
  if (!src.startsWith(openImage, pos) || !/[\s>]/.test(src[pos + openImage.length])) return false;
  const end = src.indexOf(closeImage, pos);
  const closed = end >= 0 && end + closeImage.length <= posMax;
  if (!silent) {
    const token = state.push('image', 'img', 0);
    if (closed) {
      try {
        const { attrs } = JSON.parse(src.slice(src.indexOf('>', pos) + 1, end));
        if (typeof attrs?.src === 'string') token.attrSet('src', attrs.src);
        if (typeof attrs?.title === 'string') token.content = attrs.title;
        // Reserve the aspect ratio while lazy images below the fold load.
        if ([attrs?.width,attrs?.height].every(n => Number.isInteger(n) && n > 0 && n <= 32768)) {
          token.attrSet('width', String(attrs.width));
          token.attrSet('height', String(attrs.height));
        }
      } catch { /* A malformed or clipped attachment still gets a label. */ }
    }
  }
  state.pos = closed ? end + closeImage.length : posMax;
  return true;
});

function webUrl(raw) {
  if (!raw || raw.length > 8192 || !/^https?:\/\//i.test(raw) || /[\s\\]/.test(raw)) return;
  try {
    const url = new URL(raw);
    if (!url.username && !url.password) return url;
  } catch { /* Leave an invalid destination as ordinary text. */ }
}

// A truncated Markdown upload can be parsed as a bare URL. Never print the
// signed query in its link text.
md.renderer.rules.text = (tokens, i) => esc(stableText(tokens[i].content));

const photo = icon('doc', 15);
const copy = icon('copy', 13);

md.renderer.rules.image = (tokens, i, options, env) => {
  const token = tokens[i], url = webUrl(token.attrGet('src'));
  const name = token.content && !/https?:\/\//i.test(token.content) ? token.content.slice(0,120) : '图片';
  const label = esc(name);
  const fallback = `<span class="ls-attachment">${photo}${label}${env.compact || env.local ? '' : ' · 请在 Linear 原文查看'}</span>`;
  // Don't let an Issue initiate arbitrary third-party requests. A long
  // description's four-line preview should not download hidden images either.
  if (env.local || env.compact || url?.origin !== 'https://uploads.linear.app') return fallback;
  const size = token.attrGet('width') ? ` width="${token.attrGet('width')}" height="${token.attrGet('height')}"` : '';
  return `<span class="ls-image"><img src="${esc(url.href)}" alt="${label}"${size} loading="lazy" decoding="async"
    referrerpolicy="no-referrer" draggable="false">${fallback}</span>`;
};

// Keep navigation inside the app. Copying a link is an explicit action and
// the original Issue is always available with "o".
md.renderer.rules.link_open = (tokens, i, options, env) => {
  const url = webUrl(tokens[i].attrGet('href'));
  if (env.compact || env.reference || !url || url.hostname === 'uploads.linear.app') return '<span class="ls-url">';
  for (let j = i+1; j < tokens.length; j++) {
    if (tokens[j].type === 'link_close') { tokens[j].meta = true; break; }
  }
  return `<button type="button" data-op="copy-link" class="ls-url" data-url="${esc(url.href)}" title="复制链接 · ${esc(url.host)}">`;
};
md.renderer.rules.link_close = (tokens, i) => tokens[i].meta ? copy + '</button>' : '</span>';

export function markdown(text, options = {}) {
  return md.render(text, options).replace(/<li>(<p>)?\[([ xX])\](?:\s|(?=<))/g,
    (_, p, flag) => `<li class="ls-task">${p || ''}<span aria-label="${flag === ' ' ? '未完成' : '已完成'}">${flag === ' ' ? '☐' : '☑'}</span> `);
}

export function needsPreview(item) {
  return [item.body, item.lastComment].some(text => text && (text.length > 90 || /\n|!\[|<linear-image\b/.test(text)));
}

export function changePreview(line) {
  const tokens = md.parse(line, {}).flatMap(token => token.children || [token]);
  const text = tokens.map(t => t.type === 'image' ? '' : t.content).join('').trim();
  if (/<linear-image\b|https:\/\/uploads\.linear\.app\//i.test(text)) return '图片已更新';
  return text || (tokens.some(t => t.type === 'image') ? '图片已更新' : '');
}
