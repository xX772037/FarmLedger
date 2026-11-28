// The input catalog (Farm-working): picking an item drops a Supply (a 'product') into the operation —
// crop chemicals (with re-entry / pre-harvest), seed or fertilizer — deduped by name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryBackend } from '../src/core/db.js';
import { createStore, scope } from '../src/core/store.js';
import { saveFarm } from '../src/core/farm.js';
import { save as saveShared, PRODUCT } from '../src/core/entities.js';
import { CATALOG_SECTIONS, CHEMICAL_CATALOG, SEED_CATALOG, FERTILIZER_CATALOG, catalogItems, findSupply, addedNames, addSupplyFromCatalog } from '../src/modules/crops/catalog.js';

let clock = 1000;
async function freshOps() {
  const s = createStore(memoryBackend(), { now: () => ++clock });
  const farm = await saveFarm(s, { name: 'Halvorsen', ownerName: 'Lee', state: 'SD', county: 'Brookings', crops: true, livestock: false, acres: '1800' });
  return scope(s, farm.id);
}
const find = name => catalogItems().find(i => i.name === name);

test('the catalog has chemical, seed and fertilizer sections, all well-formed', () => {
  assert.deepEqual(CATALOG_SECTIONS.map(s => s.title), ['Crop chemicals', 'Seed', 'Fertilizer']);
  assert.ok(CHEMICAL_CATALOG.length && SEED_CATALOG.length && FERTILIZER_CATALOG.length);
  for (const sec of CATALOG_SECTIONS) {
    for (const g of sec.catalog) {
      assert.ok(g.group && g.items.length, `${sec.title} / ${g.group}`);
      for (const it of g.items) {
        assert.ok(it.name && it.about && it.unit, `item has name/about/unit: ${JSON.stringify(it)}`);
        assert.ok(['chemical', 'seed', 'fertilizer'].includes(it.kind), `valid kind: ${it.kind}`);
        if (it.kind === 'chemical') assert.equal(typeof it.rei, 'number', `${it.name} has a re-entry`);
      }
    }
  }
  const names = catalogItems().map(i => i.name);
  assert.equal(names.length, new Set(names).size, 'no duplicate product names across the whole catalog');
});

test('a chemical is saved with its kind, unit and re-entry / pre-harvest', async () => {
  const ops = await freshOps();
  const { added, product } = await addSupplyFromCatalog(ops, find('Roundup PowerMAX 3'));
  assert.equal(added, true);
  assert.equal(product.data.kind, 'chemical');
  assert.equal(product.data.unit, 'gal');
  assert.equal(product.data.reiHours, 4);
  assert.equal(product.data.phiDays, 7);
  assert.match(product.data.notes, /Bayer/);
  assert.match(product.data.notes, /Confirm rates, re-entry and pre-harvest on the label/);
});

test('a chemical without a pre-harvest keeps re-entry and leaves pre-harvest blank', async () => {
  const ops = await freshOps();
  const { product } = await addSupplyFromCatalog(ops, find('Liberty 280 SL'));
  assert.equal(product.data.reiHours, 12);
  assert.equal(product.data.phiDays, '');
});

test('seed and fertilizer are saved by their kind, without crop-chemical fields or a label warning', async () => {
  const ops = await freshOps();
  const seed = await addSupplyFromCatalog(ops, find('Corn seed'));
  assert.equal(seed.product.data.kind, 'seed');
  assert.equal(seed.product.data.unit, 'unit');
  assert.ok(!seed.product.data.reiHours, 'no re-entry value on seed');
  assert.ok(!/re-entry/.test(seed.product.data.notes), 'no chemical warning on seed');

  const fert = await addSupplyFromCatalog(ops, find('Urea (46-0-0)'));
  assert.equal(fert.product.data.kind, 'fertilizer');
  assert.equal(fert.product.data.unit, 'ton');
});

test('adding the same item twice, or one added by hand, does not duplicate it', async () => {
  const ops = await freshOps();
  const item = find('Dual II Magnum');
  const first = await addSupplyFromCatalog(ops, item);
  const second = await addSupplyFromCatalog(ops, item);
  assert.equal(first.added, true); assert.equal(second.added, false);
  assert.equal((await ops.list(PRODUCT)).length, 1);

  await saveShared(ops, PRODUCT, { name: 'urea (46-0-0)', kind: 'fertilizer', unit: 'ton' }); // different case
  assert.ok(await findSupply(ops, 'UREA (46-0-0)'));
  const third = await addSupplyFromCatalog(ops, find('Urea (46-0-0)'));
  assert.equal(third.added, false);
});

test('addedNames reports which catalog items are already in supplies', async () => {
  const ops = await freshOps();
  const item = find('Headline AMP');
  await addSupplyFromCatalog(ops, item);
  const have = await addedNames(ops);
  assert.ok(have.has(item.name.toLowerCase()));
  assert.ok(!have.has(find('Veltyma').name.toLowerCase()));
});
