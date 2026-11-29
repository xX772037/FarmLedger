// Automatic on-device snapshots (robustness round 2). Before any destructive action — a backup
// restore, deleting an operation, an animal or a planting — the app saves a full copy of the current
// data to the vault (which a restore can't wipe). The newest few are kept and can be restored with one
// tap. Snapshots never leave the device.

import { DATA_VERSION, migrate } from './migrate.js';

const SNAP = 'snap:';
const MAX_SNAPSHOTS = 5; // covers pre-action snapshots and the last few manual backups

const MISSING = Symbol('missing');
async function currentMeta(store) {
  const meta = {};
  for (const k of ['dataVersion', 'currentOpId', 'farmId']) {
    const v = await store.getMeta(k, MISSING); // a sentinel, so a missing key isn't confused with null
    if (v !== MISSING) meta[k] = v;
  }
  if (meta.dataVersion == null) meta.dataVersion = DATA_VERSION;
  return meta;
}

/** Save a labelled snapshot of everything on the device, and prune to the newest MAX_SNAPSHOTS. */
export async function saveSnapshot(store, label) {
  const ts = new Date().toISOString();
  await store.setVault(SNAP + ts, { ts, label: String(label || 'Snapshot').slice(0, 60), records: await store.allRecords(), meta: await currentMeta(store) });
  const snaps = (await store.allVault()).filter(v => v.key.startsWith(SNAP)).sort((a, b) => (a.key < b.key ? 1 : -1));
  for (const old of snaps.slice(MAX_SNAPSHOTS)) await store.deleteVault(old.key);
  return ts;
}

/** The snapshots on the device, newest first. */
export async function listSnapshots(store) {
  return (await store.allVault())
    .filter(v => v.key.startsWith(SNAP))
    .map(v => ({ ts: v.value.ts, label: v.value.label, count: (v.value.records || []).filter(r => !r.deleted).length }))
    .sort((a, b) => (a.ts < b.ts ? 1 : -1));
}

/** True when the last backup is missing or older than `days` (for the Today reminder, round 2). */
export function backupOverdue(lastIso, now = Date.now(), days = 30) {
  if (!lastIso) return true;
  const then = new Date(lastIso).getTime();
  return !Number.isFinite(then) || now - then >= days * 86400000;
}

/** Put the device back to a snapshot. Replaces current data, then brings it up to date. */
export async function restoreSnapshot(store, ts) {
  const v = await store.getVault(SNAP + ts);
  if (!v) throw new Error('That snapshot is no longer on this device.');
  await store.replaceAll(v.records, v.meta);
  await migrate(store);
}
