// The home-page header photo store (src/core/header.js): one record per operation, the bundled default
// when there is none, and — because it is an ordinary record — it rides along in backup/restore.
// (resizeHeaderPhoto needs a browser canvas, so it is covered by the e2e suite, not here.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryBackend } from '../src/core/db.js';
import { createStore, scope } from '../src/core/store.js';
import { saveFarm } from '../src/core/farm.js';
import { makeBackup, restoreBackup } from '../src/core/backup.js';
import { getHeader, headerSrc, setHeader, clearHeader, DEFAULT_HEADER, HEADER } from '../src/core/header.js';

let clock = 1000;
async function freshStore() {
  const s = createStore(memoryBackend(), { now: () => ++clock });
  const farm = await saveFarm(s, { name: 'Halvorsen', ownerName: 'Lee', state: 'SD', county: 'Brookings', crops: true, livestock: true });
  return { s, ops: scope(s, farm.id) };
}
const PHOTO = { dataUrl: 'data:image/jpeg;base64,/9j/HEADER', width: 1200, height: 400 };

test('with no photo, headerSrc is the bundled default and getHeader is null', async () => {
  const { ops } = await freshStore();
  assert.equal(await getHeader(ops), null);
  assert.equal(await headerSrc(ops), DEFAULT_HEADER);
});

test('setHeader stores the photo and headerSrc returns its dataUrl', async () => {
  const { ops } = await freshStore();
  await setHeader(ops, PHOTO);
  assert.equal(await headerSrc(ops), PHOTO.dataUrl);
  const rec = await getHeader(ops);
  assert.equal(rec.data.width, 1200);
});

test('setHeader replaces in place — only ever one header record per operation', async () => {
  const { ops } = await freshStore();
  await setHeader(ops, PHOTO);
  const first = await getHeader(ops);
  await setHeader(ops, { dataUrl: 'data:image/jpeg;base64,/9j/SECOND', width: 800, height: 267 });
  const rows = await ops.list(HEADER);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, first.id, 'reuses the same record id');
  assert.equal(await headerSrc(ops), 'data:image/jpeg;base64,/9j/SECOND');
});

test('clearHeader removes the photo and reverts to the default', async () => {
  const { ops } = await freshStore();
  await setHeader(ops, PHOTO);
  assert.equal(await clearHeader(ops), true);
  assert.equal(await getHeader(ops), null);
  assert.equal(await headerSrc(ops), DEFAULT_HEADER);
  assert.equal(await clearHeader(ops), false, 'clearing when there is none is a no-op');
});

test('setHeader rejects an empty photo', async () => {
  const { ops } = await freshStore();
  await assert.rejects(() => setHeader(ops, { dataUrl: '' }), /No photo to save/);
});

test('the header photo rides along in a backup and restores on a fresh device', async () => {
  const { s } = await freshStore();
  const farm = (await s.list('farm'))[0];
  const ops = scope(s, farm.id);
  await setHeader(ops, PHOTO);
  const backup = await makeBackup(s);

  const fresh = createStore(memoryBackend(), { now: () => ++clock });
  await restoreBackup(fresh, backup);
  assert.equal(await headerSrc(scope(fresh, farm.id)), PHOTO.dataUrl);
});
