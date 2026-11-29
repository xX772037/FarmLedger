// Stress-test hardening fixes: negative stock (Fix 3), backup validation + rollback (Fix 4),
// damaged-record guards (Fix 1), photo size limit (Fix 5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryBackend } from '../src/core/db.js';
import { createStore, scope } from '../src/core/store.js';
import { saveFarm } from '../src/core/farm.js';
import { save as saveShared, PRODUCT, STOCK, ENTITIES } from '../src/core/entities.js';
import { onHand } from '../src/core/inventory.js';
import { makeBackup, parseBackup, restoreBackup } from '../src/core/backup.js';
import { ANIMAL, saveAnimal, saveTreatment } from '../src/modules/herd/herd.js';
import { readPhoto } from '../src/core/ui.js';

let clock = 1000;
async function freshStore() {
  const s = createStore(memoryBackend(), { now: () => ++clock });
  const farm = await saveFarm(s, { name: 'Lazy K', ownerName: 'Kim', state: 'SD', county: 'Meade', crops: false, livestock: true, acres: '2000' });
  return { s, ops: scope(s, farm.id), farmId: farm.id };
}

// ---- Fix 3: stock can't go negative

test('a stock-out above what is on hand is refused and does not deduct', async () => {
  const { ops } = await freshStore();
  const p = await saveShared(ops, PRODUCT, { name: 'LA-200', kind: 'medicine', unit: 'ml' });
  await saveShared(ops, STOCK, { productId: p.id, date: '2026-06-01', direction: 'in', qty: '2' });
  await assert.rejects(
    saveShared(ops, STOCK, { productId: p.id, date: '2026-06-02', direction: 'out', qty: '99' }),
    e => /Only 2 on hand/.test(e.fields?.qty),
  );
  assert.equal(onHand((await ops.list(STOCK)).map(s => s.data))[p.id], 2, 'nothing was deducted');
});

test('a treatment that would overdraw stock is refused on the amount field', async () => {
  const { ops } = await freshStore();
  const a = await saveAnimal(ops, { tag: '1', sex: 'cow', status: 'current' });
  const p = await saveShared(ops, PRODUCT, { name: 'LA-200', kind: 'medicine', unit: 'ml', meatWithdrawalDays: '28' });
  await saveShared(ops, STOCK, { productId: p.id, date: '2026-06-01', direction: 'in', qty: '2' });
  await assert.rejects(
    saveTreatment(ops, a, { date: '2026-06-02', productId: p.id, amount: '99' }),
    e => /Only 2 on hand/.test(e.fields?.amount),
  );
  assert.equal(onHand((await ops.list(STOCK)).map(s => s.data))[p.id], 2, 'no negative stock');
  assert.equal((await ops.list('treatment')).length, 0, 'no treatment saved when it is refused');
});

test('a stock-out exactly to zero is allowed', async () => {
  const { ops } = await freshStore();
  const p = await saveShared(ops, PRODUCT, { name: 'Dewormer', kind: 'dewormer', unit: 'ml' });
  await saveShared(ops, STOCK, { productId: p.id, date: '2026-06-01', direction: 'in', qty: '50' });
  await saveShared(ops, STOCK, { productId: p.id, date: '2026-06-02', direction: 'out', qty: '50' });
  assert.equal(onHand((await ops.list(STOCK)).map(s => s.data))[p.id], 0);
});

// ---- Fix 4: backup validation + rollback

test('parseBackup rejects records with bad or missing field values', async () => {
  const { s } = await freshStore();
  const good = await makeBackup(s);
  assert.ok(parseBackup(JSON.stringify(good)), 'a healthy backup still parses');

  const withExtra = rec => JSON.stringify({ ...good, records: good.records.concat(rec) });
  const money = data => ({ id: `m${Math.random()}`, type: 'money', version: 1, data });
  // a healthy money record added to the backup is fine
  assert.ok(parseBackup(withExtra(money({ date: '2026-10-01', cents: 1000, direction: 'income', note: 'ok' }))));
  // bad date, missing date, wrong-typed cents → all rejected
  assert.throws(() => parseBackup(withExtra(money({ date: 'not-a-date', cents: 1000, direction: 'income' }))), /damaged.*money/i);
  assert.throws(() => parseBackup(withExtra(money({ cents: 1000, direction: 'income' }))), /damaged.*money/i);
  assert.throws(() => parseBackup(withExtra(money({ date: '2026-10-01', cents: '1000', direction: 'income' }))), /damaged.*money/i);
  // a tagless animal
  assert.throws(() => parseBackup(withExtra({ id: 'a1', type: 'animal', version: 1, data: { species: 'cattle' } })), /damaged.*animal/i);
});

test('a failed restore rolls back to the previous records', async () => {
  const { s } = await freshStore();
  const before = (await s.allRecords()).length;
  const farmName = (await makeBackup(s)).records.find(r => r.type === 'farm').data.name;
  // a backup that parses (we bypass parseBackup) but makes migrate throw: a data version from the future
  const bad = { app: 'FarmLedger', format: 2, dataVersion: 99, currentOpId: null, records: [{ id: 'x', type: 'cow', version: 1, data: {} }] };
  await assert.rejects(restoreBackup(s, bad), /Restore failed.*put back/);
  assert.equal((await s.allRecords()).length, before, 'record count unchanged');
  assert.equal((await makeBackup(s)).records.find(r => r.type === 'farm').data.name, farmName, 'the farm is still there');
});

// ---- Fix 1: damaged records don't crash label builders

test('a note with no text still produces a label instead of crashing', () => {
  assert.doesNotThrow(() => ENTITIES.note.label({}));
  assert.equal(ENTITIES.note.label({}), 'Photo');
  assert.equal(ENTITIES.note.label({ text: 'Fence down\nnorth side' }), 'Fence down');
});

// ---- Fix 5: photo size limit

test('readPhoto refuses a file over 10 MB before decoding', async () => {
  await assert.rejects(readPhoto({ size: 11 * 1024 * 1024 }), /too big/i);
});
