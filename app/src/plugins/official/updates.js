import { tr } from '../../i18n.js';
import { driverCall, previewDriver, verifyDriver } from './catalog.js';
import { checkedShortcut } from '../shortcuts.js';
import { slotFor } from '../contributions.js';
import { probe } from './runtime.js';
import { closed } from '../inbox.js';
import { tabWithin } from '../../focus.js';

const period = 6 * 60 * 60 * 1000;

export function compareVersions(a, b) {
  const right = b.split('.').map(Number);
  for (const [i,n] of a.split('.').entries()) {
    if (Number(n) !== right[i]) return Number(n) - right[i];
  }
  return 0;
}

export function driverBusy(h, id) {
  if (h.officialDrivers?.get(id)?.driver.updateBusy?.()) return true;
  if (id !== 'work-station') return false;
  if (h.real.runs.some(r => r.plugin === id && !closed(r))) return true;
  return [...(h.real.launches || []),...(h.real.delegations || [])].some(l => {
    if (['sending','queued','waiting'].includes(l.flow?.stage)) return true;
    return [l.work, l.check].some(role => {
      const c = role?.startedAt && h.host.byId(role.card);
      return !!c && ['starting','working','waiting'].includes(h.host.status(c));
    });
  });
}

export const updateCount = h => [...(h.official?.values() || [])].filter(row => row.offer).length;
function signal(h) {
  if (h.panel === 'manager') h.paint();
  h.host.render();
}

export async function checkUpdates(h, manual = false) {
  if (h.checking || !h.official || h.applyingUpdate) return;
  h.checkAfter = Date.now() + period;
  const todo = [...h.official.values()].filter(s => s.pack && !s.updates.pinned && !s.updates.queued &&
    (manual || s.updates.automatic !== false));
  if (!todo.length) {
    if (manual) h.notice(tr('No eligible official plugins. Pinned versions and pending updates are skipped.'));
    return;
  }
  h.checking = true;
  if (h.panel === 'manager') h.paint();
  try {
    await Promise.all(todo.map(async s => {
      try {
        const data = await driverCall(h,'check',{ id:s.id,expected:s.revision });
        if (h.official.get(s.id) !== s) return;
        s.checked = Date.now();
        s.updateError = data?.warnings?.join(' · ') || '';
        s.offer = null;
        if (!data?.offer) return;
        const pack = verifyDriver(data.offer.content,s.id);
        if (compareVersions(pack.version,s.pack.version) <= 0) return;
        checkedShortcut(previewDriver(h,pack), h.registry.active, h.agents);
        s.offer = { ...data.offer, pack };
      } catch (e) { s.updateError = String(e); }
    }));
  } finally {
    h.checking = false;
    signal(h);
  }
}

// Offers are passive. Only exact bytes already confirmed in the update
// dialog may be applied in the background, and only outside an editor.
export async function installDriver(h, state, source, mode = 'install') {
  const { id,revision:expected } = state;
  const pack = verifyDriver(source,id);
  const p = previewDriver(h,pack);
  checkedShortcut(p,h.registry.active,h.agents);
  if (p.enabled) {
    await probe(h, pack);
  }
  if (driverBusy(h,id)) {
    if (mode==='applyQueued') return;
    throw Error(tr('The workflow is still running. Try again later.'));
  }
  if (mode === 'applyQueued' && (h.dialog.open || h.acting || h.submitting || h.visible && h.panel !== 'manager')) return;
  if (id==='work-station' && pack.mcp!=='workstation/1') await h.officialDrivers?.get(id)?.driver.pauseBackground?.();
  await driverCall(h,mode,{ id,expected,...(['install','applyQueued'].includes(mode) ? {content:source} : {}) });
  await h.reload();
  const result = h.registry.plugins.find(item => item.builtin && item.id === id);
  if (!result || h.official.get(id)?.pack?.version !== pack.version)
    throw Error(tr('Plugin load failed. Check its status in the plugin manager.'));
  h.page.querySelector('[data-driver="'+id+'"]')?.scrollIntoView({block:'nearest'});
  return result;
}

export function updateTick(h) {
  if (!h.official || h.acting || h.submitting || h.applyingUpdate || h.checking || h.dialog.open) return;
  if (!(Date.now() < h.checkAfter)) { void checkUpdates(h); return; }
  if (h.visible && h.panel !== 'manager') return;
  const s = [...h.official.values()].find(s => s.pack && s.updates.queued && !s.queueError &&
    !s.updates.pinned && !driverBusy(h,s.id));
  if (!s) return;
  h.applyingUpdate = true;
  installDriver(h,s,s.updates.queued,'applyQueued').then(result => {
    if (result) h.notice(`${tr('Updated while idle')} ` + slotFor(s.id).title);
  }).catch(e => {
    s.queueError = String(e);
    signal(h);
  }).finally(() => { h.applyingUpdate = false; });
}

export function managerKey(h,e) {
  if (tabWithin(h.page,e)) return true;
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.target.closest?.('input,textarea,select')) return;
  const next = ['j','ArrowDown'].includes(e.key), prev = ['k','ArrowUp'].includes(e.key);
  if (!next && !prev && e.key !== 'u') return;
  e.preventDefault();
  if (e.key === 'u') {
    if (!e.repeat) void checkUpdates(h,true);
  } else {
    const buttons = [...h.page.querySelectorAll('button:not(:disabled),summary')].filter(b => b.getClientRects().length);
    const i = buttons.indexOf(document.activeElement);
    const el = buttons[i < 0 ? (next ? 0 : buttons.length-1) : Math.max(0, Math.min(buttons.length-1, i+(next ? 1 : -1)))];
    el?.focus({preventScroll:true}); el?.scrollIntoView({block:'nearest'});
  }
  return true;
}
