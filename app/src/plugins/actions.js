import { fullCatalog } from './official/catalog.js';
import { manageDriver } from './official/manager.js';
import { managePackage } from './packages/manager.js';
import { esc } from '../ansi.js';
import { keymap, keyHint } from '../bindings/runtime.js';
import { menuTitle } from '../bindings/map.js';
import { plan, inbox, ref, reviewing, sourceName, worker, closed, reviewConcern, reviewBasis, hasNewerInput } from './inbox.js';
import { previewFields, manualFields, connectionFields, deriveFields, previewDerived } from './panels.js';
import { reminders } from './follow-up.js';
import { previewProposal, validProposal, sendProposal } from './handoff.js';
import { sandbox } from './demo.js';
import { check, provider } from './ui.js';
import { routeChoice, targetFor, resolvePlugins } from './registry.js';

const textField = (title, name, rows, max, hint, value = '') => `<label>${esc(title)}<textarea required name="${name}" rows="${rows}" maxlength="${max}" placeholder="${esc(hint)}">${esc(value)}</textarea></label>`;
const explain = text => `<p class="vc-text">${esc(text)}</p>`;

async function pasteTask(h) {
  if (h.panel !== 'today' || h.demo) return;
  const spec = h.spec;
  let text = '', hint = '';
  try {
    text = await h.host.invoke('clipboard_read');
    if (!text?.trim()) hint = '剪贴板里没有文字，可以直接在这里写。';
    else if (text.length > 16000) hint = '文字超过 16000 个字符，请选取重点后重新粘贴。';
  } catch { hint = '无法读取剪贴板，请在下面粘贴或输入文字。'; }
  if (h.panel !== 'today' || h.demo || h.spec !== spec || h.dialog.open) return;
  manual(h,null,hint);
  if (!hint) h.dialog.querySelector('[name=body]').value = text;
}

function manual(h, old, hint = '') {
  const quick = h.panel === 'today' && !old;
  const fields = quick ? `${hint ? explain(hint) : ''}<label>有什么事要跟进？
      <textarea required name="body" rows="5" maxlength="16000" placeholder="直接贴一段邮件、对话或需求。第一行会作为标题。"></textarea></label>
      <details class="vc-block"><summary>补充标题、项目或原文链接</summary>
        <label>自定标题<input name="title" maxlength="300"></label>
        <label>项目代号<input name="project" maxlength="100" placeholder="如 PAY"></label>
        <label>原文链接<input name="url" type="url" maxlength="4096" placeholder="https://"></label>
      </details><p class="vc-sub">${h.demo ? '将切换到你的工作。' : ''}只保存到本机，不会调用 Agent。</p>` : manualFields(old);
  h.ask(old ? '编辑本地任务' : quick ? '加入今天' : '添加任务', fields, old ? '保存修改' : quick ? '加入今天' : '保存到我的任务', async values => {
    const data = Object.fromEntries(values);
    if (quick && !data.title.trim()) data.title = [...data.body.trim().split('\n')[0]].slice(0,80).join('');
    if (!data.title.trim()) throw new Error('请粘贴要跟进的内容。');
    const item = await h.rpc('manual', { ...data, previous: old ? ref(old) : null });
    await h.refresh();
    if (h.demo) h.setEnvironment(false);
    h.resetFilter(); h.selected = item.id;
    if (h.panel === 'today') return h.views.pinManual(h,item.id);
    h.paint({ scroll: true, top: true });
  });
}

