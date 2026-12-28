import { esc } from '../../ansi.js';
import { icon, button, small, errorBox } from '../ui.js';
import { packageCall, reference } from './catalog.js';
import { projectData, scopedCards, changes, readEndpoint } from './context.js';
import { compilePanel } from './ui.js';
import { validateGrants } from './manifest.js';
import './panel.css';

const runningWrites = new Map();

// Each open gets a new owner. Async loads, file picks, fetches and saves
// check that owner before touching the page. No work runs while unmounted.
class Panel {
  constructor(h) {
    this.h = h;
    this.spec = h.spec;
    this.permissions = [];
    this.controller = new AbortController();
    this.busy = true;
  }

  get closed() { return this.controller.signal.aborted; }

  close() {
    this.controller.abort();
    this.vm?.stop();
    this.vm = null;
    this.controls = null;
  }

  async open() {
    const { h, spec } = this;
    h.page.innerHTML = `<header class="vc-head vp-head">
      <h1>${icon(spec.view.icon,20)}${esc(spec.view.title)}</h1><span class="vc-head-note">独立插件 · v${esc(spec.version)}</span>
      <span class="vc-spacer"></span>
      ${button('permissions','权限','shield','quiet')}
      ${small('refresh','刷新 · R','sync')}${small('manage','管理插件','plugin')}${small('close','返回 · Esc','x')}
    </header><main class="vc-page-body"><div class="vp-root vp-stack" aria-busy="true">
      <div class="vc-blank" role="status">正在启动插件…</div></div></main>`;
    this.root = h.page.querySelector('.vp-root');
    try {
      await runningWrites.get(spec.id);
      if (this.closed) return;
      const [source, { sandbox }] = await Promise.all([
        packageCall(h,'load',reference(spec)), import('./sandbox.js'),
      ]);
      if (this.closed) return;
      this.permissions = validateGrants(spec.permissions, source.grants);
      this.storage = source.storage;
      this.vm = sandbox();
      await this.vm.start(source.code);
      if (this.closed) return;
      this.previous = projectData(h.host, this.permissions);
      await this.update([{ type:'open' }], this.previous);
    } catch (error) { this.fail(error); }
  }

  fail(error) {
    if (this.closed) return;
    this.close();
    this.root.setAttribute('aria-busy','false');
    this.root.innerHTML = `<div class="vp-panel">
      <h2>插件已停止</h2>${errorBox(error.message || error)}
      <div class="vc-actions">${button('retry','重试','sync','primary')}${button('manage','管理插件','plugin','outline')}</div></div>`;
    this.h.host.guide();
  }

  async save(data) {
    if (!this.permissions.includes('storage') || JSON.stringify(this.storage) === JSON.stringify(data)) return;
    const { h, spec } = this;
    const write = packageCall(h,'save',{ ...reference(spec), data });
    runningWrites.set(spec.id, write);
    try { await write; this.storage = data; }
    finally { if (runningWrites.get(spec.id) === write) runningWrites.delete(spec.id); }
  }

  async update(events, data = projectData(this.h.host, this.permissions)) {
    this.busy = true;
    this.root.setAttribute('aria-busy','true');
    try {
      for (const event of events) {
        const ctx = { event, permissions:this.permissions, ...data };
        if (this.permissions.includes('storage')) ctx.storage = this.storage;
        const result = await this.vm.send(ctx);
        if (this.closed) return;
        const controls = compilePanel(result.ui, ctx, this.spec.endpoints);
        await this.save(result.storage);
        if (this.closed) return;
        this.paint(controls, event.type);
      }
    } catch (error) { this.fail(error); }
    finally {
      this.busy = false;
      if (!this.closed) this.root.setAttribute('aria-busy','false');
    }
  }

  values() {
    const inputs = this.root.querySelectorAll('[data-panel-field]');
    return Object.fromEntries([...inputs].map(input => [input.dataset.panelField,input.value]));
  }

  paint(controls, type) {
    const { root } = this;
    const scroll = root.parentElement.scrollTop;
    const values = this.values();
    const active = document.activeElement;
    const focused = root.contains(active) ? active.dataset : null;
    const prior = this.controls?.actions[focused?.index];
    const selection = focused?.panelField && [active.selectionStart,active.selectionEnd];
    root.innerHTML = controls.html || '<div class="vc-blank">插件未返回可显示的内容</div>';
    this.controls = controls;
    for (const input of root.querySelectorAll('[data-panel-field]')) {
      const id = input.dataset.panelField;
      if (type !== 'action' && Object.hasOwn(values,id)) input.value = values[id];
      if (id === focused?.panelField) {
        input.focus({ preventScroll:true });
        input.setSelectionRange(...selection);
      }
    }
    if (prior) {
      const index = controls.actions.findIndex(a => a.type === prior.type && a.id === prior.id && a.index === prior.index);
      if (index >= 0) root.querySelector('[data-index="' + index + '"]')?.focus({ preventScroll:true });
    }
    root.parentElement.scrollTop = scroll;
    this.h.host.guide();
  }

