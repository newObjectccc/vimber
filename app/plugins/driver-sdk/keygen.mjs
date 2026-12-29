import { tr } from './i18n.js';
import { generateKeyPairSync } from 'node:crypto';
import { realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';

// First release of a new publisher only. Never print the private key.
const [file, ...rest] = process.argv.slice(2);
if (!file || rest.length || !isAbsolute(file)) throw Error(tr('Usage: node sdk/keygen.mjs <absolute-key-path-outside-repo>', '用法 node sdk/keygen.mjs <仓库外的私钥绝对路径>'));
const location = join(realpathSync(dirname(file)), basename(file));
if (!relative(realpathSync('.'), location).startsWith('../')) throw Error(tr('Keep the private key outside the repository', '请将私钥保存在仓库外'));
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
writeFileSync(location, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
console.log(Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64'));
