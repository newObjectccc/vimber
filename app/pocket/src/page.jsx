/** @jsxImportSource preact */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ChevronLeft, FileText, Film, LoaderCircle, Monitor, RotateCw } from 'lucide-preact';
import { feedback, tr } from './i18n.js';
import { readablePath } from './markdown.js';
import { fileSize } from '../../src/mobile/attachments.js';
import { pageName } from './pages.js';
import { Sheet } from './sheet.jsx';
import { PictureViewer } from './picture.jsx';
import { canPreview, previewFiles } from '../../src/mobile/previews.js';
import './page.css';

export function PageHelp({ s, close, file, client }) {
  const needsPort = file?.port != null && file.port !== s.permissions.htmlPort;
  const ready = s.network === 'online' && !!s.revision && canPreview(s.permissions, file) &&
    previewFiles(s.messages).some(p => p.key === file.key);
  if (file?.video) return <Sheet title={tr('Video preview')} close={close}>
    <p>{s.network !== 'online' ? tr('Disconnected. Keep your Mac awake with Vimber open.') :
      s.permissions.videos === undefined ? tr('Update Vimber on your Mac to play local videos.') :
      !s.permissions.videos ? tr('On your Mac, open Mobile → this device → Permissions and turn on “Preview conversation videos”. No need to pair again.') :
      ready ? tr('Permission granted. Play this video from your Mac?') : tr('Reopen the video from the conversation.')}</p>
    {ready && <button class="primary" onClick={() => { close(); client.preview(file); }}>{tr('Play video')}</button>}
  </Sheet>;
  if (file?.picture) return <Sheet title={tr('Image preview')} close={close}>
    <p>{file.attachment && !/\.(?:png|webp|gif|jpe?g)$/i.test(file.link) ?
      tr('This attachment was sent. Pocket can reopen PNG, JPEG, WebP and GIF images from your Mac.') :
      s.network !== 'online' ? tr('Disconnected. Keep your Mac awake with Vimber open.') :
      s.permissions.images === undefined ? tr('Update Vimber on your Mac to preview conversation images.') :
      !s.permissions.images ? tr('On your Mac, open Mobile → this device → Permissions and turn on “Preview conversation images”. No need to pair again.') :
      ready ? tr('Permission granted. Open this image from your Mac?') :
      file.attachment ? tr('This image is no longer available in the current conversation. Reopen the session or check the original file on your Mac.') :
      tr('This image isn’t available here. Ask the agent to link a PNG, JPEG, WebP or GIF in the shared project in its final reply.')}</p>
    {ready && <button class="primary" onClick={() => { close(); client.preview(file); }}>{tr('Preview')}</button>}
    {file.link && <p class="linkAddress" dir="auto">{readablePath(file.link)}</p>}
  </Sheet>;
  return <Sheet title={tr('HTML preview')} close={close}>
    <p>{s.network !== 'online' ? tr('Disconnected. Keep your Mac awake with Vimber open.') :
      s.permissions.html === undefined ? tr('Update Vimber on your Mac to preview local HTML on this phone.') :
      !file ? tr('Ask the agent for a link to an HTML file in this project or a static page such as http://localhost:8080/index.html.') :
      needsPort ? tr('On your Mac, open Mobile → this device → Permissions. If you trust this static site, enable “Preview HTML from agent replies”, set the local preview port to {0} and save.', file.port) :
      !s.permissions.html ? tr('On your Mac, open Mobile → this device → Permissions and turn on “Preview HTML from agent replies”. No need to pair again.') :
      ready ? tr('Permission granted. Open this page from your Mac?') :
      tr('Reopen this session and choose the HTML link again.')}</p>
    {ready && <button class="primary" onClick={() => { close(); client.preview(file); }}>{tr('Preview')}</button>}
  </Sheet>;
}

// Always install the policy before adding any untrusted markup. Only Pocket
// can access this frame's DOM. The sandbox never grants script execution.
const shell = '<!doctype html><html><head>' +
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob:; style-src \'unsafe-inline\'; font-src data:; base-uri \'none\'; form-action \'none\'">' +
  '<meta name="referrer" content="no-referrer">' +
  '<style>html{color-scheme:light;overflow-wrap:anywhere;-webkit-text-size-adjust:100%}body{font:16px/1.55 system-ui,sans-serif}' +
  'img,svg{max-width:100%}img{height:auto;cursor:zoom-in}pre{overflow:auto}a[data-vimber-anchor],a[data-vimber-photo]{cursor:pointer;text-decoration:underline}' +
  'img[data-vimber-image]:not([src]){display:block;background:#8881;min-height:42px}html{overscroll-behavior:contain}</style></head><body></body></html>';

