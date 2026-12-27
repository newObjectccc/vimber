import { invoke } from '@tauri-apps/api/core';
import { order, titleFrom } from './model.js';
import { forkPositions } from './fork-model.js';
import { isConsensus, connected, setLinked } from './consensus.js';
import { workspaceHint } from './visibility.js';
import { plain } from './ansi.js';
import { shortcut } from './bindings/runtime.js';
import {
  EditHistory,
  allCards,
  appendText,
  arrange,
  draftList,
  expandSelection,
  fixFocus,
  groupOf,
  interpolate,
  isCover,
  isNote,
  makeCard,
  members,
  removeCardRecord,
  rectangle,
  setGroup,
  shelve,
  swap,
  toggleTask,
  translate,
  unshelve,
  visible,
  workspace,
} from './canvas.js';
import { textRegisters as registers } from './composer.js';
import { createEditors } from './edit-dialogs.js';
import { reviewSender } from './send.js';
import './keyboard.css';

export function createKeyboard(api) {
  const { state, rt, cur, openWorkspace, follow, fitAll, move, render, confirm, stopCard, pick, statuses, snaps } = api;
  const edits = new EditHistory();
  let last = null,
    previousMacro = '',
    dialogs;
  const report = (msg) => {
    rt.msg = String(msg);
    render();
  };
  function backToCanvas() {
    rt.mode = 'normal';
    rt.pane = 'canvas';
    rt.visual = null;
    rt.pop = '';
    rt.toks = [];
    rt.last = null;
  }
  function remember(op) {
    if (op.type !== 'move' && op.type !== 'cycle') last = op;
    if (rt.recording) {
      if (rt.recording.ops.length >= 100) {
        rt.msg = '宏最多录制 100 步';
        return;
      }
      rt.recording.ops.push(op);
    }
  }
  const common = { ...api, report, edits, backToCanvas, remember };
  const send = (cards, options) =>
    reviewSender({ ...common, dialogs })(cards, options).catch((err) => dialogs.close(String(err)));
  dialogs = createEditors({ ...common, send });
  const { prompt, template, choose } = dialogs;
  function edit(cards, ...args) {
    if (cards.length === 1 && isConsensus(cards[0])) {
      if (!state.cards.includes(cards[0])) return report('请先用 l 放回共识卡');
      backToCanvas();
      return api.openSession(cards[0].id);
    }
    return dialogs.edit(cards, ...args);
  }
  const all = () => workspace(state);
  const here = () => visible(state);
  const byId = (id) => allCards(state).find((c) => c.id === id);
  const current = () => (rt.pane === 'side' ? byId(rt.sideKey) : cur());
  const focusIds = () => (rt.visual ? [...rt.visual.ids] : cur() ? [cur().id] : []);
  const selected = () => expandSelection(state, focusIds());
  const locked = (c) => !!state.external?.ids.includes(c.id);
  const area = (code) => (code === 'p' ? order(all()) : code === 'g' ? members(state, cur()) : [cur()]);
  function resetFocus() {
    fixFocus(state);
    rt.last = null;
    follow();
  }
  // The CLI reads the last committed layout on each prompt. Wait for the
  // same save when toggling, shelving or undoing a link. On error, restore
  // both the visible graph and the history cursor without rewinding agents.
  async function saveLinks(rollback) {
    rt.savingLinks = true;
    render();
    const ok = await api.persist(true);
    if (!ok) {
      rollback();
      resetFocus();
      rt.msg = '连线保存失败 · 已恢复原状，请检查磁盘后重试';
    }
    rt.savingLinks = false;
    render();
    return ok;
  }
  function changeLinks(title, fn) {
    const before = edits.begin(state);
    const undo = edits.undo.slice(), redo = edits.redo.slice();
    fn();
    if (!edits.commit(state, title, before, { linked: true })) return false;
    return saveLinks(() => {
      edits.apply(state, false, openWorkspace);
      edits.undo = undo;
      edits.redo = redo;
    });
  }
  async function history(redo) {
    if (state.external) return report('先用 :draftedit 接回 Neovim 草稿再撤销');
    if (rt.starting.size) return report('请等会话启动后再撤销');
    backToCanvas();
    const entry = (redo ? edits.redo : edits.undo).at(-1);
    const title = edits.apply(state, redo, openWorkspace);
    resetFocus();
    if (entry?.linked && !(await saveLinks(() => edits.apply(state, !redo, openWorkspace)))) return;
    report(title ? (redo ? '重做 · ' : '撤销 · ') + title : redo ? '没有可重做的编辑' : '没有可撤销的编辑');
  }

  function addCard(agent, title, dy, options) {
    let c;
    edits.edit(state, '新建卡片', () => {
      c = makeCard(state, rt.cam, agent, title, dy, options);
    });
    resetFocus();
    return c;
  }
  function addForks(source, children) {
    const cards = [];
    backToCanvas();
    openWorkspace(source.ws);
    edits.edit(state, '分叉会话', () => {
      const slots = forkPositions(source, all(), children.length);
      const titles = new Set(all().map((c) => c.title));
      for (const child of children) {
        const pos = slots[cards.length];
        const base = child.agent + ' · ' + source.title;
        let title = base;
        for (let n = 2; titles.has(title); n++) title = base + ' · ' + n;
        titles.add(title);
        cards.push(makeCard(state, rt.cam, child.agent, title, undefined, { ...child, ...pos, planned: true }));
      }
      state.cur = cards[0].id;
    });
    resetFocus();
    return cards;
  }
  function drafts() {
    const rows = draftList(state);
    if (!rows.length) return report(`本项目还没有草稿 · ${shortcut('canvas.draft')} 编辑本卡 · ${shortcut('menu.plan')} 新建任务`);
    choose(
      '本项目的草稿 · ' + rows.length,
      rows,
      ({ cards, archived }) => {
        const resume = () => {
          backToCanvas();
          edits.edit(state, '找回草稿卡片', () => {
            for (const c of cards) {
              if (state.archive.includes(c)) unshelve(state, c);
              const g = groupOf(state, c);
              if (g) g.folded = false;
            }
            state.cur = cards[0].id;
          });
          resetFocus();
          edit(cards);
        };
        if (archived) confirm(`放回 ${archived} 张收起卡片并继续写草稿？不会启动进程`, resume);
        else resume();
      },
      () => dialogs.close(),
      '打开草稿继续写，不会发送'
    );
  }

  function note(text = '') {
    if (!state.ws) return report(workspaceHint(state));
    backToCanvas();
    const c = addCard('note', titleFrom(text) || '新便签', undefined, { kind: 'note', body: text, named: !!text });
    edit([c]);
  }
  function clone(c) {
    if (isConsensus(c)) return report(`共识可连接多个会话 · ${shortcut('menu.links')} 管理连线`);
    if (!c) return report('请先选卡');
    if (rt.pane === 'side') {
      openWorkspace(c.ws);
      backToCanvas();
    }
    const copy = addCard(
      c.agent,
      c.title + ' · 副本',
      undefined,
      isNote(c) ? { kind: 'note', body: c.body } : { planned: true, ...(c.cwd && { cwd: c.cwd }) }
    );
    if (isNote(copy)) report('已复制便签');
    else {
      report('已复制 Agent 和目录，未复制对话或启动进程');
      edit([copy]);
    }
  }
  function handoff(c) {
    if (isConsensus(c)) return report(`先按 ${shortcut('canvas.new')} 新建会话，再用 ${shortcut('menu.links')} 连线共识`);
    if (!c) return report('请先选卡');
    const text = isNote(c) ? c.body : c.draft;
    if (!text?.trim()) return report('没有可交接的内容 · cc 编辑草稿');
    pick(undefined, { text, source: c.title, fromNote: isNote(c) });
  }
  function rename(c) {
    if (isConsensus(c)) return report('共识取首行作为标题 · e 在 nvim 中编辑');
    if (!c) return report('请先选卡');
    prompt(
      '修改标题',
      c.title,
      (title) => {
        edits.edit(state, '改名', () => {
          c.title = title;
          c.named = true;
        });
      },
      { inline: true }
    );
  }

  function archive(cards, { sidebar = false } = {}) {
    if (!cards.length) return report('没有选中的卡片');
    if (cards.some(c => !api.canArchive(c))) return report(rt.msg);
    if (cards.some((c) => state.external?.ids.includes(c.id))) return report('请先退出 Neovim 草稿');
    if (!sidebar) backToCanvas();
    const edges = [];
    const chosen = new Set(cards);
    for (const c of cards) {
      for (const other of connected(api.graph, c)) {
        if (!isConsensus(c) || !chosen.has(other)) edges.push([c, other]);
      }
    }
    if (edges.length || cards.some(isConsensus)) {
      const cut = edges.length ? '并断开 ' + edges.length + ' 条共识连线' : '';
      return confirm('收起 ' + cards.length + ' 张卡片' + cut + '？保留文件、历史及后台进程', () => {
        changeLinks('收起卡片' + cut, () => {
          for (const [c, other] of edges) setLinked(api.graph, c, other, false);
          shelve(state, cards);
          resetFocus();
        }).then(ok => { if (ok) report('已收起 · u 恢复卡片和连线 · 侧栏 l 仅放回卡片'); });
      }, { action: '收起' });
    }
    edits.edit(state, '收起卡片', () => shelve(state, cards));
    resetFocus();
    report(sidebar ? '已收起 · 后台继续运行 · l 放回画布'
      : `已收起 ${cards.length} 张卡片 · 后台继续运行 · u 放回 · 侧栏 l 找回`);
  }
  function reopen(id) {
    const c = state.archive.find((c) => c.id === id);
    if (!c) return;
    openWorkspace(c.ws);
    edits.edit(state, '放回卡片', () => unshelve(state, c));
    backToCanvas();
    resetFocus();
    report(`「${c.title}」已放回画布`);
  }
  function remove(c) {
    if (!c) return report('请先选卡');
    if (!api.canArchive(c)) return report(rt.msg);
    if (isConsensus(c)) return report('共识用 dd 收起，保留原文件 · :mdpath 查看位置');
    if (connected(api.graph, c).length) return report(`请先用 ${shortcut('menu.links')} 断开共识，或用 ${shortcut('canvas.archive')} 收起卡片`);
    if (locked(c)) return report('请先退出 Neovim 草稿');
    if (rt.starting.has(c.id)) return report('正在启动，请稍后重试');
    const name = api.titleOf(c) || '未命名';
    const agent = c.agent?.replace(/^./, letter => letter.toUpperCase());
    const question = isNote(c) ? `删除本地便签「${name}」及正文？不可撤销`
      : `删除${c.archivedAt ? '已收起的' : ''} ${agent} 卡片「${name}」及草稿${c.fork ? '和分叉快照' : ''}？相关进程将停止，原 CLI 历史保留。不可撤销。`;
    confirm(question, async () => {
      try {
        if (!isNote(c)) await stopCard(c);
        const sideKey = rt.pane === 'side' && api.sidebarNeighbor(c);
        removeCardRecord(state, c);
        statuses.delete(c.id);
        snaps.delete(c.id);
        edits.clear();
        backToCanvas();
        if (sideKey) { rt.pane = 'side'; rt.sideKey = sideKey; }
        resetFocus();
        if (c.fork) {
          if (!(await api.persist())) return report('布局写盘失败，保留分叉快照 · :w 重试');
          await invoke('forget_fork', { id: c.id });
        }
        report(isNote(c) ? '本地便签已删除' : c.fork ? '分叉卡已删除，CLI 历史与工作树保留' : '本地卡片已删除，原 CLI 的历史记录未改动');
      } catch (err) {
        report(err);
      }
    }, { action: '删除' });
  }
  function stop(c) {
    if (!c || c.kind) return report('请选择 Agent 会话');
    const rule = api.sessionRule(c);
    if (rule.blocked) return report(rule.blocked);
    if (rt.starting.has(c.id)) return report('正在启动，请稍后重试');
    confirm(`停止「${api.titleOf(c)}」的 Agent、nvim 和 yazi？未保存的缓冲区会丢失，保留卡片和草稿`, async () => {
      try {
        await stopCard(c);
        report('已停止进程 · 卡片、草稿和对话记录保留');
      } catch (err) {
        report(err);
      }
    }, { action: '停止' });
  }
  function createGroup(cards, name, rename = false) {
    if (!cards.length) return report('请先选卡');
    const g = rename && groupOf(state, cards[0]);
    const selection = rt.visual;
    backToCanvas();
    const apply = (label) => {
      edits.edit(state, g ? '分组改名' : '创建分组', () => {
        if (g) g.name = label;
        else setGroup(state, cards, label);
      });
      resetFocus();
      report('分组「' + label + '」· V 选中 · zc 折叠');
    };
    if (name) apply(name);
    else
      prompt(g ? '分组改名' : `为 ${cards.length} 张卡片分组`, g?.name || '', apply, {
        onCancel() {
          dialogs.close();
          if (selection) {
            rt.visual = selection;
            rt.mode = 'visual';
            render();
          }
        },
      });
  }
  function ungroup(cards) {
    backToCanvas();
    edits.edit(state, '移出分组', () => setGroup(state, cards, null));
    resetFocus();
  }
  function fold(close) {
    const g = groupOf(state, cur());
    if (!g) return report(`未分组 · ${shortcut('canvas.visual')} 多选后按 ${shortcut('visual.makeGroup')} 创建分组`);
    edits.edit(state, close ? '折叠分组' : '展开分组', () => {
      g.folded = close;
      if (close) state.cur = members(state, cur())[0].id;
    });
    resetFocus();
  }

  function visual(style) {
    if (!cur()) return report('画布上还没有卡片');
    const c = cur();
    rt.mode = 'visual';
    rt.pane = 'canvas';
    rt.pop = '';
    rt.toks = [];
    const ids = style === 'group' ? members(state, c).map((x) => x.id) : [c.id];
    rt.visual = { style: style === 'group' ? 'pick' : style, ids: new Set(ids), anchor: c.id };
    if (style === 'group' && !c.group) rt.msg = `这张卡还未分组 · ${shortcut('visual.toggle')} 勾选 · ${shortcut('visual.makeGroup')} 创建分组`;
  }
  function visualKey(k) {
    const v = rt.visual;
    if (k === 'u' || k === 'C-r') return history(k === 'C-r');
    if ((k === 'Escape' || k === 'C-[') && rt.toks.length) {
      rt.toks = [];
      return;
    }
    if (k === 'Escape' || k === 'C-[' || k === 'v') {
      backToCanvas();
      return;
    }
    const prefix = rt.toks.join('');
    if (/^\d$/.test(k) && !prefix.includes('z')) {
      rt.toks.push(k);
      return;
    }
    if (k === 'z') {
      rt.toks = ['z'];
      return;
    }
    const n = Math.min(99, parseInt(prefix) || 1);
    const cards = selected();
    rt.toks = [];
    rt.msg = '';
    if (k === 'C-v') return visual('block');
    if (k === 'V') return visual('group');
    if (k === ' ' || k === 'a') {
      v.style = 'pick';
      if (k === 'a') v.ids = new Set(here().map((c) => c.id));
      else {
        const c = cur(),
          toggle = isCover(state, c) ? members(state, c) : [c];
        const remove = v.ids.has(c.id);
        for (const x of toggle) remove ? v.ids.delete(x.id) : v.ids.add(x.id);
      }
      return;
    }
    if (['h', 'j', 'k', 'l', 'w', 'b'].includes(k)) {
      navigation(k, n, false);
      if (v.style === 'block') v.ids = new Set(rectangle(here(), byId(v.anchor), cur()));
      return;
    }
    if (!cards.length) return report(`请按 ${shortcut('visual.toggle')} 勾选卡片`);
    if ((prefix === 'z' && k === 'd') || k === 'D') return ungroup(cards);
    if (prefix === 'z' && k !== 'f') return report('zf 分组 · zd 移出分组');
    if (k === 'g' || (k === 'f' && prefix === 'z')) return createGroup(cards);
    if (k === 'd') return archive(cards);
    if (k === 'c') return edit(cards);
    if (k === 'S') return send(cards);
    if (k === 't') {
      backToCanvas();
      return template(cards, '');
    }
    if (k === 'p') {
      backToCanvas();
      return paste(cards);
    }
    if (k === 'y') {
      backToCanvas();
      return yank(cards, 'y');
    }
    if (k === '=') {
      edits.edit(state, '选区排列', () => arrange(all(), cards));
      rt.last = null;
      follow();
      return;
    }
    if (['H', 'J', 'K', 'L'].includes(k)) return shift(cards, k.toLowerCase(), n, false);
    rt.msg = [['toggle','勾选'],['all','全选'],['arrange','排列'],['makeGroup','分组'],
      ['draft','指令'],['send','分发'],['archive','收起'],['exit','退出']]
      .map(([id,label]) => shortcut('visual.' + id) + ' ' + label).join(' · ');
  }

  function navigation(k, n, record = true) {
    let reached = true;
    if (k === 'w' || k === 'b') {
      const list = order(here()),
        at = list.findIndex((c) => c.id === state.cur);
      if (!list.length) return;
      state.cur = list[(at + ((k === 'w' ? n : -n) % list.length) + list.length) % list.length].id;
      rt.last = null;
      follow();
    } else reached = move(k, n);
    if (record && reached) remember({ type: 'move', k, n });
    return reached;
  }
  function shift(cards, dir, n, record = true) {
    let steps = 0;
    edits.edit(state, '移动卡片', () => {
      steps = translate(all(), cards, dir, n);
    });
    if (steps < n) rt.msg = `前方有卡片 · ${['Left','Down','Up','Right'].map(s => shortcut('canvas.swap' + s)).join('/')} 交换 · ${shortcut('canvas.arrange')} 排列`;
    if (record && steps) remember({ type: 'shift', dir, n: steps });
    rt.last = null;
    follow();
  }
  function operate(op) {
    const c = cur();
    if (!c) return false;
    switch (op.type) {
      case 'move':
        return navigation(op.k, op.n, false);
      case 'shift':
        return translate(all(), selected(), op.dir, op.n) === op.n;
      case 'snap':
        arrange(all(), selected());
        return true;
      case 'arrange':
        arrange(all(), all());
        return true;
      case 'swap':
        return (
          !isCover(state, c) &&
          swap(
            here().filter((x) => !isCover(state, x)),
            c,
            op.dir
          )
        );
      case 'paste': {
        if (locked(c) || isConsensus(c)) return false;
        const text = registers.get(op.reg);
        if (!text) return false;
        const key = isNote(c) ? 'body' : 'draft';
        c[key] = appendText(c[key], text);
        return true;
      }
      case 'template': {
        const t = dialogs.templates().find((x) => x.name === op.name);
        if (!t || c.kind || locked(c)) return false;
        c.draft = appendText(c.draft, interpolate(t.text, c));
        return true;
      }
      default:
        return false;
    }
  }

  function runOps(ops, n, title, record = false) {
    if (!ops.length || !cur()) return report('没有可回放的编辑');
    if (ops.length * n > 1000) return report('一次最多执行 1000 步');
    let ok = true;
    edits.edit(state, title, () => {
      for (let i = 0; i < n && ok; i++)
        for (const op of ops) {
          if (!operate(op)) {
            ok = false;
            break;
          }
        }
    });
    if (!ok) rt.msg = '目标不可用或被挡住，已停止，可用 u 撤销生效的编辑';
    else if (record) remember(ops[0]);
    else rt.msg = title + ' · 未向终端发送按键';
    rt.last = null;
    if (ops[0].type === 'arrange') fitAll();
    else follow();
  }
  function macro(k, n) {
    if (rt.recording) return report('录制时不嵌套宏');
    const name = k === '@' ? previousMacro : k;
    if (!/^[a-z]$/.test(name) || !state.macros[name]?.length) return report(`没有该宏 · ${shortcut('canvas.record')}a 开始，${shortcut('canvas.record')} 结束`);
    previousMacro = name;
    runOps(state.macros[name], n, '回放 @' + name);
  }
  function stopRecording() {
    const { name, ops } = rt.recording;
    rt.recording = null;
    if (!ops.length) return report('没有可录制的本地操作，原宏保留');
    state.macros[name] = ops;
    report(`已保存 @${name} · ${ops.length} 步 · 可用 @@ 重放`);
  }

  let copySequence = 0,
    copyReady = null;
  function yank(cards, kind, reg = '"') {
    const seq = ++copySequence;
    async function copy(c) {
      if (isConsensus(c)) {
        const doc = await invoke('read_consensus', { note: { id: c.id, ws: c.ws } });
        if (doc.partial) throw Error('共识过长，请在 nvim 中复制');
        return doc.text;
      }
      if (isNote(c)) return c.body;
      if (kind === 'd') return c.draft;
      if (kind === 'v') return (c.preview || []).map(plain).join('\n');
      if (!c.sid) throw Error('尚未识别原会话，yv 可复制屏幕预览');
      return invoke('latest_reply', { agent: c.agent, sid: c.sid });
    }
    copyReady = Promise.all(cards.map(copy))
      .then(async (answers) => {
        if (seq !== copySequence) return false;
        if (answers.some((t) => !t?.trim())) throw Error('选中的卡片没有对应内容，寄存器未改动');
        const text =
          answers.length === 1 ? answers[0] : answers.map((t, i) => `## ${cards[i].title}\n\n${t}`).join('\n\n');
        if (reg === '+') await invoke('clipboard_write', { text });
        if (seq !== copySequence) return false;
        registers.set(reg, text);
        registers.set('"', text);
        report(`已复制 ${text.length} 字符至 ${reg === '+' ? '系统剪贴板' : '寄存器 ' + reg} · p 追加到草稿`);
        return true;
      })
      .catch((e) => {
        report(e.message || e);
        return false;
      })
      .finally(() => {
        if (seq === copySequence) copyReady = null;
      });
  }

  async function paste(cards, reg = '"') {
    if (cards.some(isConsensus)) return report('请用 e 在 nvim 中编辑共识');
    if (cards.some(locked)) return report('请先用 :draftedit 接回并退出 Neovim 草稿');
    const ws = state.ws,
      seq = copySequence;
    try {
      const pending = copyReady;
      if (pending && !(await pending)) return;
      const text = reg === '+' ? await invoke('clipboard_read') : registers.get(reg);
      if (!text) return report('寄存器为空 · yy 复制回答，"+p 粘贴剪贴板');
      if (
        seq !== copySequence ||
        state.ws !== ws ||
        cards.some((c) => !state.cards.includes(c)) ||
        rt.mode !== 'normal'
      )
        return report('焦点已变化，未粘贴');
      edits.edit(state, '粘贴', () => {
        for (const c of cards) {
          const key = isNote(c) ? 'body' : 'draft';
          c[key] = appendText(c[key], text);
        }
      });
      if (reg === '+') registers.set(reg, text);
      if (cards.length === 1 && reg !== '+') remember({ type: 'paste', reg });
      report(`已追加到 ${cards.length} 张卡片 · 未发送`);
    } catch (e) {
      report(e);
    }
  }

  function command(v) {
    const c = current();
    const cover = rt.pane !== 'side' && isCover(state, c);
    if (
      cover &&
      /^(stop|kill|delete|checked|draft|send|restart|resume|clone|check|template)(?: |$)/.test(v) &&
      v !== 'resume all'
    ) {
      report(`请按 ${shortcut('canvas.read')} 展开分组，再选择具体卡片`);
      return true;
    }
    if (isConsensus(c) && !cover && /^(rename|restart|resume)(?: |$)/.test(v) && v !== 'resume all') {
      report(`共识用 ${shortcut('canvas.nvim')} 编辑，首行是标题 · ${shortcut('menu.links')} 管理连线`);
      return true;
    }
    let m;
    if (v === 'drafts') drafts();
    else if (v === 'draftedit') dialogs.resumeExternal();
    else if (v === 'draftcancel' && state.external) {
      const pending = state.external;
      confirm('放弃已退出的 Neovim 草稿文件？内置草稿保留', async () => {
        try {
          await invoke('forget_draft', { target: pending.target });
          state.external = null;
          report('已保留内置草稿');
        } catch (err) {
          report(err);
        }
      });
    } else if ((m = v.match(/^note(?:\s+(.+))?$/))) note(m[1] || '');
    else if (v === 'plan') pick(undefined, { text: '' });
    else if (v === 'stop' || v === 'kill') stop(c);
    else if (v === 'delete') remove(c);
    else if (v === 'arrange' && all().length) runOps([{ type: 'arrange' }], 1, '自动排列', true);
    else if (v === 'registers') {
      const rows = registers.entries();
      if (!rows.length) {
        report('还没有寄存器内容');
        return true;
      }
      choose(
        '寄存器 · 选择后追加',
        rows,
        (row) => {
          if (cur()) paste([cur()], row.name);
        },
        () => dialogs.close()
      );
    } else if (!c && /^(draft|send|clone|check|group|template|checked)\b/.test(v)) report('请先选卡');
    else if (v === 'draft') edit([c]);
    else if (v === 'clone') clone(c);
    else if (v === 'send') send([c]);
    else if (v === 'checked') {
      if (!c.deliveryPending) report('这张卡没有待核对的提交');
      else
        confirm('已核对原终端，解除待核对标记？不会重新发送', () => {
          delete c.deliveryPending;
          rt.msg = '已解除 · 草稿保留';
        });
    } else if ((m = v.match(/^template(?:\s+(.+))?$/))) template([c], m[1] || '');
    else if ((m = v.match(/^check(?:\s+(\d+))?$/))) {
      if (!isNote(c)) return (report('请选中一张便签'), true);
      if (locked(c)) {
        report('请先用 :draftedit 接回并退出 Neovim 草稿');
        return true;
      }
      const changed = edits.edit(state, '更新待办', () => {
        c.body = toggleTask(c.body, Number(m[1] || 1));
      });
      if (!changed) report('找不到该待办 · - [ ] 待办内容');
    } else if ((m = v.match(/^group(?:\s+(.+))?$/))) createGroup([c], m[1], true);
    else if ((m = v.match(/^rename(?:\s+(.+))?$/)) && c) {
      if (cover) createGroup([c], m[1], true);
      else if (!m[1]) rename(c);
      else
        edits.edit(state, '改名', () => {
          c.title = m[1];
          c.named = true;
        });
    } else if (isNote(c) && /^(resume|restart)$/.test(v)) report(`Markdown 便签没有进程 · ${shortcut('menu.handoff')} 交给新会话`);
    else return false;
    return true;
  }

  function parse(t, n) {
    const [k, b, d] = t,
      c = cur();
    if (k === ' ') {
      if (b === 'D' && rt.pane === 'side') clone(current());
      else if (isCover(state, c) && ['a', 'D'].includes(b)) report(`请先按 ${shortcut('canvas.read')} 展开分组，再选择具体卡片`);
      else if (b === 'c') drafts();
      else if (b === 'o') note();
      else if (b === 'a') handoff(c);
      else if (b === 'D') clone(c);
      else if (b === 'p') pick(undefined, { text: '' });
      else if (b === 's' && c) send(selected());
      else if (b === 'T' && c) template(selected(), '');
      else return false;
      return true;
    }
    if (rt.pane === 'side') return false;
    if (k === 'q' && rt.recording) {
      stopRecording();
      return true;
    }
    if (k === 'u') {
      history(false);
      return true;
    }
    if (!c) return false;
    if (k === 'q' || k === '@') {
      if (!b) return 'wait';
      if (k === '@') macro(b, n);
      else if (/^[a-z]$/.test(b)) {
        rt.recording = { name: b, ops: [] };
        rt.msg = `录制移动、排布、粘贴、套模板 · ${shortcut('canvas.record')} 结束`;
      } else return 'bad';
    } else if (k === '.') {
      if (last) runOps([last], n, '重复编辑');
      else rt.msg = '尚无可重复的本地编辑';
    } else if (k === 'c' || k === 'd' || k === 'y' || k === '"' || k === 'p') {
      let op = k,
        kind = b,
        scope = d,
        reg = '"';
      if (k === '"') {
        if (!b) return 'wait';
        if (!/^[a-z+]$/.test(b)) return 'bad';
        reg = b;
        op = d;
        kind = t[3];
        scope = t[4];
        if (!op) return 'wait';
        if (op !== 'y' && op !== 'p') return 'bad';
      }
      if (op === 'p') {
        paste(selected(), reg);
        return true;
      }
      if (!kind || (kind === 'i' && !scope)) return 'wait';
      if (kind === 'i' && !['c', 'g', 'p'].includes(scope)) return 'bad';
      const targets = kind === 'i' ? area(scope) : selected();
      if (op === 'd' && (kind === 'd' || kind === 'i')) archive(targets);
      else if (op === 'c' && (kind === 'c' || kind === 'i')) edit(targets);
      else if (op === 'y' && ['y', 'd', 'v', 'i'].includes(kind)) yank(targets, kind, reg);
      else return 'bad';
    } else if (k === 'v' || k === 'V' || k === 'C-v') visual(k === 'V' ? 'group' : k === 'v' ? 'pick' : 'block');
    else if (k === 'A') edit(selected(), true);
    else if (k === 'r') {
      if (isCover(state, c)) createGroup([c], null, true);
      else rename(c);
    } else if (k === '=' || k === 'C-w') {
      if (!b) return 'wait';
      if (k === '=' && ['=', 'a'].includes(b))
        runOps([{ type: b === '=' ? 'snap' : 'arrange' }], 1, b === '=' ? '吸附' : '自动排列', true);
      else if (k === 'C-w' && ['H', 'J', 'K', 'L'].includes(b))
        runOps([{ type: 'swap', dir: b.toLowerCase() }], 1, '交换位置', true);
      else return 'bad';
    } else if (k === 'z' && b === 'f') createGroup([c], null, true);
    else if (k === 'z' && b === 'c') fold(true);
    else if (k === 'z' && b === 'O') fold(false);
    else if (k === 'z' && b === 'd') ungroup(members(state, c));
    else if (k === 'z' && b === 'o' && isCover(state, c)) fold(false);
    else if (['H', 'J', 'K', 'L'].includes(k)) shift(selected(), k.toLowerCase(), n);
    else if (['h', 'j', 'k', 'l'].includes(k) || (rt.recording && ['w', 'b'].includes(k))) {
      navigation(k, n);
      return 'navigate';
    }
    else if (isCover(state, c) && ['i', 'a', 'e', '-', 'Enter'].includes(k)) fold(false);
    else if (isNote(c) && ['i', 'a'].includes(k)) edit([c]);
    else return false;
    return true;
  }

  return {
    addCard,
    addForks,
    edits,
    clearHistory: () => edits.clear(),
    changeLinks,
    archive,
    reopen,
    send,
    parse,
    visualKey,
    selected,
    history,
    command,
    dialogs,
    resetFocus,
    edit,
    backToCanvas,
  };
}
