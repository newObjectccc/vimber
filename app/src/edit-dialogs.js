import { invoke } from '@tauri-apps/api/core';
import { esc } from './ansi.js';
import { keyHint, shortcut } from './bindings/runtime.js';
import { createDialog } from './composer.js';
import { titleFrom } from './model.js';
import { allCards, cardTitles, compositionId, distribute, interpolate, isNote } from './canvas.js';

function codeSpan(path) {
  const longest = Math.max(0, ...[...path.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = '`'.repeat(longest + 1);
  return ticks + (longest ? ' ' + path + ' ' : path) + ticks;
}

export const builtins = [
  { name: '代码审查', text: '请审查当前工作区的修改，按严重程度列出问题、文件位置和复现方式。先不要改代码。' },
  { name: '回归验证', text: '请复现问题、补充覆盖边界的测试并运行回归。说明已验证结果和仍未覆盖的场景。' },
  { name: '拆解需求', text: '请先澄清用户目标，列出关键流程、异常情况和可验证的验收标准。' },
];

export function createEditors({
  state,
  rt,
  render,
  renderGuide,
  edits,
  persist,
  openExternal,
  editorTheme,
  openWorkspace,
  follow,
  statusOf,
  send,
  report,
  backToCanvas,
  remember,
}) {
  const modal = createDialog(renderGuide);
  let active,
    epoch = 0;
  function close(msg = '', reason) {
    epoch++;
    modal.hide();
    active = null;
    rt.mode = 'normal';
    rt.msg = msg;
    render(reason);
  }
  function enter(renderNow = true) {
    epoch++;
    rt.mode = 'dialog';
    rt.toks = [];
    rt.pop = '';
    rt.msg = '';
    if (renderNow) render();
  }

  function prompt(
    title,
    initial,
    action,
    { hint = '', onCancel = () => close(), inline = false, allowEmpty = false } = {}
  ) {
    enter();
    const submit = () => {
      const value = modal.host.querySelector('input').value.trim();
      if (!allowEmpty && !value) {
        modal.host.querySelector('.kb-error').textContent = '请输入内容';
        return;
      }
      close();
      action(value);
      render();
    };
    modal.open(
      title,
      `<form class="kb-prompt"><label>${esc(title)}
        <input maxlength="500" autocomplete="off" spellcheck="false" /></label>
        <div class="kb-error" role="alert"></div>
        <div class="kb-prompt-hint">${esc(hint)}　${esc(shortcut('prompt.accept'))} 确认 · ${esc(shortcut('prompt.cancel'))} 取消</div></form>`,
      (e) => {
        if (e.key === 'Escape') {
          onCancel();
          return true;
        }
        if (e.key === 'Enter') {
          submit();
          return true;
        }
        return false;
      },
      inline ? 'inline' : ''
    );
    const form = modal.host.querySelector('form'),
      input = form.querySelector('input');
    if (inline) {
      const rect = document.querySelector(rt.pane === 'side' ? '#side .row.sel' : '#world .cur')?.getBoundingClientRect();
      if (rect) {
        const left = rt.pane === 'side' ? rect.right + 6 : rect.left;
        form.style.left = Math.max(8, Math.min(innerWidth - form.offsetWidth - 10, left)) + 'px';
        form.style.top = Math.max(34, Math.min(innerHeight - 164, rect.top - 6)) + 'px';
      }
    }
    form.addEventListener('submit', (e) => e.preventDefault());
    input.value = initial;
    input.focus();
    input.select();
  }

  function choose(title, rows, done, cancel, hint = '') {
    enter();
    let idx = 0;
    function move(d) {
      idx = (idx + d + rows.length) % rows.length;
      modal.host.querySelectorAll('[data-item]').forEach((b, i) => b.setAttribute('aria-pressed', String(idx === i)));
      modal.host.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
    }
    const pick = (i) => {
      close();
      done(rows[i]);
      render();
    };
    modal.open(
      title,
      `<section class="kb-chooser"><header><strong>${esc(title)}</strong><button data-cancel>${esc(shortcut('choose.cancel'))}</button></header>
      <div class="kb-options">${rows.map((r, i) => `<button data-item="${i}" aria-pressed="false"><b>${esc(r.name)}</b><small>${esc(r.text)}</small></button>`).join('')}</div>
      <div class="kb-prompt-hint">j k 选择 · Enter 使用　${esc(hint)}</div></section>`,
      (e) => {
        if (e.key === 'Escape' || e.key === 'q') cancel();
        else if (['j', 'ArrowDown'].includes(e.key)) move(1);
        else if (['k', 'ArrowUp'].includes(e.key)) move(-1);
        else if (e.key === 'Enter') pick(idx);
        else if (e.key === 'Tab') move(e.shiftKey ? -1 : 1);
        else return false;
        return true;
      }
    );
    modal.host.querySelector('[data-cancel]').onclick = cancel;
    modal.host.querySelectorAll('[data-item]').forEach((b, i) => (b.onclick = () => pick(i)));
    move(0);
  }

  const list = () => [...state.templates, ...builtins.filter((b) => !state.templates.some((t) => t.name === b.name))];
  function saveAs(name, text, then = () => close()) {
    if (!text.trim()) {
      then();
      report('没有可保存的内容');
      return;
    }
    const save = () => {
      edits.edit(state, '保存模板', () => {
        state.templates = [{ name, text }, ...state.templates.filter((t) => t.name !== name)];
      });
      then();
      const label = '已保存模板「' + name + '」';
      if (active) active.setSaved(label);
      else report(label);
    };
    if (list().some((t) => t.name === name)) {
      choose(
        '替换已有模板？',
        [
          { name: '取消', text: '保留原模板' },
          { name: '替换「' + name + '」', text },
        ],
        (item) => {
          if (item.name === '取消') then();
          else save();
        },
        then
      );
    } else save();
  }

  function applyTemplate(cards, name) {
    const t = list().find((t) => t.name === name);
    if (!t) return report('找不到模板「' + name + '」');
    if (cards.some((c) => state.external?.ids.includes(c.id))) return report('请先接回 Neovim 草稿 · :draftedit');
    if (cards.some(isNote)) return report('请在便签编辑器里按 ' + keyHint('editor.template','⌘T') + ' 插入模板');
    edits.edit(state, '套用模板', () => distribute(cards, t.text));
    remember({ type: 'template', name });
    report(`已向 ${cards.length} 张卡片追加「${name}」，未发送`);
  }
  function template(cards, sub) {
    if (cards.some(c => c.kind === 'markdown')) return report('共识请用 e 在 nvim 中编辑');
    const text = activeText(state, cards);
    if (sub.startsWith('save ')) return saveAs(sub.slice(5).trim(), text);
    if (sub.startsWith('remove ')) {
      const name = sub.slice(7).trim();
      if (!state.templates.some((t) => t.name === name)) return report('没有该自定义模板');
      edits.edit(state, '移除模板', () => {
        state.templates = state.templates.filter((t) => t.name !== name);
      });
      return report('已移除模板，可按 u 撤销');
    }
    if (sub) return applyTemplate(cards, sub);
    choose(
      '模板 · 追加到草稿',
      list(),
      (t) => applyTemplate(cards, t.name),
      () => close(),
      '编辑器中 ' + keyHint('editor.saveTemplate','⇧⌘T') + ' 保存自定义模板'
    );
  }

  function edit(cards, append = false, cursor, { inCard = false } = {}) {
    if (!cards.length) return;
    const skipped = cards.length > 1 ? cards.filter(c => c.kind).length : 0;
    if (skipped) cards = cards.filter((c) => !c.kind);
    if (cards[0]?.kind === 'markdown') return report('请用 e 在 nvim 中编辑共识');
    if (!cards.length) return report('选区内没有会话 · cc 可编辑单张便签或共识');
    if (state.external && state.external.ids.some((id) => cards.some((c) => c.id === id))) return resumeExternal();
    const multi = cards.length > 1;
    backToCanvas();
    if (!cards.some((c) => c.id === state.cur) && state.cards.includes(cards[0])) {
      openWorkspace(cards[0].ws);
      state.cur = cards[0].id;
      follow();
    }
    // zoomCard renders once the editor is mounted and can be positioned.
    enter(!inCard);
    const one = cards[0],
      note = isNote(one);
    const key = multi ? compositionId(cards) : note ? 'body' : 'draft';
    const storage = multi ? state.batches : one;
    // Opening and closing a single card to inspect it is common. Capture
    // undo state only before the first write, not on every zoom.
    let before = inCard && !multi ? null : edits.begin(state);
    const initial = storage[key] || '';
    const value = initial + (append && initial && !initial.endsWith('\n') ? '\n' : '');
    const change = (text) => {
      if (text === storage[key] || (!text && !storage[key])) return;
      before ??= edits.begin(state);
      if (!text && multi) delete storage[key];
      else storage[key] = text;
      active?.setSaved('正在保存…');
      const token = epoch;
      persist().then((ok) => {
        if (epoch === token && (storage[key] || '') === text) active?.setSaved(ok ? '草稿已保存' : '保存失败 · 请重试');
      });
    };
    const checkpoint = () => before &&
      edits.commit(state, note ? '编辑便签' : multi ? '编辑共同草稿' : '编辑草稿', before, { draftOnly: true });
    const finish = (text, escOnly = false) => {
      change(text);
      if (note && !one.named) {
        const title = titleFrom(text.replace(/^\s*#+\s*/, '')) || '新便签';
        if (one.title !== title) {
          before ??= edits.begin(state);
          one.title = title;
        }
      }
      if (multi && !escOnly && text.trim()) {
        distribute(cards, text);
        delete storage[key];
      }
      checkpoint();
      const distributed = multi && !escOnly && text.trim();
      close(
        distributed
          ? `已追加到 ${cards.length} 份草稿 · 未发送 · S 预览全部`
          : multi
            ? '共同草稿已保留 · 再选相同卡片按 c 继续'
            : note
              ? '已返回画布'
              : '草稿保留在本卡片 · 未发送',
        before ? undefined : 'zoom'
      );
      if (distributed) {
        rt.mode = 'visual';
        rt.visual = { style: 'pick', ids: new Set(cards.map((c) => c.id)), anchor: cards[0].id };
        render();
      }
      if (before) persist();
    };
    const pauseEditor = () => {
      const view = active,
        restore = modal.pause();
      active = null;
      const resume = () => {
        enter(false);
        restore();
        active = view;
        active.focus();
        render();
        const token = epoch,
          text = storage[key];
        persist().then((ok) => {
          if (epoch === token && storage[key] === text) active?.setSaved(ok ? '草稿已保存' : '保存失败 · 请重试');
        });
      };
      resume.commit = () => {
        checkpoint();
        restore.dispose();
      };
      return resume;
    };
    const suspend = () => {
      const at = active.cursor();
      checkpoint();
      close();
      return at;
    };
    const titleOf = cardTitles(state.cards);
    const subtitle = multi
      ? cards.map((c) => c.agent + ' · ' + titleOf(c)).join(' / ') + `　${keyHint('editor.save','⌘S')} 追加到各自草稿，${shortcut('editor.close')} 保留共同草稿`
      : (note ? 'Markdown 便签 · ' + shortcut('editor.send') + ' 切换待办' : one.agent + ' · 只写草稿') + '　' + one.ws;
    active = modal.edit({
      inCard,
      title: multi ? '共同草稿 · ' + cards.length + ' 个会话' : titleOf(one),
      subtitle: (skipped ? `已略过 ${skipped} 张便签或共识　` : '') + subtitle,
      value,
      note,
      multi,
      cursor,
      saved: '自动保存',
      changed: change,
      finish,
      write: async () => {
        const token = epoch;
        const ok = await persist();
        if (epoch === token) active?.setSaved(ok ? '已写入本地' : '写入失败 · :w 重试');
      },
      send: (text) => {
        if (multi && !text.trim()) {
          active.setSaved('请先填写共同草稿');
          return;
        }
        if (!text.trim()) {
          active.setSaved('请先填写草稿');
          return;
        }
        if (rt.recording) {
          active.setSaved('请先按 Esc 返回画布，用 q 结束录制');
          return;
        }
        change(text);
        if (cards.some((c) => !state.cards.includes(c))) return active.setSaved('先从侧栏放回卡片，再预览发送');
        send(cards, { common: multi ? text : '', pause: pauseEditor });
      },
      external: async (text) => {
        if (state.external) return active.setSaved('另有 Neovim 草稿，请先用 :draftedit 接回');
        const at = suspend();
        enter();
        const fail = (err) => {
          close();
          if (state.external) report(String(err) + ' · :draftedit 重试');
          else {
            edit(cards, false, at);
            active?.setSaved(String(err));
          }
        };
        modal.open('启动 Neovim', '<section class="kb-prompt">正在打开 Neovim…</section>', () => true);
        try {
          const target = await invoke('begin_draft', { text, cwd: one.ws, theme: editorTheme?.() });
          state.external = { target, ids: cards.map((c) => c.id), before: text };
          if (!(await persist())) throw new Error('无法保存外部编辑引用，先用 :w 重试保存');
          close();
          await openExternal(target);
        } catch (err) {
          fail(err);
        }
      },
      applyTemplate() {
        const restore = pauseEditor();
        choose(
          '选择模板',
          list(),
          (t) => {
            restore();
            active.insert(multi ? t.text : interpolate(t.text, one));
          },
          restore
        );
      },
      saveTemplate() {
        if (!storage[key]?.trim()) return active.setSaved('先填写内容，再保存模板');
        const restore = pauseEditor();
        prompt('保存为模板', '', (name) => saveAs(name, storage[key] || '', restore), {
          hint: '支持 {{标题}}、{{项目}} 和 {{agent}}',
          onCancel: restore,
        });
      },
      insertFile() {
        const restore = pauseEditor();
        pathPicker(
          one.ws,
          (path) => {
            restore();
            active.insert(codeSpan(path));
          },
          restore
        );
      },
    });
    active.cards = cards;
    updateStatus();
    change(value);
  }

  function updateStatus() {
    if (!active?.cards) return;
    const node = modal.host.querySelector('#kb-agent-status');
    if (!node) return;
    const cards = active.cards;
    const waiting = cards.filter((c) => statusOf(c) === 'waiting').length;
    const working = cards.filter((c) => statusOf(c) === 'working').length;
    const status = cards.length === 1 ? statusOf(cards[0]) : waiting ? 'waiting' : working ? 'working' : '';
    node.className = 'st s-' + status;
    node.textContent =
      !status || status === 'note' ? '' : '● ' + (cards.length > 1 ? (waiting || working) + ' ' : '') + status;
  }

  async function resumeExternal() {
    const pending = state.external;
    if (!pending) return report('没有等待接回的 Neovim 草稿');
    enter();
    modal.open('接回 Neovim', '<section class="kb-prompt">正在接回 Neovim 草稿…</section>', () => true);
    try {
      const data = await invoke('read_draft', { target: pending.target });
      if (state.external !== pending) return;
      if (data === null) {
        close();
        await openExternal(pending.target);
        return;
      }
      const cards = pending.ids.map((id) => allCards(state).find((c) => c.id === id));
      if (cards.some((c) => !c)) throw new Error('原卡片已移除，草稿文件仍保留');
      const text = data.replace(/\r?\n$/, '');
      if (data !== pending.before && text !== pending.before) {
        const target = cards.length > 1 ? state.batches : cards[0];
        const key = cards.length > 1 ? compositionId(cards) : isNote(cards[0]) ? 'body' : 'draft';
        edits.edit(state, 'Neovim 编辑', () => {
          target[key] = text;
        });
      }
      state.external = null;
      if (!(await persist())) {
        state.external = pending;
        throw new Error('无法写回磁盘，暂时保留外部文件');
      }
      await invoke('forget_draft', { target: pending.target }).catch(() => {});
      if (state.cards.includes(cards[0])) {
        openWorkspace(cards[0].ws);
        state.cur = cards[0].id;
        follow();
      }
      edit(cards);
    } catch (err) {
      close(String(err) + ' · :draftedit 重试，:draftcancel 保留内置草稿');
    }
  }

  function pathPicker(root, done, cancel) {
    enter();
    modal.open(
      '插入项目路径',
      `<section class="kb-chooser"><header><strong>插入项目路径</strong><button data-cancel>${esc(shortcut('file.cancel'))}</button></header>
      <input aria-label="相对路径" placeholder="输入文件名或子目录" spellcheck="false" />
      <div class="kb-options"></div><div class="kb-prompt-hint">Tab 进入目录 · ↑ ↓ 选择 · Enter 插入</div></section>`,
      (e) => {
        if (e.key === 'Escape') cancel();
        else if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) move(1);
        else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) move(-1);
        else if (e.key === 'Tab' || e.key === 'Enter') {
          const latest = request;
          latest.then(() => {
            if (options.isConnected && request === latest) pick(idx, e.key === 'Tab');
          });
        } else return false;
        return true;
      }
    );
    const input = modal.host.querySelector('input'),
      options = modal.host.querySelector('.kb-options');
    let rows = [],
      idx = 0,
      seq = 0,
      request;
    const move = (n) => {
      if (!rows.length) return;
      idx = (idx + n + rows.length) % rows.length;
      [...options.children].forEach((b, i) => b.setAttribute('aria-pressed', String(idx === i)));
      options.children[idx]?.scrollIntoView({ block: 'nearest' });
    };
    const pick = (i, tab) => {
      const path = rows[i] || input.value.trim();
      if (!path) return;
      if (tab) {
        input.value = path;
        request = load();
        input.focus();
      } else {
        close();
        done(path);
      }
    };
    async function load() {
      const token = ++seq;
      rows = [];
      idx = 0;
      try {
        const list = await invoke('project_paths', { root, input: input.value });
        if (token !== seq || !options.isConnected) return;
        rows = list;
        options.innerHTML =
          rows.map((x) => `<button>${esc(x)}</button>`).join('') || '<small>无匹配项，Enter 插入已输入的文本</small>';
        [...options.querySelectorAll('button')].forEach((b, i) => (b.onclick = () => pick(i, false)));
        move(0);
      } catch (err) {
        if (seq === token) options.textContent = String(err);
      }
    }
    modal.host.querySelector('[data-cancel]').onclick = cancel;
    input.oninput = () => {
      request = load();
    };
    request = load();
  }

  return { modal, updateStatus, edit, prompt, choose, close, enter, template, resumeExternal, templates: list };
}

export function activeText(state, cards) {
  if (!cards.length) return '';
  if (cards.length > 1) return state.batches[compositionId(cards)] || '';
  return isNote(cards[0]) ? cards[0].body || '' : cards[0].draft || '';
}
