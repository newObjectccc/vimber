// These terminals have no per-launch completion hook. Match their live UI,
// including the editor, never a timeout or just the end of screen activity.
// Only keep the last observation on the in-memory snapshot, not in the layout.
function aiderFrame(lines) {
  if (/^ *[█░]+ +Waiting for \S/.test(lines.at(-1))) return { active: true };
  if (lines.at(-1) !== '>') return {};
  const body = lines.filter(l => l.trim());
  if (!/^─{4,}$/.test(body.at(-2))) return {};
  // Token statistics appear before returning to the prompt. An older
  // response must not complete a rejected or interrupted request.
  const last = body.slice(0, -2).findLastIndex(l => /^(?:> |Tokens: |litellm\.\w+Error:|\^C again to exit)/.test(l));
  const row = body[last] || '';
  if (/^litellm\.\w+Error:/.test(row)) return { error: row };
  if (row.startsWith('^C again to exit')) return { interrupted: true };
  if (/^Tokens: [\d,.]+k? sent, [1-9][\d,.]*k? received\./i.test(row)) return { key: row };
  return { ready: last < 0 };
}

function crushFrame(lines, tail) {
  const footer = lines.at(-1);
  if (/esc (?:press again to )?cancel [·•]/i.test(footer) && /ctrl\+p commands/i.test(footer)) return { active: true };
  // The sidebar shows the model too. Only the reply footer includes a
  // duration and a rule. Ignore the changing tips in the input field.
  const completed = /^ *◇ +.{1,128}? +(?:[\d.]+(?:ms|[hms]) *){1,3}─{3}/;
  const last = lines.findLastIndex(l => completed.test(l) || /^ *(?:│ +\S|ERROR +API Error|Canceled\b)/.test(l));
  const row = lines[last] || '';
  const key = row.match(completed)?.[0];
  if (!/tab focus chat.*ctrl\+p commands/.test(footer)) {
    // A very tall title can push the shortcut strip outside the pane.
    // Require an intact divider and an empty left column below the reply.
    const width = key && row.match(/^.*?─{12,}/)?.[0].length;
    if (width && last >= lines.length - 12 && lines.some(l => l.includes('Charm™')) &&
        lines.slice(last + 1).every(l => !l.slice(0, width).trim())) return { key };
    if (/ctrl\+p commands.*ctrl\+l models/.test(footer) && lines.some(l => /^ *◇ /.test(l))) return { ready: true };
    return /^ *ERROR +/.test(footer) && /:::/m.test(tail) ? { error: footer } : {};
  }
  if (/^ *ERROR +API Error/.test(row)) return { error: lines.slice(last, last + 3).join(' ') };
  if (/^ *Canceled\b/.test(row)) return { interrupted: true };
  return { key, ready: last < 0 };
}

function openCodeFrame(lines) {
  // Both CLIs render an assistant footer before a response exists. The
  // duration only appears on successful completion, never while using tools.
  const footer = lines.at(-1);
  if (!/ctrl\+p (?:commands|设置)/i.test(footer)) return {};
  if (/esc (?:again to )?interrupt/i.test(footer)) return { active: true };
  const last = lines.findLastIndex(l => /^ *▣ +.+? · /.test(l));
  if (last < 0) return { ready: /\btab (?:agents|切换模式)/.test(footer) };
  const row = lines[last];
  const stamp = row.match(/^ *▣ +.{1,90}? · .{1,100}? · (?:[\d.]+(?:ms|[hms]) *){1,3}(?= |$)/);
  if (stamp) return { key: stamp[0].trim() };
  if (/ · interrupted\b/.test(row)) return { interrupted: true };
  const problem = lines.slice(Math.max(0, last - 6), last).findLast(l =>
    /^ *(?:✗ +|┃ +(?:invalid api key|unauthorized|authentication failed|rate limit|(?:API )?Error:|40[13]\b|429\b))/i.test(l));
  return problem ? { error: problem } : {};
}

