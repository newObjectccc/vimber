// Leave room for JSON, base64, and the authenticated envelope within 384 KiB.
export const CHUNK = 192 * 1024;
export const LIMIT = 24 * 1024 * 1024;
export const MAX_FILES = 6;
export const NEW = ':new';
export function filesIssue(files) {
  if (!Array.isArray(files) || !files.length || files.length > MAX_FILES) return '一次最多发送 6 个附件';
  let bytes = 0;
  for (const file of files) {
    if (!file || !Number.isSafeInteger(file.size) || file.size < 1) return '无法发送空文件，请重新选择';
    if (typeof file.name !== 'string' || !file.name.trim() || /^[.]{1,2}$|[\\/\x00-\x1f\x7f-\x9f]/.test(file.name) ||
        new TextEncoder().encode(file.name).length > 512) return '文件名无效，请重命名后再试';
    bytes += file.size;
  }
  return bytes > LIMIT ? '附件合计超过 24 MiB，请分次发送或先压缩' : '';
}

export function fileSize(size) {
  if (size < 1024) return size + ' B';
  if (size < 1024 * 1024) return Math.ceil(size / 1024) + ' KB';
  return (size / (1024 * 1024)).toFixed(1) + ' MB';
}

export function isImage(file) {
  return /\.(?:png|webp|gif|jpe?g|avif|heic|heif|bmp)$/i.test(file.name);
}
