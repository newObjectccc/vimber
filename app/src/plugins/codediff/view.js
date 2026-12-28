import { button, blank, bar, fileRow, shell, tools, code, footer, locationNote } from './render.js';
import { branchLabel, groups, SCOPES, parseReview, undoStage, visibleName } from './model.js';
import { act, choose, dialogKey } from './operations.js';
import { browse, history } from './repository.js';
import './style.css';
import './repository.css';

const clamp = (n, length) => Math.max(0, Math.min(n, length-1));

export class Codediff {
  constructor(host) {
    this.h = host;
    this.el = document.createElement('section');
    this.el.className = 'cd';
    this.el.setAttribute('aria-label', 'Codediff');
    host.page.replaceChildren(this.el);
    this.$ = s => this.el.querySelector('.cd-'+s);
    this.version = 0;
    this.resize = new ResizeObserver(() => {
      if (this.patch && this.split !== this.isSplit()) this.drawPatch(true);
    });
    this.el.addEventListener('click', e => {
      const b = e.target.closest('[data-cd]');
      if (b) {
        if (e.detail) b.blur();
        this.click(b.dataset);
      } else if (e.target.closest('.cd-code')) {
        const line = e.target.closest('.cd-line');
        this.pane(true);
        if (line) this.moveLine(this.lines.indexOf(line),false);
      }
    });
  }

  start(card) {
    this.h.diffCard = this.card = card;
    this.target = this.origin = this.picker = null;
    this.h.toast.hidden = true;
    this.scope = 'work'; this.path = ''; this.filter = '';
    this.keys = ''; this.inCode = false; this.full = false;
    this.searching = false; this.index = 0; this.file = null; this.rows = [];
    this.status = this.patch = this.data = null;
    this.lines = []; this.at = 0; this.hunk = 0;
    this.el.className = 'cd';
    this.el.innerHTML = shell(card && this.h.host.title(card), card?.agent, this.h.spec);
    this.resize.disconnect();
    this.resize.observe(this.$('detail'));
    // WebKit may otherwise leave keyboard focus on the now-hidden
    // sidebar menu item that opened this view.
    this.focus();
    const search = this.$('query input');
    search.addEventListener('input', () => { this.filter = search.value; this.list(); });
    this.$('code').addEventListener('scroll', () => {
      if (!this.scrollFrame) this.scrollFrame = requestAnimationFrame(() => {
        this.scrollFrame = 0; this.followScroll();
      });
    }, { passive:true });
    void this.reload();
  }

  destroy() {
    this.version++;
    this.picker = null;
    this.next = null;
    this.resize.disconnect();
    cancelAnimationFrame(this.scrollFrame);
    this.el.remove();
  }

  rpc(kind, args = {}) {
    return this.h.rpc('codediff', { card:this.card.id, action:{ kind, ...args } });
  }

  where() {
    if (!this.card) return '选择会话';
    const s = this.status;
    const location = s && (s.root ? this.h.host.tilde(s.root) : branchLabel(s.branch,s.head));
    return [this.h.host.title(this.card), location && (this.path ? location+'/'+visibleName(this.path) : location),
      this.status?.busy ? 'Git 操作未结束' : ''].filter(Boolean).join(' · ');
  }

