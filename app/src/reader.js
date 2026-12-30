import { tr } from './i18n.js';
import { dialogue } from './fork-model.js';
import { asItem, builtinAgents } from './agent-status.js';
import { ansiToHtml, esc, plain } from './ansi.js';
import { text as setText } from './canvas-dom.js';

export const canReadLog = card => !!(card?.sid || card?.fork) && builtinAgents.includes(card.agent);
export const wrap = (i, n) => (i % n + n) % n;

// Literal search on the visible text: colours must not break matches and
// changing case must not shift the offsets of subsequent Unicode characters.
export function occurrences(text, query) {
  if (!query) return [];
  const re = new RegExp(query.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), 'giu');
  const hits = [];
  for (let match; (match = re.exec(text));) hits.push(match.index);
  return hits;
}

// A one-letter search on a long terminal history can yield hundreds of
// thousands of matches. Keep navigation exact without creating that many nodes.
export function highlight(text, hits, length, active) {
  const start = Math.max(0, active - 500), end = Math.min(hits.length, active + 501);
  const html = [];
  let pos = 0;
  for (let i = start; i < end; i++) {
    const at = hits[i];
    html.push(esc(text.slice(pos, at)), '<mark data-hit="' + i + '">', esc(text.slice(at, at + length)), '</mark>');
    pos = at + length;
  }
  return html.join('') + esc(text.slice(pos));
}

function contentHtml(raw, source) {
  if (source === 'markdown') return esc(raw);
  if (source !== 'log') return ansiToHtml(raw);
  return esc(raw).replace(/^── (You|你|codex|claude|droid|pi|grok) ──$/gm,
    (line, speaker) => '<b class="speaker' + (['You', '你'].includes(speaker) ? ' user' : '') + '">' + line + '</b>');
}

// This view has no dependency on a terminal or PTY. It can only read snapshots.
// Every open or source switch invalidates requests made for the previous view.
export class ReadView {
  constructor(host, invoke, onLoaded) {
    this.invoke = invoke;
    this.onLoaded = onLoaded;
    this.body = host.querySelector('#readScroll');
    this.output = host.querySelector('#readOutput');
    this.meta = host.querySelector('#readMeta');
    this.pattern = host.querySelector('#readPattern');
    this.pos = host.querySelector('#readPos');
    this.generation = 0;
    this.body.addEventListener('scroll', () => {
      if (!this.card) return;
      if (!this.query && !this.finding) {
        this.follow = this.atEnd();
        if (this.follow && this.pending && !this.log) this.load();
      }
      this.progress();
    });
    new ResizeObserver(() => {
      if (!this.card) return;
      if (this.follow) this.bottom();
      else if (this.hits.length) this.reveal();
      this.progress();
    }).observe(this.body);
  }

  open(card, snap, archived, log = !snap?.exists && canReadLog(card), summary = '') {
    this.generation++;
    Object.assign(this, {
      card, snap, archived, log, summary, source: '', raw: '', text: '', loading: false, partial: false, note: '',
      query: '', hits: [], index: 0, finding: null, follow: true, pending: false, earlyMoves: [],
    });
    this.setText(this.fallback(), 'preview');
    this.load();
  }

  close() {
    this.generation++;
    this.card = null;
    this.snap = null;
    this.finding = null;
    this.loading = false;
    this.earlyMoves = [];
    this.hits = [];
    this.summary = this.raw = this.text = this.query = this.pattern.textContent = this.output.textContent = '';
    this.body.scrollTop = 0;
  }

  fallback() {
    this.showingSummary = false;
    if (this.card.kind === 'markdown') return '';
    if (this.card.kind === 'note') return this.card.body || '';
    if (this.card.planned) return this.card.draft || '';
    const preview = this.snap?.screen?.trim() ? this.snap.screen : (this.card.preview || []).join('\n');
    this.showingSummary = !preview.trim() && !!this.summary;
    return this.showingSummary ? this.summary : preview;
  }

  // Called only for the active card, after the usual one-second canvas poll.
  sync(snap) {
    if (!this.card || this.card.id !== snap.id) return;
    const prev = this.snap;
    this.snap = snap;
    if (prev?.screen === snap.screen && prev?.activity === snap.activity && prev?.exists === snap.exists && prev?.sid === snap.sid) return;
    if (!snap.exists) {
      // Retain the last readable screen even if the process disappeared.
      this.pending = false;
      this.progress();
      return;
    }
    if (this.log || !this.follow || this.loading || this.finding || this.query) {
      this.pending = true;
      this.progress();
    } else this.load();
  }

