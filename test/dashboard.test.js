// The home dashboard's aggregation logic (src/core/dashboard.js). Pure functions, so these feed seeded
// records and fixed dates and check only what the dashboard selects, orders and words — no DOM, no store.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dueWord, needsAttention, landTotals, lowOrEmptySupplies, comingUp, recentActivity, isEmptyFarm, gettingStarted,
} from '../src/core/dashboard.js';

const TODAY = '2026-06-15';
const reminder = (id, title, due) => ({ id, data: { title, due } });

// ---- dueWord: plain-words timing relative to today
test('dueWord says overdue, today, tomorrow and days out in plain words', () => {
  assert.equal(dueWord(TODAY, TODAY), 'due today');
  assert.equal(dueWord(TODAY, '2026-06-16'), 'due tomorrow');
  assert.equal(dueWord(TODAY, '2026-06-20'), 'due in 5 days');
  assert.equal(dueWord(TODAY, '2026-06-14'), '1 day overdue');
  assert.equal(dueWord(TODAY, '2026-06-10'), '5 days overdue');
});

// ---- needsAttention: selection, ordering and red/amber levels
test('needsAttention orders reminders soonest-first and marks overdue red, upcoming amber', () => {
  const rows = needsAttention({
    today: TODAY,
    reminders: [
      reminder('r1', 'Preg check', '2026-06-18'),   // due in 3 days (amber)
      reminder('r2', 'Pay cash rent', '2026-06-01'), // overdue (red)
      reminder('r3', 'Order tags', '2026-06-16'),    // tomorrow (amber)
      reminder('r4', 'Far off', '2026-09-01'),       // beyond 7 days → excluded
    ],
  });
  const reminderRows = rows.filter(r => r.key.startsWith('reminder:'));
  assert.deepEqual(reminderRows.map(r => r.text), [
    'Pay cash rent — 14 days overdue',
    'Order tags — due tomorrow',
    'Preg check — due in 3 days',
  ]);
  assert.deepEqual(reminderRows.map(r => r.level), ['red', 'amber', 'amber']);
  assert.ok(!rows.some(r => /Far off/.test(r.text)), 'reminders beyond 7 days are not in Needs attention');
});

test('needsAttention lists withdrawals and re-entries red, pre-harvest amber, in section order', () => {
  const rows = needsAttention({
    today: TODAY,
    withdrawals: [{ tag: '202', product: 'Vision 7', until: '2026-07-01', href: '#/herd/a/x' }],
    reentries: [{ name: 'North 80', product: 'Roundup', until: '2026-06-17', href: '#/crops/p/y' }],
    preharvests: [{ name: 'South 40', product: 'Roundup', until: '2026-08-01', href: '#/crops/p/z' }],
  });
  assert.equal(rows.length, 3);
  assert.match(rows[0].text, /202 in withdrawal \(Vision 7\) — do not ship, clears Jul 1, 2026/);
  assert.equal(rows[0].level, 'red');
  assert.match(rows[1].text, /North 80 in re-entry \(Roundup\) — stay out, safe Jun 17, 2026/);
  assert.equal(rows[1].level, 'red');
  assert.match(rows[2].text, /South 40: do not harvest \(Roundup\) before Aug 1, 2026/);
  assert.equal(rows[2].level, 'amber');
});

test('needsAttention surfaces empty and low supplies, then a backup-overdue row', () => {
  const rows = needsAttention({
    today: TODAY,
    supplies: [{ name: 'Ivomec', href: '#/supplies/i', level: 'red' }, { name: 'Vision 7', href: '#/supplies/v', level: 'amber' }],
    backup: { overdue: true, lastIso: '2026-05-01', href: '#/backup' },
  });
  assert.equal(rows[0].text, 'Ivomec — none on hand');
  assert.equal(rows[0].level, 'red');
  assert.equal(rows[1].text, 'Vision 7 — low stock');
  assert.equal(rows[1].level, 'amber');
  assert.equal(rows[2].key, 'backup');
  assert.match(rows[2].text, /Last backup May 1, 2026 — back up now/);
  assert.equal(rows[2].level, 'amber');
});

