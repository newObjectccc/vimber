import { pluginEditors, sessionActions } from '../plugins/contributions.js';
import { targets } from '../fork-model.js';
import { notation } from './notation.js';

// Only the host's own actions are here. Text entered into a program is never
// a binding. Multiple aliases in one row invoke the same semantic operation.
const work = 'today inbox handoff plugin';
const boards = 'canvas side';
const menu = boards + ' ' + work;
const terms = 'agent tool config external';
const dialog = 'prompt choose file editor cardEditor review fork forkInput forkRead origin loading';
const browse = 'list help';
const global = menu + ' ' + terms + ' read';
const movement = [
  ['left','h','焦点向左'], ['down','j','焦点向下'], ['up','k','焦点向上'], ['right','l','焦点向右'],
  ['next','w','按阅读顺序前进'], ['previous','b','按阅读顺序后退'],
  ['moveLeft','H','向左移动卡片'], ['moveDown','J','向下移动卡片'],
  ['moveUp','K','向上移动卡片'], ['moveRight','L','向右移动卡片'],
];
const choose = [['down','j <Down>','下一项'], ['up','k <Up>','上一项']];
const arrows = [['down','<Down> <C-n>','下一项'], ['up','<Up> <C-p>','上一项']];
const half = [['halfDown','<C-d>','向下半页'], ['halfUp','<C-u>','向上半页']];
const pages = [['pageDown','<PageDown>','向下翻页'], ['pageUp','<PageUp>','向上翻页']];
const search = [['search','/','搜索'], ['match','n','下个匹配'], ['previousMatch','N','上个匹配']];
const cancel = ['cancel','<Esc>','取消 / 返回'];
const accept = ['accept','<CR>','确认'];
const both = [['group','V','选择当前组'], ['block','<C-v>','从当前卡片框选']];
const sideActions = [
  ['rename','r','重命名'], ['copy','c','复制会话或便签'], ['archive','a','收起卡片'],
  ['stop','s','停止进程（需确认）'], ['delete','d','删除卡片（需确认）'],
];

