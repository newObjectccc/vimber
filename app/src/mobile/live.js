import { plain } from '../ansi.js';

// Most CLIs write an assistant message to JSONL only after the whole block.
// Recognize just the in-progress answer between the last user line and input
// chrome. Never send a terminal frame, command result, or unclassified line.
const forbidden = /^(?:[│┌└╭╰⎿❯›✻✶✳✽✢✦⏺●•⛬]|(?:Running|Explored|Searching|Edited|Called|Ran|Working|Reading|Thinking|Executing|Waiting|Reconnecting|Tool call|API Error)\b|[\w.-]+\s*\(|(?:esc to|ctrl\+|press enter|allow command)\b)/i;
const borders = /^[─━═]{4}/;
const busy = /\besc to (interrupt|cancel|stop)\b|按 Esc (?:中断|停止)/i;
const clean = v => plain(v).replace(/\u00a0/g, ' ').trimEnd();

export function streamingText(agent, screen) {
  if (agent === 'pi' && typeof screen?.text === 'string') {
    return /[\x00-\x08\x0b-\x1f\x7f]/.test(screen.text) ? '' : screen.text.slice(0, 12000);
  }
  if (typeof screen !== 'string' || !screen || screen.length > 192 * 1024) return '';
  const ansi = screen.split('\n');
  const lines = ansi.map(clean);
  // tmux includes every unused row below a short transcript.
  while (lines.length && !lines.at(-1)) lines.pop();
  const pi = agent === 'pi';
  const droid = agent === 'droid';
  const inputAt = lines.findLastIndex(line => /^──/.test(line) && /Working|思考中/.test(line));
  if (pi ? inputAt < 0 : !lines.slice(-14).some(line => busy.test(line))) return '';
  const marker = {
    codex: /^• /, claude: /^[⏺●] /, droid: /^⛬ /,
  }[agent];
  if (!marker && !pi) return '';
  // Pi's answer starts at the background reset after the highlighted prompt.
  // Codex and Claude use different colors for tool summaries and prose.
  const index = pi ? ansi.findLastIndex((raw, i) => i < inputAt && /^\x1b\[49m \S/.test(raw)) :
    lines.findLastIndex(line => marker.test(line));
  if (index < 1) return '';
  if (agent === 'codex' && !/\x1b\[2m• \x1b\[0m/.test(ansi[index])) return '';
  if (agent === 'claude' && !/\x1b\[(?:38;5;23[01]|97)m(?:\x1b\[49m)?[⏺●]\x1b\[39m /.test(ansi[index])) return '';
  if (droid && (!/\x1b\[38;[\d;]+m(?:\x1b\[49m)?⛬\x1b\[0m  /.test(ansi[index]) ||
      !lines.slice(index + 1).some(line => /Streaming\.{3}\s+\(Press ESC to stop\)/i.test(line)))) return '';
  const before = lines.slice(0, index);
  if (pi) {
    if (!ansi.slice(0, index).some(v => /\x1b\[48;/.test(v))) return '';
  } else if (droid) {
    // Factory draws a two-tone prompt background, not a textual prompt sign.
    const prompt = ansi.findLastIndex(line => /^\x1b\[48;[\d;]+m \x1b\[48;[\d;]+m  \S/.test(line));
    if (prompt < 0 || prompt >= index) return '';
  } else {
    if (!before.some(line => /^[›❯>]\s+\S/.test(line))) return '';
    // The prior answer may remain visible while the next request is working.
    // Ignore the editor below its rule and reject any newer submitted prompt.
    for (const line of lines.slice(index + 1)) {
      if (borders.test(line)) break;
      if (/^[›❯>]\s+\S|^\s*[⎿└]/.test(line)) return '';
    }
  }
  const indent = pi ? 1 : droid ? 3 : 2;
  const parts = [lines[index].slice(indent)];
  if (!parts[0] || forbidden.test(parts[0]) || /^\x1b\[[^\n]*\x1b\[1m\w+\(/.test(ansi[index])) return '';
  for (let i = index + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) {
      if (!parts.at(-1)) break;
      parts.push('');
      continue;
    }
    if (borders.test(line) || !line.startsWith(' '.repeat(indent)) || busy.test(line)) break;
    const body = line.slice(indent);
    if (forbidden.test(body.trimStart())) break;
    parts.push(body);
  }
  const value = parts.join('\n').trim();
  return /[\x00-\x09\x0b-\x1f\x7f]/.test(value) ? '' : value.slice(0, 12000);
}

export function streamChange(previous, next) {
  if (!next || next === previous) return null;
  const offset = previous && next.startsWith(previous) ? previous.length : 0;
  return { offset, text: next.slice(offset) };
}