test('needsAttention is empty when nothing is pending', () => {
  assert.deepEqual(needsAttention({ today: TODAY, backup: { overdue: false } }), []);
});

// ---- landTotals
test('landTotals sums acres (one decimal) and counts fields', () => {
  assert.deepEqual(landTotals([
    { data: { acres: '80' } }, { data: { acres: '40.5' } }, { data: { acres: 'pasture' } },
  ]), { acres: 120.5, fields: 3 });
  assert.deepEqual(landTotals([]), { acres: 0, fields: 0 });
});

// ---- lowOrEmptySupplies: only tracked supplies, zero = red, at/under reorderAt = amber
test('lowOrEmptySupplies flags only tracked supplies, zero red and low amber', () => {
  const products = [
    { id: 'p1', data: { name: 'Ivomec' } },               // tracked, zero on hand → red
    { id: 'p2', data: { name: 'Vision 7', reorderAt: '5' } }, // tracked, 3 ≤ 5 → amber
    { id: 'p3', data: { name: 'Draxxin', reorderAt: '5' } }, // tracked, 20 > 5 → fine
    { id: 'p4', data: { name: 'Never used' } },            // not tracked → ignored
  ];
  const out = lowOrEmptySupplies(products, { p1: 0, p2: 3, p3: 20, p4: 0 }, new Set(['p1', 'p2', 'p3']));
  assert.deepEqual(out.map(s => [s.name, s.level]), [['Ivomec', 'red'], ['Vision 7', 'amber']]);
});

// ---- comingUp: future only, soonest first, capped
test('comingUp keeps today-forward items, soonest first, capped at the limit', () => {
  const items = [
    { date: '2026-06-10', text: 'past' },
    { date: TODAY, text: 'today' },
    { date: '2026-06-20', text: 'later' },
    { date: '2026-06-17', text: 'soon' },
    { date: '2026-06-25', text: 'last' },
    { date: '2026-06-30', text: 'dropped' },
  ];
  assert.deepEqual(comingUp(items, TODAY, 4).map(i => i.text), ['today', 'soon', 'later', 'last']);
});

// ---- recentActivity: newest first by date then ts, capped
test('recentActivity sorts newest first by date then timestamp, capped at the limit', () => {
  const items = [
    { date: '2026-06-01', ts: 1, text: 'old' },
    { date: '2026-06-14', ts: 5, text: 'same-day earlier' },
    { date: '2026-06-14', ts: 9, text: 'same-day later' },
    { date: '2026-06-15', ts: 2, text: 'newest' },
  ];
  assert.deepEqual(recentActivity(items, 3).map(i => i.text), ['newest', 'same-day later', 'same-day earlier']);
});

// ---- isEmptyFarm
test('isEmptyFarm is true only with no land, no crop/animal and no activity', () => {
  assert.equal(isEmptyFarm({ hasLand: false, hasCropOrAnimal: false, hasActivity: false }), true);
  assert.equal(isEmptyFarm({ hasLand: true, hasCropOrAnimal: false, hasActivity: false }), false);
  assert.equal(isEmptyFarm({ hasLand: false, hasCropOrAnimal: true, hasActivity: false }), false);
  assert.equal(isEmptyFarm({ hasLand: false, hasCropOrAnimal: false, hasActivity: true }), false);
});

// ---- gettingStarted: steps check off from data; wording and links follow the enterprises
test('gettingStarted checks each step off as its data appears', () => {
  const steps = gettingStarted({ hasLand: true, hasCropOrAnimal: false, hasActivity: false, hasBackup: false, grows: true, runsLivestock: true });
  assert.deepEqual(steps.map(s => s.done), [true, false, false, false]);
  assert.equal(steps[1].label, 'Add a crop or an animal');
});

test('gettingStarted words step two for a crops-only and a livestock-only operation', () => {
  assert.equal(gettingStarted({ grows: true, runsLivestock: false })[1].label, 'Add a crop');
  assert.equal(gettingStarted({ grows: true, runsLivestock: false })[1].href, '#/crops/new');
  assert.equal(gettingStarted({ grows: false, runsLivestock: true })[1].label, 'Add an animal');
  assert.equal(gettingStarted({ grows: false, runsLivestock: true })[1].href, '#/herd/new');
});
