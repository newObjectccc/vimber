// Validators are also used by the dependency-free Node SDK.
let language = typeof process !== 'undefined' && process.env?.VIMBER_LANGUAGE === 'zh-CN' ? 'zh-CN' : 'en';
export function setLanguage(value) { language = value === 'zh-CN' ? value : 'en'; }
export const tr = (en, zh) => language === 'zh-CN' ? zh : en;
