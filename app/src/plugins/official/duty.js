import { tr } from '../../i18n.js';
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
  const sessions = path => api.state.cards.filter(c=>eligible(c,path) && !c.deliveryPending);
  // Keep directory writes out of the general driver and source APIs. Only a
  // committed selection in the on-call form can add a project. Browsing and
  // cancelling must not hide the current board or interrupt an existing shift.
  function checkForm(form) {
    if (!enabled() || !form?.querySelector('[data-wd-project]') || !h.dialog.open || h.dialog.querySelector('form') !== form)
      throw Error(tr('The monitored session or project changed. Choose again.'));
  }
  const projects = {
    async search(input) {
      const form = h.dialog.querySelector('form');
      checkForm(form);
      const result = await api.invoke('project_dirs', {input});
      checkForm(form);
      return result;
    },
    async select(input, create = false) {
      const form = h.dialog.querySelector('form');
      checkForm(form);
      const path = await api.invoke(create ? 'create_project_dir' : 'resolve_dir', {input});
      checkForm(form);
      if (!api.state.workspaces.some(w => w.path === path)) {
        api.registerProject(path);
        await api.flush();
        checkForm(form);
      }
      return {
        path, sessions:sessions(path),
        show() {
          checkForm(form);
          if (!h.submitting || !api.state.workspaces.some(w => w.path === path))
            throw Error(tr('The monitored session or project changed. Choose again.'));
          if (!visible(path)) return api.showProject(path);
        },
      };
    },
  };
  function card(b) {
    const c = api.byId(b.card);
    if (!enabled() || !visible(b.workspace) || !eligible(c,b.workspace) || c.agent !== b.agent ||
        !api.state.cards.includes(c) || b.sid && c.sid !== b.sid ||
        !b.sid && (c.startedAt || 0) !== b.startedAt)
      throw Error(tr('The monitored session or project changed. Choose again.'));
    return c;
  }
  function wait(b) {
    const c = card(b);
    if (c.deliveryPending) return tr('Check the previous delivery in the original session and confirm with :checked');
    if (c.draft || api.state.external?.ids?.includes(c.id)) return tr('Handle the existing draft before sending');
    if (api.inputBusy(c) || api.dutyBusy?.(c)) return tr('You’re using this session. Send when idle.');
    if (!c.startedAt && !c.sid && c.planned) return '';
    if (!c.sid || !c.startedAt || ['error','exited','saved','blocked'].includes(api.status(c)))
      return tr('Open and reattach the original session. Send when idle.');
    if (!['idle','done','interrupted'].includes(api.status(c))) return tr('Session busy or awaiting confirmation. Send when idle.');
    return '';
  }
  function bind(path,id,agent,title) {
    if (!enabled() || !visible(path)) throw Error(tr('Show this project in the sidebar first'));
    let c = id && api.byId(id);
    if (!id) {
      if (!agents().includes(agent)) throw Error(tr('Install and enable a built-in CLI first'));
      // Share cards but keep the user's focus, chosen agent and camera.
      c = makeCard({ ...api.state, ws:path }, {x:0,y:0}, agent, title, undefined, {planned:true});
    }
    if (!eligible(c,path) || !api.state.cards.includes(c) || c.deliveryPending)
      throw Error(tr('This session is unavailable for monitoring. Check the terminal or choose another.'));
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
    if (verify() !== c) throw Error(tr('Session replaced'));
    await api.invoke('driver_packages',{request:{op:'require',id:'work-station'}});
    if (verify() !== c) throw Error(tr('Session replaced'));
    // The caller has durably checkpointed its ticket before review. Keep
    // the ordinary card's uncertainty interlock as well until acknowledged.
    c.deliveryPending = true;
    let submitted = false;
    try {
      await api.flush();
      check();
      if (card(b) !== c || api.inputBusy(c) || api.dutyBusy?.(c) || c.draft || !c.deliveryPending)
        throw Error(tr('Session changed. Nothing sent.'));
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
    agents,bind,card,wait,send,projects,
    sessions:path => visible(path) ? sessions(path) : [],
    status:b => api.status(card(b)),
  };
}
