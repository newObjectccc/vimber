import MarkdownIt from 'markdown-it';

// Never let a transcript load remote resources or create its own app controls.
const markdown = new MarkdownIt({ html: false, linkify: false, breaks: true })
  .disable(['image', 'link', 'autolink']);
const escape = markdown.utils.escapeHtml;
function codePanel(tokens, index) {
  const token = tokens[index];
  const language = token.info.trim().split(/\s+/)[0];
  const label = /^[\w.+#-]{1,24}$/.test(language) ? escape(language) : '代码';
  return '<div class="codePanel"><div><span>' + label + '</span>' +
    '<button type="button" data-copy-code>复制代码</button></div>' +
    '<pre dir="ltr"><code>' + escape(token.content) + '</code></pre></div>\n';
}
markdown.renderer.rules.fence = codePanel;
markdown.renderer.rules.code_block = codePanel;
export const renderReply = text => markdown.render(text);
