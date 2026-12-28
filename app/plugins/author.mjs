// Node-only tooling. Compile for syntax checking, never evaluate package code.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { Script } from 'node:vm';
import { BUNDLE_BYTES, packageEntry, unpack } from '../src/plugins/packages/manifest.js';

export function read(path, bytes) {
  const info = lstatSync(path);
  if (!info.isFile() || info.size > bytes) throw new Error('需要大小限制内的普通文件');
  return new TextDecoder('utf-8', {fatal:true}).decode(readFileSync(path));
}

export function builtinFiles() {
  const base = new URL('./',import.meta.url);
  return readdirSync(base).filter(f => f.endsWith('.json') && !f.endsWith('.schema.json')).map(file => ({
    file, builtin:true, content:read(new URL(file,base),65536),
  }));
}

export function inspect(file, text = read(file,BUNDLE_BYTES)) {
  const bundle = unpack(text);
  new Script('"use strict";\n' + bundle.code, { filename:'main.js', lineOffset:-1 });
  return packageEntry(file, bundle);
}
