import { tr, localize } from './i18n.js';
import { supportsImagePaste } from './agent-paste.js';

// Key labels describe the mode which will receive the *next* keystroke.
// Terminal applications keep '?' and all their own single-key bindings.
let EXIT, SCROLL, SIDE_MOVE, MATCH;
localize(() => {
  EXIT = ['Esc', tr('Cancel')];
  SCROLL = [['j k', tr('Scroll')], ['⌃u ⌃d', tr('Half page')], ['gg G', tr('First / last')]];
  SIDE_MOVE = [['j k', tr('Select')], ['⌃d ⌃u', tr('Half page')], ['gg G', tr('First / last')], ['⌘K', tr('Find')], ['t', tr('Sessions only')], ['f', tr('Status filter')]];
  MATCH = ['n N', tr('Next / previous match')];
});
const TOOLS = { agent: ['⌘i', 'Agent'], nvim: ['⌘e', 'nvim'], yazi: ['⌘y', 'yazi'] };
let BACK, READ, ZOOM, SEARCH, HISTORY, AGENT, GROK, GROK_PROMPTS, NVIM, YAZI, CONFIG, COPY, DIRS, GUIDES;
export let KEY_HELP, VISUAL_HELP;
localize(() => {
  BACK = ['⌘;', tr('Canvas')];
  READ = ['Enter', tr('Read only')];
  ZOOM = ['Z', tr('Zoom card')];
  SEARCH = ['/', tr('Search')];
  HISTORY = ['⌘u', tr('History')];
  AGENT = [['Enter', tr('Submit / confirm')], ['⇧Enter', tr('New line')], ['Esc', tr('Pass to agent')]];
  GROK = [['Enter', tr('Submit / confirm')], ['⇧Enter', tr('New line')], ['⌃c', tr('Interrupt')], ['⇧Tab', tr('Mode')], ['⌃x', tr('Shortcuts')]];
  GROK_PROMPTS = {
    login: [['l', tr('Sign in to Grok')], ['q', tr('Exit')]],
    question: [['↑ ↓', tr('Select')], ['Enter', tr('Submit')], ['Tab', tr('Next answer')], ['⇧x', tr('Close question')]],
    permission: [['Tab', tr('Toggle option')], [tr('a number'), tr('Choose on screen')], ['⌃c', tr('Cancel')], ['Esc', tr('Browse history')]],
  };
  NVIM = [['i', tr('Insert')], ['Esc', tr('Normal mode')], [':w', tr('Save')], [':q', tr('Exit')]];
  YAZI = [['hjkl', tr('Browse')], ['Enter', tr('Open')], ['Space', tr('Multi-select')], ['/', tr('Find')], ['q', tr('Exit')]];
  CONFIG = [['i', tr('Edit')], ['Esc', tr('Normal mode')], [':w', tr('Save and apply')], [':wq', tr('Save and quit')], [':q!', tr('Discard and quit')]];
  COPY = [['hjkl', tr('Move')], ['⌃u ⌃d', tr('Half page')], ['g G', tr('First / last')], ['/ ?', tr('Find')], ['n N', tr('Match')], ['v', tr('Select')], ['y', tr('Copy')], ['q Esc', tr('Exit history')]];
  DIRS = ({ creating, items }) => [
    ...(!creating || items.length ? [['⌃n ⌃p', tr('Select')]] : []),
    ...(creating ? [] : [['Tab', tr('Enter')]]),
    ['⌃w', tr('Up')], ['Enter', creating ? tr('Create and add') : tr('Add')], EXIT,
  ];
  KEY_HELP = [
    [tr('o g / :new grok title'), tr('Start a Grok session · Space p g to draft first')],
    ['cc / A / r', tr('Edit draft / append on a new line / rename in place')],
    ['⌘S / ⌘Enter', tr('Save / preview draft. Check targets and press ⌘Enter to submit.')],
    [tr('Editor Esc / :w / :wq'), tr('Esc in Normal to collapse / save to disk / save and return')],
    [tr('Note ⌘Enter'), tr('Turn the current line into a to-do or toggle it')],
    ['⌘E / ⌘P / ⌘T / ⇧⌘T', tr('Edit draft in Neovim / insert path / apply template / save template')],
    ['v · Space · a', tr('Multi-select · Toggle current · Select all cards in workspace')],
    ['V / Ctrl+v', tr('Select group / select a box between start and focus')],
    [tr('Selection HJKL / = / g / D'), tr('Move together / arrange / group / remove from group')],
    [tr('Selection c / y / p / d'), tr('Shared draft / copy replies / append register / archive')],
    [tr('Selection t / S'), tr('Apply a template to selected sessions / preview each draft')],
    ['== / =a / Ctrl+w HJKL', tr('Snap / arrange this workspace / swap two cards')],
    ['zf / zc / zO / zd', tr('Group / fold / expand (zo zooms out if open) / ungroup')],
    ['yy / yv / yd / p', tr('Copy reply or note / preview / draft / append to draft')],
    ['"ayy · "ap · "+yy · "+p', tr('Use a–z for named registers or + for the system clipboard')],
    ['<Space>o / <Space>a', tr('New Markdown note / hand a note or draft to a new session')],
    ['<Space>F / :fork pi,claude', tr('Fork current session / specify one or more targets')],
    ['[f / ]f / :origin', tr('Parent card / child card / original text snapshot')],
    [tr('Fork j k / g G / v'), tr('Choose final turn / first or last / review included text')],
    [tr('Fork x p c d b / w / i'), tr('Switch target / working directory / edit follow-up instructions')],
    [tr('Fork 1 2 3 / Space'), tr('Full history, selected turns or summary / toggle individual turns')],
    [tr('Fork ⌘Enter / ⇧⌘Enter'), tr('Save fork only / save and preview sending')],
    ['<Space>D / <Space>p', tr('Copy session settings / create a draft card without starting a process')],
    [tr(':check 2 / :group name'), tr('Toggle the second to-do / create or rename group')],
    ['<Space>c / :drafts', tr('Recover single and shared drafts in this project, including archived ones')],
    ['<Space>s / <Space>T', tr('Preview distribution / choose template')],
    [tr('Preview ⌘Y / Space'), tr('Copy current item to system clipboard / toggle check')],
    ['cig / yip / dic', tr('Operators c y d + i + c current / g group / p workspace')],
    [':registers', tr('View registers from this run and append to a draft')],
    [tr(':template save name'), tr('Save draft as template · :template remove name to delete')],
    ['qa … q / @a / @@ / .', tr('Record local actions / replay / last macro / repeat edit')],
    [':stop / :delete / :checked', tr('Stop processes / delete local card / clear review flag')],
    [':draftedit / :draftcancel', tr('Resume Neovim draft / discard a closed external edit')],
  ];
  VISUAL_HELP = [
    ['h j k l / w b', tr('Move focus between cards and keep the selection')],
    ['Space / a', tr('Toggle current card / select all')],
    ['V / Ctrl+v', tr('Select group / start box selection here')],
    ['H J K L / =', tr('Move as one / auto-arrange selection')],
    [tr('g or zf / D or zd'), tr('Create group / remove selection from group')],
    ['c / t / S', tr('Shared draft / apply template / preview distribution')],
    ['y / p / d', tr('Copy reply / append to draft / archive and keep running')],
    ['Esc / v', tr('Return to canvas')],
  ];
  GUIDES = {
    ' ': [['d',tr('New shared Markdown')],['l',tr('Manage context links')],['o',tr('Create note')],['p',tr('Start with a draft')],['c',tr('Recover drafts')],['n',tr('Create session')],['F',tr('Fork session')],['a',tr('Hand off to a new session')],['D',tr('Copy settings')],['T',tr('Template')],['s',tr('Preview send')],['x',tr('Collapse')],['e',tr('Sidebar')],['b',tr('List')],['f',tr('Search')],['C',tr('Theme')],['t',tr('Opacity')],['m',tr('Minimap')],[',',tr('Config')],['?',tr('Help')]],
    g: [['g',tr('First')],['l',tr('Manage context links')],['t',tr('Next project')],['T',tr('Previous project')]],
    z: [['f',tr('Group')],['c',tr('Fold group')],['O',tr('Expand group')],['d',tr('Ungroup')],['o',tr('Zoom out')],['i',tr('Zoom in')],['a',tr('Fit canvas')],['z',tr('Center')]],
    c: [['c',tr('Edit draft')],['i',tr('Choose scope')]],
    y: [['y',tr('Copy reply or note')],['v',tr('Copy card preview')],['d',tr('Copy draft')],['i',tr('Choose scope')]],
    d: [['d',tr('Archive and keep running')],['i',tr('Choose scope')]],
    '=': [['=',tr('Snap to empty space')],['a',tr('Arrange all')]],
    'C-w': [['H J K L',tr('Swap with a neighboring card')]],
    ']': [['a',tr('Next pending')],['u',tr('Next unread reply')],['d',tr('Next reply')],['f',tr('Select child card')]],
    '[': [['a',tr('Previous pending')],['u',tr('Previous unread reply')],['d',tr('Previous reply')],['f',tr('Parent')]],
    m: [['a-z',tr('Workspace mark')],['A-Z',tr('Global mark')]],
    "'": [['a-z',tr('Jump to workspace mark')],['A-Z',tr('Jump to global mark')]],
    '"': [['a-z',tr('Choose named register')],['+',tr('System clipboard')]],
    q: [['a-z',tr('Record canvas macro')],['q',tr('Press q again to stop recording')]],
    '@': [['a-z',tr('Run macro')],['@',tr('Replay last macro')]],
  };
});

