import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createPrivateKey, sign, verify } from 'node:crypto';
import { Script } from 'node:vm';
import { DOMAIN, FORMAT, readSource, manifest } from './protocol.js';

const dir = process.cwd();
const read = path => readFileSync(join(dir,path),'utf8');
const m = manifest({ ...JSON.parse(read('plugin.json')), version:JSON.parse(read('package.json')).version });
const code = read('src/source.js');
new Script('"use strict";\n' + code, { filename:'source.js' });
if (!/\bfunction\s*\*\s*sync\s*\(/.test(code)) throw Error('请提供 function* sync(ctx) 入口');
const payload = JSON.stringify({ manifest:m, code });
const envelope = { format:FORMAT, payload };
if (m.id === 'source-linear') {
  const file = process.argv[2] || process.env.VIMBER_SIGNING_KEY_FILE;
  if (!file) throw Error('请指定发布密钥文件');
  const bytes = Buffer.from(DOMAIN + payload);
  const signature = sign(null,bytes,createPrivateKey(readFileSync(file)));
  const key = Buffer.from(JSON.parse(read('publisher.json')).publicKey,'base64').toString('base64url');
  if (!verify(null, bytes,{key:{kty:'OKP',crv:'Ed25519',x:key},format:'jwk'},signature)) throw Error('签名与发布者不符');
  envelope.signature = signature.toString('base64');
}
const raw = JSON.stringify(envelope) + '\n';
readSource(raw);
mkdirSync('dist',{recursive:true});
const output = 'dist/' + m.id + '-' + m.version + '.vimber';
writeFileSync(output,raw);
console.log(output);