  guide() {
    const guide = (name,keys) => ({name, color:'blue', keys});
    if (this.h.dialog.open) {
      if (this.dialog === 'choose') return guide('SESSION',[['↑ ↓','选择'],['Enter','查看改动'],['Esc','取消']]);
      if (this.dialog === 'repository') {
        const navigation = this.picker?.searching
          ? [['⌥ ← →','换列表'],['Esc','回到列表']]
          : [['w','工作树'],['b','本地分支'],['/','搜索'],['Esc','关闭']];
        return guide('GIT',[['↑ ↓','选择'],['Enter','查看'],['⇧Enter','对比 main'],['⌥Enter','核对切换'],...navigation]);
      }
      if (this.dialog === 'history') return guide('LOG',[['Ctrl u/d','滚动'],['Esc','返回']]);
      return guide('GIT',this.h.submitting ? [['…','Git 处理中']] :
        [['⌘Enter',this.dialog],['Ctrl u/d','查看详情'],['Esc','取消']]);
    }
    if (this.searching) return guide('FILTER',[['↑ ↓','选择'],['Enter','查看文件'],['Esc','清除筛选']]);
    if (this.keys) return guide('DIFF',[[this.keys === 'g' ? 'g' : 'c',this.keys === 'g' ? '到开头' : '跳到相邻改块'],['Esc','取消']]);
    if (this.loading || this.busy) return guide('DIFF',[['…',this.busy || '读取本地 Git']]);
    const back = this.filter ? '清除筛选' : this.origin ? '回会话' : '画布';
    if (!this.status) return guide('DIFF',[['b','选会话'],['r','刷新'],['Esc',back],['?','帮助']]);
    const places = [['w','工作树'],['B','分支'],['4','对比 main']];
    if (!this.rows.length) return guide('DIFF',[['b','选会话'],...places,['r','刷新'],
      ...(!this.status.readOnly && !this.status.busy ? [['p P','拉取 / 推送']] : []),['Esc',back],['?','帮助']]);
    const stage = !this.status.readOnly && this.file && this.scope !== 'session' && !this.status.busy && this.patch &&
      !this.file.submodule && !this.data.tooLong && (this.undo || this.patch.kind !== 'protected');
    const keys = this.inCode ? [['j k','逐行'],['⌃d ⌃u','半页'],['[c ]c','改块'],['J K','切文件'],['v','视图']] :
      [['j k','选文件'],['Enter','看代码'],['/','筛选'],...places];
    if (stage) {
      keys.push(['s',this.undo ? '取消暂存' : '暂存文件']);
      if (this.activePatch.hunks) keys.push(['S',this.undo ? '撤出改块' : '暂存改块']);
    }
    if (!this.inCode && !this.status.readOnly && !this.status.busy) keys.push(['c','提交'],['p P','拉取 / 推送']);
    if (this.status.comparison?.count) keys.push(['L','提交记录']);
    if (this.scope === 'session' && this.inCode) keys.push(['1','工作区']);
    keys.push(['r','刷新'],['Esc',this.inCode ? '文件' : back],['?','帮助']);
    return guide(this.inCode ? 'CODE' : 'DIFF',keys);
  }

  help() {
    return [
      ['b  /  r','切换会话 · 按文件路径筛选 · 刷新本地改动'],
      ['1  2  3','工作区全部未提交 · 本会话相关 · 所有已暂存'],
      ['w  B','浏览工作树 · 管理本地分支，搜索名称、路径或提交号'],
      ['4  L','与 main 对比已提交改动 · 最近的分支提交'],
      ['工作树与分支','搜索时按 Esc 回到列表。w 看工作树，b 看本地分支，/ 继续搜索，Esc 关闭。'],
      ['查看与对比','Enter 查看，Shift Enter 对比 main。查看不会切换分支，Esc 回原会话。'],
      ['新建与切换','选中未检出的分支按 ⌥Enter 预览切换，核对分支和目录后按 ⌘Enter。'],
      ['j k  gg G','选择文件或逐行读代码 · 到开头或末尾'],
      ['Enter l  h Tab','进入代码 · 回文件栏 · 切换焦点'],
      ['J K  ⌃d ⌃u','切文件 · 下翻或上翻半页'],
      ['本会话','该文件有成功的编辑记录。其他会话也可能改过同一文件。'],
      ['[c ]c  n N','上一个或下一个改块 · 下一个或上一个改块'],
      ['v  f','并排或统一显示 · 展开代码区'],
      ['s  S','暂存文件或当前改块 · 在暂存区按相同按键撤出'],
      ['c  ⌘Enter','核对全部已暂存文件并写说明 · 确认提交'],
      ['p  P','拉取（仅快进） · 推送（先核对远端和分支）'],
      ['Esc  q','逐层返回 · 回画布'],
    ];
  }

