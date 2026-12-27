import { builtinAgents } from '../../agent-status.js';
import { markdownField } from '../../composer.js';
import { LINEAR, isStation, watch, ranked, acknowledge, labels, roles, sessionInfo, nextStep } from './activity.js';
import { Draft, draftTarget, plan } from './drafts.js';
import { addProject } from './folders.js';
import { guide, keyboard } from './keys.js';
import { page, editorPage, issueList, detail } from './view.js';

const POLL = 3 * 60 * 1000;
const same = (a, b) => a?.issue === b?.issue && a?.workspace === b?.workspace;

export class LinearStation {
  constructor(h) {
    this.h = h;
    this.host = h.host;
    this.rows = [];
    this.filtered = [];
    this.drafts = new Map();
    this.replies = new Map();
    this.requests = new Map();
    this.agents = {};
    this.mode = 'normal';
    this.query = '';
    this.syncError = '';
    this.lastAttempt = 0;
    h.page.addEventListener('error', e => {
      if (e.target.matches?.('.ls-image img')) e.target.hidden = true;
    }, true);
    h.page.addEventListener('focusin', e => {
      if (this.visible && e.target.matches('[data-ls-search]') && e.target.readOnly) this.action('search');
    });
    h.page.addEventListener('input', e => {
      if (!this.visible || !e.target.matches('[data-ls-search]') || e.isComposing) return;
      this.filter(e.target.value);
    });
    h.page.addEventListener('compositionend', e => {
      if (this.visible && e.target.matches('[data-ls-search]')) this.filter(e.target.value);
    });
    window.addEventListener('focus', () => this.tick());
  }

  get visible() { return this.h.panel === 'linear'; }
  get state() { return this.host.state; }
  get feed() { return this.h.real.feeds.find(f => f.source === LINEAR); }
  get count() { return this.unread || 0; }
  get hasReference() {
    return !!(this.edit && (this.edit.item.body || this.edit.item.lastComment ||
      this.edit.doc === 'acceptance' && this.docs.consensus.body.trim()));
  }
  get step() { return nextStep(this.row, this.docs, this.launch); }
  get projects() { return [...this.state.workspaces, null]; }
  get available() { return this.host.agents().filter(a => a.available && builtinAgents.includes(a.id)).map(a => a.id); }
  get where() {
    if (this.edit) return this.edit.item.code + ' · ' + labels[this.edit.doc] + '.md';
    if (this.job) return '等待 Linear 授权';
    return this.row?.item.code || 'Linear';
  }
  guide() { return guide(this); }
  key(e) { return keyboard(this,e); }

  update(data) {
    this.rows = watch(data, this.state);
    this.unread = this.rows.filter(r => r.updates.length).length;
    if (!this.rows.length) { this.searching = false; this.query = ''; }
    if (this.visible && !this.edit && !this.picking) this.select();
  }

  open(run) {
    this.picking = false;
    this.searching = false;
    this.query = '';
    this.expanded = false;
    this.fresh = false;
    this.selected = run?.issue || this.state.linearCurrent;
    this.historyId = run?.id;
    this.syncAgents();
    this.select();
    this.tick();
  }

  close() {
    this.unmount();
    this.picking = this.searching = false;
  }

  syncAgents() {
    const available = this.available;
    for (const role of roles) {
      const choices = [this.agents[role], this.state.linearAgents?.[role], this.h.spec?.opts.agent, 'codex'];
      this.agents[role] = choices.find(id => available.includes(id)) || available[0] || '';
    }
  }

  tick() {
    if (!this.h.registry.active.some(isStation)) return;
    if (this.feed?.connected && !this.busy && Date.now() - Math.max(this.lastAttempt, this.feed.at) >= POLL)
      this.sync('sync');
    if (!this.visible || this.edit || this.picking || this.h.dialog.open) return;
    const watched = new Set(this.rows.map(r => r.launches[0]).filter(Boolean));
    if (this.launch) watched.add(this.launch);
    const changes = [...watched].flatMap(launch => roles.map(role => {
      const info = sessionInfo(launch, role, this.host);
      const event = info.card && this.host.sessionEvent(info.card);
      return [info.card?.sid, info.status, info.label, event, info.warning && info.card?.preview];
    }));
    const stamp = JSON.stringify([Math.floor(Date.now() / 60000), changes, this.available]);
    if (this.stamp !== stamp) {
      this.stamp = stamp;
      this.syncAgents();
      this.select();
      this.paint();
    }
  }

