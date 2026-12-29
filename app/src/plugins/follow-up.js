import { tr } from '../i18n.js';
import { closed, reviewBasis } from './inbox.js';

// A personal request is independent of the engineering work. Keep the
// original request and its deadline, never infer a reply from a CLI event.
const decision = /(?:请|需要你|等你|待你|由你).{0,20}?(?:审批|签字|拍板|授权|决定|批准)|待审批|\b(?:please approve|needs your approval|sign off on)\b/i;
const reply = /^(?:请)?(?:回复|答复|回信给|反馈给)(?![：:\s]|记录|内容|按钮|模板|功能|已)|(?:请|麻烦|需要你|等你|待你|能否|希望你).{0,24}?(?:回复|答复|回信|反馈|确认|给出结论)|\b(?:please|could you|can you)\b.{0,36}?\b(?:confirm|respond|reply)\b/i;
const noReply = /(?:无需|不用|不必|请勿|不要|不需要).{0,5}(?:回复|答复|回信|确认)|\b(?:no (?:response|reply) (?:required|needed)|do not reply)\b/i;
export function personalRequest(item) {
  const text = (item.title + '\n' + (item.body || '').slice(0,700)).split(/\n(?:>|On .{0,150}wrote:|发件人[：:])/i)[0];
  if (decision.test(text)) return 'decision';
  if (noReply.test(text)) return '';
  if (item.source === 'outlook.flagged' || /(?:回复|答复|回信|反馈给|给出结论|reply|respond)/i.test(text)) {
    if (reply.test(text)) return 'reply';
  }
  return '';
}

export const responseKey = item => item.id + '/' + item.version;
export const answered = (state, item) => !!state.pluginResponses?.[responseKey(item)];

export function reminders(run, state) {
  if (closed(run) && (run.phase !== 'accepted' || !run.trackFollowUp)) return [];
  return reviewBasis(run).flatMap(item => {
    const intent = personalRequest(item);
    return intent ? [{ id: 'follow/' + run.id + '/' + item.id, item, intent, run, done: answered(state,item) }] : [];
  });
}

// Only immutable input references are stored in the layout. A new version
// or a different account must never inherit the previous acknowledgement.
export async function setAnswered(h, reminder, done) {
  const state = h.state, key = responseKey(reminder.item);
  const current = h.data.runs.find(r => r.id === reminder.run.id);
  if (!current || !reminders(current,state).some(m => responseKey(m.item) === key)) {
    throw new Error(tr('Source updated. Read the latest requirements first.'));
  }
  const before = state.pluginResponses;
  state.pluginResponses = { ...before };
  if (done) state.pluginResponses[key] = true;
  else delete state.pluginResponses[key];
  try { if (!h.demo) await h.host.flush(); }
  catch (error) { state.pluginResponses = before; throw error; }
  h.undoResponse = done ? reminder : null;
  h.paint(); h.host.render();
  if (!done) h.notice(tr('Restored to Today.'));
  else if (h.panel !== 'today') h.notice(tr('Marked as handled locally. Restore it here.'));
}