function derive(h) {
  h.ask('创建派生插件', deriveFields(h), '创建并加载', async v => {
    const draft = { parent:v.get('parent'), id:v.get('id').trim(), title:v.get('title').trim(), key:v.get('key').trim() };
    if (v.has('custom')) {
      const feeds = v.get('feed').split(/[\s,，]+/).filter(Boolean);
      draft.sources = [...v.getAll('sources'),...feeds.map(name=>'file.'+name)];
    }
    const candidate = await h.rpc('derive', { draft, save:false });
    const { files, switches, offline } = await fullCatalog(h);
    if (offline) throw Error('请重新加载插件后再试');
    if (files.filter(f => !f.builtin && !f.package && f.file.endsWith('.json')).length >= 64) throw new Error('插件目录已满，请先整理配置文件');
    if (files.some(f => f.file === candidate.file)) throw new Error('已有同名文件，请更换插件标识');
    const preview = resolvePlugins([...files, candidate], switches);
    const issue = preview.issues.find(i => i.file === candidate.file);
    if (issue) throw new Error(issue.message);
    const before = resolvePlugins(files, switches);
    if (preview.issues.length > before.issues.length || before.plugins.some(p =>
      !preview.plugins.some(q => q.id === p.id && q.file === p.file))) throw new Error('与其他插件的配置冲突，请更换标识或快捷键');
    await h.rpc('derive', { draft, save:true });
    await h.reload();
    const p = h.registry.plugins.find(q => q.id === draft.id);
    h.notice(p?.enabled ? '已创建 ' + p.view.title + ' · :' + p.command + (p.keys.open ? ' · ' + keyHint('plugin.' + p.id,menuTitle(keymap) + ' ' + draft.key) : '') : '文件已保存，请在插件管理检查启用状态');
  });
  previewDerived(h.dialog.querySelector('form'),h.registry);
}

async function commitPlan(h, p, proposal) {
  if (p.auto && !p.isolated && hasOtherWriter(h, p.workspace)) throw new Error('目录当前有其他活动，请先核对工作区。');
  await h.host.flush();
  if (proposal && !validProposal(h,proposal)) throw new Error('内容或目标有变化，请返回今天重新确认。');
  const r = await h.rpc('dispatch', { plan: p });
  h.forms.delete([p.plugin, false, p.items[0].id].join('/'));
  h.proposal = null;
  if (h.panel === 'handoff') h.panel = 'today';
  await h.refresh();
  let issue;
  if (proposal?.delivery) {
    try { await sendProposal(h,proposal,r); }
    catch (error) { issue = error; }
    await h.refresh();
  }
  h.showRun(r.id);
  await h.host.flush();
  if (issue) h.notice(issue,true);
}

async function dispatch(h, quickAuto = false) {
  const p = plan(h.spec, h.form, h.state, h.data);
  if (h.demo) {
    const r = h.sample.dispatch(p);
    h.forms.delete([p.plugin, true, p.items[0].id].join('/')); h.showRun(r.id);
    return;
  }
  const compact = h.panel === 'handoff' && !h.form.adjusting;
  if (compact) {
    const proposal = h.proposal;
    if (!validProposal(h,proposal) || !proposal.prompt || proposal.error) {
      await previewProposal(h);
      throw new Error('内容有变化，请看清当前安排再确认。');
    }
    if (!quickAuto && !p.auto) return commitPlan(h,p,proposal);
    if (quickAuto) {
      if (!proposal.quick || p.card || p.agent !== 'codex') throw new Error('自动执行需要新建 Codex 会话。');
      p.auto = true;
      p.isolated = true;
    }
  }
  const { prompt } = await h.rpc('preview', { plan: p });
  const base = p.auto ? await h.rpc('preflight', { workspace: p.workspace, id: p.id, isolated: p.isolated }) : null;
  if (base) Object.assign(p, { expectedBase: base.base, expectedBranch: base.branch });
  if (p.auto && !p.isolated && hasOtherWriter(h, p.workspace)) {
    throw new Error('同一目录还有活跃会话或流程。请先完成当前任务，或者勾选独立 Git 工作树。');
  }
  h.ask('确认派发内容', previewFields(h, p, prompt, base), p.auto ? '授权并开始执行' : '保存草稿并关联',
    () => commitPlan(h,p));
}

function hasOtherWriter(h, path) {
  return h.state.cards.some(c => (c.cwd || c.ws) === path && ['working', 'waiting', 'starting'].includes(h.status(c))) ||
    h.real.runs.some(r => (r.worktree || r.workspace) === path && !closed(r));
}