  tick() {
    // AppKit marks a covered but mounted window hidden. Its host polls still
    // contain real transitions. Leaving this panel disposes the guest instead.
    if (this.closed || this.busy || this.h.dialog.open || !this.spec.events.length ||
        this.root.contains(document.activeElement) && document.activeElement.matches('input')) return;
    const data = projectData(this.h.host, this.permissions);
    const events = changes(this.spec.events,this.previous,data);
    this.previous = data;
    if (events.length) void this.update(events,data);
  }

  target(id) {
    if (!this.permissions.includes('sessions.read')) return;
    return scopedCards(this.h.host.state).find(c => c.id === id);
  }

  async select(control) {
    if (this.closed || this.busy || !control || this.h.dialog.open) return;
    const { h, spec } = this;
    if (control.type === 'action') {
      return this.update([{ ...control, values:this.values() }]);
    }
    if (control.type === 'file' && this.permissions.includes('files.pick')) {
      this.busy = true;
      try {
        const file = await h.host.invoke('choose_plugin_file',{bundle:false});
        if (!this.closed && file) await this.update([{ type:'file', name:file.name, content:file.content }]);
      } finally { this.busy = false; }
      return;
    }
    if (control.type === 'network' && this.permissions.includes('network.read')) {
      const url = spec.endpoints[control.index];
      h.ask('允许这一次读取？', `<p>${esc(spec.view.title)} 请求读取以下固定地址，最多接收 64 KB 公开文本。</p>
        <pre class="vc-code">${esc(url)}</pre><p class="vc-sub">不会携带登录凭据或发送插件数据。网站会看到你的网络地址。</p>`,
      '读取一次', async () => {
        if (this.closed) return;
        const request = new AbortController();
        const abort = () => request.abort();
        this.controller.signal.addEventListener('abort',abort,{ once:true });
        const timer = setTimeout(abort,10000);
        try {
          const content = await readEndpoint(url,request.signal);
          if (!this.closed) await this.update([{ type:'network', index:control.index, content }]);
        } catch (error) {
          throw Error('读取失败，请检查网络和数据源的跨域设置。' + error.message);
        } finally {
          clearTimeout(timer);
          this.controller.signal.removeEventListener('abort',abort);
        }
      });
      return;
    }
    const target = this.target(control.id);
    if (!target) throw Error('会话已移走或关闭，请刷新插件');
    if (control.type === 'session' && this.permissions.includes('sessions.open')) {
      h.exit();
      h.host.read(target);
    } else if (control.type === 'terminal' && this.permissions.includes('terminal.open')) {
      h.ask('进入会话交互？', `<p>${esc(spec.view.title)} 建议进入「${esc(h.host.title(target))}」。可能会唤醒原会话，插件不会收到终端内容或发送按键。</p>`,
        '进入交互', async () => {
          if (this.closed || this.target(control.id) !== target || h.host.inputBusy(target) ||
              target.planned || ['planned','starting','blocked'].includes(h.host.status(target))) {
            throw Error('当前会话不可交互，请从画布确认状态');
          }
          h.exit();
          await h.host.terminal(target.id,false);
        });
    }
  }

  async act(op, index) {
    const { h } = this;
    if (op === 'close') return h.exit();
    if (op === 'manage') return h.manage();
    if (op === 'retry' || op === 'refresh' && this.closed) return h.open(this.spec);
    if (op === 'permissions') {
      const { editPermissions } = await import('./manager.js');
      if (h.spec === this.spec && h.panel === 'extension' && !h.dialog.open) editPermissions(h,this.spec);
    } else if (op === 'refresh' && !this.busy) {
      await this.update([{type:'refresh'}]);
    } else if (op === 'panel-action') {
      await this.select(this.controls?.actions[index]);
    }
  }

  key(e) {
    if (this.h.dialog.open || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.target?.closest?.('input,textarea,select')) {
      if (e.key !== 'Enter' || !e.target.dataset.panelField) return false;
      e.preventDefault();
      if (!this.closed && !this.busy && !e.repeat) void this.update([{type:'action', id:e.target.dataset.panelField, values:this.values()}]);
      return true;
    }
    const shortcut = this.controls?.keys.get(e.key);
    if (e.key !== 'R' && !shortcut) return false;
    e.preventDefault();
    if (!e.repeat) void this.act(shortcut ? 'panel-action' : 'refresh',shortcut?.index).catch(e => this.h.notice(e,true));
    return true;
  }

  shortcuts() {
    return [...(this.controls?.keys || [])].map(([k,action]) => [k, action.title]);
  }
}

export default {
  kind:'panel', panel:'extension',
  create(h) {
    let view;
    return {
      inputScope:'stationInput', returnFromReader:true,
      open() { view = new Panel(h); void view.open(); },
      close() { view?.close(); view = null; },
      back: () => h.exit(),
      sessionsChanged: () => view?.tick(),
      key: e => view?.key(e),
      action: (op, data) => view?.act(op,data.index).catch(error => h.notice(error,true)),
      guide: () => ({ name:'PLUGIN', color:'blue', keys:[...(view?.shortcuts() || []).slice(0,4),['R','刷新'],['Space','菜单'],['Esc','返回'],['?','帮助']] }),
      helpTitle:'独立插件',
      help: () => [...(view?.shortcuts() || []),['R','重新读取已授权的数据'],['Space P','权限、更新或卸载'],['Esc','返回画布']],
    };
  },
};
