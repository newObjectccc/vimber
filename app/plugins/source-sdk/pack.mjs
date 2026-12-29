import { tr } from './i18n.js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createPrivateKey, sign, verify } from 'node:crypto';
import { Script } from 'node:vm';
import { DOMAIN, FORMAT, readSource, manifest, signed } from './protocol.js';

const [arg,...extra] = process.argv.slice(2);
if (extra.length) throw Error(tr('Provide a key file or --unsigned', '请指定一个私钥文件或 --unsigned'));
const unsigned = arg === '--unsigned';
const dir = process.cwd();
const read = path => readFileSync(join(dir,path),'utf8');
const m = manifest({ ...JSON.parse(read('plugin.json')), version:JSON.parse(read('package.json')).version });
const code = read('src/source.js');
new Script('"use strict";\n' + code, { filename:'source.js' });
if (!/\bfunction\s*\*\s*sync\s*\(/.test(code)) throw Error(tr('Define a function* sync(ctx) entry point', '请提供 function* sync(ctx) 入口'));
const payload = JSON.stringify({ manifest:m, code });
const envelope = { format:FORMAT, payload };
if (unsigned) {
  // Account for the eventual signature and escaped payload in the size limit.
  readSource(JSON.stringify(signed(m.id) ? { ...envelope, signature:'x'.repeat(88) } : envelope) + '\n');
  const file = 'dist/' + m.id + '-' + m.version + '.json';
  mkdirSync('dist',{recursive:true});
  writeFileSync(file,payload);
  console.log(file);
} else {
  if (signed(m.id)) {
    const file = arg || process.env.VIMBER_SIGNING_KEY_FILE;
    if (!file) throw Error(tr('Supply a release key file', '请指定发布密钥文件'));
    const bytes = Buffer.from(DOMAIN + payload);
    const signature = sign(null,bytes,createPrivateKey(readFileSync(file)));
    const key = Buffer.from(JSON.parse(read('publisher.json')).publicKey,'base64').toString('base64url');
    if (!verify(null, bytes,{key:{kty:'OKP',crv:'Ed25519',x:key},format:'jwk'},signature)) throw Error(tr('Signature does not match the publisher', '签名与发布者不符'));
    envelope.signature = signature.toString('base64');
  }
  const raw = JSON.stringify(envelope) + '\n';
  readSource(raw);
  mkdirSync('dist',{recursive:true});
  const output = 'dist/' + m.id + '-' + m.version + '.vimber';
  writeFileSync(output,raw);
  console.log(output);
}
