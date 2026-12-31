/** @jsxImportSource preact */
import { tr, feedback } from './i18n.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Check, ChevronDown, ChevronRight, ChevronUp, Download, FileText, Image, Maximize2, Package, Paperclip, X } from 'lucide-preact';
import { fileSize, isImage } from '../../src/mobile/attachments.js';
import { downloadHint } from './view.js';

// Decode a small local thumbnail only while editing. Never request a remote
// image from a transcript, or keep a full-resolution photo in the DOM.
function Thumbnail({ file }) {
  const ref = useRef();
  const [ready, show] = useState(false);
  useEffect(() => {
    show(false);
    if (typeof createImageBitmap !== 'function' || !file.slice || !isImage(file) || file.size > 16 * 1024 * 1024) return;
    let disposed = false;
    const observer = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting || disposed) return;
      observer.disconnect();
      try {
        const bitmap = await createImageBitmap(file, { resizeWidth: 112, resizeQuality: 'medium' });
        try {
          if (!disposed) {
            const canvas = ref.current;
            const ratio = 112 / Math.max(bitmap.width, bitmap.height);
            const w = bitmap.width * ratio, h = bitmap.height * ratio;
            canvas.width = canvas.height = 112;
            canvas.getContext('2d').drawImage(bitmap, (112 - w) / 2, (112 - h) / 2, w, h);
            show(true);
          }
        } finally { bitmap.close(); }
      } catch { /* Metadata and an icon are still available. */ }
    });
    observer.observe(ref.current.parentElement);
    return () => { disposed = true; observer.disconnect(); };
  }, [file]);
  return <>
    {!ready && (isImage(file) ? <Image size={21}/> : <FileText size={21}/>)}
    <canvas width="112" height="112" hidden={!ready} ref={ref}/>
  </>;
}

function FileLabel({ file, preview }) {
  const picture = preview && (file.picture || isImage(file));
  const info = <>
    <Thumbnail file={file}/>
    <div><span dir="auto">{file.name}</span><small>{fileSize(file.size)}{picture && <> · {tr('Preview')}</>}</small></div>
    {picture && <Maximize2 size={15}/>}
  </>;
  return picture ? <button class="filePreview" aria-label={tr('Preview {0}', file.name)} onClick={() => preview(file)}>{info}</button> : info;
}

export function Files({ files, remove, disabled, review, preview }) {
  const strip = useRef();
  const [expanded, setExpanded] = useState(false);
  const count = useRef(0);
  useLayoutEffect(() => {
    const size = files?.length || 0;
    if (remove && count.current && size > count.current && strip.current) strip.current.scrollLeft = strip.current.scrollWidth;
    count.current = size;
  }, [files?.length, !!remove]);
  useLayoutEffect(() => {
    if (expanded) strip.current?.scrollIntoView({ block: 'start' });
  }, [expanded]);
  if (!files?.length) return null;
  const size = fileSize(files.reduce((n, f) => n + f.size, 0));
  const summary = files.length === 1 ? tr('1 attachment · {0}', size) : files.length + ` ${tr('attachments ·')} ` + size;
  const fold = !remove && files.length > 4;
  return <>
    {review && <button class="compactFiles" aria-haspopup="dialog" onClick={review}>
      <Paperclip size={16}/>{summary}<ChevronRight size={16}/>
    </button>}
    {review && files.length > 1 && <button class="fileCount" aria-haspopup="dialog" onClick={review}>
      {summary}<b>{tr('Review all')}<ChevronRight size={15}/></b>
    </button>}
    <section ref={strip} class={remove ? 'fileStrip' : fold ? 'sentFiles grouped' : 'sentFiles'}
      aria-label={remove ? tr('Unsent attachments') : tr('Sent attachments')}>
      {fold && <button class="fileSummary soft" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <FileText size={18}/>{summary}{expanded ? <ChevronUp size={16}/> : <ChevronDown size={16}/>}
      </button>}
      {(!fold || expanded) && files.map((file, i) => <div class="fileItem" key={file.name + '/' + i}>
        <FileLabel file={file} preview={preview}/>
        {remove && <button class="icon" disabled={disabled} onClick={() => remove(i)} aria-label={`${tr('Remove')} ` + file.name}><X size={16}/></button>}
      </div>)}
    </section>
  </>;
}

export function Transfer({ transfer, cancel }) {
  const { total, sent, name, index, count } = transfer;
  return <section class="transferring" role="status">
    <div><span>{`${tr('Sending')} `}{count > 1 && `${index + 1}/${count} · `}{name}</span>
      <progress aria-label={tr('Upload progress')} max={total} value={sent} aria-valuetext={fileSize(sent) + ' / ' + fileSize(total)}/>
      <small>{fileSize(sent)} / {fileSize(total)}</small>
      {total > 3 * 1024 * 1024 && <small class="keepOpen">{tr('Keep Pocket open')}</small>}</div>
    <small>{Math.floor(sent * 100 / total)}%</small>
    <button class="textButton" onClick={cancel}>{tr('Cancel send')}</button>
  </section>;
}

export function PackageFile({ file, s, client }) {
  const current = file.key && s.download?.key === file.key ? s.download : null;
  const busy = !current && !!downloadHint(s);
  const { stage, received, error } = current || {};
  const fetching = stage === 'receiving', saving = stage === 'saving', saved = stage === 'saved', ready = stage === 'ready';
  const disabled = busy || s.network !== 'online' || !s.revision;
  const label = fetching ? `${Math.floor(100 * received / file.size)}% · ${fileSize(received)} / ${fileSize(file.size)}` :
    saving ? tr('Choose a save location') : ready ? tr('Verified. Ready to save') : saved ? tr('Saved to the selected location') :
      file.size ? `${tr('Android APK ·')} ` + fileSize(file.size) : tr('Android APK');
  return <section class="apk" tabIndex={-1} aria-label={`${tr('APK')} ` + file.name}>
    <div class="apkRow">
      <div class={'apkIcon' + (saved ? ' saved' : '')}>{saved ? <Check size={21}/> : <Package size={21}/>}</div>
      <div class="apkInfo">
        <b dir="auto">{file.name}</b>
        <small role="status">{label}</small>
      </div>
      {fetching ? <button class="textButton" aria-label={tr('Cancel download')} onClick={client.cancelDownload}>{tr('Cancel')}</button> :
        ready ? <button class="textButton" onClick={client.saveDownload}>{tr('Save')}</button> :
        !saving && file.key && <button class="apkButton" disabled={disabled}
          aria-label={(saved || error ? `${tr('Download again')} ` : `${tr('Download')} `) + file.name} onClick={() => client.download(file)}>
          {saved ? tr('Redownload') : error ? tr('Retry') : <><Download size={15}/>{tr('Download')}</>}
        </button>}
    </div>
    {fetching && <>
      <progress aria-label={tr('Download progress')} max={file.size} value={received} aria-valuetext={label}/>
      <small>{tr('Keep Pocket open')}</small>
    </>}
    {(file.issue || error || ready) && <div class="apkNote">
      <small role={error ? 'alert' : undefined}>{feedback(file.issue || error) || tr('Choose another location without downloading again')}</small>
      {ready ? <button class="textButton" onClick={client.cancelDownload}>{tr('Discard')}</button> :
        !s.demo && <button class="textButton" disabled={!!s.pending || busy || s.network !== 'online'} onClick={client.refresh}>{tr('Refresh session')}</button>}
    </div>}
  </section>;
}
