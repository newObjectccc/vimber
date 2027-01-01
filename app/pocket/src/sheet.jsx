/** @jsxImportSource preact */
import { tr } from './i18n.js';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { Check, X } from 'lucide-preact';

export function Sheet({ close, title, children, footer, className = '' }) {
  const ref = useRef();
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog class={'sheet ' + className} ref={ref} aria-label={title}
    onCancel={e => { e.preventDefault(); close(); }}
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <header class="sheetTitle"><h2>{title}</h2>
      <button class="icon" onClick={close} aria-label={tr('Close')}><X size={19}/></button>
    </header>
    <div class="sheetBody scroll">{children}</div>
    {footer}
  </dialog>;
}

export function Option({ icon: Icon, children, picked, count, onClick, disabled }) {
  return <button class="option" disabled={disabled} onClick={onClick} aria-pressed={picked}>
    {Icon && <Icon size={19}/>}<span>{children}</span>
    {count != null && <small>{count}</small>}
    {picked && <Check size={19}/>}
  </button>;
}
