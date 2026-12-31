// OpenCode and MiMo load this file only for a Vimber launch. A completed
// model call can be followed by a tool call, so wait for the same session
// to go idle. Never copy prompts, file paths or tool results into the marker.
import { writeFileSync, renameSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const terminalStatus = async () => {
  const { VC_STATUS_DIR: dir, VC_SESSION: key, VC_AGENT: agent } = process.env;
  if (!['opencode', 'mimo'].includes(agent) || !dir || !isAbsolute(dir) || !/^[\w-]+$/.test(key || '')) return {};
  const file = join(dir, key + '.turn');
  let session, active = false, result;
  const publish = event => {
    try {
      const tmp = file + '.' + randomUUID();
      writeFileSync(tmp, JSON.stringify({ event }), { flag: 'wx', mode: 0o600 });
      renameSync(tmp, file);
    } catch { /* A status failure must never block a user turn. */ }
  };
  return {
    'chat.message': async ({ sessionID }) => {
      if (!session || session !== sessionID) return;
      active = true;
      result = null;
      publish('Working');
    },
    event: async ({ event }) => {
      const { type, properties } = event;
      const { info, sessionID, error } = properties || {};
      if (type === 'session.created' && info?.id && !info.parentID) {
        session = info.id;
        active = false;
        return;
      }
      if (!active || (sessionID || info?.sessionID) !== session) return;
      if (type === 'message.updated' && info?.role === 'assistant') {
        if (info.error) result = info.error.name === 'MessageAbortedError' ? 'Interrupted' : 'StopFailure';
        else result = info.finish === 'stop' && info.time?.completed ? 'Stop' : null;
      } else if (type === 'permission.asked') publish('PermissionRequest');
      else if (type === 'question.asked') publish('UiPrompt');
      else if (['permission.replied', 'question.replied', 'question.rejected'].includes(type)) publish('Working');
      else if (type === 'session.error') {
        result = error?.name === 'MessageAbortedError' ? 'Interrupted' : 'StopFailure';
        publish(result);
      } else if (type === 'session.idle' || (type === 'session.status' && properties.status?.type === 'idle')) {
        active = false;
        publish(result || 'Interrupted');
      }
    },
  };
};