export function prefixGuide(rt, { cover, markdown, note, macros = {}, hasCards = true, hasWorkspace = true } = {}) {
  const prefix = rt.toks.join('').replace(/^\d+/, '');
  if (!prefix) return null;
  if (rt.pane === 'side' && prefix === 'z') return { title:tr('Sidebar'), rows:[['a',tr('Expand / collapse project')]] };
  if (rt.mode === 'visual' && prefix === 'z') return {title:tr('Selection'), rows:[['f',tr('Create group')],['d',tr('Remove from group')]]};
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
  if (key==='g' && rt.pane==='side') rows = [['g',tr('First row')], ...rows.slice(1)];
  if (key==='z' && cover) {
    rows=rows.map(row=>row[0]==='o'?['o',tr('Expand current group')]:row);
  }
  if (reg && !key) rows = [['yy',tr('Copy reply')],['yv',tr('Copy preview')],['yd',tr('Copy draft')],['p',tr('Paste into draft')]];
  if (/^[cdy]i$/.test(key)) rows = [['c',tr('This card')],['g',tr('Current group')],['p',tr('Current workspace')]];
  if (key==='@') rows = [...rows, ...Object.entries(macros).map(([k,ops])=>[k,ops.length+` ${tr('steps')}`])];
  return rows && {title:prefix.replace(' ','Space').replace('C-w','Ctrl+w'),rows};
}

