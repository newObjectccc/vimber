import { tr } from '../i18n.js';
// In-memory tutorial only. Never receives the app's IPC, workspace or terminal.
import { emptyData, newId, closed } from './inbox.js';
import { dayKey } from './deadlines.js';
import { checkStamp } from './brief.js';

export function sandbox(spec) {
  const now = new Date().setHours(9, 12, 0, 0);
  const at = (h,m = 0) => new Date(new Date(now).setHours(h,m)).toISOString();
  const state = {
    workspaces: ['checkout', 'storefront'].map(name => ({ name, path: 'demo/' + name })),
    ws: 'demo/checkout',
    cards: [
      { id: 'demo-original', ws: 'demo/checkout', title: tr('PAY-248 · Idempotent refunds'), agent: 'codex', status: 'idle' },
      { id: 'demo-busy', ws: 'demo/checkout', title: tr('Payment callback tests'), agent: 'claude', status: 'working' },
      { id: 'demo-ask', ws: 'demo/storefront', title: tr('Checkout rollout'), agent: 'claude', status: 'waiting',
        question: tr('Should the old checkout remain available when the new page goes live?') },
      { id: 'demo-web', ws: 'demo/storefront', title: tr('Cart component'), agent: 'codex', status: 'idle' },
    ],
  };
  const item = (source, code, title, body, project, priority, version) => ({
    id: 'sample-' + priority, source, code, title, body, project, priority, version: 'v' + version, url: '',
  });
  const items = [
    { ...item('linear.mine', 'PAY-248', tr('Fix duplicate refunds on retry'), tr('After a refund timeout, ensure retries refund each order only once. Add a concurrency regression test and record the verification command.'), 'PAY', 1, 3), due:dayKey(now) },
    { ...item('outlook.flagged', 'Outlook', tr('Tell Payments whether to expand the rollout'), tr('We saw two duplicate refunds during the rollout. Please confirm whether to proceed before 11:00. Related to PAY-248.'), '', 2, 1), due:at(11), received:at(8,42) },
    { ...item('feishu.my_tasks', '483', tr('Add a way back from an empty cart'), tr('Link the empty cart to the product list and keep previous filters.'), 'WEB', 3, 2), due:String(+new Date(at(16,30))) },
    item('linear.mine', 'WEB-316', tr('Preserve filters when switching categories'), tr('Returning from details should restore the previous filters.'), 'WEB', 4, 1),
    { ...item('outlook.flagged', 'Outlook', tr('Confirm the reconciliation report time zone'), tr('Should next week’s reconciliation report export use Beijing time or UTC? Finance needs one consistent setting.'), '', 2, 1),
      id:'sample-finance', due:at(13,30), received:at(9,5) },
    { ...item('linear.mine','WEB-351',tr('Write empty-state copy for the product page'),tr('Check again after the design update.'),'WEB',4,1), id:'sample-later' },
  ].filter(i => spec.opts.sources.includes(i.source));
  const data = { ...emptyData(), items };
  const event = (r, phase, message) => {
    Object.assign(r, { phase, message, seq: r.seq + 1 });
    r.history.push({ phase, message, at: Date.now() });
    for (const card of state.cards.filter(c => c.stationRun === r.id)) {
      card.status = closed(r) || r.delivery ? 'done' : 'working';
    }
    if (r.attached && phase !== 'draft') {
      const original = state.cards.find(c => c.id === r.card);
      if (original) original.status = closed(r) ? r.before : r.delivery ? 'done' : 'working';
    }
    return r;
  };
  function dispatch(plan) {
    const duplicate = data.runs.find(r => r.id === plan.id);
    if (duplicate) return duplicate;
    const inputs = plan.items.map(v => items.find(i => i.id === v.id));
    const before = state.cards.find(c => c.id === plan.card)?.status;
    const busy = ['waiting','working'].includes(before);
    const r = { ...plan, inputs, seq: 0, history: [], attached: !!plan.card, card: plan.card || newId(), trackFollowUp:true,
      evidence: {}, changed: [], reviewInputs: [], before, sid: busy ? null : newId(), auto: plan.agent === 'codex' && !plan.card };
    if (!plan.card) state.cards.push({ id:r.card, ws:r.workspace, title:inputs[0].title, agent:r.agent, stationRun:r.id });
    data.runs.unshift(r);
    return busy ? event(r, 'draft', tr('The original session is busy. Draft kept. Confirm sending after this turn.'))
      : event(r, 'doing', tr('Development in progress. Waiting for the delivery record.'));
  }
  function next(r, action) {
    if (closed(r)) return r;
    switch (action) {
      case 'cancel': return event(r, 'cancelled', tr('Demo workflow stopped. Task returned to the queue.'));
      case 'sent': r.sid = newId(); return event(r, 'doing', tr('You confirmed delivery to the original session.'));
      case 'turn': {
        event(r, 'doing', tr('Turn ended without delivery evidence. Review is still waiting.'));
        const card = state.cards.find(c => c.id === r.card);
        if (card) card.status = 'done';
        return r;
      }
      case 'change':
      case 'deliver':
        r.delivery = tr('Changes complete with new regression tests.');
        r.verification = tr('12 demo tests passed');
        r.evidence = { files: ['src/service.ts', 'tests/service.test.ts'], digest: 'demo-42', base: '7ae22bd' };
        if (!r.review) return event(r, 'verdict', tr('Implementation delivered. Ready for acceptance.'));
        if (action === 'change') {
          r.changed = r.inputs.map((i, n) => n ? i : { ...i, version: 'v' + (+i.version.slice(1) + 1), body: i.body + ` ${tr('New requirement · Cover offline retries too.')}` });
          return event(r, 'paused', tr('Acceptance criteria changed. Review hasn’t started. Check the new requirements.'));
        }
        break;
      case 'useNew': r.reviewInputs = r.changed; r.changed = []; break;
      case 'reviewed':
        r.verdict = tr('Demo review passed. Each requirement was checked against the changes.');
        return event(r, 'verdict', tr('Independent review complete. Ready for acceptance.'));
      case 'accept':
        data.items = data.items.filter(i => !r.inputs.some(t => t.id === i.id));
        return event(r, 'accepted', tr('Accepted. The record is in the demo archive.'));
      default: return r;
    }
    r.reviewCard = newId(); r.reviewSid = newId();
    return event(r, 'reviewing', tr('Source reread. A new independent session is checking the diff and results.'));
  }
  const web = items.find(i => i.code === 'WEB-316');
  if (web) dispatch({ id: newId(), items: [web], plugin: spec.id, workspace: 'demo/storefront', agent: 'codex', review: true });
  // A labelled, deterministic example. No model, project or account access.
  const insights = new Map();
  const suggested = (ids, action, why, quote, draft, order = 'next') => {
    const sources = items.filter(i => ids.includes(i.id));
    if (sources.length === ids.length) insights.set(checkStamp(sources), {
      order, action, why, quote, draft, source: sources.find(i => i.body.includes(quote)).id,
    });
  };
  suggested(['sample-1','sample-2'], tr('Investigate duplicate refunds first'), tr('Two duplicate refunds occurred. Tell Payments whether to expand the rollout before 11:00.'),
    tr('Two duplicate refunds during the rollout'), tr('Reproduce duplicate refunds after a timeout. Verify concurrent retries refund each order once. Include regression results and remaining rollout risks.'), 'first');
  suggested(['sample-finance'], tr('Reply to Finance to settle the report time zone'), tr('Finance needs consistent exports before launch.'), tr('Finance needs a consistent setting'),
    tr('I suggest labeling the export time zone and matching the admin filters. Does Finance currently use Beijing time or UTC? I’ll tell Engineering once confirmed.'));
  suggested(['sample-3'], tr('Add a link back from the empty cart'), tr('Assign this to a new storefront session. Check that filters are preserved.'), tr('Keep previous filters'),
    tr('Add a link from the empty cart to the product list. Verify that returning restores the previous filters.'));
  const quick = new Map(insights);
  for (const [key,s] of quick) if (s.order === 'first') {
    quick.set(key, { ...s, intent:'reply', action:tr('Reply to Payments first and recommend a pause'),
      why:tr('With only 15 minutes, warn Payments of the risk first. Send the fix and concurrency regression back to the original session later.'),
      draft:tr('We saw two duplicate refunds during the rollout. I recommend pausing expansion until timeout retries and concurrent refunds both pass verification. Can we assess that plan first?') });
  }
  return { state, data, dispatch, next, now, insights, mode:'release', modes:{release:insights,quick,local:new Map()} };
}
