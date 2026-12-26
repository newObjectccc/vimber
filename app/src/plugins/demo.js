// In-memory tutorial only. Never receives the app's IPC, workspace or terminal.
import { emptyData, newId, closed } from './inbox.js';

export function sandbox(spec) {
  const state = {
    workspaces: ['checkout', 'storefront'].map(name => ({ name, path: 'demo/' + name })),
    ws: 'demo/checkout',
    cards: [
      { id: 'demo-original', ws: 'demo/checkout', title: '退款接口幂等性', agent: 'codex', status: 'idle' },
      { id: 'demo-busy', ws: 'demo/checkout', title: '支付回调测试', agent: 'claude', status: 'working' },
      { id: 'demo-web', ws: 'demo/storefront', title: '购物车组件', agent: 'codex', status: 'idle' },
    ],
  };
  const item = (source, code, title, body, project, priority, version) => ({
    id: 'sample-' + priority, source, code, title, body, project, priority, version: 'v' + version, url: '',
  });
  const items = [
    item('linear.mine', 'PAY-248', '修复重试导致的重复退款', '退款请求超时后重试，同一订单只退款一次。补充并发回归测试，记录验证命令。', 'PAY', 1, 3),
    item('outlook.flagged', '邮件 · 08:42', '补充对账导出的时区信息', '财务希望对账表显示导出时区，日期与后台筛选保持一致。', 'PAY', 2, 1),
    item('feishu.my_tasks', '任务 · 483', '空购物车增加返回入口', '购物车为空时提供返回商品列表的入口，并保留之前的筛选。', 'WEB', 3, 2),
    item('linear.mine', 'WEB-316', '保留切换分类前的筛选项', '从详情返回后仍能看到原先的筛选条件。', 'WEB', 4, 1),
  ].filter(i => spec.opts.sources.includes(i.source));
  const data = { ...emptyData(), items };
  const event = (r, phase, message) => {
    Object.assign(r, { phase, message, seq: r.seq + 1 });
    r.history.push({ phase, message, at: Date.now() });
    return r;
  };
  function dispatch(plan) {
    const duplicate = data.runs.find(r => r.id === plan.id);
    if (duplicate) return duplicate;
    const inputs = plan.items.map(v => items.find(i => i.id === v.id));
    const busy = state.cards.find(c => c.id === plan.card)?.status === 'working';
    const r = { ...plan, inputs, seq: 0, history: [], attached: !!plan.card, card: plan.card || newId(),
      evidence: {}, changed: [], reviewInputs: [], sid: busy ? null : newId(), auto: plan.agent === 'codex' && !plan.card };
    data.runs.unshift(r);
    return busy ? event(r, 'draft', '原会话正忙，已保留草稿。完成本轮后由你确认发送。')
      : event(r, 'doing', '开发中，等待本次任务的交付记录。');
  }
  function next(r, action) {
    if (closed(r)) return r;
    switch (action) {
      case 'cancel': return event(r, 'cancelled', '已停止示例流程，任务回到待派发。');
      case 'sent': r.sid = newId(); return event(r, 'doing', '你已确认发送到原会话。');
      case 'turn': return event(r, 'doing', '只收到本轮结束通知，没有交付证据。复审仍在等待。');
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
        r.verdict = '示例复审通过。已逐项对照需求和变更，等待你最终确认。';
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
  return { state, data, dispatch, next };
}
