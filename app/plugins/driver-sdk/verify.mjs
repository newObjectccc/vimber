import { tr } from './i18n.js';
import { createPublicKey, verify } from 'node:crypto';
import { readFileSync, lstatSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DOMAIN, FORMAT, LIMIT, validatePayload } from './protocol.js';

export function verifyRelease(source, publisher, manifest) {
  if (Buffer.byteLength(source) > LIMIT) throw Error(tr('Package too large', '安装包过大'));
  const {format, payload, signature, ...extra} = JSON.parse(source);
  if (format !== FORMAT || typeof payload !== 'string' || typeof signature !== 'string' ||
      Object.keys(extra).length) throw Error(tr('Incompatible plugin format', '不兼容的插件格式'));
  const key = createPublicKey({format:'jwk', key:{
    kty:'OKP', crv:'Ed25519', x:Buffer.from(publisher,'base64').toString('base64url'),
  }});
  const sig = Buffer.from(signature,'base64');
  if (sig.toString('base64') !== signature || !verify(null,Buffer.from(DOMAIN + payload),key,sig))
    throw Error(tr('Invalid plugin signature', '插件签名无效'));
  const pack = validatePayload(JSON.parse(payload));
  if (pack.id !== manifest.id || pack.service !== manifest.service ||
      pack.entry.version !== manifest.entry.version) throw Error(tr('Plugin does not match this repository', '插件与当前仓库不匹配'));
  return pack;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file,...extra] = process.argv.slice(2);
  if (!file || extra.length) throw Error(tr('Usage: npm run verify -- <plugin.vimber>', '用法 npm run verify -- <插件.vimber>'));
  const info = lstatSync(file);
  if (!info.isFile() || info.size > LIMIT) throw Error(tr('Choose a regular file up to 512 KiB', '请提供 512 KiB 以内的普通文件'));
  const {publicKey} = JSON.parse(readFileSync('publisher.json','utf8'));
  const manifest = JSON.parse(readFileSync('plugin.json','utf8'));
  const pack = verifyRelease(readFileSync(file,'utf8'),publicKey,manifest);
  console.log('✓',pack.id,'v'+pack.version,'· Driver API',pack.api,'·',pack.service,'v'+pack.serviceVersion);
}
