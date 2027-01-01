/** @jsxImportSource preact */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ImageOff, LoaderCircle, Minus, Plus, RotateCcw, X } from 'lucide-preact';
import { fileSize } from '../../src/mobile/attachments.js';
import { MAX_IMAGE } from './pages.js';
import { feedback, tr } from './i18n.js';
import './picture.css';

const clamp = (n, max) => Math.max(-max, Math.min(n, max));
const maxZoom = 8;

// Keep the point between the fingers anchored while zooming. Clamp each
// axis to the fitted picture, not to the viewport's letterboxing.
function Zoom({ src, name, failed }) {
  const viewport = useRef(), image = useRef();
  const pose = useRef({ scale: 1, x: 0, y: 0 });
  const fingers = useRef(new Map()).current;
  const tap = useRef();
  const [scale, setScale] = useState(1);
  const [dimensions, setDimensions] = useState('');
  function adjust(value, from = { x: 0, y: 0 }, to = from) {
    const img = image.current;
    if (!img?.naturalWidth || !img.naturalHeight) return;
    const { clientWidth: w, clientHeight: h } = viewport.current;
    const fit = Math.min(w / img.naturalWidth, h / img.naturalHeight);
    const next = Math.max(1, Math.min(maxZoom, value));
    const prev = pose.current;
    const x = clamp(to.x + (prev.x - from.x) * next / prev.scale, Math.max(0, (img.naturalWidth * fit * next - w) / 2));
    const y = clamp(to.y + (prev.y - from.y) * next / prev.scale, Math.max(0, (img.naturalHeight * fit * next - h) / 2));
    pose.current = { x, y, scale: next };
    img.style.transform = `translate3d(${x}px,${y}px,0) scale(${next})`;
    setScale(next);
  }
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => adjust(pose.current.scale));
    observer.observe(viewport.current);
    const keys = e => {
      if (e.key === '+' || e.key === '=') adjust(pose.current.scale * 2);
      else if (e.key === '-') adjust(pose.current.scale / 2);
      else if (e.key === '0') adjust(1);
    };
    window.addEventListener('keydown', keys);
    return () => { observer.disconnect(); window.removeEventListener('keydown', keys); };
  }, []);
  function point(e) {
    const r = viewport.current.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
  }
  function center() {
    const [a, b] = fingers.values();
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)) } : a;
  }
  function down(e) {
    if (e.button !== 0 || fingers.size >= 2) return;
    const p = point(e);
    fingers.set(e.pointerId, p);
    e.currentTarget.setPointerCapture(e.pointerId);
    tap.current = fingers.size === 1 ? { ...p, time: e.timeStamp, last: tap.current?.last } : null;
  }
  function move(e) {
    if (!fingers.has(e.pointerId)) return;
    const prev = center(), p = point(e);
    fingers.set(e.pointerId, p);
    const next = center();
    const start = tap.current;
    if (start && Math.hypot(start.x - p.x, start.y - p.y) > 8) tap.current = null;
    adjust(pose.current.scale * (next.distance ? next.distance / prev.distance : 1), prev, next);
  }
  function up(e) {
    if (!fingers.delete(e.pointerId)) return;
    const start = tap.current;
    if (!start || e.type !== 'pointerup' || e.timeStamp - start.time > 350) return;
    const last = start.last;
    tap.current = { last: { x: start.x, y: start.y, time: start.time } };
    if (last && start.time - last.time < 340 && Math.hypot(start.x - last.x, start.y - last.y) < 30) {
      tap.current = null;
      adjust(pose.current.scale > 1 ? 1 : 2.5, start);
    }
  }
  return <>
    <div ref={viewport} class="pictureArea" onPointerDown={down} onPointerMove={move}
      onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}>
      <img ref={image} src={src} alt={name} draggable={false} onError={failed} onLoad={e => {
        const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
        if (!w || !h || w > 16384 || h > 16384 || w * h > 50000000) return failed();
        setDimensions(w + ' × ' + h);
        adjust(pose.current.scale);
      }}/>
    </div>
    <div class="pictureTools">
      <small dir="ltr">{dimensions}</small>
      <div>
        <button class="icon" aria-label={tr('Zoom out')} disabled={scale <= 1} onClick={() => adjust(scale / 2)}><Minus size={20}/></button>
        <button aria-label={tr('Fit image') + ' · ' + Math.round(scale * 100) + '%'} onClick={() => adjust(1)}><RotateCcw size={15}/>{Math.round(scale * 100)}%</button>
        <button class="icon" aria-label={tr('Zoom in')} disabled={scale >= maxZoom} onClick={() => adjust(scale * 2)}><Plus size={20}/></button>
      </div>
    </div>
  </>;
}

// Only decode one full-size image at a time, after an explicit tap. A draft
// stays a File for upload; the preview has no effect on its contents.
export function PictureViewer({ close, name, file, page, source, retry, original, back }) {
  const ref = useRef();
  const [local, setLocal] = useState(null);
  const [broken, setBroken] = useState(false);
  const src = source || local || page?.images[0] || page?.placeholder;
  const tooLarge = file?.size > MAX_IMAGE;
  useLayoutEffect(() => { setBroken(false); }, [page?.op]);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    if (!back) return;
    back.current = close;
    return () => { back.current = null; };
  });
  useLayoutEffect(() => {
    if (!file || tooLarge) return;
    const url = URL.createObjectURL(file);
    setLocal(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const error = page?.error || (tooLarge ? tr('Preview supports up to 48 MiB. You can still send the original file.') :
    broken && (file ? tr('Can’t preview this image. You can still send the original file.') :
      tr('Can’t display this image. Check its format and dimensions on your Mac.')));
  return <dialog ref={ref} class="pageViewer pagePhoto" aria-label={tr('Image preview')}
    onCancel={e => { e.preventDefault(); close(); }}>
    <header class="pageHead">
      <div><h2 dir="auto">{name}</h2></div>
      {page?.stage === 'ready' && !!page.originalSize &&
        <button class="loadOriginal" onClick={original}>{tr('Load original')} · {fileSize(page.originalSize)}</button>}
      <button class="icon" onClick={close} aria-label={tr('Close')}><X size={22}/></button>
    </header>
    {page?.placeholder && !broken && <div class="pictureTransfer" role={error ? 'alert' : 'status'}>
      {error ? <><span>{feedback(error)}</span><button onClick={retry}>{tr('Retry')}</button></> :
        <><span>{tr('Loading original…')}</span>{!!page.size &&
          <><progress max={page.size} value={page.received}/><span>{Math.min(99, Math.round(page.received * 100 / page.size))}%</span></>}</>}
    </div>}
    {error && (!page?.placeholder || broken) ? <div class="placeholder" role="alert">
      <ImageOff size={32}/><b>{tr('Image unavailable')}</b><p>{feedback(error)}</p>
      {retry && <button class="soft" onClick={retry}>{tr('Retry')}</button>}
    </div> : src ? <Zoom src={src} name={name} failed={() => setBroken(true)}/> :
      <div class="placeholder" role="status"><LoaderCircle class="spin"/>{page ? tr('Opening from Mac…') : tr('Opening image…')}
        {!!page?.size && <><progress max={page.size} value={page.received}/>{fileSize(page.received)} / {fileSize(page.size)}</>}
      </div>}
  </dialog>;
}
