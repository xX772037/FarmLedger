// Robustness round 2: automatic snapshots, on-load quarantine, backup reminder, error log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryBackend } from '../src/core/db.js';
import { createStore, scope } from '../src/core/store.js';
import { saveFarm, FARM } from '../src/core/farm.js';
import { recordProblem } from '../src/core/backup.js';
import { saveSnapshot, listSnapshots, restoreSnapshot, backupOverdue } from '../src/core/snapshots.js';
import { logError, getErrorLog, clearErrorLog } from '../src/core/errorlog.js';

let clock = 1000;
async function fresh() {
  const s = createStore(memoryBackend(), { now: () => ++clock });
  const farm = await saveFarm(s, { name: 'Lazy K', ownerName: 'Kim', state: 'SD', county: 'Meade', crops: false, livestock: true, acres: '2000' });
  return { s, farm };
}

// ---- snapshots

test('a snapshot captures the data and can be restored, surviving a replaceAll', async () => {
  const { s } = await fresh();
  const ts = await saveSnapshot(s, 'Before test');
  const list = await listSnapshots(s);
  assert.equal(list.length, 1);
  assert.equal(list[0].label, 'Before test');
  assert.ok(list[0].count >= 2, 'the farm and owner are in it');

  // wipe everything (as a restore would) — the snapshot lives in the vault, so it survives
  await s.replaceAll([], {});
  assert.equal((await s.list(FARM)).length, 0, 'data is gone');
  assert.equal((await listSnapshots(s)).length, 1, 'the snapshot is still there');

  await restoreSnapshot(s, ts);
  assert.equal((await s.list(FARM)).length, 1, 'data came back');
  assert.equal((await s.list(FARM))[0].data.name, 'Lazy K');
});

test('only the newest snapshots are kept', async () => {
  const { s } = await fresh();
  for (let i = 0; i < 8; i++) { clock += 1000; await saveSnapshot(s, `Snap ${i}`); }
  const list = await listSnapshots(s);
  assert.ok(list.length <= 5, `kept at most 5, got ${list.length}`);
  assert.equal(list[0].label, 'Snap 7', 'newest first');
});

// ---- quarantine

test('bad records are quarantined on load: hidden from lists, listed for review, good ones stay', async () => {
  const { s, farm } = await fresh();
  const ops = scope(s, farm.id);
  // a healthy reminder, and a damaged one (missing due date) written straight to the backend
  const good = await ops.put('reminder', { title: 'Preg check', due: '2026-06-01', done: false });
  const bad = await ops.put('reminder', { title: 'Broken', due: '2026-06-01', done: false });
  await s.rewrite({ ...bad, data: { title: 'Broken', done: false } }); // delete the due date

  const n = await s.loadQuarantine(recordProblem);
  assert.equal(n, 1, 'one bad record quarantined');
  const ids = (await s.list('reminder')).map(r => r.id);
  assert.deepEqual(ids, [good.id], 'the bad reminder is hidden from the list');
  assert.equal(await s.get('reminder', bad.id), null, 'and from get');
  const review = s.quarantineList();
  assert.equal(review.length, 1);
  assert.match(review[0].problem, /due/);
  assert.equal(review[0].record.id, bad.id);

  assert.equal(await s.remove('reminder', bad.id), true, 'a quarantined record can be deleted');
  assert.equal(s.quarantineList().length, 0, 'and leaves review');
});

// ---- backup reminder

test('a backup is overdue when none has been made or it is older than 30 days', () => {
  const now = Date.parse('2026-06-30T00:00:00Z');
  assert.equal(backupOverdue(null, now), true, 'never backed up');
  assert.equal(backupOverdue('2026-06-29T00:00:00Z', now), false, 'yesterday is fine');
  assert.equal(backupOverdue('2026-05-01T00:00:00Z', now), true, '60 days ago is overdue');
  assert.equal(backupOverdue('garbage', now), true, 'an unreadable date counts as overdue');
});

// ---- error log

test('the error log keeps the last 20, newest first, and clears', async () => {
  const { s } = await fresh();
  for (let i = 0; i < 25; i++) await logError(s, 'money', `problem ${i}`);
  const log = await getErrorLog(s);
  assert.equal(log.length, 20, 'capped at 20');
  assert.equal(log[0].message, 'problem 24', 'newest first');
  assert.equal(log[0].screen, 'money');
  await clearErrorLog(s);
  assert.deepEqual(await getErrorLog(s), []);
});
