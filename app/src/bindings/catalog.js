import { tr, localize } from '../i18n.js';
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
let movement, choose, arrows, half, pages, search, cancel, accept, both, sideActions;
localize(() => {
  movement = [
    ['left','h',tr('Focus left')], ['down','j',tr('Focus down')], ['up','k',tr('Focus up')], ['right','l',tr('Focus right')],
    ['next','w',tr('Next in reading order')], ['previous','b',tr('Previous in reading order')],
    ['moveLeft','H',tr('Move card left')], ['moveDown','J',tr('Move card down')],
    ['moveUp','K',tr('Move card up')], ['moveRight','L',tr('Move card right')],
  ];
  choose = [['down','j <Down>',tr('Next item')], ['up','k <Up>',tr('Previous item')]];
  arrows = [['down','<Down> <C-n>',tr('Next item')], ['up','<Up> <C-p>',tr('Previous item')]];
  half = [['halfDown','<C-d>',tr('Half page down')], ['halfUp','<C-u>',tr('Half page up')]];
  pages = [['pageDown','<PageDown>',tr('Page down')], ['pageUp','<PageUp>',tr('Page up')]];
  search = [['search','/',tr('Search')], ['match','n',tr('Next match')], ['previousMatch','N',tr('Previous match')]];
  cancel = ['cancel','<Esc>',tr('Cancel / back')];
  accept = ['accept','<CR>',tr('Confirm')];
  both = [['group','V',tr('Select current group')], ['block','<C-v>',tr('Start box selection at current card')]];
  sideActions = [
    ['rename','r',tr('Rename')], ['copy','c',tr('Copy session or note')], ['archive','a',tr('Archive card')],
    ['stop','s',tr('Stop process (confirm)')], ['delete','d',tr('Delete card (confirm)')],
  ];
});