  async reload() {
    const id = ++this.version;
    this.loading = true;
    this.next = this.patch = null;
    this.h.host.guide();
    try {
      if (!this.card) return this.empty('先选一个会话','按 b 选择要查看的会话，或回到画布选中会话卡后打开。');
      if (!this.status) this.$('code').innerHTML = blank('正在读取改动…');
      await this.h.host.flush();
      if (this.version !== id) return;
      const status = await this.rpc('list',{target:this.target,preview:this.scope,path:this.path || null});
      if (this.version !== id) return;
      this.status = status;
      this.sets = groups(status);
      const loc = status.location;
      this.$('actions').innerHTML = status.readOnly ?
        button('origin','回到会话 · '+branchLabel(loc.sessionBranch,loc.sessionHead),'Esc','back','cd-origin') :
        button('pull','拉取','p','pull')+button('push','推送','P','push')+
          button('commit','提交'+(this.sets.staged.length ? ' '+this.sets.staged.length : ''),'c','commit','cd-primary');
      this.$('location').hidden = !status.readOnly;
      this.$('location').innerHTML = status.readOnly ? locationNote(status,this.h.host.tilde) : '';
      this.list();
    } catch (e) {
      if (this.version === id) this.empty(String(e),this.origin?'按 Esc 回到会话，或重新选择工作树和分支。':'按 r 重试，或按 b 切换会话。');
    } finally {
      if (this.version === id) { this.loading = false; this.h.host.guide(); }
    }
  }

  empty(title, detail) {
    this.status = this.file = this.data = this.patch = null;
    this.rows = []; this.lines = []; this.inCode = false;
    this.searching = false; this.filter = '';
    this.$('query').hidden = true; this.$('query input').value = '';
    this.el.classList.add('cd-empty');
    this.$('location').hidden = true;
    this.focus();
    this.$('belt').innerHTML = this.$('actions').innerHTML = this.$('tools').innerHTML = this.$('foot').innerHTML = '';
    this.$('code').innerHTML = blank(title, detail, this.card ? 'alert':'branch') +
      `<div class="cd-center">${this.origin ? button('origin','回到会话','Esc','back','cd-primary')+button('trees','工作树','w','layers')+button('branches','分支','B','branch') : button('choose','选择会话','b','layers','cd-primary')}${this.card ? button('reload','刷新','r','sync') : ''}</div>`;
  }

  list() {
    const s = this.status;
    if (!s) return;
    const q = this.filter.trim().toLowerCase();
    this.rows = this.sets[this.scope].filter(f => !q || [f.path,f.old].some(p => p?.toLowerCase().includes(q)));
    const i = this.rows.findIndex(f=>f.path === this.path);
    this.index = i >= 0 ? i : clamp(this.index || 0,this.rows.length);
    this.el.classList.remove('cd-empty');
    this.$('belt').innerHTML = bar(s,this.sets,this.scope,this.h.host.tilde);
    this.$('files-count').textContent = this.rows.length;
    this.$('files').innerHTML = this.rows.map((f,k) => fileRow(f,this.scope,s.private,k,k === this.index)).join('');
    const n = this.sets.work.filter(f => f.related).length;
    const explanation = s.comparison ? '共同祖先 '+s.base.slice(0,8)+' → '+s.head.slice(0,8) :
      s.busy ? 'Git 操作未结束 · 只读' : s.readOnly ? '独立审阅 · 不改变会话目录' :
      this.scope === 'session' && s.base ? `从 ${s.base.slice(0,8)} 对比到工作树，包含已提交改动` :
      s.private ? '会话独立工作树' : n ? `本会话编辑过 ${n} 个文件` :
      this.sets.session.length ? `可回看 ${this.sets.session.length} 个会话文件` :
      s.logFound ? '未匹配到本会话的编辑记录' : '暂无可核实的会话编辑记录';
    this.$('info').textContent = explanation + (s.partial ? ' · 仅近期' : '');
    this.$('info').title = s.readOnly ? explanation : '标记表示该会话曾编辑文件，其他会话也可能改了同一文件。直接通过终端写入的改动可能没有标记。';
    this.select(this.index,false,true);
  }

