// The demo operation: a ready-made farm, clearly labeled, for someone to tap through before they set
// up their own. It is a normal operation with a `demo: true` flag on its farm record, so it is scoped
// by its own opId like any other — its records can never mix into a real operation. The seeding itself
// lives in app.js (it reuses the real save functions so the demo behaves exactly like real data); here
// are just the small pure helpers for naming and finding it.

import { FARM } from './farm.js';

export const DEMO_NAME = 'Sunny Acres (Demo)';

/** True for the demo operation. */
export const isDemo = farm => !!(farm && farm.demo);

/** The demo operation on this device, if it has been created, else null. */
export async function findDemoOp(store) {
  return (await store.list(FARM)).find(o => o.data.demo) || null;
}