  async load() {
    const { card, snap, log, generation } = this;
    const markdown = card.kind === 'markdown';
    if (this.loading || (!markdown && !log && !snap?.exists)) { this.progress(); return; }
    this.loading = true;
    this.pending = false;
    this.note = '';
    this.progress();
    let result;
    try {
      if (log && card.fork) {
        if (card.planned) {
          result = { text: await this.invoke('fork_snapshot', { id: card.id }), partial: false };
        } else {
          const data = await this.invoke('fork_history', { item: asItem(card) });
          result = { text: dialogue(data.turns, card.agent), partial: false };
        }
      } else result = markdown ? await this.invoke('read_consensus', { note: { id: card.id, ws: card.ws } }) : log
        ? await this.invoke('read_conversation', { agent: card.agent, sid: card.sid })
        : await this.invoke('read_scrollback', { id: card.id });
    } catch (err) {
      if ((markdown || (log && card.fork)) && generation === this.generation) this.note = String(err);
      // The pane can disappear between the canvas poll and the capture.
    }
    if (generation !== this.generation) return;
    this.loading = false;
    if (markdown && result) {
      this.partial = result.partial;
      this.setText(result.text, 'markdown');
      if (!result.text.trim()) this.note = tr('Empty file · i to edit');
    } else if (result?.text?.trim()) {
      if (this.source === 'preview' || (this.follow && !this.finding && !this.query)) {
        this.partial = result.partial;
        this.setText(result.text, log ? 'log' : 'pane');
      } else this.pending = true;
    } else {
      this.note ||= log ? tr('No conversation to read') : tr('No scrollback available');
      if (this.source === 'preview' && this.follow) this.setText(this.fallback(), 'preview');
    }
    for (const [key, count] of this.earlyMoves.splice(0)) this.scroll(key, count);
    this.progress();
    if (this.pending && !log && this.follow && !this.query && !this.finding) this.load();
    else this.onLoaded?.(card);
  }

  setText(value, source) {
    const raw = value.replace(/[ \t]+\n/g, '\n').trimEnd();
    if (raw === this.raw && this.source === source) return;
    const top = this.body.scrollTop;
    this.raw = raw;
    this.text = ['log', 'markdown'].includes(source) ? raw : plain(raw);
    this.source = source;
    this.output.classList.toggle('blank', !this.text.trim());
    if (this.query) this.search(this.query);
    else {
      this.paint();
      if (this.follow) this.bottom();
      else this.body.scrollTop = top;
    }
    this.progress();
  }

  paint() {
    if (!this.text.trim()) {
      this.output.textContent = this.loading ? tr('Loading…') : tr('No preview available');
    } else {
      this.output.innerHTML = this.hits.length
        ? highlight(this.text, this.hits, this.query.length, this.index)
        : contentHtml(this.raw, this.source);
    }
  }

  get end() { return Math.max(0, this.body.scrollHeight - this.body.clientHeight); }
  atEnd() { return this.body.scrollTop >= this.end - 1; }
  bottom() { this.body.scrollTop = this.end; }

  scroll(key, count = 1) {
    // The short card preview may not yet scroll when Enter is followed
    // immediately by gg / Ctrl-u. Apply motions to the arriving history.
    if (this.loading && this.source === 'preview' && !this.query) {
      if (key === 'gg' || key === 'G') this.earlyMoves = [];
      if (key !== 'G') this.earlyMoves.push([key, count]);
      return;
    }
    const half = this.body.clientHeight / 2, line = parseFloat(getComputedStyle(this.output).lineHeight);
    if (key === 'G') {
      this.clearSearch();
      this.bottom();
      this.follow = true;
      this.load();
    } else {
      const delta = { k: -line, j: line, 'C-u': -half, 'C-d': half }[key];
      this.body.scrollTop = key === 'gg' ? 0 : this.body.scrollTop + count * delta;
      this.follow = !this.query && this.atEnd();
      if (this.follow && this.pending && !this.log) this.load();
    }
    this.progress();
  }

