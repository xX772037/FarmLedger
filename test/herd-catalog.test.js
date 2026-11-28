// The vaccine catalog (Ranch-working): picking an item drops a Supply (a 'product' of kind 'vaccine')
// into the operation, deduped by name, ready for treatments to use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryBackend } from '../src/core/db.js';
import { createStore, scope } from '../src/core/store.js';
import { saveFarm } from '../src/core/farm.js';
import { save as saveShared, PRODUCT } from '../src/core/entities.js';
import { VACCINE_CATALOG, catalogItems, findSupply, addedNames, addSupplyFromCatalog } from '../src/modules/herd/catalog.js';

let clock = 1000;
async function freshOps() {
  const s = createStore(memoryBackend(), { now: () => ++clock });
  const farm = await saveFarm(s, { name: 'Lazy K', ownerName: 'Kim', state: 'SD', county: 'Meade', crops: false, livestock: true, acres: '2000' });
  return scope(s, farm.id);
}

test('the catalog is well-formed: groups with items that carry what a supply needs', () => {
  assert.ok(VACCINE_CATALOG.length >= 4, 'several groups');
  for (const g of VACCINE_CATALOG) {
    assert.ok(g.group && Array.isArray(g.items) && g.items.length, `group ${g.group} has items`);
    for (const it of g.items) {
      assert.ok(it.name && it.maker && it.protects, `item has name/maker/protects: ${JSON.stringify(it)}`);
      assert.equal(typeof it.meat, 'number'); assert.ok(it.unit);
    }
  }
  const names = catalogItems().map(i => i.name);
  assert.equal(names.length, new Set(names).size, 'no duplicate product names across the catalog');
});

test('adding a catalog item creates a vaccine supply with the label details', async () => {
  const ops = await freshOps();
  const item = VACCINE_CATALOG[1].items[0]; // a respiratory vaccine (Bovi-Shield Gold 5)
  const { added, product } = await addSupplyFromCatalog(ops, item);
  assert.equal(added, true);
  assert.equal(product.data.name, item.name);
  assert.equal(product.data.kind, 'vaccine');
  assert.equal(product.data.unit, item.unit);
  assert.equal(product.data.meatWithdrawalDays, item.meat);
  assert.match(product.data.notes, new RegExp(item.maker));
  assert.match(product.data.notes, /Confirm dose and withdrawal on the label/);
  assert.equal((await ops.list(PRODUCT)).length, 1);
});

test('adding the same vaccine twice does not duplicate it', async () => {
  const ops = await freshOps();
  const item = catalogItems()[0];
  const first = await addSupplyFromCatalog(ops, item);
  const second = await addSupplyFromCatalog(ops, item);
  assert.equal(first.added, true); assert.equal(second.added, false);
  assert.equal(second.product.id, first.product.id);
  assert.equal((await ops.list(PRODUCT)).length, 1);
});

test('a vaccine already added by hand is recognised, not re-added', async () => {
  const ops = await freshOps();
  const item = catalogItems().find(i => i.name === 'Covexin 8');
  await saveShared(ops, PRODUCT, { name: 'covexin 8', kind: 'vaccine', unit: 'dose' }); // different case
  assert.ok(await findSupply(ops, 'COVEXIN 8'), 'findSupply is case-insensitive');
  const { added } = await addSupplyFromCatalog(ops, item);
  assert.equal(added, false, 'matched the hand-entered one');
  assert.equal((await ops.list(PRODUCT)).length, 1);
});

test('addedNames reports which catalog items are already in supplies', async () => {
  const ops = await freshOps();
  const item = catalogItems()[2];
  await addSupplyFromCatalog(ops, item);
  const have = await addedNames(ops);
  assert.ok(have.has(item.name.toLowerCase()));
  assert.ok(!have.has(catalogItems()[3].name.toLowerCase()));
});
