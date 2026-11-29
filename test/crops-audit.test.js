// Audit Fix 3 (Farm-working): SD pesticide application record fields — target pest, applicator,
// auto rate per acre, weather, and the product's EPA number pulled onto the record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryBackend } from '../src/core/db.js';
import { createStore, scope } from '../src/core/store.js';
import { saveFarm } from '../src/core/farm.js';
import { save as saveShared, PRODUCT, LAND, STOCK } from '../src/core/entities.js';
import { savePlanting, saveApplication, APPLICATION } from '../src/modules/crops/crops.js';
import { rupNoteForName } from '../src/modules/crops/catalog.js';

let clock = 1000;
async function setup() {
  const s = createStore(memoryBackend(), { now: () => ++clock });
  const farm = await saveFarm(s, { name: 'Halvorsen', ownerName: 'Lee Halvorsen', state: 'SD', county: 'Brookings', crops: true, livestock: false, acres: '1800' });
  const ops = scope(s, farm.id);
  const field = await saveShared(ops, LAND, { name: 'North 80', kind: 'field', acres: '80' });
  const planting = await savePlanting(ops, { fieldId: field.id, crop: 'Corn', acres: '80' });
  const chem = await saveShared(ops, PRODUCT, { name: 'Roundup', kind: 'chemical', unit: 'gal', epa: '524-549', reiHours: '4' });
  await saveShared(ops, STOCK, { productId: chem.id, date: '2026-05-01', direction: 'in', qty: '500' }); // stock on hand so applications aren't refused
  return { ops, planting, chem };
}

test('an application now requires a target pest and an applicator name', async () => {
  const { ops, planting, chem } = await setup();
  await assert.rejects(saveApplication(ops, planting, { date: '2026-06-01', productId: chem.id, applicatorName: 'Lee' }), e => !!e.fields.pest);
  await assert.rejects(saveApplication(ops, planting, { date: '2026-06-01', productId: chem.id, pest: 'waterhemp' }), e => !!e.fields.applicatorName);
});

test('rate per acre is auto-computed from amount ÷ acres, and the product EPA number is kept on the record', async () => {
  const { ops, planting, chem } = await setup();
  const a = await saveApplication(ops, planting, {
    date: '2026-06-01', productId: chem.id, pest: 'waterhemp', amount: '40', acres: '80', applicatorName: 'Lee',
    weatherTemp: '71', weatherWind: 'SSE 5', weatherConditions: 'clear',
  });
  assert.equal(a.data.ratePerAcre, 0.5, '40 ÷ 80 = 0.5 per acre');
  assert.equal(a.data.epa, '524-549', 'EPA number pulled from the supply');
  assert.equal(a.data.pest, 'waterhemp');
  assert.equal(a.data.applicatorName, 'Lee');
  assert.equal(a.data.weatherTemp, 71);
  assert.equal(a.data.weatherWind, 'SSE 5');
});

test('an entered rate per acre is kept, not overwritten by the auto calc', async () => {
  const { ops, planting, chem } = await setup();
  const a = await saveApplication(ops, planting, {
    date: '2026-06-01', productId: chem.id, pest: 'waterhemp', amount: '40', acres: '80', ratePerAcre: '0.75', applicatorName: 'Lee',
  });
  assert.equal(a.data.ratePerAcre, 0.75);
});

test('Atrazine carries a restricted-use (RUP) note to confirm on the label', () => {
  const note = rupNoteForName('Atrazine 4L');
  assert.equal(note.length, 1);
  assert.match(note[0], /Restricted-Use Pesticide \(RUP\)/i);
  assert.deepEqual(rupNoteForName('Roundup PowerMAX 3'), [], 'ordinary chemicals have no RUP note');
});
