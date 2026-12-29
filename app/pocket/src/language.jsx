/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import { Languages, ChevronDown } from 'lucide-preact';
import { chooseLanguage, language, tr } from './i18n.js';

export function LanguagePicker({ compact = false }) {
  const [unsaved, warn] = useState(false);
  return <div class={compact ? 'language compact' : 'language'}>
    <label>
      <Languages size={18} aria-hidden="true"/>
      {!compact && <span>{tr('Language')}</span>}
      <select aria-label={tr('Language')} value={language} onChange={event => warn(!chooseLanguage(event.currentTarget.value))}>
        <option lang="en" value="en">English</option>
        <option lang="zh-CN" value="zh-CN">简体中文</option>
      </select>
      <ChevronDown size={16} aria-hidden="true"/>
    </label>
    {unsaved && <small class="warn" role="alert">{tr('Can’t save this language. It applies until you close the app.')}</small>}
  </div>;
}