function mount(doc, html) {
  // Parse outside the browsing context, then adopt only static content.
  const input = doc.implementation.createHTMLDocument('');
  input.documentElement.innerHTML = html;
  input.querySelectorAll('script,link,meta,base,frame,iframe,object,embed,template,form,input,textarea,select,animate,set,animateTransform,animateMotion,foreignObject').forEach(n => n.remove());
  for (const el of input.querySelectorAll('*')) {
    if (el.localName === 'button') el.setAttribute('disabled', '');
    for (const attr of [...el.attributes]) {
      const name = attr.localName.toLowerCase();
      if (name.startsWith('on') || ['srcset','srcdoc','ping','autofocus','contenteditable','target','download','action','formaction','poster','background'].includes(name) ||
          (name === 'href' && (el.localName === 'a' || !attr.value.startsWith('#'))) ||
          (name === 'src' && !(el.localName === 'img' && attr.value.startsWith('data:image/'))))
        el.removeAttributeNode(attr);
    }
  }
  for (const attr of [...input.documentElement.attributes]) doc.documentElement.setAttribute(attr.name, attr.value);
  while (input.head.firstChild) doc.head.append(input.head.firstChild);
  doc.body.replaceWith(input.body);
  return doc;
}

function jump(doc, hash) {
  if (!hash) return;
  try { doc.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView(); } catch { /* malformed fragment */ }
}

function bindActions(doc, activate, back) {
  // WebKit also suppresses parent-installed DOM listeners in a scriptless
  // sandbox. Check the behavior directly, without granting scripts access.
  let listens = false;
  const probe = () => { listens = true; };
  doc.addEventListener('pocket-probe', probe);
  doc.dispatchEvent(new Event('pocket-probe'));
  doc.removeEventListener('pocket-probe', probe);

  const links = 'a[data-vimber-anchor],a[data-vimber-photo]';
  const actions = [...doc.querySelectorAll(links + ',img[src],img[data-vimber-image]')]
    .filter(el => !el.parentElement?.closest(links));
  if (!listens) {
    // A native disclosure toggles even with scripts blocked. Observe just
    // the wrappers we add, leaving the report's own disclosures untouched.
    const observer = new MutationObserver(records => {
      for (const { target } of records) {
        if (!target.open) continue;
        target.open = false;
        const action = target.firstElementChild?.firstElementChild;
        if (action) activate(action);
      }
    });
    for (const el of actions) {
      const details = doc.createElement('details'), summary = doc.createElement('summary');
      details.style.cssText = summary.style.cssText = 'display:contents!important';
      el.replaceWith(details);
      details.append(summary);
      summary.append(el);
      observer.observe(details, { attributes: true, attributeFilter: ['open'] });
    }
    return () => observer.disconnect();
  }
  for (const el of actions) {
    el.setAttribute('role', el.hasAttribute('data-vimber-anchor') ? 'link' : 'button');
    el.setAttribute('tabindex', '0');
  }
  const click = e => {
    const action = e.target.closest(links) || e.target.closest('img');
    if (action) { e.preventDefault(); activate(action); }
  };
  function keydown(e) {
    if (e.key === 'Escape') { e.preventDefault(); back.current?.(); }
    else if (e.key === 'Enter' || e.key === ' ') click(e);
  }
  doc.addEventListener('click', click, true);
  doc.addEventListener('keydown', keydown);
  return () => {
    doc.removeEventListener('click', click, true);
    doc.removeEventListener('keydown', keydown);
  };
}