function related(h, f) {
  const others = inbox(h.data, h.spec).pending.filter(r => r.id !== f.item.id);
  const fields = others.map(({ item }) => `<label class="vc-check vc-related"><input name="related" type="checkbox" value="${esc(item.id)}"${check(f.related.some(i => i.id === item.id))}>${provider(item.source)} ${esc(item.title)}</label>`).join('');
  h.ask('关联资料', explain('只合并你选中的任务，一次最多附加 5 条。派发期间这些任务不会再单独派发。') + fields, '应用', values => {
    const ids = values.getAll('related');
    if (ids.length > 5) throw new Error('最多附加 5 条资料');
    f.related = others.filter(r => ids.includes(r.id)).map(r => ref(r.item)); h.paint();
  });
}

async function chooseWorkspace(h, f, path) {
  if (!path || !f || f !== h.form || h.demo) return;
  const workspace = await h.host.addWorkspace(path);
  Object.assign(f, { workspace, warning:'', mapped:false, picked:true, card:'', auto:false, isolated:false });
  h.proposal = null; h.paint();
  if (h.panel === 'handoff') return previewProposal(h);
}

async function saveRoute(h, row, f, forget) {
  if (h.demo || !row?.item.project || !f) return;
  const { state, spec } = h, before = state.pluginRoutes, project = row.item.project;
  state.pluginRoutes = routeChoice(spec, state, project, forget ? null : f.workspace);
  try { await h.host.flush(); }
  catch (error) { state.pluginRoutes = before; throw error; }
  // Don't silently redirect a pending dispatch, an attachment or a manual
  // workspace choice when updating defaults for the next task.
  const route = targetFor(h.routing, project, state.workspaces, state.ws);
  if (!f.workspace) Object.assign(f, { workspace: route.path, warning: route.warning });
  for (const item of h.real.items.filter(i => i.project === project)) {
    const other = h.forms.get([spec.id, false, item.id].join('/'));
    if (!other || other === f || other.picked || other.target !== 'new' || other.auto) continue;
    Object.assign(other, { workspace: route.path, warning: route.warning, mapped: route.mapped });
  }
  f.mapped = route.mapped && route.path === f.workspace;
  h.paint();
  h.notice(forget ? '已清除本机选择，后续任务按插件配置匹配。' : '已记住 ' + project + ' 的工作区，仅在此插件生效。');
}

async function changeRun(h, run, kind, values = {}) {
  if (h.demo) h.sample.next(run, kind);
  else {
    await h.rpc('action', { action: { id: run.id, seq: run.seq, kind, ...values } });
    await h.refresh();
  }
  h.paint(); h.host.render();
}