  async sync(op) {
    if (this.busy || (op === 'sync' && !this.feed?.connected)) return;
    this.busy = op;
    this.lastAttempt = Date.now();
    this.syncError = '';
    if (op === 'connect') this.job = crypto.randomUUID();
    this.paint();
    this.host.render();
    try {
      const result = this.job ? await this.h.rpc('connectLinear', { job:this.job }) :
        await this.h.rpc('sync', {config:{source:LINEAR}});
      await this.h.refresh();
      if (op === 'connect' && result?.remembered === false && this.visible)
        this.h.notice('钥匙串不可用，本次授权仅在应用运行期间有效。', true);
    } catch (error) {
      if (!this.cancelled) this.syncError = error?.message || String(error);
    } finally {
      this.job = this.busy = '';
      this.cancelled = false;
      this.paint();
      this.host.render();
    }
  }

  select(id = this.selected) {
    if (this.sortedRows !== this.rows || this.sortedQuery !== this.query || this.sortedStamp !== this.stamp) {
      this.sortedRows = this.rows;
      this.sortedQuery = this.query;
      this.sortedStamp = this.stamp;
      this.filtered = ranked(this.rows, this.host, this.query);
    }
    const row = this.filtered.find(r => r.id === id) || this.filtered[0];
    if (row?.id !== this.selected) {
      this.fresh = this.expanded = false;
      this.historyId = '';
    }
    this.row = row;
    if (row?.removed) this.fresh = false;
    this.selected = row?.id;
    if (row && !this.searching) this.state.linearCurrent = row.id;
    this.launch = !this.fresh && row?.launches.length ?
      row.launches.find(l => l.id === this.historyId) || row.launches[0] : null;
    const target = !this.launch && draftTarget(row, this.state, this.h.routing);
    if (!same(this.target, target)) {
      this.target = target;
      this.docs = null;
      this.docError = '';
      this.loading = null;
      if (target) this.loadDocs();
    }
    if (this.launch) this.reports();
  }

  async loadDocs() {
    const target = this.target;
    if (!target || this.loading) return this.loading;
    this.docError = '';
    const id = JSON.stringify(target);
    const load = async () => {
      try {
        let docs = this.drafts.get(id);
        if (!docs) {
          const saved = await this.h.rpc('linearDocs', {target});
          if (target !== this.target) return;
          docs = Object.fromEntries(['consensus','acceptance'].map(doc =>
            [doc,new Draft(target,doc,saved[doc],args => this.h.rpc('saveLinearDoc', args))]));
          this.drafts.set(id, docs);
          // Retain unsaved edits, but don't keep the whole workspace in memory.
          if (this.drafts.size > 20) {
            const previous = [...this.drafts].find(([k,v]) => k !== id && Object.values(v).every(d => !d.dirty && !d.pending));
            if (previous) this.drafts.delete(previous[0]);
          }
        }
        if (this.target === target) this.docs = docs;
      } catch (e) {
        if (target === this.target) this.docError = String(e);
      } finally {
        if (target === this.target) {
          this.loading = null;
          this.paint();
          if (this.visible) this.host.render();
        }
      }
    };
    this.loading = Promise.resolve().then(load);
    return this.loading;
  }

  reports() {
    for (const role of roles) {
      const {card,status,leg} = sessionInfo(this.launch,role,this.host);
      if (!card || !leg.startedAt) continue;
      const stamp = JSON.stringify([card.sid, status, this.host.sessionEvent(card)]);
      if (this.replies.get(leg.card)?.stamp === stamp) continue;
      const data = { stamp, text: '' };
      this.replies.set(leg.card, data);
      if (card.sid && ['done','interrupted','exited','saved','idle','waiting','error'].includes(status)) {
        this.host.invoke('latest_reply', {agent:leg.agent, sid:card.sid}).then(text => {
          data.text = text.slice(0,12000) + (text.length > 12000 ? '\n…进入会话查看完整回复' : '');
          if (this.launch?.[role].card === leg.card && this.replies.get(leg.card) === data) this.paint();
        }).catch(() => {
          if (status === 'done') data.text = '本轮已结束。进入会话查看完整回复。';
          if (this.launch?.[role].card === leg.card) this.paint();
        });
      }
    }
  }

  filter(text) {
    this.query = text;
    this.select('');
    this.paint(true);
    this.host.render();
  }

