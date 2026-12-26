import { existsSync, renameSync, writeFileSync } from 'node:fs';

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
    if (!active && !e.aborted) return;
    active = false;
    last = e.aborted ? 'Interrupted' : error ? 'StopFailure' : 'Stop';
    report(ctx);
  });
}
