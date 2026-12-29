import { tr, language } from '../../i18n.js';
import { dutyAdapter } from './duty.js';

// The adapter is a versioned SDK, not a security sandbox. Only releases
// signed by the publisher pinned for this slot can run in the host WebView.
import { sourceAPI } from '../sources/runtime.js';

const workflow = new Set(['connectLinear','sync','linearDocs','saveLinearDoc','startListener',
  'launchLinear','delegateLinear','delegationPrompt','cancelLinear','disconnect','original','linearReport','controlLinear','linearComments','dutyDraft']);

export function driverContext(h, slot, service, editors) {
  const controller = new AbortController();
  const { signal } = controller;
  const enabled = () => !signal.aborted && h.registry.active.some(p => p.id === slot.id && p.view.kind === slot.kind);
  const invoke = (cmd, args) => {
    if (signal.aborted) return Promise.reject(Error(tr('Plugin disabled')));
    return h.host.invoke(cmd, args);
  };
  const call = (op, args) => {
    if (signal.aborted) return Promise.reject(Error(tr('Plugin disabled')));
    return h.rpc(op, args);
  };
  const forward = (target, names) => Object.fromEntries(names.map(key =>
    [key, (...args) => { if (!signal.aborted) return target[key](...args); }]));
  const host = {
    get state() { return h.host.state; },
    ...forward(h.host,['currentSession','agents','title','tilde','guide','flush','status','detail',
      'byId','sessionEvent','sessionWarning','read','terminal','render','addWorkspace','canvas']),
  };
  const context = {
    get language() { return language; },
    host, signal,
    get enabled() { return enabled(); },
    get acting() { return h.acting; },
    set acting(value) { if (!signal.aborted) h.acting = value; },
    ...forward(h,['ask','notice','exit','refresh']),
    listen(target, event, callback, capture = false) {
      target.addEventListener(event, callback, { capture, signal });
    },
  };
  for (const name of ['page','dialog','toast','panel','spec','real','routing','submitting']) {
    Object.defineProperty(context, name, { get: () => h[name] });
  }
  if (service === 'repository') {
    host.copy = text => invoke('clipboard_write',{text});
    context.repository = (card, action) => call('repository',{card,action});
  } else if (service === 'workflow') {
    Object.assign(host, editors);
    context.workflowRelay = 1;
    context.workflowComments = 1;
    context.workflowDelegate = 1;
    context.sources = sourceAPI(h, enabled);
    context.workflowDuty = 1;
    context.dutySuspended = () => !!(h.applyingUpdate || h.reloading || h.acting || h.submitting || signal.aborted);
    context.duty = dutyAdapter(h,enabled);
    host.copy = text => invoke('clipboard_write',{text});
    host.latestReply = args => invoke('latest_reply',args);
    host.directory = (cmd, {input}) => {
      if (!['complete_dir','resolve_dir'].includes(cmd)) throw Error(tr('Unsupported directory operation'));
      return invoke(cmd,{input});
    };
    context.workflow = (op, args = {}) => {
      if (!workflow.has(op) || Object.hasOwn(args,'api') || Object.hasOwn(args,'op')) throw Error(tr('Unknown workflow action'));
      return call(op,args);
    };
  } else throw Error(tr('Unsupported plugin service'));
  return { context, revoke: () => controller.abort() };
}
