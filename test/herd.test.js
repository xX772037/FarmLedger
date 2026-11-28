// Herd logic (Ranch-working): animals, treatments that pull from Supplies and set withdrawal reminders,
// sales into the shared money ledger, and the head-count summary.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryBackend } from '../src/core/db.js';
import { createStore, scope } from '../src/core/store.js';
import { saveFarm } from '../src/core/farm.js';
import { save as saveShared, PRODUCT, STOCK, REMINDER, MONEY, CONTACT, LAND } from '../src/core/entities.js';
import { onHand } from '../src/core/inventory.js';
import {
  ANIMAL, TREATMENT, saveAnimal, saveWeight, saveTreatment, removeTreatment,
  recordSale, activeWithdrawals, summarize, withdrawalDays,
} from '../src/modules/herd/herd.js';

let clock = 1000;
async function freshOps() {
  const s = createStore(memoryBackend(), { now: () => ++clock });
  const farm = await saveFarm(s, { name: 'Lazy K', ownerName: 'Kim', state: 'SD', county: 'Meade', crops: false, livestock: true, acres: '2000' });
  return scope(s, farm.id);
}
const vaccine = (ops, extra = {}) => saveShared(ops, PRODUCT, { name: 'Vision 7', kind: 'vaccine', unit: 'dose', meatWithdrawalDays: '21', ...extra });

// ---- animals

test('an animal is cattle, needs a tag and sex, and its group must be real land', async () => {
  const ops = await freshOps();
  const a = await saveAnimal(ops, { tag: '101', sex: 'cow', breed: 'Angus' });
  assert.equal(a.data.species, 'cattle');
  assert.equal(a.data.status, 'current', 'a new animal is on the ranch by default');
  await assert.rejects(saveAnimal(ops, { tag: '', sex: 'cow' }), e => !!e.fields.tag);
  await assert.rejects(saveAnimal(ops, { tag: '102', sex: 'cow', groupId: 'nope', status: 'current' }), e => !!e.fields.groupId);
  const field = await saveShared(ops, LAND, { name: 'Home pasture', kind: 'pasture' });
  const b = await saveAnimal(ops, { tag: '102', sex: 'heifer', groupId: field.id, status: 'current' });
  assert.equal(b.data.groupId, field.id);
});

test('a weight belongs to its animal and must be a real number of pounds', async () => {
  const ops = await freshOps();
  const a = await saveAnimal(ops, { tag: '101', sex: 'steer', status: 'current' });
  const w = await saveWeight(ops, a.id, { date: '2026-06-01', lb: '625' });
  assert.equal(w.data.animalId, a.id); assert.equal(w.data.lb, 625);
  await assert.rejects(saveWeight(ops, a.id, { date: '2026-06-01', lb: '' }), e => !!e.fields.lb);
});

// ---- treatments

test('withdrawalDays reads the label days as numbers', () => {
  assert.deepEqual(withdrawalDays({ meatWithdrawalDays: 21, milkWithdrawalDays: 4 }), { meat: 21, milk: 4 });
  assert.deepEqual(withdrawalDays({ meatWithdrawalDays: '', milkWithdrawalDays: '0' }), { meat: null, milk: 0 });
  assert.deepEqual(withdrawalDays({}), { meat: null, milk: null });
});

test('a treatment takes stock out and sets a withdrawal reminder on the clear date', async () => {
  const ops = await freshOps();
  const a = await saveAnimal(ops, { tag: '101', sex: 'cow', status: 'current' });
  const p = await vaccine(ops);
  await saveShared(ops, STOCK, { productId: p.id, date: '2026-05-01', direction: 'in', qty: '50' });

  const t = await saveTreatment(ops, a, { date: '2026-06-01', productId: p.id, amount: '2', reason: 'blackleg' });
  assert.equal(t.data.meatUntil, '2026-06-22', '21-day withdrawal from June 1');
  assert.equal(onHand((await ops.list(STOCK)).map(s => s.data))[p.id], 48, '2 doses came out of stock');

  const rem = await ops.get(REMINDER, t.data.reminderId);
  assert.equal(rem.data.due, '2026-06-22');
  assert.match(rem.data.title, /101 clears meat withdrawal/);
  assert.deepEqual(rem.data.links, [{ type: ANIMAL, id: a.id }]);
  assert.equal(rem.data.source, 'herd');
});

test('a medicine with no withdrawal and no amount makes no reminder and no stock move', async () => {
  const ops = await freshOps();
  const a = await saveAnimal(ops, { tag: '101', sex: 'cow', status: 'current' });
  const p = await saveShared(ops, PRODUCT, { name: 'Multimin', kind: 'medicine', unit: 'ml' }); // no withdrawal days entered
  const t = await saveTreatment(ops, a, { date: '2026-06-01', productId: p.id });
  assert.equal(t.data.meatUntil, null);
  assert.equal(t.data.reminderId, null);
  assert.equal(t.data.stockId, null);
  assert.equal((await ops.list(STOCK)).length, 0);
  assert.equal((await ops.list(REMINDER)).length, 0);
  await assert.rejects(saveTreatment(ops, a, { date: '2026-06-01', productId: '' }), e => !!e.fields.productId);
});

