// Herd health symptom checker (Ranch-working): ranking from the data's own associations, red flags,
// the "no invented dose" rule, and logging a treatment through the existing herd pattern.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryBackend } from '../src/core/db.js';
import { createStore, scope } from '../src/core/store.js';
import { saveFarm } from '../src/core/farm.js';
import { save as saveShared, PRODUCT, STOCK, REMINDER } from '../src/core/entities.js';
import { onHand } from '../src/core/inventory.js';
import { ANIMAL, saveAnimal, saveTreatment } from '../src/modules/herd/herd.js';
import {
  SYMPTOMS, rankConditions, redFlagsFor, conditionById, doseText, hasPublishedDose, NO_DOSE, conditions, triage,
} from '../src/modules/herd/health.js';

let clock = 1000;
async function freshOps() {
  const s = createStore(memoryBackend(), { now: () => ++clock });
  const farm = await saveFarm(s, { name: 'Lazy K', ownerName: 'Kim', state: 'SD', county: 'Meade', crops: false, livestock: true, acres: '2000' });
  return scope(s, farm.id);
}

test('the symptom picker is built from the data triage table (8 signs), mapped to full conditions', () => {
  assert.equal(SYMPTOMS.length, triage.length);
  assert.equal(SYMPTOMS.length, 8);
  const fever = SYMPTOMS.find(s => s.key === 'fever');
  assert.ok(fever, 'fever is a symptom');
  assert.deepEqual([...fever.ids].sort(), ['adult_diarrhoea', 'anaplasmosis', 'blackleg', 'brd', 'foot_rot', 'mastitis', 'metritis']);
  assert.ok(SYMPTOMS.every(s => s.ids.every(id => conditionById(id))), 'every mapped id is a real condition');
});

test('ranking is by match count, most first, and always a LIST — never one diagnosis', () => {
  const ranked = rankConditions(['fever', 'coughing']);
  assert.ok(ranked.length > 1, 'a list, not a single answer');
  assert.equal(ranked[0].id, 'brd', 'BRD matches both fever and coughing');
  assert.equal(ranked[0].matches, 2);
  assert.ok(ranked.slice(1).every(r => r.matches === 1), 'the rest match one');
  // ordering: highest match count first
  for (let i = 1; i < ranked.length; i++) assert.ok(ranked[i - 1].matches >= ranked[i].matches);
});

test('no symptoms, or an unknown sign, never fabricates a result', () => {
  assert.deepEqual(rankConditions([]), []);
  assert.deepEqual(rankConditions(['not-a-sign']), []);
  // a single sign still yields the data's list for that sign (could be several), not a verdict
  const eye = rankConditions(['eye-discharge']);
  assert.ok(Array.isArray(eye));
  assert.ok(eye.every(r => r.condition));
});

test('red flags for the matched conditions are collected, in rank order', () => {
  const ranked = rankConditions(['fever', 'sudden-death']);
  const flags = redFlagsFor(ranked);
  assert.ok(flags.length, 'some matched conditions carry red flags');
  const brd = flags.find(f => f.id === 'brd');
  assert.ok(brd && brd.flags.length, 'BRD red flags surfaced');
  assert.ok(flags.every(f => Array.isArray(f.flags) && f.flags.length));
});

test('doses are shown exactly as the data gives them — never invented', () => {
  const scours = conditionById('calf_scours');
  assert.equal(doseText(scours), NO_DOSE, 'the no-dose text is returned verbatim');
  assert.equal(hasPublishedDose(scours), false);
  const brd = conditionById('brd');
  assert.equal(hasPublishedDose(brd), true);
  assert.match(doseText(brd), /Tulathromycin/);
  // every condition either has a real dose string or exactly the no-dose text
  for (const c of conditions) {
    const d = doseText(c);
    assert.ok(typeof d === 'string' && d.length, `${c.id} has dose text`);
  }
});

test('logging a treatment follows the existing herd pattern: stock out, Today reminder, animal record', async () => {
  const ops = await freshOps();
  const animal = await saveAnimal(ops, { tag: '501', sex: 'cow', status: 'current' });
  const drug = await saveShared(ops, PRODUCT, { name: 'Draxxin', kind: 'medicine', unit: 'ml', meatWithdrawalDays: '18' });
  await saveShared(ops, STOCK, { productId: drug.id, date: '2026-06-01', direction: 'in', qty: '100' });

  // the health "Log treatment" calls the same saveTreatment the rest of the herd module uses
  const c = conditionById('brd');
  const reason = `${c.name} — signs: Fever, Coughing`;
  const t = await saveTreatment(ops, animal, { date: '2026-06-10', productId: drug.id, amount: '15', route: 'SQ', reason });

  assert.equal(t.data.reason, reason, 'the condition and signs are on the record');
  assert.equal(onHand((await ops.list(STOCK)).map(s => s.data))[drug.id], 85, '15 ml came out of Supplies');
  assert.equal(t.data.meatUntil, '2026-06-28', '18-day withdrawal set');
  const rem = await ops.get(REMINDER, t.data.reminderId);
  assert.ok(rem && rem.data.due === '2026-06-28', 'a do-not-ship reminder is on Today');
  assert.deepEqual((await ops.list(ANIMAL)).map(a => a.id), [animal.id]);
});
