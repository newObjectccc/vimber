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
      { id: 'demo-original', ws: 'demo/checkout', title: 'PAY-248 · 退款接口幂等性', agent: 'codex', status: 'idle' },
      { id: 'demo-busy', ws: 'demo/checkout', title: '支付回调测试', agent: 'claude', status: 'working' },
      { id: 'demo-ask', ws: 'demo/storefront', title: '结算页灰度切换', agent: 'claude', status: 'waiting',
        question: '新版结算页上线后，还保留旧版入口吗？' },
      { id: 'demo-web', ws: 'demo/storefront', title: '购物车组件', agent: 'codex', status: 'idle' },
    ],
  };
  const item = (source, code, title, body, project, priority, version) => ({
    id: 'sample-' + priority, source, code, title, body, project, priority, version: 'v' + version, url: '',
  });
  const items = [
    { ...item('linear.mine', 'PAY-248', '修复重试导致的重复退款', '退款请求超时后重试，同一订单只退款一次。补充并发回归测试，记录验证命令。', 'PAY', 1, 3), due:dayKey(now) },
    { ...item('outlook.flagged', 'Outlook', '回复支付组，确认是否继续放量', '灰度期间已出现 2 笔重复退款。请在 11:00 放量前确认是否可以继续。涉及 PAY-248。', '', 2, 1), due:at(11), received:at(8,42) },
    { ...item('feishu.my_tasks', '483', '空购物车增加返回入口', '购物车为空时提供返回商品列表的入口，并保留之前的筛选。', 'WEB', 3, 2), due:String(+new Date(at(16,30))) },
    item('linear.mine', 'WEB-316', '保留切换分类前的筛选项', '从详情返回后仍能看到原先的筛选条件。', 'WEB', 4, 1),
    { ...item('outlook.flagged', 'Outlook', '确认对账报表的时区', '请确认下周上线的对账报表按北京时间还是 UTC 导出，财务需要先统一口径。', '', 2, 1),
      id:'sample-finance', due:at(13,30), received:at(9,5) },
    { ...item('linear.mine','WEB-351','补充商品页的空状态文案','设计稿更新后再核对。','WEB',4,1), id:'sample-later' },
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
    return busy ? event(r, 'draft', '原会话正忙，已保留草稿。完成本轮后由你确认发送。')
      : event(r, 'doing', '开发中，等待本次任务的交付记录。');
  }
  function next(r, action) {
    if (closed(r)) return r;
    switch (action) {
      case 'cancel': return event(r, 'cancelled', '已停止示例流程，任务回到待派发。');
      case 'sent': r.sid = newId(); return event(r, 'doing', '你已确认发送到原会话。');
      case 'turn': {
        event(r, 'doing', '只收到本轮结束通知，没有交付证据。复审仍在等待。');
        const card = state.cards.find(c => c.id === r.card);
        if (card) card.status = 'done';
        return r;
      }
      case 'change':
      case 'deliver':
        r.delivery = '已完成修改并补充回归测试。';
        r.verification = '示例测试通过 · 12 项';
        r.evidence = { files: ['src/service.ts', 'tests/service.test.ts'], digest: 'demo-42', base: '7ae22bd' };
        if (!r.review) return event(r, 'verdict', '开发已交付，请验收。');
        if (action === 'change') {
          r.changed = r.inputs.map((i, n) => n ? i : { ...i, version: 'v' + (+i.version.slice(1) + 1), body: i.body + ' 新增要求：还要覆盖离线重试。' });
          return event(r, 'paused', '原任务的验收条件有变化。复审未启动，请核对新增要求。');
        }
        break;
      case 'useNew': r.reviewInputs = r.changed; r.changed = []; break;
      case 'reviewed':
        r.verdict = '示例复审通过，已逐项对照需求和变更。';
        return event(r, 'verdict', '独立复审已完成，请验收。');
      case 'accept':
        data.items = data.items.filter(i => !r.inputs.some(t => t.id === i.id));
        return event(r, 'accepted', '验收完成，记录已放入示例归档。');
      default: return r;
    }
    r.reviewCard = newId(); r.reviewSid = newId();
    return event(r, 'reviewing', '已重读原文，新的独立会话正在核对本次差异和验证结果。');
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
  suggested(['sample-1','sample-2'], '先查清为什么重复退款', '已有 2 笔重复退款。11:00 前，你要回复支付组能否继续放量。',
    '灰度期间已出现 2 笔重复退款', '请先复现超时重试导致的重复退款，验证并发重试时同一订单只退款一次。附上回归结果和仍可能影响放量的风险。', 'first');
  suggested(['sample-finance'], '回复财务，敲定报表时区', '财务需要在报表上线前统一导出口径。', '财务需要先统一口径',
    '建议导出时明确标注时区，并与后台筛选保持一致。你们现在对账使用的是北京时间还是 UTC？确认后我再同步给开发。');
  suggested(['sample-3'], '给空购物车补一个返回入口', '可以交给 storefront 的新会话，保留筛选条件是验收重点。', '保留之前的筛选',
    '请补上空购物车返回商品列表的入口，并验证返回后之前的筛选仍在。');
  const quick = new Map(insights);
  for (const [key,s] of quick) if (s.order === 'first') {
    quick.set(key, { ...s, intent:'reply', action:'先回支付组，建议暂缓放量',
      why:'只有 15 分钟，先把已知风险告知支付组。修复和并发回归可以随后交给原会话。',
      draft:'灰度期间已出现两笔重复退款。我建议先暂停扩大流量，等超时重试和并发回归都验证通过后再决定。可以先按这个方案评估吗？' });
  }
  return { state, data, dispatch, next, now, insights, mode:'release', modes:{release:insights,quick,local:new Map()} };
}
