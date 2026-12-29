/** @jsxImportSource preact */
import { LanguagePicker } from './language.jsx';
import { tr, feedback } from './i18n.js';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ArrowLeft, ArrowRight, ScanLine, LockKeyhole, ShieldCheck, X, LoaderCircle, KeyRound, Copy } from 'lucide-preact';
import { native, settings, cameraAllowed, scanCode, stopScan, backListener } from './native.js';

// A quiet line drawing of this pairing step. The viewfinder contains no real invitation.
function Devices() {
  return <svg class="devices" viewBox="0 0 300 206" fill="none" aria-hidden="true">
    <g fill="var(--surface)" stroke="currentColor" stroke-width="2.9" stroke-linejoin="round" stroke-linecap="round">
      <rect x="33" y="33" width="208" height="132" rx="11"/>
      <rect x="42" y="42" width="190" height="114" rx="4" fill="var(--soft)" stroke="none"/>
      <path d="M18 165h238a11 11 0 0 1-11 10H29a11 11 0 0 1-11-10Z"/>
      <path d="M120 166h34" stroke-width="5"/>
      <rect x="92" y="58" width="82" height="82" rx="14" stroke="none"/>
      <path d="M119 72h-6q-7 0-7 7v6m54 0v-6q0-7-7-7h-6m-41 41v6q0 7 7 7h6m28 0h6q7 0 7-7v-6" stroke-width="2.8"/>
      <path d="M123 86h6v6h-6zM137 86h6v6h-6zM123 101h6v6h-6zM137 101v3h6v4" stroke-width="3"/>
      <g transform="rotate(8 230 126)">
        <rect x="196" y="62" width="73" height="126" rx="15" stroke="var(--surface)" stroke-width="14"/>
        <rect x="196" y="62" width="73" height="126" rx="15"/>
        <path d="M226 71h13" stroke-width="5.5"/><path d="M222 180h21" stroke-width="2.6"/>
        <circle cx="232.5" cy="125" r="18" fill="currentColor" stroke="none"/>
        <path d="m225 125 5 5 10-11" stroke="var(--surface)" stroke-width="3.2" fill="none"/>
      </g>
    </g>
  </svg>;
}

