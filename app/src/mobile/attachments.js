// Leave room for JSON, base64, and the authenticated envelope within 384 KiB.
export const CHUNK = 192 * 1024;
const MIB = 1024 * 1024;
export const LIMIT = 256 * MIB;
export const MAX_FILES = 20;
export const uploadLimits = { count: MAX_FILES, bytes: LIMIT };
// A new phone may still be connected to a Mac with the original native limits.
export function supportedLimits(offered) {
  return offered?.count === MAX_FILES && offered.bytes === LIMIT ? uploadLimits : { count: 6, bytes: 24 * MIB };
}
export const limitText = limits => `最多 ${limits.count} 个附件，合计 ${limits.bytes / MIB} MiB`;
export const NEW = ':new';
export function filesIssue(files, limits = uploadLimits) {
  const help = limits.bytes < LIMIT ? '，更新 Mac 上的 Vimber 可放宽限制' : '，请分次发送或先压缩';
  if (!Array.isArray(files) || !files.length || files.length > limits.count) return `一次最多发送 ${limits.count} 个附件` + help;
  let bytes = 0;
  for (const file of files) {
    if (!file || !Number.isSafeInteger(file.size) || file.size < 1) return '无法发送空文件，请重新选择';
    if (typeof file.name !== 'string' || !file.name.trim() || /^[.]{1,2}$|[\\/\x00-\x1f\x7f-\x9f]/.test(file.name) ||
        new TextEncoder().encode(file.name).length > 512) return '文件名无效，请重命名后再试';
    bytes += file.size;
  }
  return bytes > limits.bytes ? `附件合计超过 ${limits.bytes / MIB} MiB` + help : '';
}

export function fileSize(size) {
  if (size < 1024) return size + ' B';
  if (size < MIB) return Math.ceil(size / 1024) + ' KiB';
  return (size / MIB).toFixed(1) + ' MiB';
}

export function isImage(file) {
  return /\.(?:png|webp|gif|jpe?g|avif|heic|heif|bmp)$/i.test(file.name);
}
