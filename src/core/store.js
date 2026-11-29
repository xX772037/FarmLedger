// The record store every part of FarmLedger uses. Each record is
//   { id, type, opId, data, createdAt, updatedAt, version, deleted }
// where opId is the operation (farm or ranch) it belongs to: one person can keep several operations and
// switch between them, so nearly every read goes through scope(store, opId).
//
// Every change is also written to the outbox, so cloud backup can send exactly what changed since the
// last sync. Deleting marks a record deleted instead of erasing it, so the deletion can be synced too.

import { newId } from './ids.js';

export function createStore(backend, { now = () => Date.now() } = {}) {
  const listeners = new Set();
  const changed = type => { for (const fn of listeners) fn(type); };
  // Records that failed validation on load: hidden from get/list so one bad record can't crash a screen,
  // and listed on a "Needs review" screen instead (robustness round 2).
  const quarantined = new Map(); // id -> { record, problem }

  async function log(record, op) {
    await backend.put('outbox', { id: newId(), recordId: record.id, type: record.type, opId: record.opId ?? null, op, version: record.version, at: record.updatedAt });
  }

  return {
    persistent: backend.persistent,

    /** Add a record, or update it when `id` is given and exists. Returns the saved record. */
    async put(type, data, { id, opId } = {}) {
      if (!type || typeof type !== 'string') throw new Error('A record needs a type.');
      const prev = id ? await backend.get('records', id) : undefined;
      if (prev && prev.type !== type) throw new Error(`Record ${id} is a ${prev.type}, not a ${type}.`);
      if (prev && opId !== undefined && prev.opId !== opId) throw new Error(`Record ${id} belongs to another operation.`);
      const t = now();
      const record = {
        id: prev?.id || id || newId(),
        type,
        opId: prev ? prev.opId : (opId ?? null),
        data: structuredClone(data),
        createdAt: prev?.createdAt ?? t,
        updatedAt: t,
        version: (prev?.version || 0) + 1,
        deleted: false,
      };
      await backend.put('records', record);
      await log(record, 'put');
      changed(type);
      return record;
    },

    /** One record, or null. Deleted and quarantined records are not returned. */
    async get(type, id) {
      if (quarantined.has(id)) return null;
      const r = await backend.get('records', id);
      return r && r.type === type && !r.deleted ? r : null;
    },

    /** Every live record of a type, oldest first (optionally only one operation's). Quarantined records are excluded. */
    async list(type, { opId } = {}) {
      return (await backend.getAll('records'))
        .filter(r => r.type === type && !r.deleted && !quarantined.has(r.id) && (opId === undefined || r.opId === opId))
        .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    },

    /** Validate every live record with check(record)->problem|null; bad ones are quarantined (hidden). */
    async loadQuarantine(check) {
      quarantined.clear();
      for (const r of await backend.getAll('records')) {
        if (r.deleted) continue;
        let problem = null;
        try { problem = check(r); } catch (e) { problem = e.message || 'unreadable'; }
        if (problem) quarantined.set(r.id, { record: r, problem });
      }
      return quarantined.size;
    },
    /** The quarantined records with what's wrong, for the Needs-review screen. */
    quarantineList() { return [...quarantined.values()]; },

    /** Mark a record deleted (kept so the deletion can be backed up). Returns false if it wasn't there. */
    async remove(type, id) {
      const prev = await backend.get('records', id);
      if (!prev || prev.type !== type || prev.deleted) return false;
      const record = { ...prev, deleted: true, updatedAt: now(), version: prev.version + 1 };
      await backend.put('records', record);
      await log(record, 'delete');
      quarantined.delete(id); // a removed record is no longer "needs review"
      changed(type);
      return true;
    },

    /** How many changes are waiting for cloud backup. */
    async pendingChanges() { return (await backend.getAll('outbox')).length; },

    async getMeta(key, fallback = null) { const m = await backend.get('meta', key); return m ? m.value : fallback; },
    async setMeta(key, value) { await backend.put('meta', { key, value }); },

    // Vault: snapshots, error log, backup history — kept apart from records/meta so a restore can't wipe them.
    async getVault(key, fallback = null) { const m = await backend.get('vault', key); return m ? m.value : fallback; },
    async setVault(key, value) { await backend.put('vault', { key, value }); },
    async allVault() { return backend.getAll('vault'); },
    async deleteVault(key) { await backend.delete('vault', key); },

    /** Everything, including deleted records, for a backup file or an upgrade. */
    async allRecords() { return backend.getAll('records'); },

    /** Write a record exactly as given (upgrades only: no new version, no outbox entry). */
    async rewrite(record) { await backend.put('records', record); },

    /** Replace everything with the given records and settings (a restored backup). */
    async replaceAll(records, meta = {}) {
      await backend.clear('records');
      await backend.clear('outbox');
      await backend.clear('meta');
      for (const r of records) { await backend.put('records', r); await log(r, r.deleted ? 'delete' : 'put'); }
      for (const [key, value] of Object.entries(meta)) await backend.put('meta', { key, value });
      changed('*');
    },

    /** Call fn(type) after every change; returns a function that stops it. */
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

/**
 * The store as seen from one operation: everything read or written belongs to that operation.
 * Modules get this as ctx.store, so a herd or crop screen can never mix two operations' records.
 */
export function scope(store, opId) {
  if (!opId) throw new Error('scope() needs an operation id.');
  const mine = r => (r && r.opId === opId ? r : null);
  return {
    opId,
    persistent: store.persistent,
    put: (type, data, { id } = {}) => store.put(type, data, { id, opId }),
    get: async (type, id) => mine(await store.get(type, id)),
    list: type => store.list(type, { opId }),
    remove: async (type, id) => (mine(await store.get(type, id)) ? store.remove(type, id) : false),
    pendingChanges: () => store.pendingChanges(),
    subscribe: fn => store.subscribe(fn),
  };
}
