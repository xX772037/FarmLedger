// Crop logic (Farm-working): plantings on shared fields, applications that pull from Supplies and set
// re-entry / pre-harvest reminders, harvests, and crop sales into the shared money ledger.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryBackend } from '../src/core/db.js';
import { createStore, scope } from '../src/core/store.js';
import { saveFarm } from '../src/core/farm.js';
import { save as saveShared, PRODUCT, STOCK, REMINDER, MONEY, CONTACT, LAND } from '../src/core/entities.js';
import { onHand } from '../src/core/inventory.js';
import {
  PLANTING, APPLICATION, savePlanting, saveApplication, removeApplication,
  saveHarvest, recordSale, activeReentry, summarize, intervals,
} from '../src/modules/crops/crops.js';

let clock = 1000;
async function freshOps() {
  const s = createStore(memoryBackend(), { now: () => ++clock });
  const farm = await saveFarm(s, { name: 'Halvorsen', ownerName: 'Lee', state: 'SD', county: 'Brookings', crops: true, livestock: false, acres: '1800' });
  return scope(s, farm.id);
}
const field = (ops, name = 'North 80') => saveShared(ops, LAND, { name, kind: 'field', acres: '80' });
const chemical = (ops, extra = {}) => saveShared(ops, PRODUCT, { name: 'Roundup PowerMAX', kind: 'chemical', unit: 'gal', reiHours: '48', phiDays: '30', epa: '524-549', ...extra });

// ---- plantings

test('a planting defaults to growing in this year, needs a crop, and its field must be real land', async () => {
  const ops = await freshOps();
  const f = await field(ops);
  const p = await savePlanting(ops, { fieldId: f.id, crop: 'Corn' });
  assert.equal(p.data.status, 'growing');
  assert.equal(p.data.year, new Date().getFullYear());
  assert.equal(p.data.crop, 'Corn');
  await assert.rejects(savePlanting(ops, { fieldId: f.id, crop: '' }), e => !!e.fields.crop);
  await assert.rejects(savePlanting(ops, { fieldId: 'nope', crop: 'Soybeans' }), e => !!e.fields.fieldId);
});

// ---- applications

test('intervals turn label hours and days into re-entry and pre-harvest days', () => {
  assert.deepEqual(intervals({ reiHours: 48, phiDays: 30 }), { reiDays: 2, phiDays: 30 });
  assert.deepEqual(intervals({ reiHours: 4 }), { reiDays: 1, phiDays: null }); // part of a day rounds up
  assert.deepEqual(intervals({}), { reiDays: null, phiDays: null });
});

test('an application takes stock out and sets re-entry and pre-harvest reminders', async () => {
  const ops = await freshOps();
  const f = await field(ops);
  const p = await savePlanting(ops, { fieldId: f.id, crop: 'Soybeans' });
  const chem = await chemical(ops);
  await saveShared(ops, STOCK, { pest: 'weeds', applicatorName: 'Lee', productId: chem.id, date: '2026-05-01', direction: 'in', qty: '100' });

  const a = await saveApplication(ops, p, { date: '2026-06-01', pest: 'weeds', applicatorName: 'Lee', productId: chem.id, amount: '40', acres: '80', note: 'burndown' });
  assert.equal(a.data.reiUntil, '2026-06-03', '48h re-entry = 2 days');
  assert.equal(a.data.phiUntil, '2026-07-01', '30-day pre-harvest');
  assert.equal(onHand((await ops.list(STOCK)).map(s => s.data))[chem.id], 60, '40 gal came out of stock');

  const rei = await ops.get(REMINDER, a.data.reiReminderId);
  const phi = await ops.get(REMINDER, a.data.phiReminderId);
  assert.equal(rei.data.due, '2026-06-03'); assert.match(rei.data.title, /safe to re-enter/);
  assert.equal(phi.data.due, '2026-07-01'); assert.match(phi.data.title, /earliest harvest/);
  assert.deepEqual(rei.data.links, [{ type: PLANTING, id: p.id }]);
  assert.equal(rei.data.source, 'crops');
});

test('seed or fertilizer with no intervals and no amount makes no reminders and no stock move', async () => {
  const ops = await freshOps();
  const f = await field(ops);
  const p = await savePlanting(ops, { fieldId: f.id, crop: 'Corn' });
  const seed = await saveShared(ops, PRODUCT, { name: 'DKC 52', kind: 'seed', unit: 'bag' });
  const a = await saveApplication(ops, p, { date: '2026-04-20', pest: 'seed furrow', applicatorName: 'Lee', productId: seed.id });
  assert.equal(a.data.reiUntil, null); assert.equal(a.data.phiUntil, null);
  assert.equal(a.data.reiReminderId, null); assert.equal(a.data.phiReminderId, null); assert.equal(a.data.stockId, null);
  assert.equal((await ops.list(REMINDER)).length, 0);
  assert.equal((await ops.list(STOCK)).length, 0);
  await assert.rejects(saveApplication(ops, p, { date: '2026-04-20', productId: '' }), e => !!e.fields.productId);
});

