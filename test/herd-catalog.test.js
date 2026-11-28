// The supply catalog (Ranch-working): picking an item drops a Supply (a 'product') into the operation —
// vaccines, dewormers or medicines — deduped by name, ready for treatments to use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryBackend } from '../src/core/db.js';
import { createStore, scope } from '../src/core/store.js';
import { saveFarm } from '../src/core/farm.js';
import { save as saveShared, PRODUCT } from '../src/core/entities.js';
import { CATALOG_SECTIONS, VACCINE_CATALOG, DEWORMER_CATALOG, MEDICINE_CATALOG, catalogItems, findSupply, addedNames, addSupplyFromCatalog } from '../src/modules/herd/catalog.js';

let clock = 1000;
async function freshOps() {
  const s = createStore(memoryBackend(), { now: () => ++clock });
  const farm = await saveFarm(s, { name: 'Lazy K', ownerName: 'Kim', state: 'SD', county: 'Meade', crops: false, livestock: true, acres: '2000' });
  return scope(s, farm.id);
}
const find = name => catalogItems().find(i => i.name === name);

test('the catalog has vaccine, dewormer and medicine sections, all well-formed', () => {
  assert.deepEqual(CATALOG_SECTIONS.map(s => s.title), ['Vaccines', 'Dewormers & parasite control', 'Antibiotics & medicines']);
  assert.ok(VACCINE_CATALOG.length && DEWORMER_CATALOG.length && MEDICINE_CATALOG.length);
  for (const sec of CATALOG_SECTIONS) {
    for (const g of sec.catalog) {
      assert.ok(g.group && g.items.length, `${sec.title} / ${g.group}`);
      for (const it of g.items) {
        assert.ok(it.name && it.maker && it.about, `item has name/maker/about: ${JSON.stringify(it)}`);
        assert.ok(['vaccine', 'dewormer', 'medicine'].includes(it.kind), `valid kind: ${it.kind}`);
        assert.ok(it.unit);
      }
    }
  }
  const names = catalogItems().map(i => i.name);
  assert.equal(names.length, new Set(names).size, 'no duplicate product names across the whole catalog');
});

test('vaccines carry their kind and withdrawal', async () => {
  const ops = await freshOps();
  const { added, product } = await addSupplyFromCatalog(ops, find('Bovi-Shield Gold 5'));
  assert.equal(added, true);
  assert.equal(product.data.kind, 'vaccine');
  assert.equal(product.data.meatWithdrawalDays, 21);
  assert.match(product.data.notes, /Zoetis/);
  assert.match(product.data.notes, /Confirm dose and withdrawal on the label/);
});

test('a dewormer is saved as kind dewormer, and a 0-day withdrawal is kept (not dropped)', async () => {
  const ops = await freshOps();
  const { product } = await addSupplyFromCatalog(ops, find('Cydectin Pour-On'));
  assert.equal(product.data.kind, 'dewormer');
  assert.equal(product.data.meatWithdrawalDays, 0, 'zero is a real value, not blank');
  assert.equal(product.data.milkWithdrawalDays, 0);
});

test('an antibiotic is saved as kind medicine', async () => {
  const ops = await freshOps();
  const { product } = await addSupplyFromCatalog(ops, find('Draxxin'));
  assert.equal(product.data.kind, 'medicine');
  assert.equal(product.data.meatWithdrawalDays, 18);
});

test('adding the same item twice does not duplicate it', async () => {
  const ops = await freshOps();
  const item = find('Valbazen Drench');
  const first = await addSupplyFromCatalog(ops, item);
  const second = await addSupplyFromCatalog(ops, item);
  assert.equal(first.added, true); assert.equal(second.added, false);
  assert.equal(second.product.id, first.product.id);
  assert.equal((await ops.list(PRODUCT)).length, 1);
});

test('an item already added by hand is recognised, not re-added', async () => {
  const ops = await freshOps();
  await saveShared(ops, PRODUCT, { name: 'covexin 8', kind: 'vaccine', unit: 'dose' }); // different case
  assert.ok(await findSupply(ops, 'COVEXIN 8'), 'findSupply is case-insensitive');
  const { added } = await addSupplyFromCatalog(ops, find('Covexin 8'));
  assert.equal(added, false);
  assert.equal((await ops.list(PRODUCT)).length, 1);
});

test('addedNames reports which catalog items are already in supplies', async () => {
  const ops = await freshOps();
  const item = find('Nuflor');
  await addSupplyFromCatalog(ops, item);
  const have = await addedNames(ops);
  assert.ok(have.has(item.name.toLowerCase()));
  assert.ok(!have.has(find('Baytril 100').name.toLowerCase()));
});
