import { supportsImagePaste } from './agent-paste.js';

// Key labels describe the mode which will receive the *next* keystroke.
// Terminal applications keep '?' and all their own single-key bindings.
const EXIT = ['Esc', '取消'];
const SCROLL = [['j k', '滚动'], ['⌃u ⌃d', '半页'], ['gg G', '首尾']];
const SIDE_MOVE = [['j k', '选择'], ['⌃d ⌃u', '半页'], ['gg G', '首尾'], ['⌘K', '查找'], ['t', '只看会话'], ['f', '状态筛选']];
const MATCH = ['n N', '下个 / 上个匹配'];
const TOOLS = { agent: ['⌘i', 'Agent'], nvim: ['⌘e', 'nvim'], yazi: ['⌘y', 'yazi'] };
const BACK = ['⌘;', '画布'];
const READ = ['Enter', '只读'];
const ZOOM = ['Z', '放大卡片'];
const SEARCH = ['/', '搜索'];
const HISTORY = ['⌘u', '历史'];
const AGENT = [['Enter', '提交 / 确认'], ['⇧Enter', '换行'], ['Esc', '传给 Agent']];
const GROK = [['Enter', '提交 / 确认'], ['⇧Enter', '换行'], ['⌃c', '中断'], ['⇧Tab', '模式'], ['⌃x', '快捷键']];
const GROK_PROMPTS = {
  login: [['l', '登录 Grok'], ['q', '退出']],
  question: [['↑ ↓', '选择'], ['Enter', '提交'], ['Tab', '下个答案'], ['⇧x', '关闭问题']],
  permission: [['Tab', '切换选项'], ['数字', '按屏幕选择'], ['⌃c', '取消'], ['Esc', '浏览历史']],
};
const NVIM = [['i', '插入'], ['Esc', '普通模式'], [':w', '保存'], [':q', '退出']];
const YAZI = [['hjkl', '浏览'], ['Enter', '打开'], ['Space', '多选'], ['/', '查找'], ['q', '退出']];
const CONFIG = [['i', '编辑'], ['Esc', '普通模式'], [':w', '保存生效'], [':wq', '保存退出'], [':q!', '放弃退出']];
const COPY = [['hjkl', '移动'], ['⌃u ⌃d', '半页'], ['g G', '首尾'], ['/ ?', '查找'], ['n N', '匹配'], ['v', '选择'], ['y', '复制'], ['q Esc', '退出历史']];
const DIRS = [['⌃n ⌃p', '选择'], ['Tab', '进入'], ['⌃w', '上级'], ['Enter', '添加'], EXIT];
export const KEY_HELP = [
  ['o g / :new grok 标题', '新建 Grok 会话 · Space p g 先写草稿'],
  ['cc / A / r', '编辑草稿 / 另起一行追加 / 原地改标题'],
  ['⌘S / ⌘Enter', '草稿保存 / 预览，核对目标后再按 ⌘Enter 提交'],
  ['编辑器 Esc / :w / :wq', '退至 Normal 后 Esc 收起 / 写盘 / 保存返回'],
  ['便签 ⌘Enter', '将当前行变为待办或切换勾选'],
  ['⌘E / ⌘P / ⌘T / ⇧⌘T', '草稿内用 Neovim 编辑 / 插入路径 / 套用模板 / 保存模板'],
  ['v · Space · a', '多选 · 勾选当前 · 选择本工作区全部卡片'],
  ['V / Ctrl+v', '选择当前组 / 以起点和焦点框选'],
  ['选区 HJKL / = / g / D', '整体移动 / 排列 / 分组 / 移出分组'],
  ['选区 c / y / p / d', '共同草稿 / 复制回答 / 追加寄存器 / 收起'],
  ['选区 t / S', '向所选会话套模板 / 预览各自草稿'],
  ['== / =a / Ctrl+w HJKL', '吸附 / 排列本工作区 / 交换两张卡片'],
  ['zf / zc / zO / zd', '分组 / 折叠 / 展开（非折叠组 zo 缩小）/ 解散组'],
  ['yy / yv / yd / p', '复制回答或便签 / 预览 / 草稿 / 追加到草稿'],
  ['"ayy · "ap · "+yy · "+p', '使用 a-z 命名寄存器或 + 系统剪贴板'],
  ['<Space>o / <Space>a', '新建 Markdown 便签 / 将便签或草稿交给新会话'],
  ['<Space>F / :fork pi,claude', '分叉当前会话 / 指定一个或多个目标'],
  ['[f / ]f / :origin', '回到原卡 / 跳到子卡 / 查看分叉时的文字快照'],
  ['分叉 j k / g G / v', '选择截止位置 / 首尾 / 查看带走的文字'],
  ['分叉 x p c d b / w / i', '切换目标 / 工作目录 / 编辑后续指令'],
  ['分叉 1 2 3 / 空格', '全部对话、自选或摘要 / 在自选中切换回合'],
  ['分叉 ⌘Enter / ⇧⌘Enter', '只保存分叉 / 保存后进入发送预览'],
  ['<Space>D / <Space>p', '复制会话配置 / 先建卡写草稿，不启动进程'],
  [':check 2 / :group 名称', '切换第 2 个待办 / 创建或重命名分组'],
  ['<Space>c / :drafts', '找回本项目的单卡和共同草稿，包含收起项'],
  ['<Space>s / <Space>T', '预览分发 / 选择模板'],
  ['预览 ⌘Y / Space', '复制当前条目到系统剪贴板 / 切换勾选'],
  ['cig / yip / dic', '操作符 c y d + i + c 本卡 / g 同组 / p 工作区'],
  [':registers', '查看本次运行的文字寄存器并追加到草稿'],
  [':template save 名称', '保存草稿为模板 · :template remove 名称 移除'],
  ['qa … q / @a / @@ / .', '录制本地操作 / 回放 / 上次宏 / 重复编辑'],
  [':stop / :delete / :checked', '停止本卡进程 / 删除本地卡片 / 解除待核对标记'],
  [':draftedit / :draftcancel', '接回 Neovim 草稿 / 放弃已退出的外部编辑'],
];

