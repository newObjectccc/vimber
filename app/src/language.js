// The host and each separately bundled driver have their own instance of
// this same runtime. Never infer language from user data or OS settings.
export { DEFAULT_LANGUAGE, normalizeLanguage, language, setLanguage, localize, translator } from '../plugins/driver-sdk/i18n.js';