  select(n, enter=false, refresh=false) {
    const index = clamp(n,this.rows.length);
    if (!refresh && this.file && this.file === this.rows[index]) {
      if (enter) this.pane(true);
      return;
    }
    this.index = index;
    this.file = this.rows[this.index];
    this.path = this.file?.path || '';
    this.next = this.patch = this.data = null;
    this.lines = []; this.at = this.hunk = 0;
    this.$('foot').replaceChildren();
    const first = this.status.preview;
    this.status.preview = null;
    if (!this.file) {
      this.$('files').removeAttribute('aria-activedescendant');
      this.pane(false);
      this.$('tools').replaceChildren();
      const s = this.status;
      const ahead = s.location?.ahead;
      const empty = this.filter ? ['没有匹配的文件','按 Esc 清除筛选'] :
        s.comparison ? [ahead?'没有文件差异':'没有待合入 main 的提交',ahead?'提交之间的改动已相互抵消。':'main 已包含这个分支的提交。此处不包含未提交改动。'] :
        this.scope === 'session' ? ['没有匹配的会话改动','按 1 查看工作区全部未提交改动。终端写入不一定有编辑记录。'] :
        this.scope === 'staged' ? ['还没有暂存改动',s.readOnly?'按 1 查看该工作树的改动。':'按 1 回工作区，用 s 暂存文件或用 S 暂存改块。'] :
        ['工作区干净',ahead ? `有 ${ahead} 个提交尚未进入 main。` :
          this.sets.session.length ? '按 2 回看会话中的已提交改动。' : '这个目录没有未提交改动。'];
      const actions = !this.filter && this.scope === 'work' ?
        (ahead ? button('compare','对比 main','4','diff','cd-primary') : button('trees','查看工作树','w','layers')+button('branches','管理分支','B','branch')) : '';
      this.$('code').innerHTML = blank(...empty,this.filter ? 'search':'check')+(actions?`<div class="cd-center">${actions}</div>`:'');
      return;
    }
    if (enter) this.pane(true);
    const list = this.$('files');
    list.querySelector('[aria-selected=true]')?.setAttribute('aria-selected','false');
    const row = list.children[this.index];
    row.setAttribute('aria-selected','true');
    list.setAttribute('aria-activedescendant',row.id);
    row.scrollIntoView({block:'nearest'});
    if (first?.path === this.path) {
      this.showPatch(first.patch);
      return;
    }
    this.$('code').replaceChildren();
    this.$('tools').innerHTML = tools(this.file,null,null,this.isSplit(),this.full);
    this.next = {target:this.target,scope:this.scope,path:this.path,token:this.status.token};
    this.h.host.guide();
    void this.preview();
  }

  // Keep one Git read in flight, collapsing key repeats to the newest path.
  async preview() {
    if (this.reading) return;
    this.reading = true;
    while (this.next && this.el.isConnected) {
      const request = this.next, id = this.version;
      this.next = null;
      const current = () => !this.next && id === this.version && this.el.isConnected &&
        request.path === this.path && request.scope === this.scope;
      const timer = setTimeout(() => { if (current()) this.$('code').innerHTML = blank('读取差异…'); },180);
      try {
        const patch = await this.rpc('patch',request);
        if (!current()) continue;
        this.showPatch(patch);
      } catch (e) {
        if (current()) this.$('code').innerHTML = blank(String(e),'按 r 刷新改动列表。','alert');
      } finally { clearTimeout(timer); }
    }
    this.reading = false;
    if (this.el.isConnected) this.h.host.guide();
  }

