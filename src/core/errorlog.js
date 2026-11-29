// A small on-device error log (robustness round 2): the last ~20 errors, with date, screen and message.
// Local only — never sent anywhere, no analytics. Logging must never itself throw.

const KEY = 'errorLog';
const MAX = 20;

export async function logError(store, screen, message) {
  try {
    const log = (await store.getVault(KEY, [])) || [];
    log.push({ at: new Date().toISOString(), screen: String(screen || '').slice(0, 60), message: String(message || '').slice(0, 300) });
    await store.setVault(KEY, log.slice(-MAX));
  } catch { /* an error while logging an error must not break anything */ }
}

/** The log, newest first. */
export async function getErrorLog(store) {
  try { return ((await store.getVault(KEY, [])) || []).slice().reverse(); } catch { return []; }
}

export async function clearErrorLog(store) {
  try { await store.setVault(KEY, []); } catch { /* ignore */ }
}
