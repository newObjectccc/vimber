// Key labels describe the mode which will receive the *next* keystroke.
// Terminal applications keep '?' and all their own single-key bindings.
const EXIT = ['Esc', '取消'];
const SCROLL = [['j k', '滚动'], ['⌃u ⌃d', '半页'], ['gg G', '首尾']];
const MATCH = ['n N', '下个 / 上个匹配'];
const TOOLS = { agent: ['⌘i', 'Agent'], nvim: ['⌘e', 'nvim'], yazi: ['⌘y', 'yazi'] };
const BACK = ['⌘;', '画布'];
const EDIT = ['i', '交互'];
const READ = ['Enter', '只读'];
const SEARCH = ['/', '搜索'];
const HISTORY = ['⌘u', '历史'];
const AGENT = [['Enter', '提交 / 确认'], ['⇧Enter', '换行'], ['Esc', '传给 Agent']];
const NVIM = [['i', '插入'], ['Esc', '普通模式'], [':w', '保存'], [':q', '退出']];
const YAZI = [['hjkl', '浏览'], ['Enter', '打开'], ['Space', '多选'], ['/', '查找'], ['q', '退出']];
const CONFIG = [['i', '编辑'], ['Esc', '普通模式'], [':w', '保存生效'], [':wq', '保存退出'], [':q!', '放弃退出']];
const COPY = [['hjkl', '移动'], ['⌃u ⌃d', '半页'], ['g G', '首尾'], ['/ ?', '查找'], ['n N', '匹配'], ['v', '选择'], ['y', '复制'], ['q Esc', '退出历史']];
const DIRS = [['⌃n ⌃p', '选择'], ['Tab', '进入'], ['⌃w', '上级'], ['Enter', '添加'], EXIT];
const PREFIX = {
  g: [['g', '首张'], ['t T', '下个 / 上个项目']],
  z: [['i o', '放大 / 缩小'], ['z', '居中'], ['a', '查看全部']],
  ']': [['a', '下个待处理'], ['d', '下个已完成']],
  '[': [['a', '上个待处理'], ['d', '上个已完成']],
  d: [['d', '收起并停进程（需确认）']],
  m: [['a–z', '项目标记'], ['A–Z', '全局标记']],
  "'": [['a–z', '跳项目标记'], ['A–Z', '跳全局标记']],
  ' ': [['字母 / ,', '选择功能']],
};

export const LEADER = [['e', '项目栏'], ['f', '搜索'], ['b', '会话列表'], ['n', '新会话'], ['t', '透明度'], [',', '外观配置'], ['m', '小地图'], ['x', '收起并停止'], ['?', '帮助']];

