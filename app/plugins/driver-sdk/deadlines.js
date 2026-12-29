import { tr } from './i18n.js';
// A date-only commitment lasts through that calendar day. An instant, in
// contrast, can already be late this morning. Keep those facts separate.
const pad = n => String(n).padStart(2, '0');
export function dayKey(ms) {
  const d = new Date(ms);
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
}
export function clock(ms) {
  const d = new Date(ms);
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

// Microsoft Graph also emits Windows time zone names. Unrecognised names,
// nonexistent local times and ambiguous DST folds need human confirmation.
const windows = new Map(Object.entries({
  'China Standard Time': 'Asia/Shanghai', 'Taipei Standard Time': 'Asia/Taipei',
  'Tokyo Standard Time': 'Asia/Tokyo', 'Singapore Standard Time': 'Asia/Singapore',
  'Korea Standard Time': 'Asia/Seoul', 'India Standard Time': 'Asia/Kolkata',
  'Eastern Standard Time': 'America/New_York', 'Pacific Standard Time': 'America/Los_Angeles',
  'Mountain Standard Time': 'America/Denver', 'Central Standard Time': 'America/Chicago',
  'GMT Standard Time': 'Europe/London', 'W. Europe Standard Time': 'Europe/Berlin',
  'Romance Standard Time': 'Europe/Paris', 'AUS Eastern Standard Time': 'Australia/Sydney',
}));
const zones = new Map();
function wallTime(value, zone) {
  if (!zone) return NaN;
  const naive = Date.parse(value + 'Z');
  if (zone === 'UTC') return naive;
  try {
    if (!zones.has(zone)) zones.set(zone, new Intl.DateTimeFormat('en-US', {
      timeZone: windows.get(zone) || zone, hourCycle: 'h23', year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }));
    const local = ms => {
      const p = Object.fromEntries(zones.get(zone).formatToParts(ms).map(t => [t.type, t.value]));
      return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second, ms % 1000);
    };
    const offsets = new Set([naive - 86400000, naive + 86400000].map(ms => local(ms) - ms));
    const hits = [...offsets].map(offset => naive - offset).filter(ms => local(ms) === naive);
    return hits.length === 1 ? hits[0] : NaN;
  } catch { return NaN; }
}

function dueTime(i) {
  const raw = i.due;
  if (/^\d{11,14}$/.test(raw)) {
    const ms = Number(raw);
    return i.dueAllDay ? new Date(ms).toISOString().slice(0, 10) : ms;
  }
  const date = raw.slice(0, 10);
  if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
    !new Date(date).toISOString().startsWith(date)) return NaN;
  if (raw.length === 10) return date;
  if (!/^.{10}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:\d\d)?$/.test(raw)) return NaN;
  const value = raw.replace(/(\.\d{3})\d+/, '$1');
  return /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : wallTime(value, i.dueZone);
}

export function deadline(item, now) {
  if (!item.due || item.due === '0') return null;
  const parsed = dueTime(item);
  const dayOnly = typeof parsed === 'string';
  if (!dayOnly && !Number.isFinite(parsed)) return { item, unknown: true, at: Infinity, label: tr('Check due date', '截止时间待核对') };
  const day = dayOnly ? parsed : dayKey(parsed), current = dayKey(now);
  const at = dayOnly ? new Date(day + 'T23:59:59.999').getTime() : parsed;
  const today = day === current, overdue = at < now;
  const date = day.slice(0,4) === current.slice(0,4) ? day.slice(5).replace('-', '/') : day;
  const label = today ? dayOnly ? tr('Due today', '今天截止') : clock(at) : date + (dayOnly ? '' : ' ' + clock(at));
  return { item, day, at, dayOnly, overdue, today, label: (overdue ? `${tr('Overdue ·', '已逾期 ·')} ` : '') + label };
}