  paint(scroll = false) {
    if (!this.visible || this.edit) return;
    const root = this.h.page;
    const active = root.contains(document.activeElement) ? document.activeElement : null;
    const oldList = root.querySelector('[data-ls-list]');
    const oldMain = root.querySelector('[data-ls-detail]');
    const shell = page(this, true);
    const typing = this.searching && active?.matches('[data-ls-search]') && !active.readOnly && this.rows.length;
    const redraw = !typing && root.firstElementChild?.frame !== shell;
    // Replacing the input mid-composition would lose marked text. Reconcile
    // the header when leaving search, even if the query ended up empty.
    const top = oldList?.scrollTop || 0, left = oldList?.scrollLeft || 0;
    const y = scroll ? 0 : oldMain?.scrollTop || 0;
    if (redraw) {
      root.innerHTML = shell;
      root.firstElementChild.frame = shell;
    } else if (typing) root.firstElementChild.frame = null;

    const list = root.querySelector('[data-ls-list]');
    if (list) {
      // Navigation changes just the two affected rows. Only replacing the
      // list on a new ranking also keeps scroll and keyboard focus stable.
      const changed = list.model !== this.filtered;
      let reveal = scroll || !oldList;
      if (changed) {
        if (!reveal && !redraw && list.current) {
          const rect = list.current.getBoundingClientRect(), bounds = list.getBoundingClientRect();
          reveal = rect.bottom > bounds.top && rect.top < bounds.bottom &&
            rect.right > bounds.left && rect.left < bounds.right;
        }
        list.innerHTML = issueList(this);
        list.model = this.filtered;
        list.current = list.querySelector('.on');
        list.scrollTop = top;
        list.scrollLeft = left;
      } else if (list.current?.dataset.id !== this.selected) {
        list.current?.classList.remove('on');
        list.current?.setAttribute('aria-current','false');
        list.current = list.children[this.filtered.indexOf(this.row)];
        list.current?.classList.add('on');
        list.current?.setAttribute('aria-current','true');
      }
      const main = root.querySelector('[data-ls-detail]');
      const content = detail(this);
      if (main.lastHTML !== content) {
        main.innerHTML = content;
        main.lastHTML = content;
        main.scrollTop = y;
      } else if (scroll) main.scrollTop = 0;
      if (reveal) list.current?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    if (active?.dataset.op && !this.picking) {
      if (active.dataset.op === 'pick' && scroll) list?.current?.focus({preventScroll:true});
      else if (!active.isConnected) {
        const buttons = [...root.querySelectorAll('[data-op]')];
        buttons.find(b => b.dataset.op === active.dataset.op && b.dataset.id === active.dataset.id)?.focus({preventScroll:true});
      }
    }
    if (this.picking) {
      const picked = root.querySelector('.ls-picker .on');
      picked?.focus({preventScroll:true});
      picked?.scrollIntoView({block:'nearest'});
    }
    if (this.searching) root.querySelector('[data-ls-search]')?.focus({preventScroll:true});
  }

  seen() {
    if (!this.row?.updates.length) return;
    acknowledge(this.state,this.row);
    this.update(this.h.real);
  }
  startEdit(doc, fromEditor = false) {
    const draft = this.docs[doc];
    if (!fromEditor) this.seen();
    this.edit = {doc, item:this.row.item, draft};
    const root = this.h.page;
    root.innerHTML = editorPage(this, doc);
    const reference = root.querySelector('[data-ls-reference]');
    const referenceFocus = on => {
      this.referencing = on;
      if (this.edit) this.host.render();
    };
    reference?.addEventListener('focus', () => referenceFocus(true));
    reference?.addEventListener('blur', () => referenceFocus(false));
    const update = () => {
      if (this.edit?.draft !== draft) return;
      const status = root.querySelector('[data-save]');
      status.textContent = draft.error || (draft.pending ? '保存中…' : draft.dirty ? '待保存' : draft.body ? '已保存到本机' : '本机自动保存');
      status.classList.toggle('warn',!!draft.error);
      root.querySelector('[data-count]').textContent = draft.body.length + ' 字符';
    };
    draft.notify = update;
    this.field = markdownField(root.querySelector('.ls-editor'), {
      title: labels[doc]+'.md', value: draft.body, changed: value => draft.set(value),
      modeChanged: mode => {
        this.mode = mode;
        root.querySelector('[data-mode]').textContent = mode.toUpperCase();
        this.host.render();
      },
      write: () => draft.flush().catch(update),
      reference: reference ? () => this.action('reference') : undefined,
      close: () => this.action('finish'), next: () => this.action('next'),
    });
    update();
    this.host.render();
  }

  unmount() {
    if (!this.edit) return;
    const {draft} = this.edit;
    draft.notify = null;
    draft.flush().catch(e => this.h.notice(e,true));
    this.field?.destroy();
    this.field = this.edit = null;
    this.referencing = false;
  }
  async finish(next, exit) {
    const editing = this.edit;
    if (!editing || this.finishing) return;
    this.finishing = true;
    try {
      await editing.draft.flush();
      if (this.edit !== editing || editing.draft.dirty) return;
      this.unmount();
      if (exit) return this.h.exit();
      this.expanded = false;
      this.select();
      if (this.row?.id !== editing.item.id || this.row?.removed) {
        this.h.notice(editing.item.code + ' 已离开当前列表，草稿已保存在本机。');
      }
      if (next && editing.doc === 'consensus' && this.docs && this.row?.id === editing.item.id) this.startEdit('acceptance', true);
      else this.paint();
    } finally { this.finishing = false; }
  }

  project(path) {
    if (!this.row || this.launch || this.row.removed) return;
    this.state.linearProjects ||= {};
    this.state.linearProjects[this.row.id] = path;
    this.picking = false;
    this.select();
    this.paint();
  }
  choose(index) {
    const project = this.projects[index];
    if (project) return this.project(project.path);
    this.picking = false;
    this.paint();
    const issue = this.row.id;
    const checkIssue = () => {
      if (issue !== this.row?.id || this.row.removed || this.launch) throw new Error('Issue 已变化，请重新选择项目。');
    };
    addProject(this.h, async input => {
      checkIssue();
      const path = await this.host.addWorkspace(input);
      checkIssue();
      this.project(path);
      await this.host.flush();
    });
  }

  async send(listener = false) {
    if (this.sending || !this.row) return;
    if (listener && (!this.launch?.work.startedAt || this.launch.check.startedAt)) return;
    if (!listener && this.launch) return;
    // If both the IPC response and the follow-up read fail, repeating the
    // same request must still refer to the original server-side reservation.
    const payload = listener ? null : plan('',this.row,this.target,this.docs,this.agents);
    const key = payload && JSON.stringify(payload);
    const id = listener ? this.launch.id : this.requests.get(key) || crypto.randomUUID();
    if (payload) this.requests.set(key, id);
    const input = listener ? {id} : {plan:{ ...payload, id }};
    this.sending = true;
    this.paint();
    this.h.acting = true;
    try {
      await this.host.flush();
      const result = await this.h.rpc(listener ? 'startListener' : 'launchLinear',input);
      this.fresh = false;
      this.historyId = result.id;
      await this.h.refresh();
      if (payload) this.requests.delete(key);
      await this.host.flush();
      if (result.error) this.h.notice(result.error, true);
    } catch (error) {
      // An IPC failure after a spawn is ambiguous. Recover identities from
      // the original request, never retry using another pair of cards.
      await this.h.refresh().catch(() => {});
      if (this.h.real.launches?.some(l => l.id === id)) {
        if (payload) this.requests.delete(key);
        this.fresh = false;
        this.historyId = id;
        this.select();
      }
      throw error;
    } finally {
      this.sending = this.h.acting = false;
    }
  }

  back() {
    if (this.edit) return this.action('finish');
    if (this.job) return this.action('cancel');
    if (this.picking) this.picking = false;
    else if (this.query || this.searching) return this.action('clear');
    else if (this.expanded) this.expanded = false;
    else if (this.fresh) this.fresh = false;
    else { this.h.exit(); return; }
    this.select(); this.paint(); this.host.render();
  }

  async action(op, data = {}) {
    if (!this.visible || this.h.dialog.open || this.sending) return;
    this.h.toast.hidden = true;
    if (this.edit) {
      if (op === 'reference') return this.h.page.querySelector('[data-ls-reference]')?.focus({preventScroll:true});
      if (op === 'resume-edit') return this.field?.focus();
      if (this.referencing && ['scroll-down','scroll-up','line-down','line-up'].includes(op)) {
        const el = this.h.page.querySelector('[data-ls-reference]');
        el.scrollTop += (op.endsWith('up') ? -1 : 1) * (op.startsWith('line') ? 36 : el.clientHeight * .6);
        return;
      }
      if (!['finish','next','back','exit'].includes(op)) return;
    }
    if (this.picking && !['choose','down','up','back'].includes(op)) return;
    try {
      if (op === 'back') return this.back();
      if (op === 'copy-link') {
        await navigator.clipboard.writeText(data.url);
        this.h.notice('已复制链接');
        return;
      }
      if (['finish','next','exit'].includes(op)) return await this.finish(op === 'next', op === 'exit');
      if (op === 'connect' || op === 'sync') return this.sync(op);
      if (op === 'cancel' && this.job) {
        this.cancelled = true;
        await this.h.rpc('cancelLinear', {job:this.job});
        return;
      }
      if (op === 'disconnect' && this.feed && !this.busy) {
        this.h.ask('断开 Linear', '<p>将移除本机的授权和 Issue 缓存。保留 Markdown、已启动的会话和它们使用的快照。</p>',
          '断开 ⌘↵', async () => {
            await this.h.rpc('disconnect',{source:LINEAR});
            delete this.state.linearWatch;
            this.syncError = '';
            this.query = ''; this.searching = false;
            await this.h.refresh();
          }, true);
        return;
      }
      if (op === 'scroll-up' || op === 'scroll-down') {
        const main = this.h.page.querySelector('[data-ls-detail]');
        if (main) main.scrollTop += (op === 'scroll-up' ? -1 : 1) * main.clientHeight * 0.6;
        return;
      }
      if (op === 'down' || op === 'up') {
        const step = op === 'down' ? 1 : -1;
        if (this.picking) this.pickAt = Math.min(this.projects.length - 1, Math.max(0,this.pickAt + step));
        else {
          const row = this.filtered[this.filtered.indexOf(this.row) + step];
          if (row) this.select(row.id);
        }
      } else if (op === 'pick') {
        this.searching = false;
        this.select(data.id);
      } else if (op === 'choose' && this.picking) {
        this.choose(Number(data.index ?? this.pickAt));
      } else if (op === 'search' && this.rows.length) {
        if (!this.searching) this.searchStart = this.selected;
        this.searching = true;
      } else if (op === 'located' || op === 'clear') {
        const id = op === 'clear' && this.searching ? this.searchStart : this.selected;
        this.searching = false;
        if (op === 'clear') this.query = '';
        this.select(id);
      } else if (!this.row) return;
      else if (op === 'seen') this.seen();
      else if (op === 'original' && !this.row.removed) {
        const { id, version } = this.row.item;
        await this.h.rpc('original', {id,version});
      } else if (op === 'expand') this.expanded = !this.expanded;
      else if (this.launch) {
        if (op === 'work-session' || op === 'check-session') {
          const role = op.split('-')[0];
          const {card,leg} = sessionInfo(this.launch,role,this.host);
          if (!card || !leg.startedAt) throw new Error('尚未启动这个会话。');
          this.h.exit();
          if (card.archivedAt || !card.sid && this.host.status(card) === 'exited') this.host.read(card);
          else await this.host.terminal(card.id, false);
          return;
        }
        if (op === 'canvas') {
          const c = this.host.byId(this.launch.work.card) || this.host.byId(this.launch.check.card);
          if (!c) throw new Error('画布上没有这次流程的会话卡。');
          const run = {card:c.id, id:this.launch.id};
          this.h.exit();
          this.host.canvas(run);
          return;
        }
        if (op === 'new' && !this.row.removed) {
          this.fresh = true;
          this.select();
        }
        if (op === 'listener') await this.send(true);
        if (op === 'older' || op === 'newer') {
          const list = this.row.launches;
          const other = list[list.indexOf(this.launch) + (op === 'older' ? 1 : -1)];
          if (other) { this.historyId = other.id; this.select(); }
        }
      } else if (!this.row.removed) {
        if (op === 'reload') await this.loadDocs();
        if (op === 'project' || (!this.target && ['consensus','acceptance'].includes(op))) {
          if (!this.state.workspaces.length) return this.choose(0);
          this.picking = true;
          this.pickAt = Math.max(0,this.projects.findIndex(ws => ws?.path === this.target?.workspace));
        } else if (roles.includes(op)) {
          const list = this.available;
          if (!list.length) throw new Error('需要安装可接收首条提示的 Agent CLI。');
          this.agents[op] = list[(list.indexOf(this.agents[op]) + 1) % list.length];
          this.state.linearAgents = {...this.agents};
          if (list.length === 1) this.h.notice('已选择本机唯一可用的 Agent。');
        } else if (op === 'consensus' || op === 'acceptance') {
          const target = this.target;
          if (!this.docs) await this.loadDocs();
          if (!this.visible || this.target !== target || this.edit) return;
          if (!this.docs) throw new Error(this.docError || '请先选择项目');
          this.searching = false;
          return this.startEdit(op);
        } else if (op === 'ready') {
          this.h.page.querySelector('.ls-runline')?.scrollIntoView({block:'nearest'});
          this.h.notice('按 ⌘Enter 启动执行和验收会话。');
        } else if (op === 'launch') {
          if (this.step !== 'launch') return this.action(this.step);
          await this.send();
        }
      }
      this.paint(['pick','down','up','clear','located','new','older','newer','launch'].includes(op));
    } catch (e) {
      this.paint();
      if (!this.edit?.draft.error) this.h.notice(e?.message || e,true);
      this.field?.focus();
    } finally {
      if (this.visible) this.host.render();
    }
  }
}
