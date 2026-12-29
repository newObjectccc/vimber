import { tr } from '../i18n.js';
import { inbox, isSessionCard, closed, hasNewerInput, reviewBasis, reviewing, reviewConcern, worker, statusLabel } from './inbox.js';
import { targetFor } from './registry.js';
import { dayKey, clock, deadline } from './deadlines.js';
import { reminders, personalRequest } from './follow-up.js';

const keysIn = text => [...new Set((text?.match(/(?<![A-Za-z0-9_-])[A-Za-z][A-Za-z0-9]{0,19}-\d{1,12}(?![A-Za-z0-9_-])/g) || [])
  .map(k => k.toUpperCase()))];
const singleKey = text => {
  const keys = keysIn(text);
  return keys.length === 1 ? keys[0] : '';
};
const isMail = i => i.source === 'outlook.flagged';
const anchor = i => !!i.code && (i.source === 'linear.mine' || i.source.startsWith('file.')) && singleKey(i.code) === i.code.toUpperCase();
const isBusy = s => ['working', 'starting'].includes(s);
const interrupted = (s, note) => ['interrupted', 'error', 'blocked'].includes(s) || (s === 'exited' && !!note);
const isWaiting = (s, note) => s === 'waiting' || interrupted(s,note);
function sessionPrompt(state, note) {
  if (state === 'interrupted') return tr('Check why it stopped');
  if (state === 'blocked') return statusLabel[state];
  return note || statusLabel[state];
}
const riskStage = /^(blocked|on hold|受阻|阻塞|被阻塞|卡住|已阻塞)$/i;
const requestWords = /请.{0,8}(确认|回复|答复)|待你确认|需要你.{0,5}回复|请示|\bplease (?:confirm|respond|reply)\b/i;
const decisionWords = /请.{0,8}(审批|签字|拍板|授权)|等你.{0,4}(审批|决定)|待审批|需要你.{0,8}(选择|决定)|\b(?:please approve|needs your approval|sign off on)\b/i;

function add(map, key, value) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

// Explicit identifiers only. Different accounts with the same display key,
// multi-ticket roundups and vague title similarities must not claim context.
function groupSources(pending, active) {
  const owners = new Map(), related = new Map(), topics = new Map();
  const primary = (item, id) => {
    if (anchor(item)) add(owners, item.code.toUpperCase(), id);
  };
  for (const { item } of pending) primary(item, item.id);
  for (const { run } of active) {
    related.set(run.id, []);
    for (const i of run.inputs) primary(i, run.id);
  }
  const threads = new Map();
  for (const { item } of pending) {
    const mentions = keysIn(item.title + '\n' + (item.body || ''));
    const key = anchor(item) ? item.code.toUpperCase() : mentions.length === 1 && mentions[0];
    const candidates = owners.get(key);
    const owner = candidates?.length === 1 && key ? candidates[0] : '';
    if (owner && related.has(owner)) { related.get(owner).push(item); continue; }
    const thread = isMail(item) && item.thread && !mentions.length
      ? JSON.stringify([item.account, item.thread]) : '';
    if (thread && !threads.has(thread)) threads.set(thread, item.id);
    add(topics, owner || threads.get(thread) || item.id, item);
  }
  for (const [id, items] of topics) {
    items.sort((a,b) => Number(b.id === id) - Number(a.id === id));
  }
  return { topics: [...topics.values()], related };
}

function riskFor(items, date, now) {
  if (date?.overdue) return tr('Overdue');
  if (items.some(i => riskStage.test(i.stage))) return tr('Progress blocked');
  if (items.some(i => i.priority === 1)) return tr('Urgent');
  if (date?.today && !date.dayOnly && date.at - now <= 3600000) return tr('Due soon');
  return '';
}

function facts(items, now) {
  const deadlines = items.map(i => deadline(i, now)).filter(Boolean).sort((a,b) => a.at - b.at);
  const date = deadlines[0];
  return { date, deadlines, risk: riskFor(items, date, now), due: !!(date?.today || date?.overdue) };
}

