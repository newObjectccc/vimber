// A standalone plugin. Only the granted JSON fields are available here.
const states = {
  waiting: ['待回复','warning'], working: ['进行中','accent'], starting: ['启动中','accent'],
  done: ['已完成','success'], error: ['请求失败','danger'], blocked: ['未能启动','danger'],
  idle: ['空闲','muted'], interrupted: ['已中断','warning'], saved: ['休眠','muted'],
  exited: ['已退出','muted'], planned: ['未启动','muted'],
};
const row = (...children) => ({ type:'row', children });
const stack = (...children) => ({ type:'stack', children });
const caption = text => ({ type:'caption', text });
const metric = (label, value, tone) => ({ type:'metric', label, value, tone });
const button = (label, action, key) => ({ type:'button', label, action, key, primary:filter === action });
const attention = s => ['waiting','error','blocked'].includes(s.status);
const pad = n => String(n).padStart(2,'0');
let filter = 'all', page = 0, starred = new Set(), lastFinished = '';

function timestamp(at) {
  if (!at || at < 1e10) return '暂无时间记录';
  const d = new Date(at);
  return pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + '  ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function render({ event, projects, sessions, storage, permissions }) {
  if (!sessions) return [
    { type:'panel', children:[
      { type:'heading', text:'选择要展示的会话' },
      { type:'text', text:'请点击上方「权限」，允许读取当前项目的会话。时间线只使用标题、状态和时间，不会读取对话。' },
      caption('想从这里直接查看会话，也可以勾选「查看会话」。'),
    ] },
  ];
  if (event.type === 'open') starred = new Set(storage?.starred || []);
  if (event.type === 'session.finished') lastFinished = event.ids[0];
  if (event.type === 'project.changed') { page = 0; lastFinished = ''; }
  if (event.type === 'action') {
    const id = event.id;
    if (['all','pending','stars'].includes(id)) { filter = id; page = 0; }
    else if (id === 'next') page++;
    else if (id === 'previous') page--;
    else if (id.startsWith('star:')) {
      const target = id.slice(5);
      if (!starred.delete(target)) starred.add(target);
      if (storage) storage.starred = Array.from(starred);
    }
  }
  const current = projects?.find(p => p.current);
  const sorted = sessions.slice().sort((a,b) => b.updatedAt - a.updatedAt);
  const matching = sorted.filter(s => filter === 'pending' ? attention(s) : filter === 'stars' ? starred.has(s.id) : true);
  const pages = Math.max(1, Math.ceil(matching.length / 12));
  page = Math.max(0, Math.min(pages - 1, page));
  const result = [
    row({ type:'heading', text:current?.name || '当前项目' }, { type:'space' }, caption('按最近活动排序')),
    { type:'grid', children:[
      metric('全部会话',sessions.length), metric('待处理',sessions.filter(attention).length,'warning'),
      metric('进行中',sessions.filter(s => s.status === 'working').length,'accent'),
      metric('已收藏',sessions.filter(s => starred.has(s.id)).length,'success'),
    ] },
    row(button('全部','all','a'),button('待处理','pending','w'),button('收藏','stars','s')),
  ];
  if (!sessions.length) result.push(caption('当前项目还没有会话。请回到画布，新建一个会话后再来查看。'));
  else if (!matching.length) result.push(caption(filter === 'stars' ? '还没有收藏。查看全部会话，点击「收藏」即可添加。' : '没有需要你处理的会话。'));
  const items = [];
  for (const s of matching.slice(page * 12, page * 12 + 12)) {
    if (items.length) items.push({ type:'rule' });
    const [text,tone] = states[s.status] || ['未知','muted'];
    const marked = starred.has(s.id);
    items.push(row(
      { type:'badge', text, tone },
      stack({ type:'text', text:(marked ? '★  ' : '') + (s.title || '未命名会话') },
        caption(s.agent + '  ·  ' + timestamp(s.updatedAt) + (s.id === lastFinished ? '  ·  刚刚结束' : ''))),
      button(marked ? '取消收藏' : '收藏','star:' + s.id),
      ...(permissions.includes('sessions.open') ? [{ type:'session', id:s.id }] : []),
    ));
  }
  if (items.length) result.push({ type:'panel', children:items });
  if (pages > 1) result.push(row(...(page ? [button('上一页','previous','k')] : []),
    caption((page + 1) + ' / ' + pages), ...(page + 1 < pages ? [button('下一页','next','j')] : [])));
  if (!storage) result.push(caption('收藏仅本次有效。在上方「权限」中允许保存偏好，即可在下次打开时保留。'));
  return result;
}