  isSplit() { return this.layout ?? this.$('detail').clientWidth >= 820; }
  get onIndex() {
    return !!this.data?.layers && this.hunk >= this.data.layers[0].hunks.length && this.hunk < this.data.hunks.length;
  }
  get activePatch() { return this.onIndex ? this.patch.cached : this.patch; }
  get activeScope() { return this.scope === 'work' && this.onIndex ? 'staged' : this.scope; }
  get activeHunk() { return this.hunk - (this.onIndex ? this.data.layers[0].hunks.length : 0); }
  get undo() { return undoStage(this.file,this.activeScope); }

  showPatch(patch) {
    this.patch = patch;
    this.data = parseReview(patch);
    this.drawPatch(false);
  }

  drawFooter() {
    this.$('foot').innerHTML = footer(this.file,this.activeScope,this.activePatch,this.data,this.status);
  }

  drawPatch(keep) {
    const el = this.$('code');
    this.split = this.isSplit();
    this.$('tools').innerHTML = tools(this.file,this.patch,this.data,this.split,this.full);
    this.drawFooter();
    el.classList.toggle('cd-split',this.split);
    el.innerHTML = code(this.patch,this.data,this.split,this.file);
    el.scrollTop = 0;
    this.lines = [...el.querySelectorAll('.cd-line')];
    if (keep) this.jump(this.hunk);
    else this.moveLine(0,false);
  }

  focus() {
    if (this.searching || this.h.dialog.open || !this.el.isConnected) return;
    const target = this.inCode || this.el.classList.contains('cd-empty') ? 'code' : 'files';
    this.$(target).focus({preventScroll:true});
  }

  pane(active) {
    this.inCode = !!(active && this.file);
    this.el.classList.toggle('cd-reading', this.inCode);
    if (!this.inCode && this.full) this.expand(false);
    this.focus();
    this.h.host.guide();
  }
  expand(on) {
    this.full = on;
    this.el.classList.toggle('cd-wide',on);
    if (on) this.pane(true);
    if (this.file) this.$('tools').innerHTML = tools(this.file,this.patch,this.data,this.split,on);
  }

  moveLine(n, scroll = true) {
    if (!this.lines.length) return;
    this.lines[this.at]?.classList.remove('cd-current');
    this.at = clamp(n,this.lines.length);
    const line = this.lines[this.at], section = line.parentElement;
    line.classList.add('cd-current');
    const wasIndex = this.onIndex;
    this.hunk = Number(section.dataset.hunk);
    if (wasIndex !== this.onIndex) {
      this.drawFooter();
      this.h.host.guide();
    }
    this.$('code').querySelector('.cd-active')?.classList.remove('cd-active');
    section.classList.add('cd-active');
    this.$('progress').textContent = (this.hunk+1)+' / '+this.data.hunks.length;
    if (scroll) line.scrollIntoView({ block:'nearest' });
  }

  followScroll() {
    const line = this.lines[this.at];
    if (!line) return;
    const view = this.$('code').getBoundingClientRect(), box = line.getBoundingClientRect();
    if (box.bottom > view.top && box.top < view.bottom) return;
    // Keep hunk actions tied to visible code after wheel or trackpad scrolling.
    let lo=0, hi=this.lines.length-1;
    while (lo < hi) {
      const mid=(lo+hi)>>1;
      if (this.lines[mid].getBoundingClientRect().bottom <= view.top+1) lo=mid+1;
      else hi=mid;
    }
    this.moveLine(lo,false);
  }

  jump(n) {
    if (!this.lines.length) return;
    const i = clamp(n,this.data.hunks.length);
    const section = this.$('code').querySelector(`[data-hunk="${i}"]`);
    const first = section.querySelector('.cd-add,.cd-del')?.parentElement || section.querySelector('.cd-line');
    section.scrollIntoView({block:'start'});
    this.moveLine(this.lines.indexOf(first));
  }

