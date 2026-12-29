// One worker, one guest. Nothing in this file is evaluated by the guest.
import { setLanguage } from '../../language.js';
import { startGuest } from './engine.js';

let guest;
self.onmessage = async ({ data }) => {
  try {
    setLanguage(data.language);
    if (typeof data.code === 'string') {
      guest = await startGuest(data.code, !!data.compileOnly, !!data.source);
      self.postMessage({ ready: true });
    } else {
      self.postMessage({ output: guest.send(data.input) });
    }
  } catch (error) {
    self.postMessage({ error: String(error.message || error).slice(0, 240) });
    self.close();
  }
};