test('deleting a treatment puts the stock back and clears its reminder', async () => {
  const ops = await freshOps();
  const a = await saveAnimal(ops, { tag: '101', sex: 'cow', status: 'current' });
  const p = await vaccine(ops);
  await saveShared(ops, STOCK, { productId: p.id, date: '2026-05-01', direction: 'in', qty: '50' });
  const t = await saveTreatment(ops, a, { date: '2026-06-01', productId: p.id, amount: '2' });
  assert.equal(await removeTreatment(ops, t.id), true);
  assert.equal(onHand((await ops.list(STOCK)).map(s => s.data))[p.id], 50, 'the 2 doses are back');
  assert.equal(await ops.get(REMINDER, t.data.reminderId), null);
  assert.equal(await ops.get(TREATMENT, t.id), null);
  assert.equal(await removeTreatment(ops, 'ghost'), false);
});

// ---- withdrawals on the home screen

test('animals in an active meat-withdrawal window are listed, latest date wins, sold ones drop off', async () => {
  const ops = await freshOps();
  const p = await vaccine(ops); // 21 days
  const a = await saveAnimal(ops, { tag: '101', sex: 'cow', status: 'current' });
  const b = await saveAnimal(ops, { tag: '102', sex: 'cow', status: 'current' });
  await saveTreatment(ops, a, { date: '2026-06-01', productId: p.id }); // clears 06-22
  await saveTreatment(ops, a, { date: '2026-06-10', productId: p.id }); // clears 07-01 (later)
  await saveTreatment(ops, b, { date: '2026-05-01', productId: p.id }); // clears 05-22 (past)

  const onJun15 = await activeWithdrawals(ops, '2026-06-15');
  assert.deepEqual(onJun15.map(x => [x.animal.data.tag, x.until]), [['101', '2026-07-01']], 'b cleared; a shows its latest date');
  assert.equal((await activeWithdrawals(ops, '2026-07-02')).length, 0, 'all cleared later');

  await ops.put(ANIMAL, { ...a.data, status: 'sold' }, { id: a.id });
  assert.equal((await activeWithdrawals(ops, '2026-06-15')).length, 0, 'a sold → not shown');
});

// ---- sales into the shared ledger

test('a sale writes one income entry tagged to the animal and marks it sold', async () => {
  const ops = await freshOps();
  const a = await saveAnimal(ops, { tag: '101', sex: 'steer', status: 'current' });
  const buyer = await saveShared(ops, CONTACT, { name: 'Sioux Falls Regional', kinds: ['Sale barn'] });
  const money = await recordSale(ops, a, { date: '2026-10-15', price: '1,450.00', weight: '1320', contactId: buyer.id });
  assert.equal(money.data.direction, 'income');
  assert.equal(money.data.category, 'Cattle sales');
  assert.equal(money.data.cents, 145000);
  assert.deepEqual(money.data.source, { type: ANIMAL, id: a.id });
  assert.equal(money.data.contactId, buyer.id);
  assert.match(money.data.note, /Sold 101 · 1320 lb/);
  const after = await ops.get(ANIMAL, a.id);
  assert.equal(after.data.status, 'sold'); assert.equal(after.data.soldOn, '2026-10-15'); assert.equal(after.data.saleId, money.id);
  await assert.rejects(recordSale(ops, a, { date: '2026-10-15', price: '0' }), e => !!e.fields.price);
});

// ---- summary

test('the head count only counts cattle on the ranch, grouped by pasture', async () => {
  const ops = await freshOps();
  const home = await saveShared(ops, LAND, { name: 'Home pasture', kind: 'pasture' });
  await saveAnimal(ops, { tag: '1', sex: 'cow', status: 'current', groupId: home.id });
  await saveAnimal(ops, { tag: '2', sex: 'cow', status: 'current', groupId: home.id });
  await saveAnimal(ops, { tag: '3', sex: 'calf', status: 'current' });
  await saveAnimal(ops, { tag: '4', sex: 'steer', status: 'sold' });
  await saveAnimal(ops, { tag: '5', sex: 'cow', status: 'died' });
  const animals = await ops.list(ANIMAL);
  const sum = summarize(animals, { [home.id]: 'Home pasture' });
  assert.equal(sum.head, 3); assert.equal(sum.sold, 1); assert.equal(sum.died, 1);
  assert.deepEqual(sum.byGroup, [['Home pasture', 2], ['No group', 1]]);
});
