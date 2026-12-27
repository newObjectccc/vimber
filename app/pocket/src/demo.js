// Explicitly opt-in, offline example data. No WebSocket, permissions or storage.
import { blank } from './client.js';
import { NEW, filesIssue } from '../../src/mobile/attachments.js';
import { mobileTitle } from '../../src/mobile/title.js';
const minutesAgo = n => Date.now() - n * 60000;
const folders = [
  ['root', '开发项目', null], ['diary', '漫游日记', 'root'], ['photos', '旅行相册', 'root'],
  ['lab', '实验室', 'root'], ['weather', '山野天气', 'lab'], ['atlas', '手绘地图', 'lab'],
].map(([id, name, parent]) => ({ id, name, parent }));
function demoFolder(id) {
  const folder = folders.find(f => f.id === id);
  if (!folder) throw Error('请选择示例文件夹');
  return { ...folder, location: folder.parent ? demoFolder(folder.parent).location + '/' + folder.name : folder.name };
}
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
  ['给用户写一份简短的更新说明。', '## 1.8 更新说明\n\n- 行程支持按当地时间查看。\n- 离线地图新增剩余空间提示。\n- 现在可以拖动收藏来调整顺序。\n\n还修复了跨天日期显示和小屏键盘遮挡问题。'],
  ['断网后，还能查看地图吗？', '已经下载的地区仍然可看。我把缓存读取拆成了三步。\n\n1. 优先读取本地瓦片\n2. 过期时保留上次内容\n3. 恢复网络后再更新\n\n```ts\nconst tile = await cache.read(id)\nreturn tile ?? placeholder\n```'],
  ['搜索能支持外接键盘吗？', '可以。建议用 `⌘ K` 进入搜索，按 `Esc` 回到列表，方向键选择结果。\n\n也可以参考 [键盘操作指南](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/)。'],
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
    workspace: '漫游日记', permissions: { reply: true, approve: true, manage: true, upload: true, download: true, erase: true },
    features: 3, project: 'diary', projectRoot: '开发项目', projects: [demoFolder('diary')],
    agents: ['codex', 'claude', 'pi', 'droid'], cards, total: cards.length,
    previews: Object.fromEntries(cards.map(c => [c.id, c.preview])) };
  const timers = new Set(), streams = new Map(), parked = new Map();
  let seq = 0;
  for (const card of cards) if (['working', 'waiting'].includes(card.status)) card.eraseReason = '请等本轮结束后再删除';
  function delay(fn, ms) {
    const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
  }
  const change = delta => { s = { ...s, ...delta }; update(s); };
  function changeCard(id, delta) {
    for (const view of [s, ...parked.values()]) {
      if (!view.cards.some(c => c.id === id)) continue;
      if (view === s) change(delta(s));
      else Object.assign(view, delta(view));
      return;
    }
  }
  function select(id) {
    const card = s.cards.find(c => c.id === id);
    if (id && id !== NEW && !card) return;
    const request = card?.approval && !card.archived ? { token: 'sample', command: 'npm test -- calendar', remaining: null } : null;
    change({ id, messages: history.get(id) || [], request, revision: id ? 'example' : null, notice: null,
      stream: streams.get(id) || '', deleteReview: null });
  }
  function add(id, user, text, attachments = [], apks) {
    history.set(id, [...history.get(id), { user, text, attachments, apks, time: new Date().toISOString() }]);
    changeCard(id, view => ({ previews: { ...view.previews, [id]: text }, ...(id === s.id ? { messages: history.get(id) } : {}) }));
  }
  function reply(id, answer, apks) {
    const status = (state, reason = '') => changeCard(id, view => ({ cards: view.cards.map(c => c.id !== id ? c :
      { ...c, status: state, at: Date.now(), reason, approval: false, eraseReason: reason && '请等本轮结束后再删除' }) }));
    status('working', '等待本轮回复完成');
    for (let n = 1; n < 9; n++) delay(() => {
      const stream = answer.slice(0, Math.ceil(answer.length * n / 9));
      streams.set(id, stream);
      if (s.id === id) change({ stream });
    }, n * 240);
    delay(() => {
      streams.delete(id);
      if (s.id === id) change({ stream: '' });
      add(id, false, answer, [], apks);
      status('done');
      if (s.id !== id && s.cards.some(c => c.id === id)) change({ notice: { id, text: '示例会话已回复' } });
    }, 2160);
  }
  return {
    get state() { return s; }, start() { change({}); }, select,
    close() { for (const id of timers) clearTimeout(id); },
    remove() { this.close(); exit(); },
    dismiss() { change({ notice: null }); }, refresh() { select(s.id); },
    retry() { change({ network: 'online' }); },
    async browse(folder, query = '') {
      const page = demoFolder(folder || 'root');
      const items = folders.filter(f => f.parent === page.id && f.name.includes(query));
      return { ...page, items, offset: 0, total: items.length, existing: s.projects.some(p => p.id === page.id) };
    },
    async openProject({ folder, target }) {
      const project = demoFolder(folder || target);
      const added = !s.projects.some(p => p.id === project.id);
      const { cards, drafts, attachments, previews, total, archivedTotal, newAgent } = s;
      parked.set(s.project, { cards, drafts, attachments, previews, total, archivedTotal, newAgent });
      const view = parked.get(project.id) || { cards: [], drafts: {}, attachments: {}, previews: {}, total: 0, archivedTotal: 0, newAgent: null };
      parked.delete(project.id);
      change({ ...view, id: null, request: null, messages: [], revision: null, stream: '', deleteReview: null,
        workspace: project.name, project: project.id, projects: added ? [...s.projects, project] : s.projects,
        notice: { text: (added ? '已添加 ' : '已打开 ') + project.name } });
    },
    begin(agent) {
      if (!s.agents.includes(agent)) return;
      change({ newAgent: agent });
      select(NEW);
    },
    attach(files, id) {
      if (id !== s.id) return '请选择当前会话';
      const error = files.length && filesIssue(files);
      if (error) return error;
      change({ attachments: { ...s.attachments, [id]: files } });
      return '';
    },
    cancelReview() { change({ deleteReview: null }); },
    manage(type, token) {
      const card = s.cards.find(c => c.id === s.id);
      if (!card) return false;
      const { id } = card;
      if (type === 'prepareDelete' && !card.eraseReason) {
        change({ deleteReview: { id, token: String(++seq) } });
        return true;
      }
      const drafts = { ...s.drafts }, attachments = { ...s.attachments };
      let cards;
      if (type === 'delete') {
        if (card.eraseReason || !token || token !== s.deleteReview?.token) return false;
        cards = s.cards.filter(c => c !== card);
        delete drafts[id];
        delete attachments[id];
      } else if (['archive', 'restore'].includes(type)) {
        cards = s.cards.map(c => c !== card ? c : { ...c, archived: type === 'archive' });
      } else return false;
      const archivedTotal = cards.filter(c => c.archived).length;
      change({ cards, drafts, attachments, archivedTotal, total: cards.length - archivedTotal, deleteReview: null });
      select(type === 'restore' ? id : null);
      change({ notice: { text: { archive: '示例会话已收起', restore: '示例会话已恢复', delete: '示例卡片已删除' }[type] } });
      return true;
    },
    draft(text) { change({ drafts: { ...s.drafts, [s.id]: text } }); },
    send() {
      const key = s.id;
      const files = (s.attachments[key] || []).map(({ name, size }) => ({ name, size }));
      const text = s.drafts[key]?.trim() || '';
      const current = s.cards.find(c => c.id === key);
      if ((!text && !files.length) || current?.reason || current?.archived || !current && key !== NEW) return false;
      if (key === NEW) {
        const fresh = { id: 'new-' + (++seq), agent: s.newAgent, title: mobileTitle(text).slice(0, 60) || files[0].name,
          status: 'idle', at: Date.now(), branch: 'main' };
        history.set(fresh.id, []);
        change({ cards: [fresh, ...s.cards], total: s.total + 1 });
        select(fresh.id);
      }
      add(s.id, true, text, files);
      change({ drafts: { ...s.drafts, [key]: '' }, attachments: { ...s.attachments, [key]: [] } });
      if (/安装包|\bapk\b/i.test(text)) {
        reply(s.id, '连接 Mac 并开启下载权限后，Agent 提供的 APK 会像这样显示在回复下方。', [
          { name: '漫游日记-1.8.0.apk', size: 13677284, issue: '离线示例，不含真实安装包' },
        ]);
        return true;
      }
      reply(s.id, files.length ? `已在示例中显示 **${files.length} 个附件**。文件内容没有上传。\n\n连接 Mac 后，可以请 Agent 阅读文件或分析图片。` :
        '这是一条**离线示例**回复。连接 Mac 后，你可以继续同一个会话。\n\n试试打开 [键盘操作指南](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/)。');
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
