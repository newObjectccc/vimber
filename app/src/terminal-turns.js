// These terminals have no per-launch completion hook. Match their live UI,
// including the editor, never a timeout or just the end of screen activity.
// Only keep the last observation on the in-memory snapshot, not in the layout.
function frame(agent, lines, tail) {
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
    if (line.startsWith('✦ ')) return { key: line.slice(0, 32) };
    if (!line) return { ready: true };
  }
  return {};
}

export function terminalTurn(card, lines, tail, previous, now) {
  if (!['kimi', 'gemini', 'zcode'].includes(card.agent)) return;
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
