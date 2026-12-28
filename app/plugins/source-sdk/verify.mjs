// Node-only verification. Never evaluate an incoming source package.
import { verify } from 'node:crypto';
import { readSource, signed, DOMAIN } from './protocol.js';

export function verifySource(raw, publisher) {
  const source = readSource(raw);
  if (signed(source.manifest.id)) {
    const { payload, signature } = source.envelope;
    const sig = Buffer.from(signature,'base64');
    const x = Buffer.from(publisher,'base64').toString('base64url');
    if (sig.toString('base64') !== signature ||
        !verify(null,Buffer.from(DOMAIN+payload),{key:{kty:'OKP',crv:'Ed25519',x},format:'jwk'},sig))
      throw Error('来源签名无效');
  }
  return source;
}