export const VISUAL_HELP = [
  ['h j k l / w b', '在卡片间移动焦点，选区保留'],
  ['Space / a', '切换当前卡片 / 选择全部'],
  ['V / Ctrl+v', '选择当前组 / 从这里开始框选'],
  ['H J K L / =', '整体移动 / 自动排列选区'],
  ['g 或 zf / D 或 zd', '创建分组 / 从组中移除选区'],
  ['c / t / S', '共同草稿 / 应用模板 / 预览分发'],
  ['y / p / d', '复制回答 / 追加到草稿 / 收起并保留进程'],
  ['Esc / v', '返回画布'],
];

const GUIDES = {
  ' ': [['d','新建共识 Markdown'],['l','管理共识连线'],['o','新建便签'],['p','先写草稿'],['c','找回草稿'],['n','新建会话'],['F','分叉会话'],['a','交给新会话'],['D','复制配置'],['T','模板'],['s','预览发送'],['x','收起'],['e','侧栏'],['b','列表'],['f','搜索'],['C','主题'],['t','透明度'],['m','小地图'],[',','配置'],['?','帮助']],
  g: [['g','第一张'],['l','管理共识连线'],['t','下个项目'],['T','上个项目']],
  z: [['f','分组'],['c','折叠组'],['O','展开组'],['d','解散组'],['o','缩小'],['i','放大'],['a','适应画布'],['z','居中']],
  c: [['c','编辑草稿'],['i','选择范围']],
  y: [['y','复制回答或便签'],['v','复制卡片预览'],['d','复制草稿'],['i','选择范围']],
  d: [['d','收起，后台继续'],['i','选择范围']],
  '=': [['=','吸附到空位'],['a','排列全部']],
  'C-w': [['H J K L','与相邻卡片交换位置']],
  ']': [['a','下一个待处理'],['d','下一条回复'],['f','选择子卡']],
  '[': [['a','上一个待处理'],['d','上一条回复'],['f','回原卡']],
  m: [['a-z','本工作区标记'],['A-Z','跨工作区标记']],
  "'": [['a-z','跳到本工作区标记'],['A-Z','跳到跨工作区标记']],
  '"': [['a-z','选择命名寄存器'],['+','系统剪贴板']],
  q: [['a-z','录制画布编辑宏'],['q','录制中再次按 q 结束']],
  '@': [['a-z','运行宏'],['@','再次运行上个宏']],
};

