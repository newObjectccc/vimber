// One allowlist for the host, phone and both attachment transfer endpoints.
// A v1 peer understands "now" as stop-and-send. Only send "steer" when the
// host explicitly advertises it on this working card.
export const liveMessages = new Set(['queue', 'now', 'steer']);
export const turnActions = new Set([...liveMessages, 'pause', 'unqueue', 'resumeQueue']);
export const canSteer = agent => ['codex', 'droid', 'pi'].includes(agent);
