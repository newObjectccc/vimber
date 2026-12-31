import { NEW } from '../../src/mobile/attachments.js';
import { liveMessages } from '../../src/mobile/turn-actions.js';

export const sendsMessage = type => type === 'reply' || type === 'create' || liveMessages.has(type);

// Files can be added/removed while the user checks history. Never retain a
// permission-revoked File just to match it against an eventual receipt.
export function uncertainSend(packet, files) {
  const { op, type, tag, project, text } = packet;
  return { op, type, tag, project, text, files: new WeakSet(packet.upload ? files : []) };
}

// A receipt identifies the operation, not merely an equal line of history.
// Only clear what is still the original submission. Never submit from here.
export function resolveSend(state, id, op, outcome) {
  const sent = state.issues[id]?.delivery;
  if (!sent || sent.op !== op || sent.project !== state.project ||
      (id !== NEW && !state.cards.some(c => c.id === id && c.tag === sent.tag)) ||
      !['delivered', 'edit'].includes(outcome)) return;
  const update = { issues: { ...state.issues } };
  delete update.issues[id];
  const undo = {};
  if (outcome === 'delivered') {
    const draft = state.drafts[id], files = state.attachments[id];
    if (draft && draft.trim() === sent.text) {
      undo.draft = draft;
      update.drafts = { ...state.drafts };
      delete update.drafts[id];
    }
    if (files?.some(f => sent.files.has(f))) {
      undo.files = files.filter(f => sent.files.has(f));
      update.attachments = { ...state.attachments };
      const rest = files.filter(f => !sent.files.has(f));
      if (rest.length) update.attachments[id] = rest;
      else delete update.attachments[id];
    }
  }
  return { update, undo: undo.draft || undo.files ? undo : null };
}
