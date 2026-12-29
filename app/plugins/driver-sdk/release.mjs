import { tr } from './i18n.js';
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from './build.mjs';
import { DOMAIN, FORMAT, LIMIT } from './protocol.js';

export function signedPackage(payload, pem, publisher) {
  const key = createPrivateKey(pem);
  const publicKey = createPublicKey(key).export({ format: 'jwk' });
  if (key.asymmetricKeyType !== 'ed25519' || Buffer.from(publicKey.x, 'base64url').toString('base64') !== publisher)
    throw Error(tr('Signing key does not match the repository’s publisher public key', '签名密钥与当前仓库的发布公钥不匹配'));
  const signature = sign(null, Buffer.from(DOMAIN + payload), key).toString('base64');
  const content = JSON.stringify({ format: FORMAT, payload, signature }) + '\n';
  if (Buffer.byteLength(content) > LIMIT) throw Error(tr('Signed package exceeds 512 KiB', '签名包超过 512 KiB'));
  return content;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, ...rest] = process.argv.slice(2);
  if (!file || rest.length) throw Error(tr('Usage: npm run release -- <key-file-outside-repo>', '用法 npm run release -- <仓库外的私钥文件>'));
  const { base, payload } = await build();
  const { publicKey } = JSON.parse(readFileSync('publisher.json', 'utf8'));
  const content = signedPackage(payload, readFileSync(file), publicKey);
  writeFileSync(base + '.vimber', content);
  console.log(base + '.vimber', Buffer.byteLength(content), 'bytes');
}