async function flow(h, op) {
  const r = h.run;
  if (!r) return;
  if (op === 'cancel') {
    return h.ask('停止这条流程？', explain(h.demo ? '示例任务会回到待派发。' :
      (worker(r) ? '会请求终止本次自动执行。' : '会停止后续步骤，手动启动的终端仍会继续运行。') +
      '已有会话、代码改动和记录会保留。请先检查实际进度再重新派发。'), '停止流程', () => changeRun(h, r, 'cancel'), true);
  }
  if (h.demo) return changeRun(h, r, op);
  const review = reviewing(r), card = review ? r.reviewCard : r.card;
  switch (op) {
    case 'canvas':
      if (!h.host.byId(r.card)) throw new Error('开发会话已收起，请从侧栏历史恢复原卡片。');
      h.exit(); h.host.canvas(r); return;
    case 'draft': {
      const prompt = await h.rpc('prompt', { id: r.id, review });
      h.ask(review ? '独立复审材料' : '开发草稿', `<pre class="vc-code">${esc(prompt)}</pre>`, '复制内容', async () => {
        await h.rpc('copyPrompt', { id: r.id, review });
        h.notice('内容已复制。请先检查会话，再粘贴发送。');
      });
      return;
    }
    case 'reveal': await h.rpc('revealWorktree', { id: r.id }); return;
    case 'patch': {
      const patch = await h.rpc('patch', { id: r.id });
      h.ask('交付时冻结的差异', `<pre class="vc-code">${esc(patch)}</pre>`); return;
    }
    case 'handoff': case 'open-session': {
      const target = h.host.byId(card);
      if (!target || target.ws !== r.workspace || target.agent !== r.agent || (target.cwd || target.ws) !== (r.worktree || r.workspace)) throw new Error('目标已收起或改变，草稿已保留。请从侧栏恢复原会话。');
      const rule = h.session(target);
      if (rule.blocked) throw new Error(rule.blocked);
      if (op === 'handoff') {
        if (target.deliveryPending) throw new Error('发送结果不明，请先打开会话核对。');
        if (['working', 'waiting', 'starting'].includes(h.status(target))) throw new Error('目标会话正忙或等待授权。请先到画布处理，草稿会保留。');
        await h.rpc('copyPrompt', { id: r.id, review });
      }
      h.exit(); await h.host.terminal(card, op === 'handoff');
      return;
    }
    case 'confirm-receipt': {
      const target = h.host.byId(card);
      if (!target?.deliveryPending) throw new Error('发送状态已变化，请重新查看。');
      h.ask('原会话里发生了什么？',
        '<label>核对结果<select name="receipt" required><option value="" disabled selected>请选择</option>' +
        '<option value="sent">已经发出，继续跟进</option><option value="draft">没有发出，保留草稿</option></select></label>' +
        explain('只更新本机记录。未确认时请先取消，不会重新发送。'), '记录结果', async values => {
          if (!target.deliveryPending || h.host.byId(card)!==target || h.run?.seq !== r.seq ||
              h.run?.id !== r.id || h.session(target).blocked) throw new Error('会话已变化，请重新核对。');
          if (values.get('receipt') === 'sent') await changeRun(h,r,'sent');
          delete target.deliveryPending;
          try { await h.host.flush(); }
          catch (error) { target.deliveryPending = true; throw error; }
          h.paint(); h.host.render();
        });
      return;
    }
    case 'sent':
      h.ask('确认已在终端发送？', explain('这是对实际发送的手动确认。此操作不会再向会话发送内容。'), '我已发送', () => changeRun(h, r, op)); return;
    case 'deliver':
      h.ask('确认本次开发交付', textField('实际完成了什么', 'summary', 4, 8000, '列出修改的文件、处理方式或提交 ID') +
        textField('验证证据', 'verification', 4, 4000, '填写命令、结果、未覆盖范围。无可用 Git 基线时请附上改动范围。') +
        explain(r.review ? '确认后重读所有来源，核对版本并为新会话准备独立复审材料。' : '确认后进入验收。'),
      '确认交付', v => changeRun(h, r, op, Object.fromEntries(v))); return;
    case 'reviewed':
      h.ask('记录独立复审结论', `<label>复审结果<select name="reviewStatus" required><option value="" disabled selected>选择结论</option>
          <option value="pass">通过</option><option value="changes">需修改</option><option value="blocked">受阻</option></select></label>` +
        textField('复审结论', 'summary', 6, 8000, '逐条核对验收条件和实际改动，标明需修改的地方与遗漏。'),
        '保存结论', v => changeRun(h, r, op, Object.fromEntries(v))); return;
    case 'previous': h.showRun(r.origin, h.fromCanvas, h.fromManager); return;
    case 'sendBack':
      h.ask('退回原会话修改？', explain('本轮记录会保留。把复审意见和原任务放到原开发会话的下一份草稿里，由你确认发送。交付后另开复审会话，后续步骤由你手动确认。'),
        '生成修改草稿', async () => {
          await h.host.flush();
          const draft = await h.rpc('action', { action: { id:r.id, seq:r.seq, kind:op } });
          await h.refresh(); h.showRun(draft.id,h.fromCanvas,h.fromManager);
        }); return;
    case 'reopen':
      await h.rpc('hide', { ...ref(reviewBasis(r)[0]), hidden:false });
      await h.refresh(); h.notice('已把主任务移回待派发，原验收记录保留。'); return;
    case 'takeOver':
      h.ask('转为人工处理？', explain('请先确认原进程已停止，检查已有改动和会话。此后不会自动重发，交付与复审由你确认。'),
        '转为人工', () => changeRun(h, r, op)); return;
    case 'accept': {
      const concern = reviewConcern(r);
      const remaining = reminders(r,h.state).filter(m => !m.done).length;
      h.ask(concern ? '复审未通过，仍要验收？' : '确认验收？',
        explain(hasNewerInput(r, h.data) ? '任务或关联资料已有新版本。本次仅验收已核对的版本，新内容会回到待派发。'
          : '确认已核对修改和验证结果。关联任务的当前版本将一起在本地归档，不会向外部来源回写。') +
        (remaining ? explain('还有 ' + remaining + ' 件需要你回复或决定，验收后会留在「今天」。') : '') +
        (concern ? textField('人工验收依据', 'summary', 4, 500, '请说明如何核实并解决复审中的问题。') : ''),
        remaining ? '验收，保留提醒' : '验收并归档', v => changeRun(h, r, op, Object.fromEntries(v)), concern); return;
    }
    case 'useNew':
      h.ask('按更新后的原文复审？', explain('首次派发的原文仍会保留。复审使用刚才核对的版本，若再次发生变动会继续暂停。'),
        '继续复审', () => changeRun(h, r, op)); return;
    case 'recheck': return changeRun(h, r, op);
  }
}

