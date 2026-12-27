import { existsSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';

import { execFileSync } from 'node:child_process';

export default function status(pi) {
  const { VC_STATUS_DIR: dir, VC_SESSION: id } = process.env;
  if (!dir || !id) return;
  const path = `${dir}/${id}`;
  function write(event, ctx, extra = {}) {
    try {
      const body = JSON.stringify({ session_id: ctx.sessionManager.getSessionId(), ...extra });
      const frame = `${event}\n${body}`;
      const tmp = `${path}.tmp.${process.pid}`;
      writeFileSync(tmp, frame, { mode: 0o600 });
      renameSync(tmp, path);
      if (event === 'UserPromptSubmit' && !existsSync(path + '.prompt')) {
        writeFileSync(path + '.prompt', frame, { flag: 'wx', mode: 0o600 });
      }
    } catch { /* status reporting must never interrupt a live Pi session */ }
  }

  let error, active = false, waiting = false, last = 'SessionStart';
  // The Mac requests frames only for a paired viewer watching a live turn.
  // Pi exposes its original Markdown even when the detached TUI has no colors.
  let nextPreview = 0;
  function clearPreview() {
    nextPreview = 0;
    for (const suffix of ['.frame', '.watch']) {
      try { unlinkSync(path + suffix); } catch { /* no mobile viewer */ }
    }
  }
  pi.on('message_update', (e, ctx) => {
    const now = Date.now();
    if (!active || waiting || now < nextPreview || e.message?.role !== 'assistant' ||
        e.assistantMessageEvent?.type !== 'text_delta') return;
    nextPreview = now + 180;
    try {
      const watching = statSync(path + '.watch', { throwIfNoEntry: false });
      if (!watching || now - watching.mtimeMs > 3500) return;
      const text = e.message.content.filter(part => part.type === 'text' && typeof part.text === 'string' &&
        !part.hidden).map(part => part.text).join('\n').slice(0, 12000);
      if (!text) return;
      const tmp = path + '.frame.' + process.pid;
      writeFileSync(tmp, JSON.stringify({ sid: ctx.sessionManager.getSessionId(), text }), { mode: 0o600 });
      renameSync(tmp, path + '.frame');
    } catch { /* a disappearing viewer must never interrupt a turn */ }
  });
  pi.on('message_end', e => { if (e.message?.role === 'assistant') clearPreview(); });
  const report = ctx => write(waiting ? 'UiPrompt' : last, ctx, last === 'StopFailure' ? { error } : last === 'Stop' ? { outcome: 'completed' } : {});
  pi.on('session_start', (_, ctx) => {
    error = undefined; active = waiting = false; last = 'SessionStart';
    report(ctx);
  });
  // Add to this run only. Never write a custom message to Pi's transcript.
  pi.on("before_agent_start", (event) => {
    if (event.messageType === "custom") return;
    try {
      const output = execFileSync(dir + "/../hooks/vc-consensus.sh", [], {
        input: "", encoding: "utf8", timeout: 3000,
      });
      const text = output && JSON.parse(output).hookSpecificOutput?.additionalContext;
      if (text) return { systemPrompt: event.systemPrompt + "\n\n" + text };
    } catch {}
  });
  pi.on('input', (e, ctx) => write('UserPromptSubmit', ctx, { prompt: e.text?.slice(0, 512) }));
  pi.on('agent_start', (_, ctx) => {
    clearPreview();
    active = true; error = undefined; last = 'Working'; report(ctx);
  });
  pi.on('ui_prompt_start', (_, ctx) => { waiting = true; report(ctx); });
  pi.on('ui_prompt_end', (_, ctx) => { waiting = false; report(ctx); });
  // turn_end can be followed by a retry. Only publish a final result at settlement.
  pi.on('turn_end', e => {
    const msg = e.message;
    const failed = e.outcome === 'error' || msg?.stopReason === 'error';
    if (!failed) { error = undefined; return; }
    const why = String(msg?.errorMessage ?? '');
    error = /\b(401|403)\b|invalid api key/i.test(why) ? 'authentication_failed'
      : /\b429\b|rate limit/i.test(why) ? 'rate_limit' : 'request_failed';
  });
  pi.on('agent_settled', (e, ctx) => {
    clearPreview();
    if (!active && !e.aborted) return;
    active = false;
    last = e.aborted ? 'Interrupted' : error ? 'StopFailure' : 'Stop';
    report(ctx);
  });
}
