import { builtinAgents } from './agent-status.js';

// Ctrl+V has other meanings in arbitrary programs and in CLI menus.
export const supportsImagePaste = (agent, inputMode) => builtinAgents.includes(agent) && !inputMode;
const image = file => file.type.startsWith('image/');

export function agentPasteKey(event, agent, inputMode) {
  // The CLI will read the system clipboard, so require a real user paste.
  if (!event.isTrusted || event.defaultPrevented || !supportsImagePaste(agent, inputMode)) return null;
  const data = event.clipboardData;
  const hasImage = Array.from(data?.items || []).some(item => item.kind === 'file' && image(item))
    || Array.from(data?.files || []).some(image);
  return hasImage ? '\x16' : null;
}
