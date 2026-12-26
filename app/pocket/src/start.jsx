/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks';
import { ArrowLeft, ArrowRight, ScanLine, LockKeyhole, ShieldCheck, X, LoaderCircle, KeyRound, Copy } from 'lucide-preact';
import { native, settings, cameraAllowed, scanCode, stopScan, backListener } from './native.js';

export function Mark({ size = 34 }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 44 44" fill="none">
    <rect width="44" height="44" rx="12" fill="#1b242e"/>
    <g strokeWidth="2.2"><rect x="7.5" y="9" width="12.4" height="10.4" rx="2" stroke="#a8df88"/>
      <rect x="24" y="9" width="12.4" height="10.4" rx="2" stroke="#778391"/>
      <rect x="7.5" y="24" width="12.4" height="11" rx="2" stroke="#778391"/></g>
    <rect x="23" y="23" width="14.5" height="13" rx="3" fill="#81e0d4"/>
    <path d="M27 27.8l3.2 4.1 3.2-4.1" stroke="#1b242e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>;
}

function Devices() {
  return <svg class="devices" viewBox="0 0 320 206" fill="none" aria-hidden="true">
    <defs><pattern id="dot" width="13" height="13" patternUnits="userSpaceOnUse"><circle cx="6" cy="6" r="1" fill="currentColor" opacity=".24"/></pattern></defs>
    <rect width="320" height="206" fill="url(#dot)"/>
    <rect x="31" y="33" width="216" height="136" rx="12" fill="#1c2430" stroke="#344456" strokeWidth="3"/>
    <rect x="40" y="42" width="198" height="118" rx="5" fill="#26303f"/>
    <rect x="40" y="42" width="41" height="118" rx="5" fill="#202937"/>
    <circle cx="49" cy="51" r="2.4" fill="#ed9179"/><circle cx="57" cy="51" r="2.4" fill="#f4d781"/><circle cx="65" cy="51" r="2.4" fill="#94dab0"/>
    {[0,1,2,3].map(n => <rect key={n} x="47" y={68+n*13} width={n===3?16:26} height="3" rx="1.5" fill={n===0?'#8ce1c9':'#647280'}/>)}
    {[0,1,2,3].map(n => <g key={n} transform={`translate(${91+n%2*69} ${61+Math.floor(n/2)*44})`}>
      <rect width="61" height="36" rx="4" fill={n===0?'#2a484a':'#364152'} stroke={n===0?'#89e2c4':'none'} strokeWidth="1.6"/>
      <circle cx="9" cy="9" r="2.6" fill={['#9ae8ca','#f4d781','#9eb8fd','#f4a486'][n]}/>
      <path d="M16 9h24M7 18h42M7 25h29" stroke="#b5c1cc" opacity=".6" strokeWidth="2.5" strokeLinecap="round"/></g>)}
    <path d="M15 166h246q-4 11-17 11H32q-14 0-17-11" fill="#637383"/>
    <path d="M116 166h48q0 5-6 5h-36q-6 0-6-5" fill="#394857"/>
    <g transform="translate(209 65) rotate(6 39 64)">
      <rect width="75" height="130" rx="14" fill="#192530" stroke="#415362" strokeWidth="2"/>
      <rect x="5" y="5" width="65" height="120" rx="10" fill="#eefff9"/>
      <rect x="27" y="8" width="21" height="5" rx="2.5" fill="#192530"/>
      <circle cx="16" cy="27" r="4" fill="#0a766a"/>
      <path d="M25 27h25" stroke="#285559" strokeWidth="4" strokeLinecap="round"/>
      <rect x="13" y="40" width="44" height="25" rx="6" fill="#c0e6dd"/>
      <path d="M19 48h28M19 55h17" stroke="#579789" strokeWidth="2.5" strokeLinecap="round"/>
      <rect x="28" y="71" width="34" height="14" rx="6" fill="#087866"/>
      <path d="M15 103h32" stroke="#98c3bc" strokeWidth="3" strokeLinecap="round"/>
      <circle cx="57" cy="103" r="6" fill="#087866"/>
      <path d="M26 120h23" stroke="#254546" strokeWidth="2" strokeLinecap="round"/>
    </g>
    <g transform="translate(181 99)"><circle r="21" fill="#b7f4e2" stroke="#20444b" strokeWidth="3"/>
      <rect x="-7" y="-2" width="14" height="11" rx="2" fill="#176c5e"/><path d="M-4-2v-4a4 4 0 0 1 8 0v4" stroke="#176c5e" strokeWidth="2.5"/></g>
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
    if (!native) { setStep('paste'); setError('请在手机 App 中使用相机。'); return; }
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
      if (scanning.current) { stop(); setError('没有读到二维码，请重试或粘贴配对码。'); }
      else if (!step) setError('无法使用相机，请检查权限或粘贴配对码。');
    }
  }
  if (step === 'scan') return <div class="scanView">
    <button class="round" onClick={stop} aria-label="取消扫码"><X/></button>
    <div class="reticle"/><b>对准 Mac 上的配对码</b>
  </div>;
  const primary = !step && !busy && s.stage === 'start';
  const pasteError = s.error?.startsWith('请扫描') ? '配对码格式不对，请从 Mac 重新复制。' : s.error;
  return <main class="start">
    <div class="startTop"><Mark/><span>Vim Canvas</span>{primary && <button class="textButton" onClick={demo}>体验示例<ArrowRight size={16}/></button>}</div>
    <div class="startBody">
      {primary && <>
        <Devices/>
        <h1>连接你的 Mac</h1>
        <p>在 Mac 上打开「移动端」，<br/>选择「配对新设备」，再用这台设备扫码。</p>
        <div class="startActions">
          <button class="primary" onClick={camera}><ScanLine size={21}/>扫描配对码</button>
          <button class="soft" onClick={() => { stop(); setStep('paste'); }}><Copy size={18}/>粘贴配对码</button>
        </div>
      </>}
      {step === 'paste' && <>
        <div class="halo"><KeyRound size={32}/></div><h1>粘贴配对码</h1>
        <p>在 Mac 上选择「复制配对码」，将完整内容粘贴到下方。配对码两分钟内有效。</p>
        <form class="startActions" onSubmit={e => { e.preventDefault(); submit(text); }}>
          <textarea autoFocus autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} rows="3" maxLength={2048} aria-label="配对码" placeholder="vc1:…" value={text} onInput={e => { setText(e.currentTarget.value); if (s.error) client.dismiss(); }}/>
          <button class="primary" disabled={!text.trim()}>连接 Mac</button>
        </form>
        {(error || pasteError) && <p class="warn" role="alert">{error || pasteError}</p>}
        <button class="textButton" onClick={stop}><ArrowLeft size={16}/>返回</button>
      </>}
      {step === 'permission' && <>
        <div class="halo"><ScanLine size={32}/></div><h1>需要相机权限</h1>
        <p>允许使用相机即可扫描二维码，也可以直接粘贴配对码。</p>
        <div class="startActions"><button class="primary" onClick={() => settings().then(stop).catch(stop)}>前往系统设置</button>
        <button class="soft" onClick={() => setStep('paste')}>粘贴配对码</button></div>
        <button class="textButton" onClick={stop}>返回</button>
      </>}
      {busy && <>
        <div class="halo"><ShieldCheck size={36}/></div><h1>在 Mac 上确认配对</h1>
        <p>核对两端的六位数字。只有完全一致时，<br class="wideOnly"/>才在 Mac 上选择「允许配对」。</p>
        <strong class="code">{s.code.slice(0,3)} {s.code.slice(3)}</strong>
        <p aria-live="polite">{s.network === 'online' ? '等待 Mac 确认' : '正在连接 Mac…'} · {Math.max(0, Math.ceil((s.until - now)/1000))} 秒</p>
        <small>{s.relayName}</small>
        <button class="soft" onClick={() => client.cancel()}>取消配对</button>
      </>}
      {s.stage === 'locked' && <>
        <div class="halo"><LockKeyhole size={36}/></div><h1>设备尚未解锁</h1>
        <div class="startActions"><button class="primary" onClick={client.start}>重试</button>
          <button class="soft" onClick={() => client.remove()}>移除此配对</button></div>
      </>}
      {['loading', 'saving'].includes(s.stage) && <LoaderCircle class="spin" aria-label="请稍候"/>}
      {step !== "paste" && (error || s.error) && <p class="warn" role="alert">{error || s.error}</p>}
    </div>
    <div class="startFoot"><LockKeyhole size={14}/>会话端到端加密 · Agent 在 Mac 上运行</div>
  </main>;
}
