import { asItem, builtinAgents } from '../agent-status.js';
import { fixFocus, makeCard, removeCardRecord, shelve, unshelve } from '../canvas.js';
import { titleFrom } from '../model.js';
import { newId, conversationTag } from './wire.js';
import { access } from './settings.js';
import { mobileTitle } from './title.js';

export const builtins = new Set(builtinAgents);
export const availableAgents = ctx => (ctx.agents?.() || [])
  .filter(a => a.available && builtins.has(a.id)).map(a => a.id);

export function sharedCards(ctx, device, archived = false) {
  const { state } = ctx;
  const { manage } = access(device);
  if (!state.workspaces.some(w => w.path === device.scope) || archived && !manage) return [];
  return (archived ? state.archive || [] : state.cards).filter(c =>
    c.ws === device.scope && (c.cwd || c.ws) === device.scope &&
    !c.stationRun && (archived || !c.archivedAt) && !c.planned && !c.kind &&
    builtins.has(c.agent) && (c.sid || manage && c.pocketOrigin) && c.startedAt);
}

const failed = '画布保存失败，请检查 Mac 上的磁盘空间';
const changed = '会话已变化，请重新打开后再试';
const inUse = 'Mac 正在使用这张卡片，请先回到画布';
const launching = '等待 Mac 启动会话';
export function version(card, archived) {
  return conversationTag({ id: card.id, agent: card.agent, sid: [
    card.sid, card.startedAt, card.title, archived, card.archivedAt, card.linkVersion, card.consensus,
  ] });
}
export function blocked(ctx, card, erase = false) {
  const { rt, state } = ctx;
  if (rt.view?.id === card.id || rt.view?.card?.id === card.id || ctx.locked?.(card) ||
      state.external?.ids?.includes(card.id)) return inUse;
  if (ctx.snaps.get(card.id)?.warning) return '请先在 Mac 上核对会话';
  if (!card.sid) return launching;
  if (erase && ['working', 'waiting', 'starting'].includes(ctx.statusOf(card))) return '请等本轮结束后再删除';
  return '';
}

// The review never leaves the Mac except for its one-time token and counts.
function signature(ctx, c) {
  return JSON.stringify([c.draft, c.toolOpened, c.fork, c.consensus, ctx.statusOf(c), ctx.snaps.get(c.id)?.eventAt,
    Object.entries(ctx.state.batches).filter(([key]) => key.split(':').includes(c.id))]);
}

export async function manageCard(ctx, s, msg, resolve) {
  const { type, id } = msg;
  const archived = type === 'restore' || msg.archived === true;
  const erase = type === 'prepareDelete' || type === 'delete';
  const card = resolve();
  function check() {
    const permission = access(s.device);
    if (!permission.manage || erase && !permission.erase) throw Error('请先在 Mac 的移动端设置中开启相应权限');
    if (!card || card !== resolve() || !sharedCards(ctx, s.device, archived).includes(card) ||
        msg.version !== version(card, archived) || msg.tag !== conversationTag(card) ||
        type === 'archive' && archived) throw Error(changed);
    const reason = blocked(ctx, card, erase);
    if (reason) throw Error(reason);
  }
  check();
  const { state, edits } = ctx;
  if (type === 'prepareDelete') {
    const token = newId();
    s.review = { id, token, version: msg.version, expires: Date.now() + 60000, signature: signature(ctx, card) };
    return { review: { id, token, version: msg.version, archived,
      draft: !!card.draft || Object.keys(state.batches).some(k => k.split(':').includes(id)),
      fork: !!card.fork, links: card.consensus?.length || 0 } };
  }
  const review = s.review;
  s.review = null;
  return ctx.edit(async () => {
    check();
    const before = edits.begin(state);
    const saved = { ...state, cards: state.cards.slice(), archive: state.archive.slice(),
      groups: structuredClone(state.groups), batches: { ...state.batches },
      marks: { ...state.marks }, curByWs: { ...state.curByWs } };
    const original = { ...card };
    const linked = !!card.consensus?.length;
    if (type === 'delete') {
      if (!review || review.id !== id || review.version !== msg.version || msg.token !== review.token ||
          review.expires < Date.now() || review.signature !== signature(ctx, card))
        throw Error('删除确认已失效，请重新核对卡片');
      await ctx.invoke('pocket_stop', { item: asItem(card) });
      ctx.statuses.delete(id);
      ctx.snaps.delete(id);
      removeCardRecord(state, card);
      if (ctx.rt.sideKey === id) ctx.rt.sideKey = null;
    } else if (type === 'archive') {
      if (linked) {
        if (!msg.disconnect) throw Error('请先确认断开共识连线');
        card.consensus = [];
        card.linkVersion = crypto.randomUUID();
      }
      shelve(state, [card]);
    } else if (type === 'restore') {
      unshelve(state, card);
      state.cur = saved.cur;
    } else throw Error('不支持的操作');
    fixFocus(state);
    if (!await ctx.persist()) {
      Object.assign(state, saved);
      for (const key of Object.keys(card)) if (!(key in original)) delete card[key];
      Object.assign(card, original);
      throw Error(type === 'delete' ? '进程已停止，但卡片未删除。请检查 Mac 磁盘空间' : failed);
    }
    if (type === 'delete') {
      edits.clear();
      if (card.fork) {
        try { await ctx.invoke('forget_fork', { id }); }
        catch { return { warning: '卡片已删除，分叉快照未能清理' }; }
      }
    } else edits.commit(state, type === 'archive' ? '手机收起会话' : '手机恢复会话', before, { linked });
    return {};
  });
}

export function canCreate(ctx, device, agent) {
  return access(device).manage && ctx.state.workspaces.some(w => w.path === device.scope) &&
    availableAgents(ctx).includes(agent);
}

export async function startCard(ctx, s, msg, online, upload) {
  const { state, rt, edits } = ctx;
  const ws = s.device.scope;
  const check = () => {
    if (!online() || s.device.scope !== ws || !canCreate(ctx, s.device, msg.agent) || upload && !access(s.device).upload)
      throw Error('请检查 Mac 上的项目、设备权限和 Agent 安装状态');
  };
  check();
  return ctx.edit(async () => {
    check();
    const before = edits.begin(state);
    // Add within the device's current workspace, even when the Mac is looking at a
    // different project. Do not switch its terminal, project, or focus.
    const local = { ...state, ws, cur: state.ws === ws ? state.cur : state.curByWs[ws] };
    const camera = (state.ws === ws ? rt.cam : state.cams[ws]) || { x: 0, y: 0 };
    const title = titleFrom(mobileTitle(msg.text)) || '查看手机附件';
    const c = makeCard(local, camera, msg.agent, title, undefined,
      { planned: true, pocketOrigin: true, draft: msg.text });
    try {
      if (!await ctx.persist()) throw Error(failed);
      check();
      const receipt = await ctx.invoke('pocket_create', { item: asItem(c), text: msg.text, upload });
      c.startedAt = receipt.startedAt;
      c.sid = receipt.sid;
      c.draft = '';
      delete c.planned;
    } catch (e) {
      if (!e?.uncertain) {
        state.cards = state.cards.filter(k => k !== c);
        if (!await ctx.persist()) throw Error(failed);
      } else {
        c.deliveryPending = true;
        await ctx.persist();
      }
      throw e;
    }
    fixFocus(state);
    edits.commit(state, '手机新建会话', before);
    if (!await ctx.persist()) throw { message: '会话已启动，但布局保存失败，请在 Mac 核对', uncertain: true };
    return { created: c.id };
  });
}