export function Start({ client, s, demo }) {
  const [step, setStep] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const scanning = useRef(false);
  const trying = useRef(0);
  const busy = s.stage === 'pairing';
  useEffect(() => {
    if (!busy) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [busy]);
  const stop = () => {
    ++trying.current;
    client.dismiss();
    if (scanning.current) { scanning.current = false; stopScan(); }
    document.documentElement.classList.remove('scanning');
    setError(''); setText(''); setStep('');
  };
  useEffect(() => () => { ++trying.current; if (scanning.current) stopScan(); document.documentElement.classList.remove('scanning'); }, []);
  useEffect(() => {
    if (busy || step) return backListener(() => { if (busy) client.cancel(); else stop(); });
  }, [busy, step]);
  const submit = data => {
    setNow(Date.now());
    if (step === 'paste') {
      setError('');
      client.pair(data);
      if (client.state.stage === 'pairing') stop();
      return;
    }
    stop();
    client.pair(data);
  };
  async function camera() {
    if (scanning.current) return;
    setError('');
    if (!native) { setStep('paste'); setError(tr('Use the mobile app to access the camera.')); return; }
    const attempt = ++trying.current;
    try {
      const granted = await cameraAllowed();
      if (attempt !== trying.current) return;
      if (!granted) { setStep('permission'); return; }
      scanning.current = true;
      setStep('scan');
      document.documentElement.classList.add('scanning');
      const code = await scanCode();
      if (attempt === trying.current && scanning.current) submit(code);
    } catch {
      if (attempt !== trying.current) return;
      if (scanning.current) { stop(); setError(tr('Couldn’t read the QR code. Try again or paste the pairing code.')); }
      else if (!step) setError(tr('Can’t use the camera. Check permissions or paste the pairing code.'));
    }
  }
  if (step === 'scan') return <div class="scanView">
    <button class="round" onClick={stop} aria-label={tr('Cancel scan')}><X/></button>
    <div class="reticle"/><b>{tr('Point at the pairing code on your Mac')}</b>
  </div>;
  const primary = !step && !busy && s.stage === 'start';
  const pasteError = feedback(s.error)?.startsWith(tr('Scan')) ? tr('Invalid pairing code. Copy it again from your Mac.') : s.error;
  return <main class={step === 'paste' ? 'start paste' : 'start'}>
    <div class="startTop"><span>Vimber Pocket</span>{primary && <LanguagePicker compact/>}{primary && <button class="textButton" onClick={demo}>{tr('Try demo')}<ArrowRight size={15}/></button>}</div>
    <div class="startBody">
      {primary && <>
        <Devices/>
        <h1>{tr('Connect your Mac')}</h1>
        <p>{tr('Open Mobile on your Mac.')}<br/>{tr('Select “Pair new device” and scan the code.')}</p>
        <div class="startActions">
          <button class="primary" onClick={camera}><ScanLine size={21}/>{tr('Scan pairing code')}</button>
          <button class="soft" onClick={() => { stop(); setStep('paste'); }}><Copy size={18}/>{tr('Paste pairing code')}</button>
        </div>
      </>}
      {step === 'paste' && <>
        <div class="halo"><KeyRound size={32}/></div><h1>{tr('Paste pairing code')}</h1>
        <p>{tr('Choose “Copy pairing code” on your Mac and paste the full code below. It’s valid for two minutes.')}</p>
        <form class="startActions" onSubmit={e => { e.preventDefault(); submit(text); }}>
          <textarea autoFocus autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} rows="3" maxLength={2048} aria-label={tr('Pairing code')} placeholder="vc1:…" value={text} onInput={e => { setText(e.currentTarget.value); if (s.error) client.dismiss(); }}/>
          <button class="primary" disabled={!text.trim()}>{tr('Connect to Mac')}</button>
        </form>
        {(error || pasteError) && <p class="warn" role="alert">{feedback(error || pasteError)}</p>}
        <button class="textButton" onClick={stop}><ArrowLeft size={16}/>{tr('Back')}</button>
      </>}
      {step === 'permission' && <>
        <div class="halo"><ScanLine size={32}/></div><h1>{tr('Camera access needed')}</h1>
        <p>{tr('Allow camera access to scan a QR code, or paste the pairing code.')}</p>
        <div class="startActions"><button class="primary" onClick={() => settings().then(stop).catch(stop)}>{tr('Open system settings')}</button>
        <button class="soft" onClick={() => setStep('paste')}>{tr('Paste pairing code')}</button></div>
        <button class="textButton" onClick={stop}>{tr('Back')}</button>
      </>}
      {busy && <>
        <div class="halo"><ShieldCheck size={36}/></div><h1>{tr('Confirm on your Mac')}</h1>
        <p>{tr('Check the six digits on both devices.')}<br class="wideOnly"/>{" "}{tr('Only allow pairing on your Mac if they match.')}</p>
        <strong class="code" aria-live="polite">{s.code.slice(0,3)} {s.code.slice(3)}</strong>
        <p aria-live="polite">{s.network === 'online' ? tr('Waiting for Mac confirmation') : tr('Connecting to your Mac…')} · {Math.max(0, Math.ceil((s.until - now)/1000))}{` ${tr('s')}`}</p>
        <small>{s.relayName}</small>
        <button class="soft" onClick={() => client.cancel()}>{tr('Cancel pairing')}</button>
      </>}
      {s.stage === 'locked' && <>
        <div class="halo"><LockKeyhole size={36}/></div><h1>{tr('Device locked')}</h1>
        <div class="startActions"><button class="primary" onClick={client.start}>{tr('Retry')}</button>
          <button class="soft" onClick={() => client.remove()}>{tr('Remove pairing')}</button></div>
      </>}
      {['loading', 'saving'].includes(s.stage) && <LoaderCircle class="spin" aria-label={tr('Please wait')}/>}
      {step !== "paste" && (error || s.error) && <p class="warn" role="alert">{feedback(error || s.error)}</p>}
    </div>
    <div class="startFoot"><LockKeyhole size={14}/>{tr('End-to-end encrypted sessions')}</div>
  </main>;
}
