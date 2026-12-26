// Explicitly opt-in, offline example data. No WebSocket, permissions or storage.
import { blank } from './client.js';
const minutesAgo = n => Date.now() - n * 60000;
const sample = [
  ['claude', '修复日历跨时区显示', 'waiting', 'fix/calendar', 0, '日期换算已更新，请确认是否运行回归测试。'],
  ['codex', '优化首页图片加载', 'working', 'perf/home', 2, '正在检查小屏设备的首屏渲染。'],
  ['pi', '整理发布说明', 'done', 'release/v1.8', 8, '整理了 3 项新功能和 2 项修复。'],
  ['droid', '离线地图缓存策略', 'done', 'feat/offline', 23, '已补上缓存过期后的降级方案。'],
  ['codex', '搜索框的键盘快捷键', 'idle', 'main', 64, '可以继续讨论键盘操作。'],
  ['claude', '同步收藏夹排序', 'saved', 'feat/sync', 142, '本轮已保存，请在 Mac 上接回。'],
];
const conversations = [
  ['从东京飞回上海，跨过午夜的行程在日历里提前了一天。帮我检查一下。', '找到了。日历先把时间转成了 UTC，再截取日期。东京时间凌晨 1 点会被算到前一天。\n\n我改成用**目的地所在时区**确定日期，并补了两个用例。\n\n- 抵达时间刚好是当地午夜\n- 夏令时切换当天的跨城行程', '再跑一次日历相关的测试。', '我会只运行日历模块的测试。需要你确认下面的命令。'],
  ['检查一下首页封面图，地铁上打开有点慢。', '我把列表缩略图和详情页大图分开了。首屏会先取小图，滑动时只加载即将进入屏幕的内容。\n\n正在检查小屏设备的首屏渲染。'],
  ['把这次更新写成能直接给用户看的版本。', '## 1.8 更新说明\n\n- 行程支持按当地时间查看。\n- 离线地图新增剩余空间提示。\n- 现在可以拖动收藏来调整顺序。\n\n还修复了跨天日期显示和小屏键盘遮挡问题。'],
  ['断网以后，用户还能看到之前的地图吗？', '已经下载的地区仍然可看。我把缓存读取拆成了三步。\n\n1. 优先读取本地瓦片\n2. 过期时保留上次内容\n3. 恢复网络后再更新\n\n```ts\nconst tile = await cache.read(id)\nreturn tile ?? placeholder\n```'],
  ['搜索能支持外接键盘吗？', '可以。建议用 `⌘ K` 进入搜索，按 `Esc` 回到列表，方向键选择结果。'],
  ['收藏夹多端同步有冲突时怎么处理？', '已保存一份按变更时间合并顺序的方案。可以从这里继续。'],
];
export function demoClient(update, exit) {
  const cards = sample.map(([agent, title, status, branch, age, preview], i) => ({
    id: 'demo-' + i, agent, title, status, branch, at: minutesAgo(age), approval: i === 0,
    reason: i === 0 ? '等待处理' : i === 1 ? '等待本轮回复完成' : i === 5 ? '请在 Mac 上接回此会话' : '', preview,
  }));
  const history = new Map(cards.map((card, i) => [card.id, conversations[i].map((text, j, a) =>
    ({ user: j % 2 === 0, text, time: new Date(card.at - (a.length - j - 1) * 60000).toISOString() }))]));
  let s = { ...blank(), demo: true, stage: 'sessions', network: 'online', name: 'MacBook Pro',
    workspace: '漫游日记', permissions: { reply: true, approve: true }, cards, total: cards.length,
    previews: Object.fromEntries(cards.map(c => [c.id, c.preview])) };
  const timers = new Set();
  function delay(fn, ms) {
    const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
  }
  const change = delta => { s = { ...s, ...delta }; update(s); };
  function select(id) {
    const card = s.cards.find(c => c.id === id);
    const request = card?.approval ? { token: 'sample', command: 'npm test -- calendar', remaining: null } : null;
    change({ id, messages: history.get(id) || [], request, revision: id ? 'example' : null, notice: null });
  }
  function add(id, user, text) {
    history.set(id, [...history.get(id), { user, text, time: new Date().toISOString() }]);
    change({ previews: { ...s.previews, [id]: text }, ...(id === s.id ? { messages: history.get(id) } : {}) });
  }
  function reply(id, answer) {
    const status = (state, reason = '') => change({ cards: s.cards.map(c => c.id !== id ? c :
      { ...c, status: state, at: Date.now(), reason, approval: false }) });
    status('working', '等待本轮回复完成');
    delay(() => {
      add(id, false, answer);
      status('done');
      if (s.id !== id) change({ notice: { id, text: '示例会话已回复' } });
    }, 900);
  }
  return {
    get state() { return s; }, start() { change({}); }, select,
    close() { for (const id of timers) clearTimeout(id); },
    remove() { this.close(); exit(); },
    dismiss() { change({ notice: null }); }, refresh() { select(s.id); },
    retry() { change({ network: 'online' }); },
    draft(text) { change({ drafts: { ...s.drafts, [s.id]: text } }); },
    send() {
      const { id, drafts, cards } = s;
      if (!drafts[id]?.trim() || cards.find(c => c.id === id)?.reason) return false;
      add(id, true, drafts[id].trim());
      change({ drafts: { ...drafts, [id]: '' } });
      reply(id, '这是一条离线示例回复。连接 Mac 后，你的消息会发到这张卡片原有的会话里。');
      return true;
    },
    decide(token, allow) {
      if (!s.request || s.request.token !== token) return false;
      const id = s.id;
      change({ request: null });
      reply(id, allow ? '示例测试已完成，两个日期用例都通过了。' : '已取消这次请求，没有运行命令。');
      return true;
    },
  };
}