function runSignal(run, cards, status, detail, related, data, now) {
  const card = cards.get(reviewing(run) ? run.reviewCard : run.card);
  const state = card?.deliveryPending ? 'verify' : card && status(card), newer = hasNewerInput(run, data);
  const note = card && detail(card);
  const attention = {
    draft: tr('Confirm implementation draft'), reviewDraft: tr('Confirm review draft'), paused: tr('Check changes'), uncertain: tr('Check run result'),
    verdict: reviewConcern(run) ? tr('Address review feedback') : tr('Accept delivery'),
  }[run.phase];
  const guided = run.phase === 'doing' || run.phase === 'reviewLive';
  const finished = guided && ['done', 'exited', 'idle', 'saved'].includes(state);
  const missing = guided && !card;
  const prompt = state === 'verify' ? statusLabel.verify : attention || (guided && isWaiting(state,note) ? sessionPrompt(state,note) :
    missing ? tr('Recover original session') : finished ? tr('Check this turn') : newer ? tr('Source changed') : related.length ? tr('New material') : '');
  const current = run.reviewInputs?.length ? run.reviewInputs : run.inputs;
  // A separate reminder owns the user's deadline. Don't count that same
  // deadline as another risk in the background progress column.
  const signal = facts([...current.filter(i => !personalRequest(i)), ...related], now);
  const blocked = state === 'verify' || ['paused', 'uncertain'].includes(run.phase) || (run.phase === 'verdict' && reviewConcern(run)) ||
    (guided && interrupted(state,note));
  const risk = blocked ? prompt : newer ? tr('Source changed') : signal.risk;
  return { ...signal, id: run.id, run, card, related, agent: run.agent, ws: run.workspace, newer, risk, prompt,
    waiting: !!prompt, running: worker(run) || (guided && isBusy(state)), title: run.inputs[0].title, state };
}

export function checkStamp(items) {
  return JSON.stringify(items.map(i => [i.id, i.version]).sort(([a], [b]) => a.localeCompare(b)));
}

function topic(items, index, spec, state, status, detail, memory, insights, now, revised) {
  const item = items[0], id = item.id, stamp = checkStamp(items);
  const key = anchor(item) ? item.code.toUpperCase() : singleKey(item.title + '\n' + (item.body || ''));
  const target = targetFor(spec, item.project, state.workspaces, state.ws);
  const candidates = index.get(key) || [];
  const match = candidates.length === 1 && candidates[0].ws === target.path ? candidates[0] : null;
  const signal = facts(items, now);
  const suggestion = insights?.get(stamp);
  const mark = memory?.[id]?.stamp === stamp ? memory[id] : null;
  const until = mark?.choice === 'later' && mark.until > now && (!signal.date || signal.date.at > now) ? mark.until : 0;
  const pinned = mark?.choice === 'pin' || (mark?.choice === 'later' && !until);
  const text = item.title + '\n' + (item.body || '').slice(0,180);
  const request = personalRequest(item);
  const hint = request === 'decision' || decisionWords.test(text) ? 'personal' :
    request === 'reply' || (!anchor(item) && !isMail(item) && requestWords.test(text)) ? 'reply' :
    items.every(isMail) ? 'personal' : 'delegate';
  const intent = hint === 'personal' && (request === 'decision' || decisionWords.test(text)) ? 'personal' : suggestion?.intent || hint;
  const reply = intent === 'reply', personal = intent === 'personal';
  const cardState = match && status(match);
  const busy = isBusy(cardState) || isWaiting(cardState,match && detail(match));
  const risk = signal.risk || (suggestion?.risk ? tr('AI reminder') : '');
  // "Please confirm today" is a hint only for mail received on this local
  // day. A modification date or an old forwarded "today" is not a deadline.
  const requested = items.find(i => isMail(i) && i.received && dayKey(Date.parse(i.received)) === dayKey(now) &&
    /(?:请|麻烦|需要).{0,8}(?:今天|今日|下班前).{0,18}(?:回复|给出|确认|答复|审批)|(?:请|麻烦).{0,8}(?:回复|确认).{0,10}(?:今天|今日)之?前|\b(?:reply|respond|confirm|approve)\b.{0,18}\b(?:today|by eod)\b/i.test(i.title + '\n' + (i.body || '').split('\n')[0]));
  const updated = items.some(i => revised.has(i.id));
  const today = signal.due || pinned || !!risk || !!requested || updated || ['first','next'].includes(suggestion?.order);
  // The model can surface work but can never put an overdue date out of sight.
  const rank = signal.date?.overdue ? 0 : signal.risk ? 1 : pinned ? 2 : suggestion?.order === 'first' ? 3 :
    risk ? 4 : signal.due ? 5 : requested || suggestion?.order === 'next' ? 6 : signal.date?.unknown ? 7 : 8;
  return { id, items, stamp, item, key, match, cardState, busy, ...signal, suggestion, requested, updated, pinned, until, reply, personal, hint, risk, today, rank };
}

