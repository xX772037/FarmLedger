// The home dashboard's aggregation logic, kept pure (no DOM, no storage) so it can be unit-tested with
// seeded data and fixed dates. app.js and the herd/crop modules gather the records and the already-
// computed withdrawal / re-entry / pre-harvest dates (reusing the modules' own calculations), then feed
// them through these helpers to build the Needs-attention, At-a-glance, Coming-up, Recent-activity and
// getting-started views. Nothing here recomputes a withdrawal or interval; it only selects and orders.

import { addDays, daysBetween, showDate } from './dates.js';

/** Plain-words timing for a due date relative to today: "3 days overdue", "due tomorrow", "due in 5 days". */
export function dueWord(today, due) {
  const n = daysBetween(today, due); // >0 future, <0 past
  if (n === 0) return 'due today';
  if (n === 1) return 'due tomorrow';
  if (n === -1) return '1 day overdue';
  if (n > 1) return `due in ${n} days`;
  return `${-n} days overdue`;
}

/**
 * Needs-attention rows, in display order: reminders (overdue then due within `days`, soonest first),
 * animals in withdrawal, fields in re-entry, fields before their earliest-harvest date, supplies at
 * zero (or low) stock, then a backup-overdue row. Each row is { level: 'red'|'amber', text, href, key }.
 * All timing inputs are already-computed dates from the record pages — this only selects and orders.
 *
 * @param reminders  open user reminders [{ id, data:{ title, due } }] (module-made ones are handled via
 *                   withdrawals/reentries/preharvests, so pass only the person's own reminders here)
 * @param today      ISO day
 * @param withdrawals [{ tag, product, until, href }] animals still in meat withdrawal
 * @param reentries   [{ name, product, until, href }] fields still inside a re-entry window
 * @param preharvests [{ name, product, until, href }] fields before their earliest-harvest (PHI) date
 * @param supplies    [{ name, href, level }] zero-stock ('red') or low-stock ('amber') supplies
 * @param backup      { overdue:boolean, lastIso, href } or null
 */
export function needsAttention({ reminders = [], today, withdrawals = [], reentries = [], preharvests = [], supplies = [], backup = null } = {}) {
  const rows = [];
  const until = addDays(today, 7);
  const dueSoon = reminders
    .filter(r => r.data?.due && r.data.due <= until)
    .sort((a, b) => (a.data.due < b.data.due ? -1 : a.data.due > b.data.due ? 1 : 0));
  for (const r of dueSoon) {
    const overdue = r.data.due < today;
    rows.push({ level: overdue ? 'red' : 'amber', key: `reminder:${r.id}`, href: `#/reminders/${encodeURIComponent(r.id)}`,
      text: `${r.data.title} — ${dueWord(today, r.data.due)}` });
  }
  for (const w of withdrawals) rows.push({ level: 'red', key: `withdrawal:${w.href}`, href: w.href,
    text: `${w.tag} in withdrawal${w.product ? ` (${w.product})` : ''} — do not ship, clears ${showDate(w.until)}` });
  for (const r of reentries) rows.push({ level: 'red', key: `rei:${r.href}`, href: r.href,
    text: `${r.name} in re-entry${r.product ? ` (${r.product})` : ''} — stay out, safe ${showDate(r.until)}` });
  for (const p of preharvests) rows.push({ level: 'amber', key: `phi:${p.href}`, href: p.href,
    text: `${p.name}: do not harvest${p.product ? ` (${p.product})` : ''} before ${showDate(p.until)}` });
  for (const s of supplies) rows.push({ level: s.level || 'red', key: `supply:${s.href}`, href: s.href,
    text: `${s.name} — ${s.level === 'amber' ? 'low stock' : 'none on hand'}` });
  if (backup?.overdue) rows.push({ level: 'amber', key: 'backup', href: backup.href || '#/backup',
    text: backup.lastIso ? `Last backup ${showDate(String(backup.lastIso).slice(0, 10))} — back up now` : 'You haven’t backed up yet — back up now' });
  return rows;
}

/** Acres and field count across the operation's land. */
export function landTotals(land = []) {
  let acres = 0;
  for (const l of land) { const a = Number(l.data?.acres); if (Number.isFinite(a)) acres += a; }
  return { acres: Math.round(acres * 10) / 10, fields: land.length };
}

/** Supplies at zero (or, if a reorderAt threshold is set, low) stock, among those with stock history. */
export function lowOrEmptySupplies(products = [], onHandMap = {}, usedIds = new Set()) {
  const out = [];
  for (const p of products) {
    if (!usedIds.has(p.id)) continue; // only supplies actually tracked/used before
    const have = Number(onHandMap[p.id]) || 0;
    const reorderAt = Number(p.data?.reorderAt);
    if (have <= 0) out.push({ name: p.data?.name || 'Supply', href: `#/supplies/${encodeURIComponent(p.id)}`, level: 'red' });
    else if (Number.isFinite(reorderAt) && reorderAt > 0 && have <= reorderAt) out.push({ name: p.data?.name || 'Supply', href: `#/supplies/${encodeURIComponent(p.id)}`, level: 'amber' });
  }
  return out;
}

/** Merge upcoming items (reminders, withdrawal/REI/PHI clear dates) into one list from today forward,
 *  soonest first, capped at `limit`. items: [{ date, text, href }]. */
export function comingUp(items = [], today, limit = 5) {
  return items
    .filter(i => i.date && i.date >= today)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .slice(0, limit);
}

/** Merge recent records into one list, newest first, capped at `limit`.
 *  items: [{ date, ts, text, href }] — sorted by date (desc) then ts (desc) for a stable newest-first order. */
export function recentActivity(items = [], limit = 5) {
  return [...items]
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.ts || 0) - (a.ts || 0)))
    .slice(0, limit);
}

/** Is this a brand-new operation with nothing recorded yet (so show the getting-started checklist)? */
export function isEmptyFarm({ hasLand = false, hasCropOrAnimal = false, hasActivity = false } = {}) {
  return !hasLand && !hasCropOrAnimal && !hasActivity;
}

/** The getting-started checklist, each step checked off automatically as data appears. */
export function gettingStarted({ hasLand = false, hasCropOrAnimal = false, hasActivity = false, hasBackup = false, grows = true, runsLivestock = true } = {}) {
  const addWhat = grows && runsLivestock ? 'a crop or an animal' : grows ? 'a crop' : 'an animal';
  const addHref = grows && !runsLivestock ? '#/crops/new' : !grows && runsLivestock ? '#/herd/new' : '#/crops/new';
  const firstHref = grows && !runsLivestock ? '#/crops' : !grows && runsLivestock ? '#/herd' : '#/crops';
  return [
    { label: 'Add your land (a field or pasture)', done: hasLand, href: '#/land/new' },
    { label: `Add ${addWhat}`, done: hasCropOrAnimal, href: addHref },
    { label: 'Record your first spray, treatment, sale or expense', done: hasActivity, href: firstHref },
    { label: 'Download a backup to keep your records safe', done: hasBackup, href: '#/backup' },
  ];
}
