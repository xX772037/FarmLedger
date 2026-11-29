// Property / fuzz test (robustness round 2): fire random valid and invalid inputs through the save
// paths and assert the invariants that must always hold. Deterministic (seeded) and fast.
//
// Scope note: "no duplicate from a double submit" is a UI-level guarantee (the capture-phase form guard
// in app.js, covered by e2e), not a property of the pure save functions — calling a save twice is two
// records by design. This suite covers the data-layer invariants: no crash from bad input, stock never
// goes negative, money amounts stay positive, and every saved record is still schema-valid on reload.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryBackend } from '../src/core/db.js';
import { createStore, scope } from '../src/core/store.js';
import { saveFarm } from '../src/core/farm.js';
import { save as saveShared, PRODUCT, STOCK, LAND, CONTACT, MONEY } from '../src/core/entities.js';
import { recordProblem } from '../src/core/backup.js';
import { onHand } from '../src/core/inventory.js';
import { yearSummary } from '../src/core/money.js';
import { saveAnimal, saveTreatment, recordSale, ANIMAL } from '../src/modules/herd/herd.js';
import { savePlanting, saveApplication } from '../src/modules/crops/crops.js';

// a small seeded RNG so a failure is reproducible
function rng(seed) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; }

const STRINGS = ['', '   ', 'x'.repeat(500), '🐄🐄🐄', '<img src=x onerror=1>', "O'Brien", 'Ängus', '\n\t', '123', '0', '-5', 'null', 'undefined'];
const NUMBERS = ['', '0', '-1', '-9999', '1e20', '999999999', '3.14159', 'NaN', 'lots', '  12  ', '1,250', '٣', '0.0001'];
const DATES = ['2026-06-01', '2026-13-45', '', 'today', '2026-6-1', '0000-00-00', '2026-02-29', '2028-02-29'];
const pick = (rand, arr) => arr[Math.floor(rand() * arr.length) % arr.length];

// Any thrown error must be a clean validation refusal (carries .fields) or a plain Error with a message —
// never a TypeError/ReferenceError, which would mean a real bug.
function assertCleanThrow(err, label) {
  assert.ok(!(err instanceof TypeError) && !(err instanceof ReferenceError), `${label} threw a bug, not a validation error: ${err && err.stack}`);
  assert.ok(err instanceof Error, `${label} threw a non-Error: ${err}`);
}

test('fuzzing the save paths keeps every invariant', async () => {
  let clock = 1;
  const s = createStore(memoryBackend(), { now: () => ++clock });
  const farm = await saveFarm(s, { name: 'Fuzz Farm', ownerName: 'Pat', state: 'SD', county: 'Meade', crops: true, livestock: true, acres: '1000' });
  const ops = scope(s, farm.id);
  const animal = await saveAnimal(ops, { tag: 'A1', sex: 'cow', status: 'current' });
  const field = await saveShared(ops, LAND, { name: 'North', kind: 'field', acres: '80' });
  const planting = await savePlanting(ops, { fieldId: field.id, crop: 'Corn', acres: '80' });
  const med = await saveShared(ops, PRODUCT, { name: 'Med', kind: 'medicine', unit: 'ml', meatWithdrawalDays: '21' });
  const chem = await saveShared(ops, PRODUCT, { name: 'Chem', kind: 'chemical', unit: 'gal', reiHours: '12' });
  await saveShared(ops, STOCK, { productId: med.id, date: '2026-01-01', direction: 'in', qty: '100' });
  await saveShared(ops, STOCK, { productId: chem.id, date: '2026-01-01', direction: 'in', qty: '100' });
  const buyer = await saveShared(ops, CONTACT, { name: 'Barn', kinds: ['Buyer'] });

  const rand = rng(1234567);
  for (let i = 0; i < 160; i++) {
    const action = Math.floor(rand() * 6);
    try {
      if (action === 0) await saveAnimal(ops, { tag: pick(rand, STRINGS), sex: pick(rand, ['cow', 'bull', 'calf', pick(rand, STRINGS)]), status: 'current' });
      else if (action === 1) await saveShared(ops, MONEY, { date: pick(rand, DATES), direction: pick(rand, ['income', 'expense', 'x']), category: pick(rand, ['Cattle sales', 'Feed and hay', pick(rand, STRINGS)]), cents: pick(rand, NUMBERS), note: pick(rand, STRINGS), contactId: pick(rand, [buyer.id, '', 'bad']) });
      else if (action === 2) await saveTreatment(ops, animal, { date: pick(rand, DATES), productId: pick(rand, [med.id, '', 'bad']), amount: pick(rand, NUMBERS), reason: pick(rand, STRINGS) });
      else if (action === 3) await saveApplication(ops, planting, { date: pick(rand, DATES), productId: pick(rand, [chem.id, '', 'bad']), pest: pick(rand, STRINGS), applicatorName: pick(rand, STRINGS), amount: pick(rand, NUMBERS), acres: pick(rand, NUMBERS) });
      else if (action === 4) await recordSale(ops, animal, { date: pick(rand, DATES), category: pick(rand, ['Cattle sales', 'Other income']), price: pick(rand, NUMBERS), weight: pick(rand, NUMBERS), contactId: pick(rand, [buyer.id, '']) });
      else await saveShared(ops, STOCK, { productId: pick(rand, [med.id, chem.id]), date: pick(rand, DATES), direction: pick(rand, ['in', 'out']), qty: pick(rand, NUMBERS) });
    } catch (err) {
      assertCleanThrow(err, `action ${action} at i=${i}`);
    }
  }

  // Invariant 1: stock never went negative.
  const have = onHand((await ops.list(STOCK)).map(r => r.data));
  for (const [id, qty] of Object.entries(have)) assert.ok(qty >= -1e-9, `stock for ${id} went negative: ${qty}`);

  // Invariant 2: money amounts are positive, and yearly income/expense totals are non-negative.
  const money = (await ops.list(MONEY)).map(r => r.data);
  for (const m of money) assert.ok(typeof m.cents === 'number' && m.cents > 0, `a saved money entry has a non-positive amount: ${m.cents}`);
  for (const year of ['2026', '2027', '2028']) {
    const sum = yearSummary(money, year);
    assert.ok(sum.income >= 0 && sum.expense >= 0, `year ${year} totals went negative`);
  }

  // Invariant 3: every saved record is still schema-valid on reload.
  for (const r of await s.allRecords()) {
    if (r.deleted) continue;
    assert.equal(recordProblem(r), null, `a saved ${r.type} record is not schema-valid: ${JSON.stringify(r.data)}`);
  }
});