export function guide(rt, { row, hasCards, hasWorkspace, log, canLog, hasPane, archived, finding, query, copying }) {
  const prefix = rt.toks.find(k => !/^\d$/.test(k));
  const side = rt.pane === 'side', tool = rt.view?.tool;
  const tips = (name, keys, color = 'blue') => ({ name, color, keys: [...keys, [rt.mode === 'session' || rt.cmd ? '⌘/' : '?', '帮助']] });
  if (rt.help) return { name: 'HELP', color: 'blue', keys: [...SCROLL, ['q Esc', '关闭帮助']] };
  if (rt.mode === 'confirm') return tips('CONFIRM', [['y', '确认'], ['n Esc', '取消']], 'red');
  if (rt.mode === 'picker') return tips('NEW', [['字母', '选择 Agent'], ['Enter', '上次使用'], ['q Esc', '取消']], 'magenta');
  if (rt.mode === 'flash') return tips('FLASH', [['卡片字母', '直达'], EXIT], 'yellow');
  if (rt.mode === 'session') {
    if (copying) return tips('HISTORY', [...COPY, BACK], 'magenta');
    if (rt.ctrlBackslash) return tips('AGENT', [['⌃n', '回画布'], BACK], 'green');
    if (tool === 'config') return tips('CONFIG', [...CONFIG, HISTORY, BACK], 'green');
    const local = tool === 'agent' ? AGENT : tool === 'nvim' ? NVIM : YAZI;
    const switches = Object.keys(TOOLS).filter(id => id !== tool).map(id => TOOLS[id]);
    return tips(tool.toUpperCase(), [...local, HISTORY, ...switches, BACK], 'green');
  }
  if (rt.mode === 'read') {
    if (finding) return tips('SEARCH', [['Enter', '定位'], ['Esc', '取消搜索']], 'yellow');
    if (prefix === 'g') return tips('READ', [['g', '到首行'], EXIT], 'magenta');
    const keys = [['h l', '切会话'], ...SCROLL, SEARCH, ['n N', '匹配']];
    if (canLog) keys.push(['Tab', log ? (hasPane ? '终端' : '快照') : '对话']);
    keys.push(archived ? ['i', '放回并交互'] : EDIT, [query || rt.toks.length ? 'q' : 'q Esc', '画布']);
    if (rt.toks.length) keys.push(EXIT);
    else if (query) keys.push(['Esc', '清除']);
    return tips('READ', keys, 'magenta');
  }
  if (rt.mode === 'cmd') {
    if (rt.cmd === '/') return tips('FIND', [['Enter', '跳到匹配卡片'], EXIT], 'yellow');
    return tips('COMMAND', rt.dirs ? DIRS : [['Enter', '执行'], EXIT, [':help', '命令表']], 'yellow');
  }
  if (rt.pop === 'set' || rt.pop === 'ls') return tips(rt.pop === 'set' ? 'SET' : 'LIST',
    [...SCROLL, ...(rt.pop === 'ls' ? [[':b 编号', '跳转']] : [[':set', '修改']]), ['q Esc', '关闭']]);
  if (prefix && Object.hasOwn(PREFIX, prefix)) {
    const keys = side && prefix === 'z' ? [['a', '折叠 / 展开']] : side && prefix === 'g' ? [['g', '首行'], ...PREFIX.g.slice(1)] : PREFIX[prefix];
    return tips('NORMAL', [...keys, EXIT]);
  }
  if (side && row === 'plugin') return tips('SIDEBAR', [
    ['j k', '选择'], ['Enter l', '打开插件'], ['Space p', '插件管理'], ['q ⌃l', '画布'],
  ]);
  if (!hasWorkspace) return tips('NORMAL', [[':add ~/路径', '添加项目'], ['Space ,', '配置']]);
  if (side) {
    const local = row === 'ws' ? [['h l', '折叠 / 展开'], ['za', '切换折叠'], ['Enter', '打开']]
      : row === 'old' ? [READ, ['l', '放回画布'], ['h', '项目']] : [READ, EDIT, ['h', '项目'], ['l', '到画布']];
    return tips('SIDEBAR', [['j k', '选择'], ['gg G', '首尾'], ...local, ['o', '新建'], ['q ⌃l', '画布']]);
  }
  if (!hasCards) return tips('NORMAL', [['o', '新建会话'], ['⌃h', '项目栏'], ['{ }', '切项目'], [':add', '添加项目'], ['Space', '菜单']]);
  return tips('NORMAL', [['hjkl', '移动'], READ, EDIT, ['e', 'nvim'], ['-', 'yazi'], ['o', '新建'], SEARCH,
    ...(rt.search ? [MATCH, ['Esc', '清除']] : [['s', '直达'], [']a', '待处理']]), ['⌃h', '项目栏'], ['Space', '菜单']]);
}

export const READ_HELP = [
  ['Enter', '画布 / 侧栏打开只读视图，不启动进程'],
  ['h l', '项目内按阅读顺序切换 · 历史卡片单独循环'],
  ['j k   ⌃u ⌃d', '上下滚动一行 / 半页，可加次数'],
  ['gg   G', '回到顶部 / 清除搜索并刷新到底部，跟随终端输出'],
  ['/   Enter   n N', '在当前内容中查找字面文字 · 确认 · 下一处 / 上一处'],
  ['Esc', '取消搜索或清除高亮，再按返回画布'],
  ['Tab', '切换本地对话与终端或快照，支持的会话会显示提示'],
  ['i', '进入交互，休眠时接回，历史卡片先放回画布'],
  ['q   ⌘;', '回画布，停在当前卡片，历史卡片保持收起'],
];

export const TOOL_HELP = [
  ['⌘;', '终端回画布，画布再按进入上次的交互视图'],
  ['⌘i   ⌘e   ⌘y', '当前卡片的 Agent / nvim / yazi'],
  ['⌃\\ ⌃n', 'Agent 回画布 · Esc 留给 Agent'],
  ['⇧Enter', '在 Agent 输入框换行'],
  ['⌘u', '翻终端历史 · / 查找 · v 选择 · y 复制 · q 退出'],
  ['⌘r', '确认后重启当前 Agent，接回已保存的对话'],
  ['⌘/', '任意模式打开或关闭帮助，保留终端原有的 ?'],
];