export function catalog(agents = [], plugins = []) {
  const rows = [];
  function group(prefix, section, scopes, bindings) {
    for (const [name, value, label, extra] of bindings) {
      const id = prefix + '.' + name;
      rows.push({ id, section, scopes: scopes.split(' '), value, label, ...extra });
    }
  }
  group('app', '通用', global, [
    ['settings','<D-,>','查找设置和快捷键'], ['theme','<D-S-,>','选择主题'],
    ['back','<D-;>','收起卡片 / 回画布 / 接回上一次交互或草稿', { scopes:[...global.split(' '), 'cardEditor', ...pluginEditors] }],
  ]);
  group('app', '通用', menu + ' agent tool read finder', [['find','<D-k>','跨项目查找会话 / 关闭搜索']]);
  group('app', '通用', [global, ...pluginEditors, dialog].join(' ') + ' ' + browse + ' visual links linkFind picker flash confirm command readFind helpFind path',
    [['help','<D-/>','显示 / 关闭帮助']]);
  group('app', '通用', menu + ' visual read links picker flash confirm list help path', [['hint','?','按键帮助']]);
  for (const a of sessionActions(plugins)) {
    group('app', a.title, 'canvas side read agent tool', [[a.command,a.shortcut,a.label,{sessionPlugin:a.plugin.id}]]);
    group('actions', '侧栏操作菜单', 'actions', [[a.command,a.key,a.label]]);
  }
  group('menu', '前缀菜单', menu, [
    ['config','<Leader>,','编辑配置文件'], ['help','<Leader>? <Leader>h','打开帮助'],
    ['theme','<Leader>C','选择主题'], ['opacity','<Leader>t','切换不透明度'], ['sidebar','<Leader>e','显示 / 隐藏侧栏'],
    ['plugins','<Leader>P','管理插件'],
  ]);
  group('menu', '前缀菜单', boards, [
    ['new','<Leader>n','新建会话'], ['plan','<Leader>p','先写草稿'], ['note','<Leader>o','新建便签'],
    ['consensus','<Leader>d','新建共识 Markdown'], ['links','<Leader>l','管理共识连线'],
    ['drafts','<Leader>c','找回草稿'], ['send','<Leader>s','预览发送'], ['template','<Leader>T','选择模板'],
    ['handoff','<Leader>a','交给新会话'], ['clone','<Leader>D','复制会话配置'],
    ['fork','<Leader>F','分叉会话'], ['archive','<Leader>x','收起卡片'],
    ['search','<Leader>f','搜索会话'], ['list','<Leader>b','列出会话'], ['mini','<Leader>m','显示 / 隐藏小地图'],
  ]);
  group('project', '画布与侧栏', boards, [
    ['command',':','输入命令'], ['sidebar','<C-h>','进入项目栏'], ['canvas','<C-l>','回画布'],
    ['next','gt }','下个项目'], ['previous','gT {','上个项目'], ['links','gl','管理共识连线'],
    ['back','<C-o>','跳转历史后退'], ['forward','<C-i>','跳转历史前进'],
    ['pending',']a','下个待处理'], ['lastPending','[a','上个待处理'],
    ['done',']d','下一条回复'], ['lastDone','[d','上一条回复'],
    ['parent','[f','回到原卡'], ['child',']f','选择子卡'],
    ['jump',"'",'跳到标记 · 后接 a-z / A-Z', { arg:'mark' }],
  ]);
  group('canvas', '画布 · 导航与视图', 'canvas', [
    ...movement, ...half, ...search, ['first','gg','第一张卡片'], ['last','G','最后一张 / 按编号跳转'],
    ['rowStart','0','行首'], ['rowEnd','$','行尾'], ['flash','s','字母直达'],
    ['mark','m','设置标记 · 后接 a-z / A-Z',{ arg:'mark' }],
    ['zoom','Z','在画布上放大卡片'], ['zoomIn','zi','放大 / 进入交互'], ['zoomOut','zo','缩小 / 展开当前组'],
    ['fit','za','适应画布'], ['center','zz','居中'], ['clear','<Esc>','清除搜索'],
  ]);
  group('canvas', '画布 · 会话与编辑', 'canvas', [
    ['new','o','下方新建会话'], ['newAbove','O','上方新建会话'], ['read','<CR>','只读查看 / 展开'],
    ['interact','i a','进入交互 / 编辑便签'], ['nvim','e','打开 Neovim'], ['yazi','-','打开 yazi'],
    ['rename','r','卡片或分组改名'], ['draft','cc','编辑草稿或便签'], ['append','A','另起一行追加'],
    ['archive','dd','收起，保留进程'], ['undo','u','撤销'], ['redo','<C-r>','重做'],
    ['visual','v','多选'], ...both, ['repeat','.','重复上次编辑'],
    ['record','q','录制宏 · 后接 a-z，再按本键结束',{arg:'record'}],
    ['play','@','回放宏 · 后接 a-z，重复本键回放上一个',{arg:'macro'}],
    ['register','"','选择寄存器 · 后接 a-z 或 + 和复制 / 追加操作',{arg:'register'}],
    ['yank','yy','复制回答或便签'], ['preview','yv','复制卡片预览'], ['copyDraft','yd','复制草稿'],
    ['paste','p','追加寄存器到草稿'],
    ...[['change','c','编辑'],['copy','y','复制'],['shelve','d','收起']].flatMap(([name, op, verb]) =>
      [['Card','c','当前卡片'], ['Group','g','所在组'], ['Project','p','项目内所有卡片']]
        .map(([suffix, key, area]) => [name + suffix, op + 'i' + key, verb + area])),
  ]);
  group('canvas', '画布 · 布局与分组', 'canvas', [
    ['snap','==','吸附到空位'], ['arrange','=a','排列项目内卡片'],
    ['swapLeft','<C-w>H','向左交换'], ['swapDown','<C-w>J','向下交换'],
    ['swapUp','<C-w>K','向上交换'], ['swapRight','<C-w>L','向右交换'],
    ['makeGroup','zf','创建 / 命名分组'], ['fold','zc','折叠组'], ['expand','zO','展开组'], ['ungroup','zd','解散组'],
  ]);
  group('visual', '多选与框选', 'visual', [
    ...movement, ...both, ['exit','v <Esc>','退出选区'], ['toggle','<Space>','勾选 / 取消勾选'],
    ['all','a','全选'], ['arrange','=','排列选区'], ['makeGroup','g zf','创建分组'],
    ['ungroup','D zd','移出分组'], ['draft','c','共同草稿'], ['template','t','套用模板'],
    ['send','S','预览分发'], ['archive','d','收起所选'], ['yank','y','复制所选回答'],
    ['paste','p','追加寄存器'], ['undo','u','撤销'], ['redo','<C-r>','重做'],
  ]);
  group('side', '项目栏', 'side', [
    ...half,
    ['down','j','下一行'], ['up','k','上一行'], ['first','gg','首行'], ['last','G','末行'],
    ['left','h','折叠 / 到项目'], ['right','l','展开 / 放回 / 进入画布'], ['fold','za','切换项目折叠'],
    ['toggle','x','显示 / 隐藏项目'], ['only','X','只看此项目'], ['open','<CR>','打开 / 只读查看'],
    ['sessions','t','切换只看会话'], ['filter','f','按会话状态筛选项目栏'],
    ['interact','i','进入交互'], ['new','o','在项目中新建'], ['exit','q <Esc>','回画布'],
    ['menu','m','更多操作'], ...sideActions,
  ]);
  group('actions', '侧栏操作菜单', 'actions', [
    ...choose, ['first','<Home>','第一项'], ['last','<End>','最后一项'],
    ['accept','<CR> <Space>','执行'], ['close','<Esc> q <Tab> m','关闭菜单'],
    ...sideActions, ['restore','l','放回画布'],
  ]);
  group('read', '只读浏览', 'read', [
    ['previous','h','上个会话'], ['next','l','下个会话'], ['down','j','下一行'], ['up','k','上一行'],
    ...half, ['top','gg','顶部'], ['end','G','到底并跟随输出'], ...search, ['fork','F','从当前回合分叉'],
    ['switch','<Tab>','切换终端和对话'], ['interact','i','进入交互 / 编辑'], ['markdown','e','编辑共识'],
    ['exit','q','返回画布'], ['cancel','<Esc>','清除搜索 / 返回画布'],
  ]);
  group('terminal', '终端 · 应用控制', terms, [
    ['history','<D-u>','进入 tmux 历史'], ['newline','<S-CR>','发送换行 Ctrl+J'],
  ]);
  group('terminal', '终端 · 应用控制', 'agent tool', [
    ['agent','<D-i>','切到 Agent'], ['nvim','<D-e>','切到 Neovim'], ['yazi','<D-y>','切到 yazi'],
  ]);
  group('terminal', '终端 · 应用控制', 'agent', [
    ['restart','<D-r>','确认重启 Agent'], ['back','<C-\\><C-n>','从 Agent 回画布'],
  ]);
  group('config', '配置文件', 'config', [
    ['appearance','<D-1>','外观与透明度'], ['keys','<D-2>','快捷键'], ['legacy','<D-3>','原有 config'],
  ]);
  group('settings', '查找设置', 'settings', [
    ...arrows, ...pages, ['open','<CR>','在 Neovim 编辑'], ['next','<Tab>','下一个分类'],
    ['previous','<S-Tab>','上一个分类'], ['close','<Esc> <D-,>','关闭查找设置'],
  ]);
  group('theme', '主题 · 预览', 'theme', [
    ['down','j <Down> <C-n>','下一套配色'], ['up','k <Up> <C-p>','上一套配色'],
    ['search','/','搜索主题'], ['first','g <Home>','第一套配色'], ['last','G <End>','最后一套配色'],
    ['light','h <Left>','选择浅色方案'], ['dark','l <Right>','选择深色方案'],
    ['apply','<CR>','应用主题'], ['cancel','<Esc> q','取消预览'],
  ]);
  group('themeFind', '主题 · 搜索', 'themeFind', [...arrows, ['apply','<CR>','应用主题'], ['cancel','<Esc>','取消预览']]);
  group('motion', '画布动效', 'motion', [
    ['previous','<Left> h <Up> k','上一套动效'], ['next','<Right> l <Down> j','下一套动效'],
    ['glide','1','预览流光'], ['spring','2','预览轻弹'], ['echo','3','预览叠影'],
    ['replay','<Space>','重播动效'], ['apply','<CR>','应用画布动效'], ['cancel','<Esc> q','取消动效预览'],
  ]);
  group('picker', '新建会话 · 选择 Agent', 'picker', [
    ['down','<Down> <Tab> <C-n>','下一项'], ['up','<Up> <C-p>','上一项'], accept, ['scan','<C-r>','重新检测'],
    ['close','<Esc> q','取消新建'],
  ]);
  group('agent', '新建会话 · 直达 Agent', 'picker', agents.map(a => [
    encodeURIComponent(a.id), a.key && !['q','?'].includes(a.key) ? notation(a.key) : 'none',
    '选择 ' + a.id, { agent:a.id },
  ]));
  group('links', '共识连线', 'links', [
    ['search','/','查找会话或共识'], ['down','j <Down> <Tab> <C-n>','下一项'], ['up','k <Up> <C-p>','上一项'],
    ['toggle','<Space> <CR>','连接 / 断开'], ['exit','<Esc> q','返回'],
  ]);
  group('linkFind', '共识连线 · 搜索', 'linkFind', [
    ['down','<Down> <C-n> <Tab>','下一项'], ['up','<Up> <C-p> <S-Tab>','上一项'],
    ['toggle','<CR>','连接 / 断开'], ['cancel','<Esc>','退出搜索'],
  ]);
  group('confirm', '操作确认', 'confirm', [['yes','y','确认操作'], ['no','n <Esc>','取消操作']]);
  group('flash','字母直达','flash',[cancel]);
  group('path','共识文件位置','path',[cancel]);
  group('finder','跨项目查找会话','finder',[...arrows, ['read','<CR>','只读查看'], ['locate','<D-CR>','画布定位'], cancel]);
  group('command','命令行与查找','command readFind',[accept,cancel]);
  group('command','命令行与查找','command',[
    ...arrows, ['into','<Tab>','补全 / 进入目录'], ['parent','<C-w> <S-Tab>','上级目录'],
  ]);
  group('popup', '帮助与列表', browse, [
    ...choose, ...half, ...pages, ['first','g','首行'], ['last','G','末行'], ['close','q <Esc>','关闭'],
  ]);
  group('popup','帮助与列表','list',[['command',':','输入命令']]);
  group('help','按键帮助','help',[
    ['search','/ <D-f>','搜索帮助'], ['match','n','下一条匹配'], ['previousMatch','N','上一条匹配'],
  ]);
  group('helpFind','帮助 · 搜索','helpFind',[
    ['down','<Down> <C-n> <Tab>','下一条匹配'], ['up','<Up> <C-p> <S-Tab>','上一条匹配'],
    ['locate','<CR>','在帮助原文中定位'], ['select','<D-f>','选中搜索词'], ['cancel','<Esc>','退出搜索'],
  ]);
  group('prompt','名称与文本输入','prompt',[accept, cancel]);
  group('choose','模板与列表选择','choose',[
    ['down','j <Down> <Tab>','下一项'], ['up','k <Up> <S-Tab>','上一项'], accept, ['cancel','<Esc> q','取消'],
  ]);
  group('file','插入项目路径','file',[...arrows, ['into','<Tab>','进入目录'], ['insert','<CR>','插入路径'], cancel]);
  group('editor','草稿与便签编辑器','editor cardEditor',[
    ['save','<D-s> <C-s>','保存并返回'], ['send','<D-CR>','预览分发 / 切换待办'],
    ['nvim','<D-e>','在 Neovim 编辑'], ['file','<D-p>','插入路径'],
    ['template','<D-t>','套用模板'], ['saveTemplate','<D-S-t>','保存为模板'],
    ['close','<Esc>','在 Vim 普通模式收起'],
  ]);
  group('review','发送预览与回执','review',[
    ...choose, ...pages, ['toggle','<Space>','切换勾选'], ['copy','<D-y>','复制当前条目'],
    ['submit','<D-CR>','确认发送'], ['done','<CR>','关闭回执'], cancel,
  ]);
  group('fork','分叉会话','fork',[
    ...choose, ['first','g <Home>','首条'], ['last','G <End>','末条'], ['choose','<Space> <CR>','选择截止回合 / 勾选'],
    ['search','/','搜索回合'], ['prompt','i','编辑后续指令'], ['recall','r','插入核对问题'],
    ['preview','v','查看带走的文字'], ['workspace','w','切换工作目录'], ['native','n','原生分叉'], ['draft','t','交接草稿'],
    ['full','1','完整对话'], ['selected','2','自选回合'], ['summary','3','摘要'],
    ...targets.map(([id,name,k]) => [id,k,'切换目标 ' + name]),
    ['exit','<Esc> q','清除搜索 / 返回'],
  ]);
  group('fork','分叉会话','fork forkInput',[
    ['save','<D-CR> <C-CR>','保存分叉'], ['send','<D-S-CR> <C-S-CR>','保存并预览发送'],
  ]);
  group('forkInput','分叉输入','forkInput',[['cancel','<Esc>','返回回合列表'], ['accept','<CR>','定位搜索结果'],
    ['down','<Down>','下一条匹配'], ['up','<Up>','上一条匹配']]);
  group('snapshot','分叉预览与快照','forkRead origin',[
    ...choose, ['first','g <Home>','首行'], ['last','G <End>','末行'],
    ['pageDown','<PageDown> <Space>','向下翻页'], pages[1], ['exit','<Esc> q','返回'],
  ]);
  group('snapshot','分叉预览与快照','forkRead',[['close','v','关闭预览']]);
  group('snapshot','分叉预览与快照','origin',[['parent','[f','定位原卡']]);
  group('loading','读取分叉历史','loading',[['cancel','<Esc> q','取消读取']]);
  group('plugin','插件入口',menu,plugins.map(p => [p.id, p.keys.open ? '<Leader>' + p.keys.open.at(-1) : 'none',
    '打开 ' + p.view.title, { plugin:p.id }]));
  group('station','插件与工作台',work,[
    ['back','<Esc> q','返回上一级'], ['side','<C-h>','到项目栏'], ['command',':','输入命令'],
  ]);
  group('station','插件与工作台','today inbox',[
    ...choose, ['enter','<CR>','下一步 / 定位'], ['search','/','搜索全部资料'], ['add','a','添加需求'],
  ]);
  group('station','插件与工作台','today',[
    ['paste','<D-v>','粘贴内容并预览'], ['arrange','g','整理今天'], ['source','l','查看原文或会话'], ['later','s','稍后再看'],
  ]);
  group('station','插件与工作台','inbox handoff stationInput',[['preview','<D-CR>','预览派发']]);
  group('station','插件与工作台','stationInput',[['blur','<Esc>','离开输入框'],['locate','<CR>','定位搜索结果']]);
  group('station','插件与工作台','stationDialog',[['submit','<D-CR>','提交当前表单']]);
  return rows;
}

export const notes = [
  '次数与参数 · 2j 移动两次。标记名、寄存器名、宏名、直达字母是操作参数。',
  '未完成的连续按键可按 <Esc> 或 <C-[> 取消。命令行空白时退格取消。',
  '终端内普通键由前台程序处理，应用只接管上方终端与通用组合键。',
  'Agent · Enter 提交 / 确认，Esc 传给 Agent。Grok 还有 Ctrl+C 中断、Shift+Tab 切换模式、Ctrl+X 帮助。',
  'Neovim · i 插入，Esc 普通模式，:w 保存，:wq 保存退出，:q! 放弃退出。其余按键在自己的 init.lua 中设置。',
  'yazi · hjkl 浏览，Enter 打开，Space 多选，/ 查找，q 退出。其余按键在 yazi 的 keymap.toml 中设置。',
  'tmux 历史 · hjkl 移动，Ctrl+u / Ctrl+d 半页，g / G 首尾，/ 或 ? 搜索，n / N 匹配，v 选择，y 复制，q 或 Esc 退出。',
  '编辑器内部保留 Vim 的普通、插入与可视模式，:w 保存，:wq 返回。系统剪贴板与输入法按键仍由系统处理。',
];