function codexGuide(count, index) {
  if (!index) return [['⇧←', tr('Answer questions')], ...AGENT];
  const keys = [['Enter', tr('Submit answer')], ['⇧→', index === 1 ? tr('Main prompt') : tr('Previous question')]];
  if (index < count) keys.push(['⇧←', tr('Next question')]);
  return [...keys, ['⌃]', tr('Skip')]];
}

export function guide(rt, { agent, inputMode, pendingQuestions, questionIndex, pasteMapped, handoff, row, hasCards, hasWorkspace, log, canLog, hasPane, archived, finding, query, copying, cover, macros, note, markdown, external, dialog, plan }) {
  const interact = !pendingQuestions ? tr('Interact') : inputMode === 'question' ? tr('Resume answering') : tr('Interact, then ⇧← to answer');
  const edit = ['i', handoff ? tr('Preview send') : plan ? tr('Start') : interact];
  const prefix = rt.toks.find(k => !/^\d$/.test(k));
  const side = rt.pane === 'side', tool = rt.view?.tool;
  const tips = (name, keys, color = 'blue') => ({ name, color, keys: [...keys, [['session','dialog'].includes(rt.mode) || rt.cmd || rt.links?.searching ? '⌘/' : '?', tr('Help')]] });
  if (rt.help) return { name: 'HELP', color: 'blue', keys: rt.help.searching
    ? [['↑ ↓  ⌃n ⌃p', tr('Select')], ['Enter', tr('Show in context')], ['Esc', tr('Exit search')], ['⌘/', tr('Close help')]]
    : [['/ ⌘F', tr('Search help')], ...(rt.help.query ? [MATCH, ['Esc', tr('Clear search')]] : []), ...SCROLL,
       [rt.help.query ? 'q' : 'q Esc', tr('Close help')]] };
  if (rt.savingLinks || rt.creatingNote) return { name: 'BUSY', color: 'yellow', keys: [['…', rt.creatingNote ? tr('Creating shared context') : tr('Saving links')]] };
  if (rt.mode === 'links') {
    const action = rt.links.detachOnly ? tr('Disconnect') : tr('Link / unlink');
    return tips('LINK', rt.links.searching
      ? [['↑ ↓  ⌃n ⌃p', tr('Select')], ['Enter', action], ['Esc', tr('Exit search')]]
      : [['/', tr('Search')], ['j k', tr('Select')], ['Space Enter', action], ['Esc', tr('Done')]], 'magenta');
  }
  if (rt.pop === 'mdpath') return tips('PATH', [['⌘C', tr('Copy path')], ['Esc', tr('Back')]]);
  if (rt.mode === 'busy') return { name:'BUSY', color:'yellow', keys:[['…',tr('Processing')]] };
  if (rt.mode === 'dialog') {
    if (dialog === 'fork-loading') return tips('FORK', [['…',tr('Read history')],EXIT], 'magenta');
    if (dialog === 'fork') return tips('FORK', [['j k',tr('Last turn')],['/',tr('Search')],['x p c d b',tr('Target')],['1 2 3',tr('Scope')],['v',tr('Preview')],['⌘Enter',tr('Save')],EXIT], 'magenta');
    if (dialog === 'origin') return tips('HISTORY', [...SCROLL, ['Esc',tr('Back')]], 'magenta');
    if (dialog === 'review-done') return tips('RESULT', [['j k',tr('View receipt')],['⌘y',tr('Copy')],['Enter Esc',tr('Return to canvas')]], 'green');
    if (dialog === 'review-busy') return tips('REVIEW', [['…',tr('Submitting in order')],['j k',tr('View')]], 'yellow');
    if (dialog === 'review-locked') return tips('REVIEW', [['j k',tr('View')],['⌘y',tr('Copy')],['Esc',tr('Back')]], 'yellow');
    if (dialog === 'review') return tips('REVIEW', [['j k',tr('View')],['Space',tr('Check')],['⌘y',tr('Copy')],['⌘Enter',tr('Confirm send')],['Esc',tr('Cancel')]], 'yellow');
    if (dialog === 'composer') return tips('EDIT', [['Esc',tr('Normal mode / back')],['⌘s',tr('Save')],['⌘p',tr('Path')],['⌘e','Neovim'],['⌘t',tr('Template')],['⌘Enter',note ? tr('Toggle to-do'):tr('Preview send')]], 'green');
    return tips('EDIT', [['Enter',tr('Confirm')],EXIT], 'green');
  }
  if (rt.mode === 'confirm') return tips('CONFIRM', [['y', tr('Confirm')], ['n Esc', tr('Cancel')]], 'red');
  if (rt.mode === 'picker') return tips('NEW', [[tr('Letter'), tr('Choose agent')], ['↑ ↓', tr('Move')], ['Enter', tr('Open selection')], ['Ctrl+R', tr('Rescan')], ['q Esc', tr('Cancel')]], 'magenta');
  if (rt.mode === 'flash') return tips('FLASH', [[tr('Card letter'), tr('Jump')], EXIT], 'yellow');
  if (rt.mode === 'session') {
    if (copying) return tips('HISTORY', [...COPY, BACK], 'magenta');
    if (rt.ctrlBackslash) return tips('AGENT', [['⌃n', tr('Back to canvas')], BACK], 'green');
    if (tool === 'markdown') return tips('NVIM', [['i',tr('Insert')], ['Esc',tr('Normal mode')], [':w',tr('Save context')], [':wq',tr('Save and quit')], ['⌘;',rt.view.inCard ? tr('Archive card') : tr('Canvas for now')]], 'green');
    if (tool === 'draft') return tips('DRAFT', [[':wq',tr('Update draft')],[':q!',tr('Discard unsaved edits')], HISTORY, ['⌘;',tr('Away')]], 'green');
    if (tool === 'config') return tips('CONFIG', [...CONFIG, HISTORY, BACK], 'green');
    const cli = agent === 'grok' ? (GROK_PROMPTS[inputMode] || GROK)
      : agent === 'codex' && pendingQuestions ? codexGuide(pendingQuestions, questionIndex) : AGENT;
    const local = tool === 'agent' ? cli : tool === 'nvim' ? NVIM : YAZI;
    const paste = tool === 'agent' && !pasteMapped && supportsImagePaste(agent, inputMode) ? [['⌘V', tr('Paste image')]] : [];
    const switches = Object.keys(TOOLS).filter(id => id !== tool).map(id => TOOLS[id]);
    return tips(tool.toUpperCase(), [...local, ...paste, HISTORY, ...switches, rt.view.inCard ? ['⌘;', tr('Archive card')] : BACK], 'green');
  }
  if (rt.mode === 'read') {
    if (finding) return tips('SEARCH', [['Enter', tr('Locate')], ['Esc', tr('Cancel search')]], 'yellow');
    if (prefix === 'g') return tips('READ', [['g', tr('First line')], EXIT], 'magenta');
    const keys = [['h l', tr('Switch session')], ...SCROLL, SEARCH, ['n N', tr('Match')]];
    if (canLog) keys.push(['F', tr('Fork')]);
    if (canLog) keys.push(['Tab', log ? (hasPane ? tr('Terminal') : tr('Snapshot')) : tr('Chat')]);
    keys.push(markdown ? ['i e', tr('Edit in nvim')] : note ? ['i', archived ? tr('Restore and edit') : tr('Edit note')] : archived ? ['i', tr('Restore and interact')] : edit, [query || rt.toks.length ? 'q' : 'q Esc', tr('Canvas')]);
    if (rt.toks.length) keys.push(EXIT);
    else if (query) keys.push(['Esc', tr('Clear')]);
    return tips('READ', keys, 'magenta');
  }
  if (rt.mode === 'cmd') {
    if (rt.cmd === '/') return tips('FIND', [['Enter', tr('Jump to matching card')], EXIT], 'yellow');
    return tips('COMMAND', rt.dirs ? DIRS(rt.dirs) : [['Enter', tr('Run')], EXIT, [':help', tr('Command list')]], 'yellow');
  }
  if (rt.pop === 'set' || rt.pop === 'ls') return tips(rt.pop === 'set' ? 'SET' : 'LIST',
    [...SCROLL, ...(rt.pop === 'ls' ? [[tr(':b number'), tr('Jump to')]] : [[':set', tr('Change')]]), ['q Esc', tr('Close')]]);
  const suggestion = prefixGuide(rt, { cover, markdown, note, macros, hasCards, hasWorkspace });
  const brief = prefix === ' ' ? [[tr('Letter / ,'),tr('Choose action')]] : suggestion?.rows.slice(0, 5);
  if (rt.mode === 'visual') {
    const name = rt.visual?.style === 'block' ? 'V-BLOCK' : 'VISUAL';
    return tips(name, brief ? [...brief, EXIT] : [['hjkl',tr('Move')],['Space',tr('Check')],['a',tr('Select all')],['HJKL',tr('Move cards')],['=',tr('Arrange')],['g',tr('Group')],['c',tr('Instructions')],['S',tr('Distribute')],['d',tr('Collapse')],['Esc',tr('Exit')]], 'magenta');
  }
  if (brief) return tips('NORMAL', [...brief, EXIT]);
  if (side && row === 'empty') return tips('SIDEBAR', [...SIDE_MOVE, ['q ⌃l', tr('Canvas')]]);
  if (side && row === 'plugin') return tips('SIDEBAR', [
    ...SIDE_MOVE, ['Enter l', tr('Open plugin')], ['Space P', tr('Plugin manager')], ['q ⌃l', tr('Canvas')],
  ]);
  if (!hasWorkspace && !side) return tips('NORMAL', [[':showall', tr('Show project')], [tr(':add ~/path'), tr('Add project')], ['Space ,', tr('Config')]]);
  if (side) {
    const local = row === 'ws' ? [['h l', tr('Fold / unfold')], ['za', tr('Toggle fold')], ['Enter', tr('Open')]]
      : row === 'old' ? [READ, ['l', tr('Restore to canvas')], ['h', tr('Projects')]] : [READ, note ? ['i',tr('Edit')] : edit, ['h', tr('Projects')], ['l', tr('To canvas')]];
    const actions = !markdown && ['open','old'].includes(row)
      ? [['m',tr('Actions')], ['r',tr('Rename')], ['c',note ? tr('Copy note') : tr('Copy conversation')], ['d',tr('Delete')]] : [];
    return tips('SIDEBAR', [...SIDE_MOVE, ...actions, ...local, ['x', tr('Toggle project')], ['X', tr('Isolate project')], ['o', tr('New')], ['q ⌃l', tr('Canvas')]]);
  }
  if (!hasCards) return tips('NORMAL', [['o', tr('Create session')], ['Space p',tr('Start with a draft')],['Space d',tr('Shared context')], ['Space o',tr('Note')], ['⌃h', tr('Project sidebar')], ['{ }', tr('Switch project')], [':add', tr('Add project')], ['Space', tr('Menu')]]);
  if (markdown && !cover) return tips('NORMAL', [['hjkl',tr('Move')], READ, ZOOM, ['e',tr('Edit with nvim')], ['Space l',tr('Links')], [':mdpath',tr('Location')], ['dd',tr('Collapse')], ['Space',tr('Menu')]]);
  const local = cover ? [['Enter', tr('Expand')], ['V',tr('Select group')]] : note
    ? [READ, ZOOM, ['cc',tr('Edit note')], ['Space a',tr('Handoff')]] : [READ, ZOOM, edit, ['cc', tr('Draft')]];
  const extra = rt.search ? [MATCH, ['Esc',tr('Clear')]] : [['s',tr('Jump')], [']a',tr('Pending')]];
  return tips('NORMAL', [['hjkl',tr('Move')], ...local, ['r',tr('Rename card')], ['v',tr('Multi-select')], ['o',tr('New')], SEARCH,
    ...extra, ['⌃h',tr('Project sidebar')], ['Space',tr('Menu')], ...(external ? [['⌘;',tr('Resume draft')]] : [])]);
}