  search(start) {
    if (!this.status) return;
    this.pane(false);
    const input = this.$('query input');
    this.searching = start;
    if (!start) {
      input.blur();
      this.focus();
      input.value = this.filter = '';
      this.list();
    }
    this.$('query').hidden = !start;
    if (start) { input.focus(); input.select(); }
    this.h.host.guide();
  }

  // An inspection never changes the selected card or its persisted cwd.
  // Preserve the original file and filter even across multiple inspections.
  async inspect(target, scope, restore = null) {
    if (target || scope === 'compare') {
      this.origin ||= {scope:this.scope, path:this.path, filter:this.filter, index:this.index};
    } else this.origin = null;
    this.target = target;
    this.scope = scope;
    this.index = restore?.index || 0;
    this.path = restore?.path || '';
    this.filter = restore?.filter || '';
    this.searching = this.inCode = this.full = false;
    this.el.classList.remove('cd-reading','cd-wide');
    this.$('query').hidden = !this.filter;
    this.$('query input').value = this.filter;
    this.status = this.file = this.patch = this.data = null;
    this.rows = []; this.lines = [];
    for (const name of ['files','tools','foot','info','actions','belt']) this.$(name).replaceChildren();
    this.$('location').hidden = true;
    this.h.toast.hidden = true;
    await this.reload();
    this.focus();
  }

  backToSession() { return this.inspect(null,this.origin?.scope || 'work',this.origin); }

  switchTo(scope) {
    if (!this.status || this.loading) return;
    const s = this.status;
    if (scope === 'compare') {
      if (s.comparison) return;
      if (s.location && !s.location.main) return this.h.notice('没有本地 main 分支，无法对比',true);
      if (s.branch === 'main') return browse(this,'branches', {compare:true});
      if (!s.head) return this.h.notice('还没有提交，暂时无法对比');
      return void this.inspect(this.target,scope);
    }
    if (!s.root) return this.h.notice('此分支尚未检出。按 B 可创建独立工作树，按 Esc 回会话。');
    if (scope === 'session' && this.target) return this.h.notice('按 Esc 回到会话后再查看会话改动。');
    if (s.comparison) return void this.inspect(this.target,scope);
    this.scope = scope;
    this.filter = ''; this.searching = false;
    this.$('query').hidden = true;
    this.$('query input').value = '';
    this.list();
  }

  click({cd,idx,scope}) {
    if (this.busy || this.h.dialog.open) return;
    this.keys = '';
    if (cd === 'close') return this.h.exit();
    if (cd === 'choose') return choose(this);
    if (cd === 'origin') return void this.backToSession();
    if (this.loading) return;
    if (cd === 'trees' || cd === 'branches') return browse(this,cd);
    if (cd === 'reload') { this.h.toast.hidden = true; return void this.reload(); }
    if (!this.status) return;
    if (this.searching) this.searching = false;
    if (cd === 'scope') this.switchTo(scope);
    if (cd === 'work') this.switchTo('work');
    if (cd === 'compare') this.switchTo('compare');
    if (cd === 'history') history(this);
    if (cd === 'copy-root' && this.status.root) {
      this.h.host.invoke('clipboard_write',{text:this.status.root})
        .then(()=>this.h.notice('已复制工作树完整路径'),error=>this.h.notice(error,true));
    }
    if (cd === 'file') this.select(+idx,true);
    if (cd === 'find') this.search(true);
    if (cd === 'view' && this.patch) { this.layout = !this.split; this.drawPatch(true); }
    if (cd === 'full') this.expand(!this.full);
    if (cd === 'prev' || cd === 'next') this.jump(this.hunk+(cd === 'next' ? 1 : -1));
    if (['stage','hunk','commit','pull','push'].includes(cd)) void act(this, cd);
    this.h.host.guide();
  }

  dialogKey(e) { dialogKey(this,e); }

