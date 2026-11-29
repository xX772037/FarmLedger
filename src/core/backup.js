// Backup files: everything on this device (every operation) in one JSON file, and restoring from one.
// Until cloud backup exists this is how records move to a new phone or survive a lost one.
// Files from older versions are upgraded when restored (migrate.js).

import { DATA_VERSION, migrate } from './migrate.js';
import { isIsoDate } from './schema.js';

export const BACKUP_FORMAT = 2;

// Required fields (and their kinds) per record type, so a damaged backup is rejected before it can
// replace good data. 's' = non-empty string, 'date' = ISO date, 'n' = finite number. Types not listed
// (and fields not listed) pass — this rejects clear corruption, not every possible oddity.
const RECORD_RULES = {
  farm: { name: 's' }, person: { name: 's', role: 's' }, animal: { tag: 's' },
  land: { name: 's' }, product: { name: 's', kind: 's' }, contact: { name: 's' },
  money: { date: 'date', cents: 'n', direction: 's' }, reminder: { title: 's', due: 'date' },
  note: { date: 'date' }, weight: { animalId: 's', date: 'date', lb: 'n' },
  treatment: { animalId: 's', date: 'date' }, stock: { productId: 's', date: 'date', direction: 's', qty: 'n' },
  planting: { fieldId: 's', crop: 's', year: 'n' }, application: { productId: 's', date: 'date' },
  harvest: { plantingId: 's', date: 'date', yieldAmount: 'n' },
};
const fieldOk = (kind, v) => (kind === 's' ? typeof v === 'string' && v.trim() !== ''
  : kind === 'n' ? typeof v === 'number' && Number.isFinite(v)
  : kind === 'date' ? typeof v === 'string' && isIsoDate(v) : true);

/** What's wrong with a record, or null if it's fine. Used for backup checks and on-load quarantine. */
export function recordProblem(r) {
  if (!r || typeof r.id !== 'string' || typeof r.type !== 'string' || typeof r.version !== 'number' || !r.data || typeof r.data !== 'object') {
    return 'missing its id, type or data';
  }
  if (r.deleted) return null; // deleted tombstones aren't shown, so don't hold them to the field rules
  const rules = RECORD_RULES[r.type];
  if (rules) {
    for (const [key, kind] of Object.entries(rules)) {
      if (!fieldOk(kind, r.data[key])) return `bad or missing "${key}"`;
    }
  }
  return null;
}

export async function makeBackup(store, { now = new Date() } = {}) {
  return {
    app: 'FarmLedger',
    format: BACKUP_FORMAT,
    dataVersion: DATA_VERSION,
    exportedAt: now.toISOString(),
    currentOpId: await store.getMeta('currentOpId'),
    records: await store.allRecords(),
  };
}

export const backupFileName = (farmName, now = new Date()) => {
  const safe = String(farmName || 'farm').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'farm';
  return `FarmLedger-backup-${safe}-${now.toISOString().slice(0, 10)}.json`;
};

/** Check a backup file's text. Returns the parsed backup or throws an error that says what is wrong in plain words. */
export function parseBackup(text) {
  let b;
  try { b = JSON.parse(text); } catch { throw new Error('This file is not a FarmLedger backup (it is not readable).'); }
  if (!b || b.app !== 'FarmLedger' || !Array.isArray(b.records)) throw new Error('This file is not a FarmLedger backup.');
  if (!(b.format >= 1) || b.format > BACKUP_FORMAT || (b.dataVersion || 1) > DATA_VERSION) throw new Error('This backup was made by a newer FarmLedger. Update the app, then try again.');
  for (const r of b.records) {
    const problem = recordProblem(r);
    if (problem) throw new Error(`This backup is damaged: a ${r && r.type ? r.type : ''} record has ${problem}.`.replace('  ', ' '));
  }
  const opId = b.format === 1 ? b.farmId : b.currentOpId;
  if (opId && !b.records.some(r => r.id === opId && r.type === 'farm')) throw new Error('This backup is damaged: its farm profile is missing.');
  return b;
}

/** The operations (farm names) in a parsed backup, for the "restore this?" question. */
export const backupOperations = b => b.records.filter(r => r.type === 'farm' && !r.deleted).map(r => r.data.name);

/** Replace what is on this device with the backup, then bring it up to date.
 *  Takes a snapshot of the current data first and puts it back if the restore fails part-way,
 *  so a damaged backup can never leave the device half-restored. */
export async function restoreBackup(store, b) {
  const meta = b.format === 1
    ? { farmId: b.farmId ?? null, dataVersion: 1 }
    : { currentOpId: b.currentOpId ?? null, dataVersion: b.dataVersion || DATA_VERSION };
  const prevRecords = await store.allRecords();
  const prevMeta = {};
  for (const k of ['dataVersion', 'currentOpId', 'farmId']) {
    const v = await store.getMeta(k, null);
    if (v != null) prevMeta[k] = v;
  }
  if (prevMeta.dataVersion == null) prevMeta.dataVersion = DATA_VERSION;
  try {
    await store.replaceAll(b.records, meta);
    await migrate(store);
  } catch (err) {
    await store.replaceAll(prevRecords, prevMeta); // roll back to what was there before
    throw new Error('Restore failed, so your previous records were put back. The backup may be damaged.');
  }
}
