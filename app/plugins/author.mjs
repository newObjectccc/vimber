// Node-only tooling. Compile for syntax checking, never evaluate package code.
import { lstatSync, readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { verify } from 'node:crypto';
import { readSource, DOMAIN, FORMAT } from './source-sdk/protocol.js';
import { LIMIT } from './driver-sdk/protocol.js';
import { verifyRelease } from './driver-sdk/verify.mjs';
import publishers from './official-keys.json' with { type:'json' };
import { slotFor } from '../src/plugins/contributions.js';
import { resolvePlugins } from '../src/plugins/registry.js';
import { packageEntry, unpack } from '../src/plugins/packages/manifest.js';

export function read(path, bytes) {
  const info = lstatSync(path);
  if (!info.isFile() || info.size > bytes) throw new Error('需要大小限制内的普通文件');
  return new TextDecoder('utf-8', {fatal:true}).decode(readFileSync(path));
}

export function builtinFiles() {
  const base = new URL('./',import.meta.url);
  return ['work-station.json', 'codediff.json'].map(file => ({
    file, builtin:true, content:read(new URL(file,base),65536),
  }));
}

export function inspect(file, text = read(file,LIMIT)) {
  const envelope = JSON.parse(text);
  if (envelope?.format===FORMAT) {
    const { manifest,code } = readSource(text);
    if (manifest.id==='source-linear') {
      const x = Buffer.from(publishers['work-station'].publicKey,'base64').toString('base64url');
      if (!verify(null,Buffer.from(DOMAIN+envelope.payload),{key:{kty:'OKP',crv:'Ed25519',x},format:'jwk'},Buffer.from(envelope.signature,'base64')))
        throw Error('来源签名无效');
    }
    new Script('"use strict";\n' + code,{filename:'source.js'});
    return {file,source:manifest};
  }
  if (typeof envelope?.format === 'string' && envelope.format.startsWith('vimber-driver/')) {
    const { id } = JSON.parse(envelope.payload);
    const slot = slotFor(id);
    if (!slot || !Object.hasOwn(publishers,id)) throw Error('未知官方插件');
    const {publicKey,service} = publishers[id];
    const pack = verifyRelease(text,publicKey,{id,service,entry:{version:'0.1'}});
    const candidate = {file,builtin:true,content:JSON.stringify(pack.entry),release:pack.version};
    const reg = resolvePlugins([candidate]);
    if (reg.issues.length || reg.plugins[0]?.view.kind !== slot.kind) throw Error('官方插件入口不兼容');
    return candidate;
  }
  const bundle = unpack(text);
  try { new Script('"use strict";\n' + bundle.code, { filename:'main.js', lineOffset:-1 }); }
  catch (e) { throw Error('main.js 语法错误 · ' + e.message); }
  return packageEntry(file, bundle);
}