export async function operate(h, op, { id, version, tab, source, folder, example }) {
  if (h.panel === 'manager' && op.startsWith('driver-')) return manageDriver(h, op, id);
  if (h.panel === 'manager' && op.startsWith('package-')) return managePackage(h, op, id);
  const row = ['inbox','handoff'].includes(h.panel) && h.selectedRow(), f = h.form;
  switch (op) {
    case 'close': case 'back': h.back(); return;
    case 'manager': h.manage(); return;
    case 'derive': derive(h); return;
    case 'manage-run': h.showRun(id, false, true); return;
    case 'remember-route': case 'forget-route': return saveRoute(h, row, f, op === 'forget-route');
    case 'sources':
      if (h.demo) h.setEnvironment(false);
      h.sourcesBack = h.panel === 'inbox' ? 'inbox' : h.home;
      h.panel = 'sources'; h.paint(); h.host.render(); return;
    case 'live': case 'sandbox': h.setEnvironment(op === 'sandbox'); return;
    case 'reset-demo':
      for (const k of h.replyDrafts.keys()) if (k.startsWith(h.spec.id + '/true/')) h.replyDrafts.delete(k);
      h.sample = sandbox(h.spec); h.samples.set(h.spec.id, h.sample);
      for (const k of h.forms.keys()) if (k.startsWith(h.spec.id + '/true/')) h.forms.delete(k);
      h.setEnvironment(true); return;
    case 'sync': void h.syncAll().catch(e => h.notice(e,true)); return;
    case 'sync-full': case 'sync-one': return h.syncSource(source, { full: op === 'sync-full' });
    case 'connect':
      h.ask('连接 ' + sourceName(source), connectionFields(source, h.feeds.find(x => x.source === source)), '连接并同步',
        v => h.syncSource(source, { token: v.get('token').trim(), remember: v.has('remember'), folder: v.get('folder') })); return;
    case 'disconnect':
      h.ask('断开 ' + sourceName(source) + '？', explain('连接信息与同步缓存会清除。已派任务的原始快照会保留，依赖此来源的复审将暂停。'),
        '确认断开', async () => {
          await h.rpc('disconnect', { source }); h.syncErrors.delete(source); await h.refresh();
        }, true); return;
    case 'folder': await h.rpc('openFolder', { folder }); return;
    case 'toggle': case 'reset-switch': {
      const p = h.registry.plugins.find(p => p.id === id);
      if (p.enabled) await h.officialDrivers?.get(id)?.driver.pauseBackground?.();
      await h.rpc('toggle', { plugin: id, enabled: op === 'toggle' ? !p.enabled : null });
      await h.reload(); return;
    }
    case 'open-plugin': h.open(h.registry.active.find(p => p.id === id)); return;
    case 'reload':
      h.forms.clear(); await h.reload(); h.notice(h.registry.issues.length ? '已加载可用插件，请检查配置提示' : '配置已重新加载'); return;
    case 'install':
      await h.rpc('install', { example }); await h.reload();
      h.notice(example === 'personal' ? '已生成 plugins/personal.json，可在插件目录中修改。' : 'Team Triage 已安装 · ' + menuTitle(keymap) + ' r 打开');
      return;
    case 'choose-project': return chooseWorkspace(h,f,await h.host.invoke('choose_project'));
    case 'new-workspace':
      h.ask('添加工作区', `<label>本机项目目录<input name="path" placeholder="~/Projects/my-app" required></label>` +
        explain('选择已有目录。此操作只把它添加到画布，不改动目录里的文件。'), '添加并选择', async v => {
        const path = v.get('path').trim();
        if (!path) throw new Error('请输入项目目录。');
        return chooseWorkspace(h,f,path);
      }); return;
    case 'all': case 'clear-search': h.resetFilter(); break;
    case 'tab': h.tab = tab; h.selected = ''; break;
    case 'search':
      if (h.panel === 'today') { h.resetFilter(); h.panel = 'inbox'; }
      h.searching = !h.searching; h.search = ''; h.paint({ search: h.searching }); h.host.render(); return;
    case 'select':
      h.selected = id;
      if (h.selectedRow()?.run) { h.showRun(id); return; }
      break;
    case 'pipeline': h.showRun(h.selected); return;
    case 'paste-task': return pasteTask(h);
    case 'add': manual(h); return;
    case 'edit': manual(h, row.item); return;
    case 'compare-accepted':
      if (row?.prior) h.ask('对照任务版本', h.views.versionDiff(row.prior, row.item));
      return;
    case 'hide': case 'restore':
      if (h.demo) {
        if (op === 'restore') {
          h.data.items.push(row.item); h.data.hidden = h.data.hidden.filter(i => i.id !== row.item.id);
          h.paint(); h.host.render();
        }
        return;
      }
      await h.rpc('hide', { ...ref(row.item), hidden: op === 'hide' });
      await h.refresh(); h.notice(op === 'hide' ? '已归档，可从归档恢复。' : '已移回待派发'); return;
    case 'original': await h.rpc('original', { id, version }); return;
    case 'related': related(h, f); return;
    case 'adopt': case 'notes':
      h.ask(op === 'adopt' ? '核对 AI 建议' : '补充验收条件', `<label>只用于这次派发<textarea rows="7" name="notes" maxlength="4000" placeholder="例如，回归并发退款并附上测试结果。">${esc(op === 'adopt' ? f.suggestion : f.notes)}</textarea></label>`,
        op === 'adopt' ? '加入派发说明' : '保存', v => {
          f.notes = v.get('notes').trim(); h.proposal = null; h.paint();
          if (h.panel === 'handoff') return previewProposal(h);
        }); return;
    case 'new': case 'existing':
      Object.assign(f, { target: op, card: '', auto: false, isolated: false }); h.paint(); return;
    case 'adjust':
      if (f.adjusting) f.manualOnly = !f.auto;
      f.adjusting = !f.adjusting; h.proposal = null;
      h.paint({top:true});
      if (!f.adjusting) await previewProposal(h);
      return;
    case 'retry-preview': await previewProposal(h); return;
    case 'preview-plan': {
      if (h.demo) {
        const originals = [f.item,...f.related].map(r=>h.data.items.find(i=>i.id===r.id)).filter(Boolean);
        h.ask('示例 · 完整原文',originals.map(i=>`<h3>${esc(i.title)}</h3><p class="vc-copyable">${esc(i.body)}</p>`).join('')+
          (f.notes ? explain(f.notes) : ''));
        return;
      }
      if (f.auto) return dispatch(h);
      const proposal = h.proposal;
      if (!validProposal(h,proposal) || !proposal.prompt) return h.notice('请检查项目和资料，再预览内容。',true);
      const { plan:p,prompt,delivery } = proposal;
      h.ask('确认派发内容',previewFields(h,p,prompt,null,!!delivery),
        delivery ? '确认并发送' : '保存草稿',() => commitPlan(h,p,proposal)); return;
    }
    case 'quick-auto': await dispatch(h,true); return;
    case 'dispatch': await dispatch(h); return;
    default:
      if (h.panel === 'today') await h.views.dayAction(h,op,id);
      else if (h.panel === 'flow' && op.startsWith('response')) await h.views.responseAction(h,op,id);
      else if (h.panel === 'flow') await flow(h, op);
      return;
  }
  h.paint({ scroll: true, top: true });
}
