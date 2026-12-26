// Use only resolved, enabled entries. No files, routing data or executable
// commands cross the native menu boundary. Selection returns a stable id.
export const MANAGE = '@manage';

export const menuEntries = registry => registry.active.map(p => ({
  id:p.id, title:p.view.title, command:p.command, key:p.keys.open?.at(-1) || null,
}));

// Rendering happens on every keystroke. Serialize changes and only rebuild the
// native submenu when the resolved catalog changes. A click can toggle a native
// check mark before the webview has accepted it, so clicks resync even on a veto.
export function createMenuSync(write, onError) {
  let desired, sentRegistry, pending, running;
  async function drain() {
    while (pending) {
      const { registry, active, enabled } = pending;
      pending = null;
      try {
        const entries = sentRegistry === registry ? null : menuEntries(registry);
        await write({ entries, active, enabled });
        sentRegistry = registry;
        onError('');
      } catch (error) {
        sentRegistry = null;
        onError(String(error));
      }
    }
    running = null;
  }
  return (registry, active, enabled, force = false) => {
    if (!force && desired?.registry === registry && desired.active === active && desired.enabled === enabled) return running;
    desired = pending = { registry, active, enabled };
    return running ||= Promise.resolve().then(drain);
  };
}
