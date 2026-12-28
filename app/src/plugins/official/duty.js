import { makeCard } from '../../canvas.js';
import { builtinAgents } from '../../agent-status.js';

// Only the signed workflow adapter receives this capability. There is no
// implicit fallback to paste, Ctrl-C, a shell or a different session.
export function dutyAdapter(h, enabled) {
  const api = h.host;
  const agents = () => api.agents().filter(a => a.available && !a.command?.length && !a.detected &&
    builtinAgents.includes(a.id)).map(a => a.id);
  const visible = path => api.state.workspaces.some(w => w.path === path) &&
    (api.state.shownWorkspaces || [api.state.ws]).includes(path);
  const eligible = (c,path) => c && c.ws === path && (!c.cwd || c.cwd === path) &&
    !c.kind && !c.stationRun && !c.fork && !c.archivedAt && agents().includes(c.agent);
  function card(b) {
    const c = api.byId(b.card);
    if (!enabled() || !visible(b.workspace) || !eligible(c,b.workspace) || c.agent !== b.agent ||
        !api.state.cards.includes(c) || b.sid && c.sid !== b.sid ||
        !b.sid && (c.startedAt || 0) !== b.startedAt)
      throw Error('值班会话或项目已变化，请重新选择');
    return c;
  }
  function wait(b) {
    const c = card(b);
    if (c.deliveryPending) return '上次投递需核对，请打开原会话并用 :checked 确认';
    if (c.draft || api.state.external?.ids?.includes(c.id)) return '会话有草稿，等你处理后再发';
    if (api.inputBusy(c) || api.dutyBusy?.(c)) return '你正在使用这个会话，空闲后再发';
    if (!c.startedAt && !c.sid && c.planned) return '';
    if (!c.sid || !c.startedAt || ['error','exited','saved','blocked'].includes(api.status(c)))
      return '请打开并接回原会话，空闲后再发';
    if (!['idle','done','interrupted'].includes(api.status(c))) return '会话正忙或等待确认，空闲后再发';
    return '';
  }
  function bind(path,id,agent,title) {
    if (!enabled() || !visible(path)) throw Error('请先在侧栏显示这个项目');
    let c = id && api.byId(id);
    if (!id) {
      if (!agents().includes(agent)) throw Error('请先安装并启用内置 CLI');
      // Share cards but keep the user's focus, chosen agent and camera.
      c = makeCard({ ...api.state, ws:path }, {x:0,y:0}, agent, title, undefined, {planned:true});
    }
    if (!eligible(c,path) || !api.state.cards.includes(c) || c.deliveryPending)
      throw Error('此会话暂时不能值班，请核对终端或选择其他会话');
    return {card:c.id,agent:c.agent,sid:c.sid || null,startedAt:c.startedAt || 0,workspace:path};
  }
  async function send(b,text,check,{source,revision,account,team,issueId,version}) {
    function verify() {
      check();
      const reason = wait(b);
      if (reason) throw Error(reason);
      return card(b);
    }
    const c = verify();
    const target = {id:c.id,agent:c.agent,cwd:c.ws,sid:c.sid || null,fresh:!c.sid && !c.startedAt,text};
    const token = await api.invoke('review_delivery',{target});
    if (verify() !== c) throw Error('会话已更换');
    await api.invoke('driver_packages',{request:{op:'require',id:'work-station'}});
    if (verify() !== c) throw Error('会话已更换');
    // The caller has durably checkpointed its ticket before review. Keep
    // the ordinary card's uncertainty interlock as well until acknowledged.
    c.deliveryPending = true;
    let submitted = false;
    try {
      await api.flush();
      check();
      if (card(b) !== c || api.inputBusy(c) || api.dutyBusy?.(c) || c.draft || !c.deliveryPending)
        throw Error('会话已变化，未发送');
      submitted = true;
      const sent = await api.invoke('deliver_watch',{target,token,account,team,...(source && {source,revision}),item:{id:issueId,version}});
      if (sent.launched) {
        delete c.planned;
        Object.assign(c,{startedAt:sent.startedAt || Date.now(),sid:sent.sid,answeredAt:0,interruptedAt:0});
        Object.assign(b,{startedAt:c.startedAt,sid:c.sid || null});
      }
      c.prompted = true;
      delete c.deliveryPending;
      api.dutySubmitted?.(c.id);
      await api.flush();
      void api.refreshSessions();
    } catch (error) {
      const uncertain = submitted && error?.uncertain !== false;
      if (uncertain) {
        c.deliveryPending = true;
        api.dutySubmitted?.(c.id);
      } else delete c.deliveryPending;
      await api.flush().catch(() => {});
      throw Object.assign(Error(error?.message || String(error)),{uncertain});
    }
  }
  return {
    agents,bind,card,wait,send,
    sessions:path => visible(path) ? api.state.cards.filter(c=>eligible(c,path) && !c.deliveryPending) : [],
    status:b => api.status(card(b)),
  };
}