const order = (a,b) => a.rank - b.rank || Number(b.suggestion?.order === 'first') - Number(a.suggestion?.order === 'first') ||
  (a.date?.at ?? Infinity) - (b.date?.at ?? Infinity) ||
  (a.item.priority || 5) - (b.item.priority || 5);

// Only the first item gets a large call to action. Keep source ordering for
// ties and never let an AI preference outrank a deadline or a blocked run.
function attentionRank(entry) {
  if (entry.state === 'verify') return 0;
  if (entry.date?.overdue) return 1;
  if (entry.risk && entry.risk !== tr('AI reminder')) return 2;
  if (entry.intent || (entry.run && entry.waiting)) return 3;
  if (entry.pinned || entry.suggestion?.order === 'first') return 4;
  if (entry.waiting) return 5;
  return 6;
}

export function attentionOrder(a, b) {
  const diff = attentionRank(a) - attentionRank(b);
  if (diff) return diff;
  return (a.date?.at ?? Infinity) - (b.date?.at ?? Infinity);
}

function personalQueue(data, spec, state, now) {
  // A newer sync or a restored source belongs to the current topic. A
  // superseded request must not reappear when that topic is archived.
  const visible = new Set(data.items.map(i => i.id));
  const hidden = new Map(data.hidden.map(i => [i.id,i.version]));
  const seen = new Set(), result = [];
  for (const run of data.runs) {
    if (closed(run) && run.phase !== 'accepted') continue;
    for (const reminder of reminders(run,state)) {
      const { item, done } = reminder;
      if (done || seen.has(item.id) || (item.source !== 'manual' && !spec.opts.sources.includes(item.source))) continue;
      if (run.phase === 'accepted' && (visible.has(item.id) || (hidden.has(item.id) && hidden.get(item.id) !== item.version))) continue;
      result.push({ ...reminder, ...facts([item], now) });
    }
    // Runs are newest first. Even a newer FYI replaces an older request.
    for (const i of reviewBasis(run)) seen.add(i.id);
  }
  return result;
}

