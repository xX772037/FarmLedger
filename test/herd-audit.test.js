// Audit fixes (Ranch-working): milk withdrawal reminders (Fix 1) and restricted-drug flags (Fix 2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryBackend } from '../src/core/db.js';
import { createStore, scope } from '../src/core/store.js';
import { saveFarm } from '../src/core/farm.js';
import { save as saveShared, PRODUCT, REMINDER } from '../src/core/entities.js';
import { ANIMAL, saveAnimal, saveTreatment, removeTreatment } from '../src/modules/herd/herd.js';
import { catalogItems, flagsFor } from '../src/modules/herd/catalog.js';

let clock = 1000;
async function freshOps() {
  const s = createStore(memoryBackend(), { now: () => ++clock });
  const farm = await saveFarm(s, { name: 'Lazy K', ownerName: 'Kim', state: 'SD', county: 'Meade', crops: false, livestock: true, acres: '2000' });
  return scope(s, farm.id);
}
const drug = (ops, extra) => saveShared(ops, PRODUCT, { name: 'Test med', kind: 'medicine', unit: 'ml', ...extra });

// ---- Fix 1: milk withdrawal reminders

test('a treatment with a milk withdrawal creates a "do not sell milk" reminder', async () => {
  const ops = await freshOps();
  const a = await saveAnimal(ops, { tag: '1', sex: 'cow', status: 'current' });
  const p = await drug(ops, { meatWithdrawalDays: '4', milkWithdrawalDays: '3' });
  const t = await saveTreatment(ops, a, { date: '2026-06-01', productId: p.id });
  assert.equal(t.data.meatUntil, '2026-06-05');
  assert.equal(t.data.milkUntil, '2026-06-04', 'milk hold is date + milk days');
  const milkRem = await ops.get(REMINDER, t.data.milkReminderId);
  assert.ok(milkRem, 'a milk reminder exists');
  assert.equal(milkRem.data.due, '2026-06-04');
  assert.match(milkRem.data.note, /Do not sell milk before this date/);
  assert.notEqual(t.data.reminderId, t.data.milkReminderId, 'meat and milk are separate reminders');
});

test('a milk withdrawal of 0 creates no milk hold', async () => {
  const ops = await freshOps();
  const a = await saveAnimal(ops, { tag: '1', sex: 'cow', status: 'current' });
  const p = await drug(ops, { meatWithdrawalDays: '21', milkWithdrawalDays: '0' });
  const t = await saveTreatment(ops, a, { date: '2026-06-01', productId: p.id });
  assert.equal(t.data.milkUntil, null);
  assert.equal(t.data.milkReminderId, null);
});

test('meat-only behaviour is unchanged: a meat withdrawal still works, with no milk hold', async () => {
  const ops = await freshOps();
  const a = await saveAnimal(ops, { tag: '1', sex: 'cow', status: 'current' });
  const p = await drug(ops, { meatWithdrawalDays: '18' }); // no milk value
  const t = await saveTreatment(ops, a, { date: '2026-06-01', productId: p.id });
  assert.equal(t.data.meatUntil, '2026-06-19');
  assert.equal(t.data.milkUntil, null);
  assert.equal(t.data.milkReminderId, null);
  assert.ok(await ops.get(REMINDER, t.data.reminderId), 'meat reminder still created');
});

test('deleting a treatment removes both the meat and the milk reminder', async () => {
  const ops = await freshOps();
  const a = await saveAnimal(ops, { tag: '1', sex: 'cow', status: 'current' });
  const p = await drug(ops, { meatWithdrawalDays: '4', milkWithdrawalDays: '3' });
  const t = await saveTreatment(ops, a, { date: '2026-06-01', productId: p.id });
  await removeTreatment(ops, t.id);
  assert.equal(await ops.get(REMINDER, t.data.reminderId), null);
  assert.equal(await ops.get(REMINDER, t.data.milkReminderId), null);
});

// ---- Fix 2: restricted-drug flags

test('Baytril 100 is flagged Rx-only with the extra-label prohibition', () => {
  const baytril = catalogItems().find(i => i.name === 'Baytril 100');
  assert.ok(baytril, 'Baytril 100 is in the catalog');
  const flags = flagsFor(baytril);
  assert.ok(flags.some(f => /extra-label use prohibited/i.test(f)), 'states the federal prohibition');
  assert.ok(flags.some(f => /Rx only/i.test(f)));
});

test('Meloxicam is flagged not-FDA-approved with the FARAD (not label) withdrawal note', () => {
  const melox = catalogItems().find(i => i.name === 'Meloxicam');
  assert.ok(melox);
  const flags = flagsFor(melox);
  assert.ok(flags.some(f => /not fda-approved/i.test(f)));
  assert.ok(flags.some(f => /FARAD/i.test(f)));
});

test('an ordinary catalog item has no restricted flags', () => {
  const vision = catalogItems().find(i => i.name === 'Vision 7 with SPUR');
  assert.deepEqual(flagsFor(vision), []);
});