function PageFrame({ page, openImage, back, title }) {
  const ref = useRef(), applied = useRef(0);
  const [doc, setDoc] = useState(null);
  const [broken, setBroken] = useState(false);
  const { images } = page;
  const latest = useRef();
  latest.current = images;
  useLayoutEffect(() => {
    if (!doc) return;
    function activate(el) {
      if (el.dataset.vimberAnchor) return jump(doc, el.dataset.vimberAnchor);
      const img = el.localName === 'img' ? el : el.querySelector('img');
      const photo = latest.current[Number(el.dataset.vimberPhoto) - 1] || img?.getAttribute('src');
      if (photo && (photo.startsWith('data:image/') || latest.current.includes(photo))) openImage(photo);
    }
    const unbind = bindActions(doc, activate, back);
    jump(doc, page.file.link.match(/#.*/)?.[0]);
    return unbind;
  }, [doc]);
  useLayoutEffect(() => {
    if (!doc) return;
    while (applied.current < images.length) {
      const src = images[applied.current++];
      const id = applied.current;
      const variable = '--vimber-image-' + id;
      if (src && page.html.includes('var(' + variable + ','))
        doc.documentElement.style.setProperty(variable, 'url("' + src + '")');
      for (const img of doc.querySelectorAll('img[data-vimber-image="' + id + '"]')) {
        if (src) img.src = src;
        else img.replaceWith(doc.createTextNode(img.alt || tr('Image unavailable')));
      }
    }
  }, [doc, images]);
  if (broken) return <div class="placeholder"><FileText/>{tr('This page needs the desktop app. Open it on your Mac.')}</div>;
  return <iframe class="pageFrame" ref={ref} title={tr('HTML preview')} sandbox="allow-same-origin"
    referrerPolicy="no-referrer" srcDoc={shell} onLoad={() => {
      try {
        const content = mount(ref.current.contentDocument, page.html);
        if (!content.body.textContent.trim() && !content.body.querySelector('img,svg,canvas,table,hr')) return setBroken(true);
        if (content.title.trim()) title(content.title.trim().slice(0, 160));
        applied.current = 0;
        setDoc(content);
      } catch { setBroken(true); }
    }}/>;
}

function Video({ page, retry }) {
  const [broken, setBroken] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const ref = useRef();
  useLayoutEffect(() => {
    const player = ref.current;
    if (!player) return;
    return () => {
      player.pause();
      player.removeAttribute('src');
      player.load();
    };
  }, [page.url]);
  if (broken || page.error) return <div class="placeholder" role="alert">
    <Film size={32}/><b>{tr('Video unavailable')}</b>
    <p>{feedback(page.error) || tr('Can’t play this format on this device. Try an MP4 with H.264 video and AAC audio.')}</p>
    <button class="soft" onClick={retry}>{tr('Retry')}</button>
  </div>;
  if (!page.url) return <div class="placeholder" role="status">
    <LoaderCircle class="spin"/>{tr('Opening from Mac…')}
    {!!page.size && <><progress max={page.size} value={page.received}/>{fileSize(page.received)} / {fileSize(page.size)}</>}
  </div>;
  return <div class="videoStage">
    <video playsInline controls preload="metadata" ref={ref} src={page.url} aria-label={pageName(page.file.link)}
      controlsList="nodownload noremoteplayback" disablePictureInPicture disableRemotePlayback
      onLoadedData={() => setWaiting(false)} onCanPlay={() => setWaiting(false)} onPlaying={() => setWaiting(false)}
      onWaiting={() => setWaiting(true)} onSeeking={() => setWaiting(true)} onSeeked={() => setWaiting(false)}
      onError={() => setBroken(true)}/>
    {waiting && <div class="videoWaiting" role="status"><LoaderCircle size={18} class="spin"/>{tr('Buffering…')}</div>}
  </div>;
}

export function PageViewer({ page, client, name, back }) {
  const ref = useRef();
  const [title, setTitle] = useState(pageName(page.file.link));
  const [photo, setPhoto] = useState(null);
  const close = client.closePreview;
  const reload = () => client.preview(page.file);
  const dismiss = () => photo ? setPhoto(null) : close();
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    back.current = dismiss;
    return () => { back.current = null; };
  });
  const loading = page.stage === 'receiving';
  return <dialog ref={ref} class="pageViewer" aria-label={page.file.video ? tr('Video preview') : tr('HTML preview')}
    onCancel={e => { e.preventDefault(); dismiss(); }}>
    <header class="pageHead">
      <button class="icon" aria-label={tr('Back to conversation')} onClick={close}><ChevronLeft size={24}/></button>
      <div><h2 dir="auto">{title}</h2><small><Monitor size={13}/><bdi>{name}{page.file.port ? ':' + page.file.port : ''}</bdi>
        <span>· {page.file.video ? page.size ? fileSize(page.size) : tr('Video preview') : tr('Read-only preview')}</span></small></div>
      <button class="icon" aria-label={tr('Reload from Mac')} onClick={reload}><RotateCw size={19}/></button>
    </header>
    {page.file.video ? <Video page={page} retry={reload}/> : page.html ? <PageFrame page={page} title={setTitle} openImage={setPhoto} back={back}/> :
      <div class="placeholder" role="status">
        {loading ? <><LoaderCircle class="spin"/>{tr('Opening from Mac…')}
          {!!page.size && <><progress max={page.size} value={page.received}/>{fileSize(page.received)} / {fileSize(page.size)}</>}</> :
          <><FileText/><b>{tr('Page unavailable')}</b><p>{feedback(page.error)}</p>
            <button class="soft" onClick={reload}>{tr('Retry')}</button></>}
      </div>}
    {page.html && (loading || page.partial || page.error) && <div class="pageStatus" role="status">
      {loading ? <><LoaderCircle size={14} class="spin"/>{tr('Loading images · {0} of {1}', page.images.length, page.count)}</> :
        <>{feedback(page.error) || tr('Some images or styles are unavailable.')}<button onClick={reload}>{tr('Retry')}</button></>}
    </div>}
    {photo && <PictureViewer source={photo} name={tr('Enlarged image')} close={() => setPhoto(null)}/>}
  </dialog>;
}