  // Prefer a literal search hit. Otherwise locate the first visible line,
  // or the latest completed turn when following the tail. A terminal that
  // cannot be mapped uniquely will open the chooser without a selection.
  forkPoint() {
    const log = this.source === 'log' && !this.partial;
    const agent = this.card.planned && this.card.fork ? this.card.fork.parentAgent : this.card.agent;
    const point = offset => ({ text: this.text, offset, log, agent });
    if (this.hits.length) return point(this.hits[this.index]);
    if (this.loading || this.source === 'preview') return { text: '' };
    if (this.follow && this.atEnd()) return log ? point(this.text.length) : null;
    if (!this.body.scrollTop) return point(0);
    const r = this.body.getBoundingClientRect();
    const range = document.caretRangeFromPoint?.(r.left + 22, r.top + 12);
    if (!range || !this.output.contains(range.startContainer)) return { text: '' };
    const prefix = document.createRange();
    prefix.selectNodeContents(this.output);
    prefix.setEnd(range.startContainer, range.startOffset);
    return point(prefix.toString().length);
  }

  beginFind() {
    this.earlyMoves = [];
    this.finding = { top: this.body.scrollTop, follow: this.follow, query: this.query, index: this.index };
    this.follow = false;
    this.progress();
  }

  search(query, index = 0) {
    this.query = query;
    this.hits = occurrences(this.text, query);
    this.index = Math.min(index, Math.max(0, this.hits.length - 1));
    this.paint();
    if (this.hits.length) this.reveal();
    else if (this.finding) this.body.scrollTop = this.finding.top;
    this.progress();
  }

  finishFind(cancel) {
    const before = this.finding;
    if (cancel || !this.query) {
      this.search(before.query, before.index);
      this.follow = before.follow;
      this.body.scrollTop = this.follow ? this.end : before.top;
    }
    this.finding = null;
    if (this.follow && this.pending && !this.log) this.load();
    this.progress();
  }

  clearSearch() {
    if (!this.query) return;
    const top = this.body.scrollTop;
    this.search('');
    this.body.scrollTop = top;
    this.follow = this.atEnd();
    if (this.follow && this.pending && !this.log) this.load();
    this.progress();
  }

  next(n) {
    if (!this.hits.length) return;
    this.index = wrap(this.index + n, this.hits.length);
    this.reveal();
    this.progress();
  }

  reveal() {
    this.output.querySelector('mark.current')?.classList.remove('current');
    const selector = 'mark[data-hit="' + this.index + '"]';
    if (!this.output.querySelector(selector)) this.paint();
    const el = this.output.querySelector(selector);
    if (!el) return;
    el.classList.add('current');
    this.body.scrollTop = el.offsetTop - (this.body.clientHeight - el.offsetHeight) / 2;
  }

  progress() {
    if (!this.card) return;
    const end = this.end, top = this.body.scrollTop, atEnd = top >= end - 1;
    const live = this.snap?.exists && !this.snap.dead;
    const source = this.card.kind === 'markdown' ? tr('Shared context · Saved Markdown') : this.card.kind === 'note' ? tr('Markdown note') : this.card.planned ? (this.card.fork && this.log ? tr('Fork snapshot') : tr('Planned draft'))
      : this.source === 'log' ? tr('Local conversation')
      : this.source === 'pane' ? (this.snap?.exists ? tr('Terminal log') : tr('Last record'))
      : this.showingSummary ? tr('Task snapshot')
      : this.snap?.exists && this.snap.screen?.trim() ? tr('Current screen') : tr('Previous snapshot');
    const state = this.loading ? tr('Loading…') : this.note || (this.pending ? tr('Updated · G to refresh')
      : this.follow && live && !this.log ? tr('Following output')
      : !atEnd ? tr('G for bottom') : '');
    setText(this.meta, [source, this.partial && (this.card.kind === 'markdown' ? tr('Start only') : tr('Recent content only')), state].filter(Boolean).join(' · '));
    this.pos.classList.toggle('miss', !!this.query && !this.hits.length);
    setText(this.pattern, this.query ? '/' + this.query : '');
    setText(this.pos, this.query ? (this.hits.length ? (this.index + 1) + ' / ' + this.hits.length : tr('No match'))
      : !end ? tr('All') : atEnd ? tr('Bottom') : Math.max(0, Math.floor(100 * top / end)) + '%');
  }
}
