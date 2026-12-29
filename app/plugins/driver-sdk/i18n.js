// Language is an explicit preference. Device region, CLI locale and the
// language of a repository or conversation never determine the interface.
export const DEFAULT_LANGUAGE = 'en';
export const normalizeLanguage = value => value === 'zh-CN' ? 'zh-CN' : DEFAULT_LANGUAGE;
// Only Node-based author tools have an explicit environment override.
export let language = normalizeLanguage(typeof process !== 'undefined' ? process.env?.VIMBER_LANGUAGE : undefined);

// Module-level lists (shortcuts, status names, etc.) are built in dependency
// order. Refresh them before repainting, without recreating a running session.
const labels = new Set();
export function localize(build) {
  labels.add(build);
  build();
  return () => labels.delete(build);
}

export function setLanguage(value) {
  const next = normalizeLanguage(value);
  if (next === language) return false;
  language = next;
  for (const build of labels) build();
  return true;
}

// Only application-owned message literals are keys. Values are substituted
// once, after lookup, so paths, titles and other user data stay opaque.
export function translator(zh) {
  return (message, ...values) => {
    const text = language === 'zh-CN' && Object.hasOwn(zh, message) ? zh[message] : message;
    return substitute(text, values);
  };
}

function substitute(text, values) {
  return values.length ? text.replace(/\{(\d+)\}/g, (token, i) => i < values.length ? String(values[i]) : token) : text;
}

// Small SDK messages live alongside their validation and formatting rules.
export const tr = (en, zh, ...values) => substitute(language === 'zh-CN' ? zh : en, values);
