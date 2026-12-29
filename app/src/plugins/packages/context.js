import { tr } from '../../i18n.js';
// Project fresh data by value. Never expose a raw card, workspace, agent,
// transcript, filesystem path, session id from a CLI, or host method.
import { subscriptions } from './manifest.js';

const short = (s, limit = 160) => typeof s === 'string' ? s.slice(0,limit) : '';
const number = n => Number.isFinite(n) ? n : 0;
const MAX_SESSIONS = 500;

export function scopedCards(state) {
  return state.cards.filter(c => c.ws === state.ws && !c.kind).slice(0, MAX_SESSIONS);
}

export function projectData(host, permissions) {
  const has = permission => permissions.includes(permission);
  const data = {};
  if (has('projects.read')) {
    data.projects = host.state.workspaces.slice(0,500).map(w => ({
      name: short(w.name), current: w.path === host.state.ws,
    }));
  }
  if (has('agents.read')) {
    data.agents = host.agents().slice(0,128).map(a => ({
      id: short(a.id, 64), name: short(a.name || a.id, 80), available: !!a.available,
    }));
  }
  if (has('sessions.read')) {
    const cards = scopedCards(host.state);
    data.sessions = cards.map(c => ({
      id: short(c.id, 128), title: short(host.title(c)), agent: short(c.agent,64),
      status: short(host.status(c),32), updatedAt: number(host.sessionEvent(c) || c.startedAt),
    }));
    if (has('canvas.read')) {
      data.canvas = cards.map(c => ({ id: short(c.id,128), x: number(c.x), y: number(c.y) }));
    }
  }
  return data;
}

export function changes(events, previous, next) {
  const result = [];
  const fields = { 'project.changed':'projects', 'agents.changed':'agents', 'sessions.changed':'sessions', 'canvas.changed':'canvas' };
  for (const type of events) {
    if (type === 'session.finished') {
      if (!next.sessions) continue;
      const before = new Map(previous.sessions.map(s => [s.id,s.status]));
      const ids = next.sessions.filter(s => ['done','error','interrupted','exited'].includes(s.status) &&
        before.has(s.id) && s.status !== before.get(s.id)).map(s => s.id);
      if (ids.length) result.push({ type, ids });
    } else {
      const key = fields[type];
      if (Object.hasOwn(subscriptions,type) && key && next[key] !== undefined &&
        JSON.stringify(previous[key]) !== JSON.stringify(next[key])) result.push({ type });
    }
  }
  return result;
}

// The plugin can only select an index. URL, method, headers and transport
// remain host-owned. Sending even this fixed GET always requires confirmation.
export async function readEndpoint(url, signal) {
  const response = await fetch(url, {
    method: 'GET', credentials: 'omit', mode: 'cors', redirect: 'error', cache: 'no-store',
    referrerPolicy: 'no-referrer', signal,
  });
  if (!response.ok) throw Error(`${tr('Source returned HTTP')} ` + response.status);
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let count = 0, text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      count += value.byteLength;
      if (count > 65536) throw Error(tr('Source response exceeds 64 KB'));
      text += decoder.decode(value, { stream:true });
    }
  } finally { await reader.cancel().catch(() => {}); }
}