  key(e) {
    const k = e.key, escKey = k === 'Escape' || e.ctrlKey && k === '[';
    const stop = () => { e.preventDefault(); return true; };
    if (this.busy) return stop();
    if (e.target === this.$('query input')) {
      if (escKey) this.search(false);
      else if (k === 'Enter') {
        e.target.blur(); this.searching = false;
        this.$('query').hidden = !this.filter;
        this.pane(true);
      } else if (k === 'ArrowDown' || k === 'ArrowUp') this.select(this.index + (k === 'ArrowDown' ? 1 : -1));
      else return true; // Editable, don't send printable keys to the host.
      return stop();
    }
    if (e.metaKey || e.altKey || ['Shift','Alt','Meta','Control','CapsLock'].includes(k)) return false;
    if (this.keys) {
      const prefix = this.keys;
      this.keys = '';
      if (k === 'g' && prefix === 'g') this.inCode ? this.moveLine(0) : this.select(0);
      if (k === 'c' && prefix !== 'g') this.jump(this.hunk+(prefix === ']' ? 1 : -1));
      this.h.host.guide();
      return stop();
    }
    if (escKey && this.inCode) { this.pane(false); return stop(); }
    if (escKey && (this.searching || this.filter)) { this.search(false); return stop(); }
    if (escKey && this.origin) { void this.backToSession(); return stop(); }
    if (escKey || k === 'q' || k === ':' || k === ' ' || e.ctrlKey && k === 'h') return false;
    if ((this.loading && k!=='b') || e.repeat && !['j','k','J','K','ArrowDown','ArrowUp','n','N','u','d'].includes(k)) return stop();
    if (e.target.tagName === 'BUTTON' && k === 'Enter' && this.el.contains(e.target)) return true;
    if (!e.ctrlKey && k === 'b') { choose(this); return stop(); }
    if (!e.ctrlKey && this.card && (k === 'w' || k === 'B')) {
      browse(this,k === 'w' ? 'trees' : 'branches');
      return stop();
    }
    if (!e.ctrlKey && k === 'r') { this.click({cd:'reload'}); return stop(); }
    if (!this.status) return stop();
    if (e.ctrlKey || k === 'PageUp' || k === 'PageDown') {
      if (['u','d','PageUp','PageDown'].includes(k)) {
        const down = k === 'd' || k === 'PageDown';
        const count = Math.max(1,Math.floor((this.inCode ? this.$('code').clientHeight/24 : this.$('files').clientHeight/52)/(e.ctrlKey ? 2 : 1)));
        const dx = down ? count : -count;
        this.inCode ? this.moveLine(this.at+dx) : this.select(this.index+dx);
      }
      return stop();
    }
    if ('1234'.includes(k)) this.switchTo(Object.keys(SCOPES)[+k-1]);
    else if (k === 'L' && this.status.comparison) history(this);
    else if (k === 'Tab') this.pane(!this.inCode);
    else if (k === 'h' || k === 'ArrowLeft') this.pane(false);
    else if (['l','Enter','ArrowRight'].includes(k)) this.pane(true);
    else if (k === '/') this.search(true);
    else if (['j','k','J','K','ArrowUp','ArrowDown'].includes(k)) {
      const step = k.toLowerCase() === 'j' || k === 'ArrowDown' ? 1 : -1;
      if (this.inCode && !['J','K'].includes(k)) this.moveLine(this.at+step);
      else this.select(this.index+step);
    } else if (['[',']','g'].includes(k)) { this.keys=k; this.h.host.guide(); }
    else if (k === 'G' || k === 'End') this.inCode ? this.moveLine(this.lines.length-1) : this.select(this.rows.length-1);
    else if (k === 'Home') this.inCode ? this.moveLine(0) : this.select(0);
    else {
      const actions = { s:'stage', S:'hunk', c:'commit', p:'pull', P:'push', v:'view', f:'full', n:'next', N:'prev' };
      if (Object.hasOwn(actions,k)) this.click({cd:actions[k]});
    }
    return stop();
  }
}
