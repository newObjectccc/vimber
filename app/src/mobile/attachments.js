import { tr } from './i18n.js';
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
export const limitText = limits => tr('Up to {0} attachments, {1} MiB total', limits.count, limits.bytes / MIB);
export const NEW = ':new';
export function filesIssue(files, limits = uploadLimits) {
  const help = limits.bytes < LIMIT ? tr('. Update Vimber on your Mac to raise the limit') : tr('. Send in batches or compress the files first');
  if (!Array.isArray(files) || !files.length || files.length > limits.count) return tr('Send up to {0} attachments at a time', limits.count) + help;
  let bytes = 0;
  for (const file of files) {
    if (!file || !Number.isSafeInteger(file.size) || file.size < 1) return tr('Empty files can’t be sent. Choose another file.');
    if (typeof file.name !== 'string' || !file.name.trim() || /^[.]{1,2}$|[\\/\x00-\x1f\x7f-\x9f]/.test(file.name) ||
        new TextEncoder().encode(file.name).length > 512) return tr('Invalid filename. Rename the file and try again.');
    bytes += file.size;
  }
  return bytes > limits.bytes ? tr('Attachments exceed {0} MiB in total', limits.bytes / MIB) + help : '';
}

// The picker can return a mixture of empty, oversized and valid files.
// Keep the existing draft and accept valid new files in the chosen order.
export function pickedFiles(current, items, limits = uploadLimits) {
  const files = [...current];
  let first, skipped = 0;
  for (const file of items) {
    const problem = filesIssue([...files, file], limits);
    if (!problem) files.push(file);
    else {
      skipped++;
      first ||= { name: String(file?.name || '').slice(0, 60), problem };
    }
  }
  const issue = first ? tr('Added {0}, skipped {1}. {2} · {3}', files.length - current.length, skipped, first.name, first.problem) : '';
  return { files, issue };
}

export function fileSize(size) {
  if (size < 1024) return size + ' B';
  if (size < MIB) return Math.ceil(size / 1024) + ' KiB';
  return (size / MIB).toFixed(1) + ' MiB';
}

export function isImage(file) {
  return /\.(?:png|webp|gif|jpe?g|avif|heic|heif|bmp)$/i.test(file.name);
}
