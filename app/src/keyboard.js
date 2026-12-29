import { tr } from './i18n.js';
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
        rt.msg = tr('Macros can contain up to 100 steps');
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
      if (!state.cards.includes(cards[0])) return report(tr('Press l to restore the context card first'));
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
      rt.msg = tr('Couldn’t save links. Reverted the change. Check disk space and try again.');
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
    if (state.external) return report(tr('Use :draftedit to resume the Neovim draft before undoing'));
    if (rt.starting.size) return report(tr('Wait for the session to start before undoing'));
    backToCanvas();
    const entry = (redo ? edits.redo : edits.undo).at(-1);
    const title = edits.apply(state, redo, openWorkspace);
    resetFocus();
    if (entry?.linked && !(await saveLinks(() => edits.apply(state, !redo, openWorkspace)))) return;
    report(title ? (redo ? `${tr('Redo ·')} ` : `${tr('Undo ·')} `) + title : redo ? tr('Nothing to redo') : tr('Nothing to undo'));
  }

  function addCard(agent, title, dy, options) {
    let c;
    edits.edit(state, tr('New card'), () => {
      c = makeCard(state, rt.cam, agent, title, dy, options);
    });
    resetFocus();
    return c;
  }
  function addForks(source, children) {
    const cards = [];
    backToCanvas();
    openWorkspace(source.ws);
    edits.edit(state, tr('Fork session'), () => {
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
    if (!rows.length) return report(tr('No drafts in this project · {0} to edit this card · {1} for a new task', shortcut('canvas.draft'), shortcut('menu.plan')));
    choose(
      `${tr('Project drafts ·')} ` + rows.length,
      rows,
      ({ cards, archived }) => {
        const resume = () => {
          backToCanvas();
          edits.edit(state, tr('Recover draft cards'), () => {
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
        if (archived) confirm(tr('Restore {0} archived cards and continue drafting? No processes will start.', archived), resume);
        else resume();
      },
      () => dialogs.close(),
      tr('Continue editing this draft without sending')
    );
  }

  function note(text = '') {
    if (!state.ws) return report(workspaceHint(state));
    backToCanvas();
    const c = addCard('note', titleFrom(text) || tr('New note'), undefined, { kind: 'note', body: text, named: !!text });
    edit([c]);
  }
  function clone(c) {
    if (isConsensus(c)) return report(tr('Context can link to multiple sessions · {0} to manage links', shortcut('menu.links')));
    if (!c) return report(tr('Choose a card first'));
    if (rt.pane === 'side') {
      openWorkspace(c.ws);
      backToCanvas();
    }
    const copy = addCard(
      c.agent,
      c.title + ` ${tr('· Copy')}`,
      undefined,
      isNote(c) ? { kind: 'note', body: c.body } : { planned: true, ...(c.cwd && { cwd: c.cwd }) }
    );
    if (isNote(copy)) report(tr('Note copied'));
    else {
      report(tr('Agent and folder copied. No conversation copied or process started.'));
      edit([copy]);
    }
  }
  function handoff(c) {
    if (isConsensus(c)) return report(tr('Press {0} to create a session, then {1} to link shared context', shortcut('canvas.new'), shortcut('menu.links')));
    if (!c) return report(tr('Choose a card first'));
    const text = isNote(c) ? c.body : c.draft;
    if (!text?.trim()) return report(tr('Nothing to hand off · cc to edit a draft'));
    pick(undefined, { text, source: c.title, fromNote: isNote(c) });
  }
  function rename(c) {
    if (isConsensus(c)) return report(tr('The first line is the context title · e to edit in nvim'));
    if (!c) return report(tr('Choose a card first'));
    prompt(
      tr('Edit title'),
      c.title,
      (title) => {
        edits.edit(state, tr('Rename card'), () => {
          c.title = title;
          c.named = true;
        });
      },
      { inline: true }
    );
  }

  function archive(cards, { sidebar = false } = {}) {
    if (!cards.length) return report(tr('No cards selected'));
    if (cards.some(c => !api.canArchive(c))) return report(rt.msg);
    if (cards.some((c) => state.external?.ids.includes(c.id))) return report(tr('Close the Neovim draft first'));
    if (!sidebar) backToCanvas();
    const edges = [];
    const chosen = new Set(cards);
    for (const c of cards) {
      for (const other of connected(api.graph, c)) {
        if (!isConsensus(c) || !chosen.has(other)) edges.push([c, other]);
      }
    }
    if (edges.length || cards.some(isConsensus)) {
      const cut = edges.length ? `${tr('and remove')} ` + edges.length + ` ${tr('context links')}` : '';
      return confirm(`${tr('Collapse')} ` + cards.length + ` ${tr('card(s)')}` + cut + tr('? Files, history and background processes will remain.'), () => {
        changeLinks(tr('Archive card') + cut, () => {
          for (const [c, other] of edges) setLinked(api.graph, c, other, false);
          shelve(state, cards);
          resetFocus();
        }).then(ok => { if (ok) report(tr('Archived · u restores cards and links · l in the sidebar restores cards only')); });
      }, { action: tr('Collapse') });
    }
    edits.edit(state, tr('Archive card'), () => shelve(state, cards));
    resetFocus();
    report(sidebar ? tr('Archived · Still running · l to restore')
      : tr('Archived {0} cards · Still running · u to restore · l in sidebar to retrieve', cards.length));
  }
  function reopen(id) {
    const c = state.archive.find((c) => c.id === id);
    if (!c) return;
    openWorkspace(c.ws);
    edits.edit(state, tr('Restore card'), () => unshelve(state, c));
    backToCanvas();
    resetFocus();
    report(tr('Restored “{0}” to the canvas', c.title));
  }
  function remove(c) {
    if (!c) return report(tr('Choose a card first'));
    if (!api.canArchive(c)) return report(rt.msg);
    if (isConsensus(c)) return report(tr('Use dd to archive shared context and keep the file · :mdpath for location'));
    if (connected(api.graph, c).length) return report(tr('Use {0} to unlink context or {1} to archive the card first', shortcut('menu.links'), shortcut('canvas.archive')));
    if (locked(c)) return report(tr('Close the Neovim draft first'));
    if (rt.starting.has(c.id)) return report(tr('Starting. Try again shortly.'));
    const name = api.titleOf(c) || tr('Untitled');
    const agent = c.agent?.replace(/^./, letter => letter.toUpperCase());
    const question = isNote(c) ? tr('Permanently delete local note “{0}” and its contents?', name)
      : tr('Delete {0} {1} card “{2}” and its draft{3}? Related processes will stop. CLI history will remain. This cannot be undone.', c.archivedAt ? tr('archived') : '', agent, name, c.fork ? tr('and fork snapshot') : '');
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
          if (!(await api.persist())) return report(tr('Layout save failed. Fork snapshot kept · :w to retry'));
          await invoke('forget_fork', { id: c.id });
        }
        report(isNote(c) ? tr('Local note deleted') : c.fork ? tr('Fork card deleted. CLI history and worktree kept.') : tr('Local card deleted. CLI history is unchanged.'));
      } catch (err) {
        report(err);
      }
    }, { action: tr('Delete') });
  }
  function stop(c) {
    if (!c || c.kind) return report(tr('Choose an agent session'));
    const rule = api.sessionRule(c);
    if (rule.blocked) return report(rule.blocked);
    if (rt.starting.has(c.id)) return report(tr('Starting. Try again shortly.'));
    confirm(tr('Stop the agent, nvim and yazi for “{0}”? Unsaved buffers will be lost. The card and draft will remain.', api.titleOf(c)), async () => {
      try {
        await stopCard(c);
        report(tr('Processes stopped · Card, draft and conversation history kept'));
      } catch (err) {
        report(err);
      }
    }, { action: tr('Stop') });
  }
  function createGroup(cards, name, rename = false) {
    if (!cards.length) return report(tr('Choose a card first'));
    const g = rename && groupOf(state, cards[0]);
    const selection = rt.visual;
    backToCanvas();
    const apply = (label) => {
      edits.edit(state, g ? tr('Rename group') : tr('Create group'), () => {
        if (g) g.name = label;
        else setGroup(state, cards, label);
      });
      resetFocus();
      report(tr('Group “') + label + tr('” · V to select · zc to fold'));
    };
    if (name) apply(name);
    else
      prompt(g ? tr('Rename group') : tr('Group {0} cards', cards.length), g?.name || '', apply, {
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
    edits.edit(state, tr('Remove from group'), () => setGroup(state, cards, null));
    resetFocus();
  }
  function fold(close) {
    const g = groupOf(state, cur());
    if (!g) return report(tr('Ungrouped · {0} for multi-select, then {1} to group', shortcut('canvas.visual'), shortcut('visual.makeGroup')));
    edits.edit(state, close ? tr('Collapse group') : tr('Unfold group'), () => {
      g.folded = close;
      if (close) state.cur = members(state, cur())[0].id;
    });
    resetFocus();
  }

  function visual(style) {
    if (!cur()) return report(tr('No cards on the canvas yet'));
    const c = cur();
    rt.mode = 'visual';
    rt.pane = 'canvas';
    rt.pop = '';
    rt.toks = [];
    const ids = style === 'group' ? members(state, c).map((x) => x.id) : [c.id];
    rt.visual = { style: style === 'group' ? 'pick' : style, ids: new Set(ids), anchor: c.id };
    if (style === 'group' && !c.group) rt.msg = tr('This card is ungrouped · {0} to select · {1} to group', shortcut('visual.toggle'), shortcut('visual.makeGroup'));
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
    if (!cards.length) return report(tr('Press {0} to select cards', shortcut('visual.toggle')));
    if ((prefix === 'z' && k === 'd') || k === 'D') return ungroup(cards);
    if (prefix === 'z' && k !== 'f') return report(tr('zf to group · zd to remove from group'));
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
      edits.edit(state, tr('Arrange selected'), () => arrange(all(), cards));
      rt.last = null;
      follow();
      return;
    }
    if (['H', 'J', 'K', 'L'].includes(k)) return shift(cards, k.toLowerCase(), n, false);
    rt.msg = [['toggle',tr('Check')],['all',tr('Select all')],['arrange',tr('Arrange')],['makeGroup',tr('Group')],
      ['draft',tr('Instructions')],['send',tr('Distribute')],['archive',tr('Collapse')],['exit',tr('Exit')]]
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
    edits.edit(state, tr('Move card'), () => {
      steps = translate(all(), cards, dir, n);
    });
    if (steps < n) rt.msg = tr('Card in the way · {0} to swap · {1} to arrange', ['Left','Down','Up','Right'].map(s => shortcut('canvas.swap' + s)).join('/'), shortcut('canvas.arrange'));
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
    if (!ops.length || !cur()) return report(tr('No edit to replay'));
    if (ops.length * n > 1000) return report(tr('Run up to 1,000 steps at once'));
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
    if (!ok) rt.msg = tr('Stopped because the target is unavailable or blocked. Use u to undo applied edits.');
    else if (record) remember(ops[0]);
    else rt.msg = title + ` ${tr('· No keys sent to the terminal')}`;
    rt.last = null;
    if (ops[0].type === 'arrange') fitAll();
    else follow();
  }
  function macro(k, n) {
    if (rt.recording) return report(tr('Macros cannot be nested during recording'));
    const name = k === '@' ? previousMacro : k;
    if (!/^[a-z]$/.test(name) || !state.macros[name]?.length) return report(tr('No such macro · {0}a to start, {1} to end', shortcut('canvas.record'), shortcut('canvas.record')));
    previousMacro = name;
    runOps(state.macros[name], n, tr('Replay @') + name);
  }
  function stopRecording() {
    const { name, ops } = rt.recording;
    rt.recording = null;
    if (!ops.length) return report(tr('No local actions recorded. Original macro kept.'));
    state.macros[name] = ops;
    report(tr('Saved @{0} · {1} steps · @@ to replay', name, ops.length));
  }

  let copySequence = 0,
    copyReady = null;
  function yank(cards, kind, reg = '"') {
    const seq = ++copySequence;
    async function copy(c) {
      if (isConsensus(c)) {
        const doc = await invoke('read_consensus', { note: { id: c.id, ws: c.ws } });
        if (doc.partial) throw Error(tr('Shared context is too long. Copy it in nvim.'));
        return doc.text;
      }
      if (isNote(c)) return c.body;
      if (kind === 'd') return c.draft;
      if (kind === 'v') return (c.preview || []).map(plain).join('\n');
      if (!c.sid) throw Error(tr('Session not recognized yet. Use yv to copy the preview.'));
      return invoke('latest_reply', { agent: c.agent, sid: c.sid });
    }
    copyReady = Promise.all(cards.map(copy))
      .then(async (answers) => {
        if (seq !== copySequence) return false;
        if (answers.some((t) => !t?.trim())) throw Error(tr('Selected cards have no matching content. Register unchanged.'));
        const text =
          answers.length === 1 ? answers[0] : answers.map((t, i) => `## ${cards[i].title}\n\n${t}`).join('\n\n');
        if (reg === '+') await invoke('clipboard_write', { text });
        if (seq !== copySequence) return false;
        registers.set(reg, text);
        registers.set('"', text);
        report(tr('Copied {0} characters to {1} · p to append to draft', text.length, reg === '+' ? tr('System clipboard') : `${tr('Register')} ` + reg));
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
    if (cards.some(isConsensus)) return report(tr('Press e to edit shared context in nvim'));
    if (cards.some(locked)) return report(tr('Use :draftedit to resume and close the Neovim draft first'));
    const ws = state.ws,
      seq = copySequence;
    try {
      const pending = copyReady;
      if (pending && !(await pending)) return;
      const text = reg === '+' ? await invoke('clipboard_read') : registers.get(reg);
      if (!text) return report(tr('Empty register · yy to copy a reply, "+p to paste from the clipboard'));
      if (
        seq !== copySequence ||
        state.ws !== ws ||
        cards.some((c) => !state.cards.includes(c)) ||
        rt.mode !== 'normal'
      )
        return report(tr('Focus changed. Nothing pasted.'));
      edits.edit(state, tr('Paste'), () => {
        for (const c of cards) {
          const key = isNote(c) ? 'body' : 'draft';
          c[key] = appendText(c[key], text);
        }
      });
      if (reg === '+') registers.set(reg, text);
      if (cards.length === 1 && reg !== '+') remember({ type: 'paste', reg });
      report(tr('Appended to {0} cards · Nothing sent', cards.length));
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
      report(tr('Press {0} to expand the group and choose a card', shortcut('canvas.read')));
      return true;
    }
    if (isConsensus(c) && !cover && /^(rename|restart|resume)(?: |$)/.test(v) && v !== 'resume all') {
      report(tr('{0} to edit context · First line is the title · {1} to manage links', shortcut('canvas.nvim'), shortcut('menu.links')));
      return true;
    }
    let m;
    if (v === 'drafts') drafts();
    else if (v === 'draftedit') dialogs.resumeExternal();
    else if (v === 'draftcancel' && state.external) {
      const pending = state.external;
      confirm(tr('Discard the closed Neovim draft file? The internal draft will remain.'), async () => {
        try {
          await invoke('forget_draft', { target: pending.target });
          state.external = null;
          report(tr('Internal draft kept'));
        } catch (err) {
          report(err);
        }
      });
    } else if ((m = v.match(/^note(?:\s+(.+))?$/))) note(m[1] || '');
    else if (v === 'plan') pick(undefined, { text: '' });
    else if (v === 'stop' || v === 'kill') stop(c);
    else if (v === 'delete') remove(c);
    else if (v === 'arrange' && all().length) runOps([{ type: 'arrange' }], 1, tr('Auto-arrange'), true);
    else if (v === 'registers') {
      const rows = registers.entries();
      if (!rows.length) {
        report(tr('Registers are empty'));
        return true;
      }
      choose(
        tr('Registers · Select to append'),
        rows,
        (row) => {
          if (cur()) paste([cur()], row.name);
        },
        () => dialogs.close()
      );
    } else if (!c && /^(draft|send|clone|check|group|template|checked)\b/.test(v)) report(tr('Choose a card first'));
    else if (v === 'draft') edit([c]);
    else if (v === 'clone') clone(c);
    else if (v === 'send') send([c]);
    else if (v === 'checked') {
      if (!c.deliveryPending) report(tr('No submission needs review on this card'));
      else
        confirm(tr('Checked the original terminal? Clear the review flag without resending?'), () => {
          delete c.deliveryPending;
          rt.msg = tr('Cleared · Draft kept');
        });
    } else if ((m = v.match(/^template(?:\s+(.+))?$/))) template([c], m[1] || '');
    else if ((m = v.match(/^check(?:\s+(\d+))?$/))) {
      if (!isNote(c)) return (report(tr('Select a note')), true);
      if (locked(c)) {
        report(tr('Use :draftedit to resume and close the Neovim draft first'));
        return true;
      }
      const changed = edits.edit(state, tr('Update to-do'), () => {
        c.body = toggleTask(c.body, Number(m[1] || 1));
      });
      if (!changed) report(tr('To-do not found · - [ ] Task'));
    } else if ((m = v.match(/^group(?:\s+(.+))?$/))) createGroup([c], m[1], true);
    else if ((m = v.match(/^rename(?:\s+(.+))?$/)) && c) {
      if (cover) createGroup([c], m[1], true);
      else if (!m[1]) rename(c);
      else
        edits.edit(state, tr('Rename card'), () => {
          c.title = m[1];
          c.named = true;
        });
    } else if (isNote(c) && /^(resume|restart)$/.test(v)) report(tr('Markdown notes have no processes · {0} to hand off to a new session', shortcut('menu.handoff')));
    else return false;
    return true;
  }

  function parse(t, n) {
    const [k, b, d] = t,
      c = cur();
    if (k === ' ') {
      if (b === 'D' && rt.pane === 'side') clone(current());
      else if (isCover(state, c) && ['a', 'D'].includes(b)) report(tr('Expand the group with {0} first, then select a card', shortcut('canvas.read')));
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
        rt.msg = tr('Recording moves, layout, paste and templates · {0} to finish', shortcut('canvas.record'));
      } else return 'bad';
    } else if (k === '.') {
      if (last) runOps([last], n, tr('Repeat edit'));
      else rt.msg = tr('No local edit to repeat yet');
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
        runOps([{ type: b === '=' ? 'snap' : 'arrange' }], 1, b === '=' ? tr('Snap') : tr('Auto-arrange'), true);
      else if (k === 'C-w' && ['H', 'J', 'K', 'L'].includes(b))
        runOps([{ type: 'swap', dir: b.toLowerCase() }], 1, tr('Swap positions'), true);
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