export let READ_HELP, TOOL_HELP;
localize(() => {
  READ_HELP = [
    ['Enter', tr('Read from the canvas or sidebar without starting a process')],
    ['h l', tr('Cycle in reading order within a project · Archived cards cycle separately')],
    ['j k   ⌃u ⌃d', tr('Scroll by line / half page with an optional count')],
    ['gg   G', tr('Go to top / clear search, refresh at the bottom and follow terminal output')],
    ['/   Enter   n N', tr('Find literal text · Confirm · Next / previous match')],
    ['Esc', tr('Cancel search or clear highlights, then press again for the canvas')],
    ['F', tr('Fork at a search hit or the turn you’re reading. Verify the final turn and save.')],
    ['Tab', tr('Switch between local conversation and terminal or snapshot when available')],
    ['i', tr('Interact, reattaching suspended sessions and restoring archived cards first')],
    ['q   ⌘;', tr('Return to the canvas on this card. Archived cards stay archived.')],
  ];
  TOOL_HELP = [
    ['⌘;', tr('Return to the canvas. Press again to resume the last interactive view.')],
    ['⌘i   ⌘e   ⌘y', tr('Agent / nvim / yazi on this card')],
    ['⌃\\ ⌃n', tr('Return from agent to canvas · Esc passes through')],
    ['⇧Enter', tr('New line in the agent input')],
    ['⌘V', tr('Paste an image or text in a built-in agent. Press Enter to send.')],
    ['⌘u', tr('Browse terminal history · / to search · v to select · y to copy · q to exit')],
    ['⌘⇧u', tr('Open saved conversation')],
    ['⌘p', tr('Open or close HTML preview')],
    ['⌘r', tr('Confirm to restart this agent and resume the saved conversation')],
    ['⌘⇧,', tr('Change theme · Cancel or apply to return to the terminal')],
    ['⌘/', tr('Toggle help in any mode. The terminal keeps its own ? key.')],
  ];
});
