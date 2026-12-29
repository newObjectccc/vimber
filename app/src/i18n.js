import zh from './zh-CN.js';
import { language, localize, translator } from './language.js';
import { setLanguage as sourceLocale } from '../plugins/source-sdk/i18n.js';
export { localize, language };
localize(() => sourceLocale(language));

export const tr = translator(zh);
