// Pins only affect the order of eviction. Candidates have already passed
// sharedCards for this device and project. Preserve recency in the UI.
export function sessionWindow(data, { selection, keep }, tag, describe) {
  const priority = c => c.id === selection?.id ? 2 : keep?.size && keep.has(tag(c)) ? 1 : 0;
  const fit = (rows, limit) => {
    if (rows.length <= limit) return rows;
    if (!selection && !keep?.size) return rows.slice(0, limit);
    const included = new Set([...rows].sort((a, b) => priority(b) - priority(a)).slice(0, limit));
    return rows.filter(c => included.has(c));
  };
  const open = fit(data.cards, 180), archive = fit(data.archived, 120);
  data.cards = open.map(c => describe(c, false));
  data.archived = archive.map(c => describe(c, true));
  // Escaped titles can hit the packet budget before the row limit. Evict
  // ordinary rows first, then other drafts, and the active thread last.
  const encoder = new TextEncoder();
  let json = JSON.stringify(data);
  while (encoder.encode(json).length > 350 * 1024 && (data.cards.length || data.archived.length)) {
    let left = 10;
    for (const level of [0, 1, 2]) {
      for (const rows of [data.archived, data.cards]) {
        for (let i = rows.length - 1; i >= 0 && left; i--) {
          const card = rows[i];
          const weight = card.id === selection?.id ? 2 : keep?.has(card.tag) ? 1 : 0;
          if (weight === level) { rows.splice(i, 1); left--; }
        }
      }
      if (left < 10) break;
    }
    json = JSON.stringify(data);
  }
  return json;
}