export function catalog(agents = [], plugins = []) {
  const rows = [];
  function group(prefix, section, scopes, bindings) {
    for (const [name, value, label, extra] of bindings) {
      const id = prefix + '.' + name;
      rows.push({ id, section, scopes: scopes.split(' '), value, label, ...extra });
    }
  }
  group('app', tr('General'), global, [
    ['settings','<D-,>',tr('Search settings and shortcuts')], ['theme','<D-S-,>',tr('Choose theme')],
    ['back','<D-;>',tr('Collapse card / return to canvas / resume last interaction or draft'), { scopes:[...global.split(' '), 'cardEditor', ...pluginEditors] }],
  ]);
  group('app', tr('General'), menu + ' agent tool read finder', [['find','<D-k>',tr('Find sessions across projects / close search')]]);
  group('app', tr('General'), [global, ...pluginEditors, dialog].join(' ') + ' ' + browse + ' visual links linkFind picker flash confirm command readFind helpFind path',
    [['help','<D-/>',tr('Toggle help')]]);
  group('app', tr('General'), menu + ' visual read links picker flash confirm list help path', [['hint','?',tr('Keyboard help')]]);
  for (const a of sessionActions(plugins)) {
    group('app', a.title, 'canvas side read agent tool', [[a.command,a.shortcut,a.label,{sessionPlugin:a.plugin.id}]]);
    group('actions', tr('Sidebar actions'), 'actions', [[a.command,a.key,a.label]]);
  }
  group('menu', tr('Leader menu'), menu, [
    ['config','<Leader>,',tr('Edit configuration')], ['help','<Leader>? <Leader>h',tr('Open help')],
    ['theme','<Leader>C',tr('Choose theme')], ['opacity','<Leader>t',tr('Toggle opacity')], ['sidebar','<Leader>e',tr('Toggle sidebar')],
    ['plugins','<Leader>P',tr('Manage plugins')],
  ]);
  group('menu', tr('Leader menu'), boards, [
    ['new','<Leader>n',tr('Create session')], ['plan','<Leader>p',tr('Start with a draft')], ['note','<Leader>o',tr('Create note')],
    ['consensus','<Leader>d',tr('New shared Markdown')], ['links','<Leader>l',tr('Manage context links')],
    ['drafts','<Leader>c',tr('Recover drafts')], ['send','<Leader>s',tr('Preview send')], ['template','<Leader>T',tr('Choose template')],
    ['handoff','<Leader>a',tr('Hand off to a new session')], ['clone','<Leader>D',tr('Copy session settings')],
    ['fork','<Leader>F',tr('Fork session')], ['archive','<Leader>x',tr('Archive card')],
    ['mcp','<Leader>M',tr('Canvas MCP')],
    ['search','<Leader>f',tr('Search sessions')], ['list','<Leader>b',tr('List sessions')], ['mini','<Leader>m',tr('Toggle minimap')],
  ]);
  group('project', tr('Canvas and sidebar'), boards, [
    ['command',':',tr('Enter a command')], ['sidebar','<C-h>',tr('Focus sidebar')], ['canvas','<C-l>',tr('Back to canvas')],
    ['next','gt }',tr('Next project')], ['previous','gT {',tr('Previous project')], ['links','gl',tr('Manage context links')],
    ['back','<C-o>',tr('Jump back')], ['forward','<C-i>',tr('Jump forward')],
    ['pending',']a',tr('Next pending session')], ['lastPending','[a',tr('Previous pending session')],
    ['unread',']u',tr('Next unread reply')], ['lastUnread','[u',tr('Previous unread reply')],
    ['done',']d',tr('Next reply')], ['lastDone','[d',tr('Previous reply')],
    ['parent','[f',tr('Go to parent card')], ['child',']f',tr('Select child card')],
    ['jump',"'",tr('Jump to mark · then a–z / A–Z'), { arg:'mark' }],
  ]);
  group('canvas', tr('Canvas · Navigation and view'), 'canvas', [
    ...movement, ...half, ...search, ['first','gg',tr('First card')], ['last','G',tr('Last card / jump by number')],
    ['rowStart','0',tr('Start of row')], ['rowEnd','$',tr('End of row')], ['flash','s',tr('Jump by letter')],
    ['mark','m',tr('Set mark · then a–z / A–Z'),{ arg:'mark' }],
    ['zoom','Z',tr('Zoom card on canvas')], ['zoomIn','zi',tr('Zoom in / interact')], ['zoomOut','zo',tr('Zoom out / expand current group')],
    ['fit','za',tr('Fit canvas')], ['center','zz',tr('Center')], ['clear','<Esc>',tr('Clear search')],
  ]);
  group('canvas', tr('Canvas · Sessions and editing'), 'canvas', [
    ['new','o',tr('New session below')], ['newAbove','O',tr('New session above')], ['read','<CR>',tr('Read / expand')],
    ['interact','i a',tr('Interact / edit note')], ['nvim','e',tr('Open Neovim')], ['yazi','-',tr('Open yazi')],
    ['rename','r',tr('Rename card or group')], ['draft','cc',tr('Edit draft or note')], ['append','A',tr('Append on a new line')],
    ['archive','dd',tr('Archive without stopping')], ['undo','u',tr('Undo')], ['redo','<C-r>',tr('Redo')],
    ['visual','v',tr('Multi-select')], ...both, ['repeat','.',tr('Repeat last edit')],
    ['record','q',tr('Record macro · then a–z. Press again to stop.'),{arg:'record'}],
    ['play','@',tr('Play macro · then a–z. Press twice for the last macro.'),{arg:'macro'}],
    ['register','"',tr('Choose register · then a–z or + followed by copy / append'),{arg:'register'}],
    ['yank','yy',tr('Copy reply or note')], ['preview','yv',tr('Copy card preview')], ['copyDraft','yd',tr('Copy draft')],
    ['paste','p',tr('Append register to draft')],
    ...[['change','c',tr('Edit')],['copy','y',tr('Copy')],['shelve','d',tr('Collapse')]].flatMap(([name, op, verb]) =>
      [['Card','c',tr('Current card')], ['Group','g',tr('Containing group')], ['Project','p',tr('All cards in project')]]
        .map(([suffix, key, area]) => [name + suffix, op + 'i' + key, verb + area])),
  ]);
  group('canvas', tr('Canvas · Layout and groups'), 'canvas', [
    ['snap','==',tr('Snap to empty space')], ['arrange','=a',tr('Arrange project cards')],
    ['swapLeft','<C-w>H',tr('Swap left')], ['swapDown','<C-w>J',tr('Swap down')],
    ['swapUp','<C-w>K',tr('Swap up')], ['swapRight','<C-w>L',tr('Swap right')],
    ['makeGroup','zf',tr('Create / name group')], ['fold','zc',tr('Fold group')], ['expand','zO',tr('Expand group')], ['ungroup','zd',tr('Ungroup')],
  ]);
  group('visual', tr('Multi-select and box selection'), 'visual', [
    ...movement, ...both, ['exit','v <Esc>',tr('Exit selection')], ['toggle','<Space>',tr('Check / uncheck')],
    ['all','a',tr('Select all')], ['arrange','=',tr('Arrange selection')], ['makeGroup','g zf',tr('Create group')],
    ['ungroup','D zd',tr('Remove from group')], ['draft','c',tr('Shared draft')], ['template','t',tr('Apply template')],
    ['send','S',tr('Preview distribution')], ['archive','d',tr('Archive selected')], ['yank','y',tr('Copy selected replies')],
    ['paste','p',tr('Append register')], ['undo','u',tr('Undo')], ['redo','<C-r>',tr('Redo')],
  ]);
  group('side', tr('Project sidebar'), 'side', [
    ...half,
    ['down','j',tr('Next row')], ['up','k',tr('Previous row')], ['first','gg',tr('First row')], ['last','G',tr('Last row')],
    ['left','h',tr('Collapse / go to project')], ['right','l',tr('Expand / restore / enter canvas')], ['fold','za',tr('Toggle project fold')],
    ['toggle','x',tr('Show / hide project')], ['only','X',tr('Isolate project')], ['open','<CR>',tr('Open / read')],
    ['sessions','t',tr('Toggle sessions only')], ['filter','f',tr('Filter sidebar by session status')],
    ['interact','i',tr('Start interacting')], ['new','o',tr('New in project')], ['exit','q <Esc>',tr('Back to canvas')],
    ['menu','m',tr('More actions')], ...sideActions,
  ]);
  group('actions', tr('Sidebar actions'), 'actions', [
    ...choose, ['first','<Home>',tr('First item')], ['last','<End>',tr('Last item')],
    ['accept','<CR> <Space>',tr('Run')], ['close','<Esc> q <Tab> m',tr('Close menu')],
    ...sideActions, ['restore','l',tr('Restore to canvas')],
  ]);
  group('read', tr('Read-only view'), 'read', [
    ['previous','h',tr('Previous session')], ['next','l',tr('Next session')], ['down','j',tr('Next row')], ['up','k',tr('Previous row')],
    ...half, ['top','gg',tr('Top')], ['end','G',tr('Go to bottom and follow output')], ...search, ['fork','F',tr('Fork at current turn')],
    ['switch','<Tab>',tr('Switch terminal / conversation')], ['interact','i',tr('Interact / edit')], ['markdown','e',tr('Edit shared context')],
    ['exit','q',tr('Return to canvas')], ['cancel','<Esc>',tr('Clear search / return to canvas')],
  ]);
  group('terminal', tr('Terminal · App controls'), terms, [
    ['history','<D-u>',tr('Open tmux history')], ['newline','<S-CR>',tr('Send newline Ctrl+J')],
  ]);
  group('terminal', tr('Terminal · App controls'), 'agent tool', [
    ['agent','<D-i>',tr('Switch to agent')], ['nvim','<D-e>',tr('Switch to Neovim')], ['yazi','<D-y>',tr('Switch to yazi')],
  ]);
  group('terminal', tr('Terminal · App controls'), 'agent', [
    ['conversation','<D-S-u>',tr('Open saved conversation')],
    ['html','<D-p>',tr('Open or close HTML preview')],
    ['restart','<D-r>',tr('Confirm agent restart')], ['back','<C-\\><C-n>',tr('Return to canvas from agent')],
  ]);
  group('config', tr('Configuration file'), 'config', [
    ['appearance','<D-1>',tr('Appearance and opacity')], ['keys','<D-2>',tr('Shortcuts')], ['legacy','<D-3>',tr('Existing config')],
  ]);
  group('settings', tr('Find settings'), 'settings', [
    ...arrows, ...pages, ['open','<CR>',tr('Edit in Neovim')], ['next','<Tab>',tr('Next category')],
    ['previous','<S-Tab>',tr('Previous category')], ['close','<Esc> <D-,>',tr('Close settings search')],
  ]);
  group('theme', tr('Themes · Preview'), 'theme', [
    ['down','j <Down> <C-n>',tr('Next color scheme')], ['up','k <Up> <C-p>',tr('Previous color scheme')],
    ['search','/',tr('Search themes')], ['first','g <Home>',tr('First color scheme')], ['last','G <End>',tr('Last color scheme')],
    ['light','h <Left>',tr('Choose light scheme')], ['dark','l <Right>',tr('Choose dark scheme')],
    ['apply','<CR>',tr('Apply theme')], ['cancel','<Esc> q',tr('Cancel preview')],
  ]);
  group('themeFind', tr('Themes · Search'), 'themeFind', [...arrows, ['apply','<CR>',tr('Apply theme')], ['cancel','<Esc>',tr('Cancel preview')]]);
  group('motion', tr('Canvas motion'), 'motion', [
    ['previous','<Left> h <Up> k',tr('Previous motion')], ['next','<Right> l <Down> j',tr('Next motion')],
    ['glide','1',tr('Preview Glow')], ['spring','2',tr('Preview Bounce')], ['echo','3',tr('Preview Trail')],
    ['replay','<Space>',tr('Replay motion')], ['apply','<CR>',tr('Apply canvas motion')], ['cancel','<Esc> q',tr('Cancel motion preview')],
  ]);
  group('picker', tr('New session · Choose agent'), 'picker', [
    ['down','<Down> <Tab> <C-n>',tr('Next item')], ['up','<Up> <C-p>',tr('Previous item')], accept, ['scan','<C-r>',tr('Rescan')],
    ['close','<Esc> q',tr('Cancel creation')],
  ]);
  group('agent', tr('New session · Jump to agent'), 'picker', agents.map(a => [
    encodeURIComponent(a.id), a.key && !['q','?'].includes(a.key) ? notation(a.key) : 'none',
    `${tr('Select')} ` + a.id, { agent:a.id },
  ]));
  group('links', tr('Context links'), 'links', [
    ['search','/',tr('Find session or context')], ['down','j <Down> <Tab> <C-n>',tr('Next item')], ['up','k <Up> <C-p>',tr('Previous item')],
    ['toggle','<Space> <CR>',tr('Link / unlink')], ['exit','<Esc> q',tr('Back')],
  ]);
  group('linkFind', tr('Context links · Search'), 'linkFind', [
    ['down','<Down> <C-n> <Tab>',tr('Next item')], ['up','<Up> <C-p> <S-Tab>',tr('Previous item')],
    ['toggle','<CR>',tr('Link / unlink')], ['cancel','<Esc>',tr('Exit search')],
  ]);
  group('confirm', tr('Confirm operation'), 'confirm', [['yes','y',tr('Confirm action')], ['no','n <Esc>',tr('Cancel action')]]);
  group('flash',tr('Jump by letter'),'flash',[cancel]);
  group('path',tr('Shared context file location'),'path',[cancel]);
  group('finder',tr('Find sessions across projects'),'finder',[...arrows, ['read','<CR>',tr('Open read-only view')], ['locate','<D-CR>',tr('Locate on canvas')], cancel]);
  group('command',tr('Command line and search'),'command readFind',[accept,cancel]);
  group('command',tr('Command line and search'),'command',[
    ...arrows, ['into','<Tab>',tr('Complete / enter folder')], ['parent','<C-w> <S-Tab>',tr('Parent folder')],
  ]);
  group('popup', tr('Help and lists'), browse, [
    ...choose, ...half, ...pages, ['first','g',tr('First row')], ['last','G',tr('Last row')], ['close','q <Esc>',tr('Close')],
  ]);
  group('popup',tr('Help and lists'),'list',[['command',':',tr('Enter a command')]]);
  group('help',tr('Keyboard help'),'help',[
    ['search','/ <D-f>',tr('Search help')], ['match','n',tr('Next result')], ['previousMatch','N',tr('Previous result')],
  ]);
  group('helpFind',tr('Help · Search'),'helpFind',[
    ['down','<Down> <C-n> <Tab>',tr('Next result')], ['up','<Up> <C-p> <S-Tab>',tr('Previous result')],
    ['locate','<CR>',tr('Locate in full help')], ['select','<D-f>',tr('Select search term')], ['cancel','<Esc>',tr('Exit search')],
  ]);
  group('prompt',tr('Name and text input'),'prompt',[accept, cancel]);
  group('choose',tr('Templates and lists'),'choose',[
    ['down','j <Down> <Tab>',tr('Next item')], ['up','k <Up> <S-Tab>',tr('Previous item')], accept, ['cancel','<Esc> q',tr('Cancel')],
  ]);
  group('file',tr('Insert project path'),'file',[...arrows, ['into','<Tab>',tr('Enter folder')], ['insert','<CR>',tr('Insert path')], cancel]);
  group('editor',tr('Draft and note editor'),'editor cardEditor',[
    ['save','<D-s> <C-s>',tr('Save and return')], ['send','<D-CR>',tr('Preview distribution / toggle to-do')],
    ['nvim','<D-e>',tr('Edit in Neovim')], ['file','<D-p>',tr('Insert path')],
    ['template','<D-t>',tr('Apply template')], ['saveTemplate','<D-S-t>',tr('Save as template')],
    ['close','<Esc>',tr('Collapse in Vim normal mode')],
  ]);
  group('review',tr('Send preview and receipts'),'review',[
    ...choose, ...pages, ['toggle','<Space>',tr('Toggle check')], ['copy','<D-y>',tr('Copy current item')],
    ['submit','<D-CR>',tr('Confirm send')], ['done','<CR>',tr('Close receipt')], cancel,
  ]);
  group('fork',tr('Fork session'),'fork',[
    ...choose, ['first','g <Home>',tr('First entry')], ['last','G <End>',tr('Last entry')], ['choose','<Space> <CR>',tr('Select final turn / check')],
    ['search','/',tr('Search turns')], ['prompt','i',tr('Edit follow-up instructions')], ['recall','r',tr('Insert verification questions')],
    ['preview','v',tr('Review included text')], ['workspace','w',tr('Switch working directory')], ['native','n',tr('Native fork')], ['draft','t',tr('Handoff draft')],
    ['full','1',tr('Full conversation')], ['selected','2',tr('Choose turns')], ['summary','3',tr('Summary')],
    ...targets.map(([id,name,k]) => [id,k,`${tr('Switch target')} ` + name]),
    ['exit','<Esc> q',tr('Clear search / return')],
  ]);
  group('fork',tr('Fork session'),'fork forkInput',[
    ['save','<D-CR> <C-CR>',tr('Save fork')], ['send','<D-S-CR> <C-S-CR>',tr('Save and preview send')],
  ]);
  group('forkInput',tr('Fork input'),'forkInput',[['cancel','<Esc>',tr('Back to turns')], ['accept','<CR>',tr('Locate search result')],
    ['down','<Down>',tr('Next result')], ['up','<Up>',tr('Previous result')]]);
  group('snapshot',tr('Fork preview and snapshot'),'forkRead origin',[
    ...choose, ['first','g <Home>',tr('First row')], ['last','G <End>',tr('Last row')],
    ['pageDown','<PageDown> <Space>',tr('Page down')], pages[1], ['exit','<Esc> q',tr('Back')],
  ]);
  group('snapshot',tr('Fork preview and snapshot'),'forkRead',[['close','v',tr('Close preview')]]);
  group('snapshot',tr('Fork preview and snapshot'),'origin',[['parent','[f',tr('Locate parent card')]]);
  group('loading',tr('Loading fork history'),'loading',[['cancel','<Esc> q',tr('Cancel loading')]]);
  group('plugin',tr('Plugin entry'),menu,plugins.map(p => [p.id, p.keys.open ? '<Leader>' + p.keys.open.at(-1) : 'none',
    `${tr('Open')} ` + p.view.title, { plugin:p.id }]));
  group('station',tr('Plugins and Work Station'),work,[
    ['back','<Esc> q',tr('Go up a level')], ['side','<C-h>',tr('Go to sidebar')], ['command',':',tr('Enter a command')],
  ]);
  group('station',tr('Plugins and Work Station'),'today inbox',[
    ...choose, ['enter','<CR>',tr('Next step / locate')], ['search','/',tr('Search all materials')], ['add','a',tr('Add request')],
  ]);
  group('station',tr('Plugins and Work Station'),'today',[
    ['paste','<D-v>',tr('Paste and preview')], ['arrange','g',tr('Organize today')], ['source','l',tr('View original or session')], ['later','s',tr('Review later')],
  ]);
  group('station',tr('Plugins and Work Station'),'inbox handoff stationInput',[['preview','<D-CR>',tr('Preview assignment')]]);
  group('station',tr('Plugins and Work Station'),'stationInput',[['blur','<Esc>',tr('Leave input')],['locate','<CR>',tr('Locate search result')]]);
  group('station',tr('Plugins and Work Station'),'stationDialog',[['submit','<D-CR>',tr('Submit current form')]]);
  return rows;
}

export let notes;
localize(() => {
  notes = [
    tr('Counts and arguments · 2j moves twice. Mark, register and macro names and jump letters are arguments.'),
    tr('Cancel an unfinished chord with <Esc> or <C-[>. Backspace cancels an empty command line.'),
    tr('The foreground program handles normal terminal input. Vimber intercepts only the terminal and global shortcuts above.'),
    tr('Agent · Enter submits / confirms. Esc passes through. In Grok, Ctrl+C interrupts, Shift+Tab changes mode, and Ctrl+X opens help.'),
    tr('Neovim · i inserts, Esc returns to normal mode, :w saves, :wq saves and quits, and :q! discards and quits. Set other keys in init.lua.'),
    tr('yazi · hjkl to navigate, Enter to open, Space to select, / to search, q to quit. Set other keys in yazi’s keymap.toml.'),
    tr('tmux history · hjkl to move, Ctrl+u / Ctrl+d for half pages, g / G for first / last, / or ? to search, n / N for matches, v to select, y to copy, q or Esc to exit.'),
    tr('The editor supports Vim normal, insert and visual modes. Use :w to save or :wq to return. The system handles clipboard and input method shortcuts.'),
  ];
});