test('deleting an application puts stock back and clears both reminders', async () => {
  const ops = await freshOps();
  const f = await field(ops);
  const p = await savePlanting(ops, { fieldId: f.id, crop: 'Soybeans' });
  const chem = await chemical(ops);
  await saveShared(ops, STOCK, { pest: 'weeds', applicatorName: 'Lee', productId: chem.id, date: '2026-05-01', direction: 'in', qty: '100' });
  const a = await saveApplication(ops, p, { date: '2026-06-01', pest: 'weeds', applicatorName: 'Lee', productId: chem.id, amount: '40' });
  assert.equal(await removeApplication(ops, a.id), true);
  assert.equal(onHand((await ops.list(STOCK)).map(s => s.data))[chem.id], 100, 'the 40 gal is back');
  assert.equal(await ops.get(REMINDER, a.data.reiReminderId), null);
  assert.equal(await ops.get(REMINDER, a.data.phiReminderId), null);
  assert.equal(await ops.get(APPLICATION, a.id), null);
});

// ---- re-entry on the home screen

test('growing fields in an active re-entry window are listed, latest date wins, harvested ones drop', async () => {
  const ops = await freshOps();
  const f1 = await field(ops, 'North 80'); const f2 = await field(ops, 'Creek 40');
  const chem = await chemical(ops);
  const a = await savePlanting(ops, { fieldId: f1.id, crop: 'Soybeans' });
  const b = await savePlanting(ops, { fieldId: f2.id, crop: 'Corn' });
  await saveApplication(ops, a, { date: '2026-06-01', pest: 'weeds', applicatorName: 'Lee', productId: chem.id }); // re-entry clears 06-03
  await saveApplication(ops, a, { date: '2026-06-05', pest: 'weeds', applicatorName: 'Lee', productId: chem.id }); // clears 06-07 (later)
  await saveApplication(ops, b, { date: '2026-05-20', pest: 'weeds', applicatorName: 'Lee', productId: chem.id }); // clears 05-22 (past)

  const onJun6 = await activeReentry(ops, '2026-06-06');
  assert.deepEqual(onJun6.map(x => [x.name, x.until]), [['North 80', '2026-06-07']]);
  assert.equal((await activeReentry(ops, '2026-06-08')).length, 0);
  await ops.put(PLANTING, { ...a.data, status: 'harvested' }, { id: a.id });
  assert.equal((await activeReentry(ops, '2026-06-06')).length, 0, 'harvested → not shown');
});

// ---- harvest and sales

test('a harvest marks the planting harvested', async () => {
  const ops = await freshOps();
  const f = await field(ops);
  const p = await savePlanting(ops, { fieldId: f.id, crop: 'Corn', acres: '80' });
  const h = await saveHarvest(ops, p, { date: '2026-10-20', yieldAmount: '16000', unit: 'bu', moisture: '15.5' });
  assert.equal(h.data.yieldAmount, 16000); assert.equal(h.data.plantingId, p.id);
  const after = await ops.get(PLANTING, p.id);
  assert.equal(after.data.status, 'harvested'); assert.equal(after.data.harvestedOn, '2026-10-20');
  await assert.rejects(saveHarvest(ops, p, { date: '2026-10-20', yieldAmount: '', unit: 'bu' }), e => !!e.fields.yieldAmount);
});

test('a sale writes one income entry tagged to the planting, in the kind you pick', async () => {
  const ops = await freshOps();
  const f = await field(ops);
  const p = await savePlanting(ops, { fieldId: f.id, crop: 'Soybeans', year: 2026 });
  const buyer = await saveShared(ops, CONTACT, { name: 'River Valley Co-op', kinds: ['Buyer'] });
  const m = await recordSale(ops, p, { date: '2026-11-15', category: 'Grain and crop sales', price: '48,500.00', quantity: '4200 bu', contactId: buyer.id });
  assert.equal(m.data.direction, 'income'); assert.equal(m.data.category, 'Grain and crop sales');
  assert.equal(m.data.cents, 4850000);
  assert.deepEqual(m.data.source, { type: PLANTING, id: p.id });
  assert.equal(m.data.contactId, buyer.id);
  assert.match(m.data.note, /Soybeans \(2026\) · 4200 bu/);
  await assert.rejects(recordSale(ops, p, { date: '2026-11-15', category: 'Grain and crop sales', price: '0' }), e => !!e.fields.price);
});

// ---- summary

test('the home summary adds acres by crop for growing fields only', async () => {
  const ops = await freshOps();
  const f1 = await field(ops, 'A'); const f2 = await field(ops, 'B'); const f3 = await field(ops, 'C');
  await savePlanting(ops, { fieldId: f1.id, crop: 'Corn', acres: '120' });
  await savePlanting(ops, { fieldId: f2.id, crop: 'Corn', acres: '80' });
  await savePlanting(ops, { fieldId: f3.id, crop: 'Soybeans', acres: '160' });
  const p4 = await savePlanting(ops, { fieldId: f1.id, crop: 'Wheat', acres: '40' });
  await ops.put(PLANTING, { ...p4.data, status: 'harvested' }, { id: p4.id });
  const sum = summarize(await ops.list(PLANTING));
  assert.equal(sum.fields, 3); assert.equal(sum.acres, 360); assert.equal(sum.harvested, 1);
  assert.deepEqual(sum.byCrop, [['Soybeans', 160], ['Corn', 200]].sort((a, b) => b[1] - a[1]));
});