export function prefixGuide(rt, { cover, markdown, note, macros = {}, hasCards = true, hasWorkspace = true } = {}) {
  const prefix = rt.toks.join('').replace(/^\d+/, '');
  if (!prefix) return null;
  if (rt.pane === 'side' && prefix === 'z') return { title:'侧栏', rows:[['a','展开 / 折叠项目']] };
  if (rt.mode === 'visual' && prefix === 'z') return {title:'选区', rows:[['f','创建分组'],['d','移出分组']]};
  const reg = prefix.match(/^"([a-z+])/);
  const key = reg ? prefix.slice(2) : prefix;
  let rows = Object.hasOwn(GUIDES, key) ? GUIDES[key] : null;
  if (key === ' ' && !hasCards) {
    const allowed = hasWorkspace ? 'dopcneCtm,?' : 'eCtm,?';
    rows = rows.filter(([k]) => allowed.includes(k));
  }
  if (key === ' ' && (markdown || note || cover)) {
    rows = rows.filter(([k]) => !(cover || note ? 'l' : 'aDTs').includes(k));
  }
  if (key === 'g' && (!hasCards || cover || note)) rows = rows.filter(([k]) => k !== 'l');
  if (key==='g' && rt.pane==='side') rows = [['g','首行'], ...rows.slice(1)];
  if (key==='z' && cover) {
    rows=rows.map(row=>row[0]==='o'?['o','展开当前组']:row);
  }
  if (reg && !key) rows = [['yy','复制回答'],['yv','复制预览'],['yd','复制草稿'],['p','粘贴到草稿']];
  if (/^[cdy]i$/.test(key)) rows = [['c','本卡'],['g','当前组'],['p','当前工作区']];
  if (key==='@') rows = [...rows, ...Object.entries(macros).map(([k,ops])=>[k,ops.length+' 步'])];
  return rows && {title:prefix.replace(' ','Space').replace('C-w','Ctrl+w'),rows};
}

export function guide(rt, { agent, inputMode, pasteMapped, handoff, row, hasCards, hasWorkspace, log, canLog, hasPane, archived, finding, query, copying, cover, macros, note, markdown, external, dialog, plan }) {
  const edit = ['i', handoff ? '预览发送' : plan ? '启动' : '交互'];
  const prefix = rt.toks.find(k => !/^\d$/.test(k));
  const side = rt.pane === 'side', tool = rt.view?.tool;
  const tips = (name, keys, color = 'blue') => ({ name, color, keys: [...keys, [['session','dialog'].includes(rt.mode) || rt.cmd || rt.links?.searching ? '⌘/' : '?', '帮助']] });
  if (rt.help) return { name: 'HELP', color: 'blue', keys: rt.help.searching
    ? [['↑ ↓  ⌃n ⌃p', '选择'], ['Enter', '定位原文'], ['Esc', '退出搜索'], ['⌘/', '关闭帮助']]
    : [['/ ⌘F', '搜索帮助'], ...(rt.help.query ? [MATCH, ['Esc', '清除搜索']] : []), ...SCROLL,
       [rt.help.query ? 'q' : 'q Esc', '关闭帮助']] };
  if (rt.savingLinks || rt.creatingNote) return { name: 'BUSY', color: 'yellow', keys: [['…', rt.creatingNote ? '创建共识中' : '保存连线中']] };
  if (rt.mode === 'links') {
    const action = rt.links.detachOnly ? '断开' : '连接 / 断开';
    return tips('LINK', rt.links.searching
      ? [['↑ ↓  ⌃n ⌃p', '选择'], ['Enter', action], ['Esc', '退出搜索']]
      : [['/', '搜索'], ['j k', '选择'], ['Space Enter', action], ['Esc', '完成']], 'magenta');
  }
  if (rt.pop === 'mdpath') return tips('PATH', [['⌘C', '复制路径'], ['Esc', '返回']]);
  if (rt.mode === 'busy') return { name:'BUSY', color:'yellow', keys:[['…','正在处理']] };
  if (rt.mode === 'dialog') {
    if (dialog === 'fork-loading') return tips('FORK', [['…','读取历史'],EXIT], 'magenta');
    if (dialog === 'fork') return tips('FORK', [['j k','截止回合'],['/','搜索'],['x p c d b','目标'],['1 2 3','范围'],['v','预览'],['⌘Enter','保存'],EXIT], 'magenta');
    if (dialog === 'origin') return tips('HISTORY', [...SCROLL, ['Esc','返回']], 'magenta');
    if (dialog === 'review-done') return tips('RESULT', [['j k','查看回执'],['⌘y','复制'],['Enter Esc','返回画布']], 'green');
    if (dialog === 'review-busy') return tips('REVIEW', [['…','按顺序提交中'],['j k','查看']], 'yellow');
    if (dialog === 'review-locked') return tips('REVIEW', [['j k','查看'],['⌘y','复制'],['Esc','返回']], 'yellow');
    if (dialog === 'review') return tips('REVIEW', [['j k','查看'],['Space','勾选'],['⌘y','复制'],['⌘Enter','确认发送'],['Esc','取消']], 'yellow');
    if (dialog === 'composer') return tips('EDIT', [['Esc','普通模式 / 返回'],['⌘s','保存'],['⌘p','路径'],['⌘e','Neovim'],['⌘t','模板'],['⌘Enter',note ? '切换待办':'预览发送']], 'green');
    return tips('EDIT', [['Enter','确认'],EXIT], 'green');
  }
  if (rt.mode === 'confirm') return tips('CONFIRM', [['y', '确认'], ['n Esc', '取消']], 'red');
  if (rt.mode === 'picker') return tips('NEW', [['字母', '选择 Agent'], ['↑ ↓', '移动'], ['Enter', '打开选中项'], ['Ctrl+R', '重新检测'], ['q Esc', '取消']], 'magenta');
  if (rt.mode === 'flash') return tips('FLASH', [['卡片字母', '直达'], EXIT], 'yellow');
  if (rt.mode === 'session') {
    if (copying) return tips('HISTORY', [...COPY, BACK], 'magenta');
    if (rt.ctrlBackslash) return tips('AGENT', [['⌃n', '回画布'], BACK], 'green');
    if (tool === 'markdown') return tips('NVIM', [['i','插入'], ['Esc','普通模式'], [':w','保存共识'], [':wq','保存退出'], ['⌘;',rt.view.inCard ? '收起卡片' : '暂回画布']], 'green');
    if (tool === 'draft') return tips('DRAFT', [[':wq','写回草稿'],[':q!','放弃未保存修改'], HISTORY, ['⌘;','暂离']], 'green');
    if (tool === 'config') return tips('CONFIG', [...CONFIG, HISTORY, BACK], 'green');
    const cli = agent === 'grok' ? (GROK_PROMPTS[inputMode] || GROK) : AGENT;
    const local = tool === 'agent' ? cli : tool === 'nvim' ? NVIM : YAZI;
    const paste = tool === 'agent' && !pasteMapped && supportsImagePaste(agent, inputMode) ? [['⌘V', '粘贴图片']] : [];
    const switches = Object.keys(TOOLS).filter(id => id !== tool).map(id => TOOLS[id]);
    return tips(tool.toUpperCase(), [...local, ...paste, HISTORY, ...switches, rt.view.inCard ? ['⌘;', '收起卡片'] : BACK], 'green');
  }
  if (rt.mode === 'read') {
    if (finding) return tips('SEARCH', [['Enter', '定位'], ['Esc', '取消搜索']], 'yellow');
    if (prefix === 'g') return tips('READ', [['g', '到首行'], EXIT], 'magenta');
    const keys = [['h l', '切会话'], ...SCROLL, SEARCH, ['n N', '匹配']];
    if (canLog) keys.push(['F', '分叉']);
    if (canLog) keys.push(['Tab', log ? (hasPane ? '终端' : '快照') : '对话']);
    keys.push(markdown ? ['i e', '用 nvim 编辑'] : note ? ['i', archived ? '放回并编辑' : '编辑便签'] : archived ? ['i', '放回并交互'] : edit, [query || rt.toks.length ? 'q' : 'q Esc', '画布']);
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
  const suggestion = prefixGuide(rt, { cover, markdown, note, macros, hasCards, hasWorkspace });
  const brief = prefix === ' ' ? [['字母 / ,','选择功能']] : suggestion?.rows.slice(0, 5);
  if (rt.mode === 'visual') {
    const name = rt.visual?.style === 'block' ? 'V-BLOCK' : 'VISUAL';
    return tips(name, brief ? [...brief, EXIT] : [['hjkl','移动'],['Space','勾选'],['a','全选'],['HJKL','移卡'],['=','排列'],['g','分组'],['c','指令'],['S','分发'],['d','收起'],['Esc','退出']], 'magenta');
  }
  if (brief) return tips('NORMAL', [...brief, EXIT]);
  if (side && row === 'empty') return tips('SIDEBAR', [...SIDE_MOVE, ['q ⌃l', '画布']]);
  if (side && row === 'plugin') return tips('SIDEBAR', [
    ...SIDE_MOVE, ['Enter l', '打开插件'], ['Space P', '插件管理'], ['q ⌃l', '画布'],
  ]);
  if (!hasWorkspace && !side) return tips('NORMAL', [[':showall', '显示项目'], [':add ~/路径', '添加项目'], ['Space ,', '配置']]);
  if (side) {
    const local = row === 'ws' ? [['h l', '折叠 / 展开'], ['za', '切换折叠'], ['Enter', '打开']]
      : row === 'old' ? [READ, ['l', '放回画布'], ['h', '项目']] : [READ, note ? ['i','编辑'] : edit, ['h', '项目'], ['l', '到画布']];
    const actions = !markdown && ['open','old'].includes(row)
      ? [['m','操作'], ['r','重命名'], ['c',note ? '复制便签' : '复制对话'], ['d','删除']] : [];
    return tips('SIDEBAR', [...SIDE_MOVE, ...actions, ...local, ['x', '显隐项目'], ['X', '只看此项目'], ['o', '新建'], ['q ⌃l', '画布']]);
  }
  if (!hasCards) return tips('NORMAL', [['o', '新建会话'], ['Space p','先写草稿'],['Space d','共识'], ['Space o','便签'], ['⌃h', '项目栏'], ['{ }', '切项目'], [':add', '添加项目'], ['Space', '菜单']]);
  if (markdown && !cover) return tips('NORMAL', [['hjkl','移动'], READ, ZOOM, ['e','nvim 编辑'], ['Space l','连线'], [':mdpath','位置'], ['dd','收起'], ['Space','菜单']]);
  const local = cover ? [['Enter', '展开'], ['V','选整组']] : note
    ? [READ, ZOOM, ['cc','编辑便签'], ['Space a','交接']] : [READ, ZOOM, edit, ['cc', '草稿']];
  const extra = rt.search ? [MATCH, ['Esc','清除']] : [['s','直达'], [']a','待处理']];
  return tips('NORMAL', [['hjkl','移动'], ...local, ['r','改名'], ['v','多选'], ['o','新建'], SEARCH,
    ...extra, ['⌃h','项目栏'], ['Space','菜单'], ...(external ? [['⌘;','接回草稿']] : [])]);
}

export const READ_HELP = [
  ['Enter', '画布 / 侧栏打开只读视图，不启动进程'],
  ['h l', '项目内按阅读顺序切换 · 历史卡片单独循环'],
  ['j k   ⌃u ⌃d', '上下滚动一行 / 半页，可加次数'],
  ['gg   G', '回到顶部 / 清除搜索并刷新到底部，跟随终端输出'],
  ['/   Enter   n N', '在当前内容中查找字面文字 · 确认 · 下一处 / 上一处'],
  ['Esc', '取消搜索或清除高亮，再按返回画布'],
  ['F', '从搜索命中或正在阅读的回合分叉，确认截止位置后保存'],
  ['Tab', '切换本地对话与终端或快照，支持的会话会显示提示'],
  ['i', '进入交互，休眠时接回，历史卡片先放回画布'],
  ['q   ⌘;', '回画布，停在当前卡片，历史卡片保持收起'],
];

export const TOOL_HELP = [
  ['⌘;', '终端回画布，画布再按进入上次的交互视图'],
  ['⌘i   ⌘e   ⌘y', '当前卡片的 Agent / nvim / yazi'],
  ['⌃\\ ⌃n', 'Agent 回画布 · Esc 留给 Agent'],
  ['⇧Enter', '在 Agent 输入框换行'],
  ['⌘V', '在内置 Agent 的输入框粘贴图片或文字，按 Enter 再发送'],
  ['⌘u', '翻终端历史 · / 查找 · v 选择 · y 复制 · q 退出'],
  ['⌘r', '确认后重启当前 Agent，接回已保存的对话'],
  ['⌘⇧,', '切换主题 · 取消或应用后回到终端'],
  ['⌘/', '任意模式打开或关闭帮助，保留终端原有的 ?'],
];
