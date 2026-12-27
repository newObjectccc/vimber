/** @jsxImportSource preact */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { FileText, Image, X } from 'lucide-preact';
import { fileSize, isImage } from '../../src/mobile/attachments.js';

// Decode a small local thumbnail only while editing. Never request a remote
// image from a transcript, or keep a full-resolution photo in the DOM.
function Thumbnail({ file }) {
  const ref = useRef();
  const [ready, show] = useState(false);
  useEffect(() => {
    show(false);
    if (typeof createImageBitmap !== 'function' || !file.slice || !isImage(file)) return;
    let disposed = false;
    (async () => {
      try {
        const bitmap = await createImageBitmap(file, { resizeWidth: 88, resizeHeight: 88, resizeQuality: 'low' });
        try {
          if (!disposed) {
            ref.current.getContext('2d').drawImage(bitmap, 0, 0, 88, 88);
            show(true);
          }
        } finally { bitmap.close(); }
      } catch { /* Metadata and an icon are still available. */ }
    })();
    return () => { disposed = true; };
  }, [file]);
  return <>
    {!ready && (isImage(file) ? <Image size={21}/> : <FileText size={21}/>)}
    <canvas width="88" height="88" hidden={!ready} ref={ref}/>
  </>;
}

export function Files({ files, remove, disabled }) {
  const strip = useRef();
  const count = useRef(0);
  useLayoutEffect(() => {
    const size = files?.length || 0;
    if (remove && size > count.current && strip.current) strip.current.scrollLeft = strip.current.scrollWidth;
    count.current = size;
  }, [files?.length, !!remove]);
  if (!files?.length) return null;
  return <section ref={strip} class={remove ? 'fileStrip' : 'sentFiles'} aria-label={remove ? '待发送附件' : '已发送附件'}>
    {files.map((file, i) => <div class="fileItem" key={file.name + '/' + i}>
      <Thumbnail file={file}/>
      <div><span dir="auto">{file.name}</span><small>{fileSize(file.size)}</small></div>
      {remove && <button class="icon" disabled={disabled} onClick={() => remove(i)} aria-label={'移除 ' + file.name}><X size={16}/></button>}
    </div>)}
  </section>;
}

export function Transfer({ transfer, cancel }) {
  const { total, sent, name } = transfer;
  return <section class="transferring" role="status">
    <div><span>正在发送 {name}</span><progress aria-label="附件进度" value={sent} max={total}/></div>
    <small>{Math.floor(sent * 100 / total)}%</small>
    <button class="textButton" onClick={cancel}>取消发送</button>
  </section>;
}
