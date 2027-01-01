// Keep media offers separate on the wire so older phones never try to
// display binary data as HTML. Only the Mac's current selection grants a key.
export const attachmentPicture = file => ({ key: file.picture, link: file.name, picture: true, attachment: true });
export const replyFiles = message => [
  ...(message.pages || []),
  ...(message.videos || []).map(({ key, link }) => ({ key, link, video: true })),
  ...(message.pictures || []).map(({ key, link }) => ({ key, link, picture: true })),
];
export const previewFiles = messages => messages.flatMap(m => m.user
  ? (m.attachments || []).filter(f => f.picture).map(attachmentPicture)
  : replyFiles(m));

export const canPreview = (permissions, file) => !!file && (file.video ? permissions.videos === true && !file.picture : file.picture
  ? permissions.images === true
  : permissions.html === true && (file.port == null || permissions.htmlPort === file.port));
