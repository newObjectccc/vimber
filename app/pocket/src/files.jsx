/** @jsxImportSource preact */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Check, ChevronDown, ChevronUp, Download, FileText, Image, Package, X } from 'lucide-preact';
import { fileSize, isImage } from '../../src/mobile/attachments.js';
import { downloadHint } from './view.js';

// Decode a small local thumbnail only while editing. Never request a remote
// image from a transcript, or keep a full-resolution photo in the DOM.
function Thumbnail({ file }) {
  const ref = useRef();
  const [ready, show] = useState(false);
  useEffect(() => {
    show(false);
    if (typeof createImageBitmap !== 'function' || !file.slice || !isImage(file) || file.size > 12 * 1024 * 1024) return;
    let disposed = false;
    const observer = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting || disposed) return;
      observer.disconnect();
      try {
        const bitmap = await createImageBitmap(file, { resizeWidth: 88, resizeHeight: 88, resizeQuality: 'low' });
        try {
          if (!disposed) {
            ref.current.getContext('2d').drawImage(bitmap, 0, 0, 88, 88);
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
    <canvas width="88" height="88" hidden={!ready} ref={ref}/>
  </>;
}

export function Files({ files, remove, disabled }) {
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
  const summary = files.length + ' 个附件 · ' + fileSize(files.reduce((n, f) => n + f.size, 0));
  const fold = !remove && files.length > 4;
  return <>
    {remove && files.length > 1 && <small class="fileCount">{summary}</small>}
    <section ref={strip} class={remove ? 'fileStrip' : fold ? 'sentFiles grouped' : 'sentFiles'}
      aria-label={remove ? '待发送附件' : '已发送附件'}>
      {fold && <button class="fileSummary soft" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <FileText size={18}/>{summary}{expanded ? <ChevronUp size={16}/> : <ChevronDown size={16}/>}
      </button>}
      {(!fold || expanded) && files.map((file, i) => <div class="fileItem" key={file.name + '/' + i}>
        <Thumbnail file={file}/>
        <div><span dir="auto">{file.name}</span><small>{fileSize(file.size)}</small></div>
        {remove && <button class="icon" disabled={disabled} onClick={() => remove(i)} aria-label={'移除 ' + file.name}><X size={16}/></button>}
      </div>)}
    </section>
  </>;
}

export function Transfer({ transfer, cancel }) {
  const { total, sent, name, index, count } = transfer;
  return <section class="transferring" role="status">
    <div><span>正在发送 {count > 1 && `${index + 1}/${count} · `}{name}</span>
      <progress aria-label="附件进度" max={total} value={sent} aria-valuetext={fileSize(sent) + ' / ' + fileSize(total)}/>
      <small>{fileSize(sent)} / {fileSize(total)}</small>
      {total > 3 * 1024 * 1024 && <small class="keepOpen">请保持 Pocket 在前台</small>}</div>
    <small>{Math.floor(sent * 100 / total)}%</small>
    <button class="textButton" onClick={cancel}>取消发送</button>
  </section>;
}

export function PackageFile({ file, s, client }) {
  const current = file.key && s.download?.key === file.key ? s.download : null;
  const busy = !current && !!downloadHint(s);
  const { stage, received, error } = current || {};
  const fetching = stage === 'receiving', saving = stage === 'saving', saved = stage === 'saved', ready = stage === 'ready';
  const disabled = busy || s.network !== 'online' || !s.revision;
  const label = fetching ? `${Math.floor(100 * received / file.size)}% · ${fileSize(received)} / ${fileSize(file.size)}` :
    saving ? '请选择保存位置' : ready ? '已校验，等待保存' : saved ? '已保存到所选位置' :
      file.size ? 'Android 安装包 · ' + fileSize(file.size) : 'Android 安装包';
  return <section class="apk" aria-label={'安装包 ' + file.name}>
    <div class="apkRow">
      <div class={'apkIcon' + (saved ? ' saved' : '')}>{saved ? <Check size={21}/> : <Package size={21}/>}</div>
      <div class="apkInfo">
        <b dir="auto">{file.name}</b>
        <small role="status">{label}</small>
      </div>
      {fetching ? <button class="textButton" aria-label="取消下载" onClick={client.cancelDownload}>取消</button> :
        ready ? <button class="textButton" onClick={client.saveDownload}>保存</button> :
        !saving && file.key && <button class="apkButton" disabled={disabled}
          aria-label={(saved || error ? '重新下载 ' : '下载 ') + file.name} onClick={() => client.download(file)}>
          {saved ? '再下载' : error ? '重试' : <><Download size={15}/>下载</>}
        </button>}
    </div>
    {fetching && <>
      <progress aria-label="下载进度" max={file.size} value={received} aria-valuetext={label}/>
      <small>请保持 Pocket 在前台</small>
    </>}
    {(file.issue || error || ready) && <div class="apkNote">
      <small role={error ? 'alert' : undefined}>{file.issue || error || '可重新选择位置，无需再次下载'}</small>
      {ready ? <button class="textButton" onClick={client.cancelDownload}>丢弃</button> :
        !s.demo && <button class="textButton" disabled={!!s.pending || busy || s.network !== 'online'} onClick={client.refresh}>刷新会话</button>}
    </div>}
  </section>;
}