function frame(agent, lines, tail) {
  if (agent === 'aider') return aiderFrame(lines);
  if (agent === 'crush') return crushFrame(lines, tail);
  if (agent === 'opencode' || agent === 'mimo') return openCodeFrame(lines);
  if (agent === 'zcode') {
    if (/esc to interrupt/i.test(tail) && /Type to queue input/i.test(tail)) return { active: true };
    if (!/│[ \t]*Type a prompt\b/i.test(tail)) return {};
    const screen = lines.join('\n');
    if (/Operation cancelled\.\s*\n.*Last +turn complete/i.test(screen)) return { interrupted: true };
    if (/Turn failed\.\s*\n.*Last +turn error/i.test(screen)) return { error: screen };
    const id = screen.match(/Ready\.\s*\n.*Last +turn (turn_[a-z0-9-]{8})/i)?.[1];
    return { key: id, ready: /Ready\.\s*\n.*Last +idle/i.test(screen) };
  }
  if (agent === 'kimi') {
    const editor = lines.findLastIndex(l => /^ *│ *>/.test(l));
    if (editor < lines.length - 10 || editor < 1 || !/╭──/.test(lines[editor - 1]) || !/╰──/.test(lines[editor + 1])) return {};
    const body = lines.slice(0, editor - 1);
    const last = body.findLastIndex(l => /^ *(?:❯ |● |Error: \[provider\.|Worked for |Interrupted by user|[🌑-🌘])/u.test(l));
    const row = body[last]?.trim() || '';
    if (/^Error: \[provider\./.test(row)) return { error: row };
    if (row === 'Interrupted by user') return { interrupted: true };
    if (/^[🌑-🌘] +·/u.test(row)) return { active: true };
    if (/^Worked for .+ · done \d{1,2}:\d\d/i.test(row)) return { key: row };
    if (!row && body.some(l => l.includes('No session yet'))) return { ready: true };
  }
  if (agent === 'gemini') {
    const bar = lines.findLastIndex(l => l.trim() === '? for shortcuts');
    if (/\(esc to cancel\b/i.test(tail) && (bar < 0 || bar < lines.length - 12)) return { active: true };
    if (bar < 1 || bar < lines.length - 12 || !/^ *> +Type your message\b/im.test(tail)) return {};
    const body = lines.slice(0, bar);
    const row = body.findLastIndex(l => /^ *(?:> |✦ |✕ \[API Error:|ℹ Request cancelled\.)/.test(l));
    const line = body[row]?.trim() || '';
    if (line.startsWith('✕ [API Error:')) return { error: line };
    if (line === 'ℹ Request cancelled.') return { interrupted: true };
    // When the first line scrolls out, Gemini's indented continuation
    // fills the pane above the restored editor. Key both views by the end.
    const continuation = !line && body.length >= 8 && body.every(l => !l.trim() || l.startsWith('  ')) &&
      body.filter(l => l.trim()).length >= 5;
    if (line.startsWith('✦ ') || continuation) {
      const end = body.findLast(l => l.trim()).trim().replace(/^✦ +/, '');
      return { key: end.slice(-32) };
    }
    if (!line) return { ready: true };
  }
  return {};
}

export function terminalTurn(card, lines, tail, previous, now) {
  if (!['kimi', 'gemini', 'zcode', 'aider', 'crush', 'opencode', 'mimo'].includes(card.agent)) return;
  const prior = previous?.terminalTurn;
  const sample = frame(card.agent, lines, tail);
  // undefined = no editor observed. null = observed a fresh, empty editor.
  const key = prior?.key ?? null;
  if (sample.error) return { terminalTurn: { key }, error: sample.error };
  if (sample.interrupted) return { terminalTurn: { key }, status: 'interrupted' };
  if (sample.active) return { terminalTurn: { key, active: true }, status: 'working' };
  if (sample.ready) return { terminalTurn: { key }, status: 'idle' };
  if (!sample.key) return prior && { terminalTurn: prior };
  // Reattaching, scrolling or deleting an unsent draft can reveal the same
  // frame again. An already visible reply on startup is a baseline.
  const fresh = prior ? prior.active || key !== sample.key : !previous && card.lastStatus === 'working';
  const estimatedAt = fresh ? now : card.completedAt;
  return { terminalTurn: { key: sample.key }, status: estimatedAt ? 'done' : 'idle', estimatedAt };
}