export function briefing({ data, spec, state, status, detail = () => '', now = Date.now(), insights }) {
  const day = dayKey(now);
  const memo = state.pluginDay?.[spec.id];
  const memory = memo?.day === day ? memo.marks : {};
  const { active, pending } = inbox(data, spec);
  const { topics, related } = groupSources(pending, active);
  const sessions = state.cards.filter(isSessionCard);
  // A claimed card with a missing send receipt still belongs to its flow.
  // It must never be considered a free session or offered for continuation.
  const cards = new Map(state.cards.filter(c=>!c.kind && (c.deliveryPending || isSessionCard(c))).map(c => [c.id,c]));
  const reserved = new Set(data.runs.filter(r => !closed(r)).flatMap(r => [r.card, r.reviewCard]));
  const inScope = c => !reserved.has(c.id) && (spec.opts.sessions !== 'workspace' || c.ws === state.ws);
  const free = sessions.filter(inScope);
  const checks = state.cards.filter(c => !c.kind && c.deliveryPending && inScope(c)).map(card => ({
    id:card.id, card, title:card.title, agent:card.agent, ws:card.ws, state:'verify', waiting:true,
    prompt:statusLabel.verify, risk:statusLabel.verify,
  }));
  const index = new Map();
  for (const c of free) {
    if (c.draft || status(c) === 'planned') continue;
    const key = singleKey(c.title);
    if (key && !c.stationRun) add(index, key, c);
  }
  const revised = new Set(pending.filter(r => r.prior && personalRequest(r.item)).map(r => r.id));
  const all = topics.map(items => topic(items, index, spec, state, status, detail, memory, insights, now, revised)).sort(order);
  // Multiple messages sharing a key without an authoritative issue should
  // not disappear behind one session, even if its title matches them all.
  const matched = new Map();
  for (const t of all) if (t.match) add(matched,t.match.id,t);
  for (const group of matched.values()) if (group.length > 1) {
    for (const t of group) { t.match = null; t.busy = false; }
  }
  const associated = new Map(all.filter(t => t.busy).map(t => [t.match.id, t]));
  const signals = active.map(({ run }) => runSignal(run, cards, status, detail, related.get(run.id), data, now));
  for (const card of free) {
    const s = status(card), note = detail(card);
    if (!isBusy(s) && !isWaiting(s,note)) continue;
    const linked = associated.get(card.id);
    const prompt = sessionPrompt(s,note);
    signals.push({ id: card.id, card, state: s, title: linked?.item.title || card.title, linked, ws: card.ws, agent: card.agent,
      date: linked?.date, risk: interrupted(s,note) ? prompt : linked?.risk || '',
      prompt, waiting: isWaiting(s,note), running: isBusy(s) });
  }
  signals.sort((a,b) => Number(!!b.risk) - Number(!!a.risk) || (a.date?.at ?? Infinity) - (b.date?.at ?? Infinity));
  const waiting = signals.filter(x => x.waiting), running = signals.filter(x => !x.waiting);
  const today = all.filter(t => t.today && !t.busy && !t.until);
  const rest = all.filter(t => !t.today && !t.busy && !t.until);
  const later = all.filter(t => t.until && !t.busy).sort((a,b) => a.until - b.until);
  const responses = personalQueue(data,spec,state,now);
  const queue = [...today,...checks,...waiting,...responses].sort(attentionOrder);
  const risks = [...queue, ...later, ...running].filter(t => t.risk);
  return { day, now, all, today, rest, later, checks, waiting, running, responses, queue, risks, count: queue.length };
}

export function chooseDay(view, topic, choice) {
  const { state, spec } = view;
  const old = state.pluginDay?.[spec.id];
  const marks = old?.day === view.day ? { ...old.marks } : {};
  if (!choice) delete marks[topic.id];
  else {
    const until = revisit(topic,view.now);
    if (choice === 'later' && (topic.date?.overdue || until <= view.now)) throw new Error(tr('This item is overdue. Check the deadline first.'));
    marks[topic.id] = { stamp: topic.stamp, choice, until };
  }
  return { ...state.pluginDay, [spec.id]: { day: view.day, marks } };
}

export function revisit(t,now) {
  return Math.min(now + 3600000, new Date(now).setHours(23,59,0,0), t.date?.at ?? Infinity);
}

export function dueText(t) {
  if (t.until) return clock(t.until) + ` ${tr('Review again')}`;
  if (t.date) return t.date.label;
  if (t.updated) return tr('Source updated');
  if (t.requested) return tr('Email mentions today');
  if (t.pinned) return tr('My picks for today');
  return tr('No deadline');
}
