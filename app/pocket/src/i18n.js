import zh from './zh-CN.js';
import shared from '../../src/mobile/zh-CN.js';
import { language, setLanguage, translator } from '../../src/language.js';
export { localize, language } from '../../src/language.js';

export const tr = translator(zh);

const preference = 'vimber.pocket.language';
export function restoreLanguage() {
  try { setLanguage(localStorage.getItem(preference)); }
  catch { setLanguage('en'); }
}

export function chooseLanguage(value) {
  setLanguage(value);
  try { localStorage.setItem(preference, language); return true; }
  catch { return false; }
}

// v1 peers send system feedback in the host's language. Translate only
// recognized system messages, never arbitrary text from a conversation.
const messages = new Map();
for (const catalog of [shared, zh]) for (const [en, cn] of Object.entries(catalog)) {
  messages.set(en, [en, cn]);
  messages.set(cn, [en, cn]);
}
export function feedback(message) {
  if (typeof message !== 'string') return message;
  const exact = messages.get(message);
  const chinese = language === 'zh-CN';
  if (exact) return exact[chinese ? 1 : 0];
  // Older hosts only send formatted text for these two native errors.
  const tools = chinese ? /^Close (\S+) on this card on your Mac first$/ : /^请先在 Mac 退出这张卡片的 (\S+)$/;
  const tool = tools.exec(message)?.[1];
  if (tool) return chinese ? `请先在 Mac 退出这张卡片的 ${tool}` : `Close ${tool} on this card on your Mac first`;
  const limits = chinese ? /^Send 1 to (\d+) nonempty attachments totaling up to (\d+) MiB$/ :
    /^一次可发送 1 至 (\d+) 个非空附件，合计最多 (\d+) MiB$/;
  const match = limits.exec(message);
  if (match) return chinese ? `一次可发送 1 至 ${match[1]} 个非空附件，合计最多 ${match[2]} MiB` :
    `Send 1 to ${match[1]} nonempty attachments totaling up to ${match[2]} MiB`;
  return message;
}
