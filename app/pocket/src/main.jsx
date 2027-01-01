/** @jsxImportSource preact */
import { language, localize, restoreLanguage } from './i18n.js';
import { render } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { createClient, blank } from './client.js';
import { demoClient } from './demo.js';
import { apkStorage, videoPlayer, deviceName, native, transferActive, vault } from './native.js';
import { Start } from './start.jsx';
import { Sessions } from './sessions.jsx';
import './style.css';

restoreLanguage();
localize(() => { document.documentElement.lang = language; });

function Companion() {
  const [, repaint] = useState(language);
  useEffect(() => localize(() => repaint(language)), []);
  const [demo, setDemo] = useState(__DEMO__);
  const [view, update] = useState({ ...blank(), stage: 'loading' });
  const client = useMemo(() => demo
    ? demoClient(update, () => setDemo(false))
    : createClient({ deviceName, vault, apkStorage, videoPlayer, local: __TEST_RELAY__, update }), [demo]);
  const transferring = !!view.transfer || view.download?.stage === 'receiving' || view.page?.stage === 'receiving';
  useEffect(() => {
    const sync = () => transferActive(transferring && !document.hidden);
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
    };
  }, [transferring]);
  useEffect(() => {
    client.start();
    const resume = () => {
      if (!document.hidden && !demo && client.state.stage === 'sessions' &&
          client.state.network !== 'online' && !client.state.pending) client.retry();
    };
    const visible = () => {
      document.documentElement.classList.toggle('private', native && document.hidden && client.state.stage === 'sessions');
      resume();
    };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('online', resume);
    return () => {
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('online', resume);
      client.close();
    };
  }, [client]);
  return view.stage === 'sessions' && view.demo === demo
    ? <Sessions s={view} client={client}/> : <Start s={view} client={client} demo={() => setDemo(true)}/>;
}

const resize = () => {
  const v = window.visualViewport;
  if (v && v.scale === 1) {
    document.documentElement.style.setProperty('--screen-height', v.height + 'px');
    document.documentElement.style.setProperty('--screen-y', v.offsetTop + 'px');
  }
};
window.visualViewport?.addEventListener('resize', resize);
window.visualViewport?.addEventListener('scroll', resize);
resize();
render(<Companion/>, document.getElementById('app'));
