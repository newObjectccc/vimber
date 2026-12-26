import { readFileSync } from 'node:fs';
import { createRelay } from './server.mjs';

const relay = createRelay({
  hostKey: process.env.RELAY_KEY_FILE ? readFileSync(process.env.RELAY_KEY_FILE, 'utf8').trim() : process.env.RELAY_KEY,
});
relay.server.listen(Number(process.env.PORT || 8787), process.env.BIND || '127.0.0.1');
process.once('SIGTERM', () => relay.close());
process.once('SIGINT', () => relay.close());
