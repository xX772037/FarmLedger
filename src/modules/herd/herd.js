// Herd logic (Ranch-working branch), kept apart from the screens so it can be tested without a browser.
// Cattle first: every animal stores species: 'cattle', so sheep, goats or hogs can be added later
// without changing saved records. Treatments lean on the shared core — they take the medicine out of
// Supplies (stock), and when the label has a withdrawal time they add a reminder so the animal isn't
// shipped too early. A sale writes into the one shared money ledger.

import { normalize, validate } from '../../core/schema.js';
import { save as saveShared, PRODUCT, LAND, STOCK, REMINDER, MONEY, CONTACT } from '../../core/entities.js';
import { INCOME } from '../../core/money.js';
import { addDays, showDate } from '../../core/dates.js';
import { onHand } from '../../core/inventory.js';

export const SPECIES = 'cattle';
export const ANIMAL = 'animal';
export const WEIGHT = 'weight';
export const TREATMENT = 'treatment';

// What a head of cattle can be. Sex drives nothing in code yet; it's here for the record and for sorting.
export const SEX = [['cow', 'Cow'], ['bull', 'Bull'], ['heifer', 'Heifer'], ['steer', 'Steer'], ['calf', 'Calf (unweaned)']];
export const STATUS = [['current', 'On the ranch'], ['sold', 'Sold'], ['died', 'Died or butchered']];
export const ROUTE = [['SQ', 'Under the skin (SQ)'], ['IM', 'In the muscle (IM)'], ['oral', 'By mouth'], ['pour', 'Pour-on'], ['other', 'Other']];

export const animalFields = [
  { key: 'tag', label: 'Tag or ID', type: 'text', required: true, max: 40, hint: 'Ear tag, brand or whatever you call this animal.' },
  { key: 'name', label: 'Name', type: 'text', max: 40 },
  { key: 'sex', label: 'Sex', type: 'select', required: true, options: SEX },
  { key: 'breed', label: 'Breed', type: 'text', max: 40, hint: 'Like Angus, Red Angus, Hereford, a cross…' },
  { key: 'born', label: 'Born', type: 'date' },
  { key: 'groupId', label: 'Group or pasture', type: 'ref', refType: LAND, hint: 'Pick from your Land. Leave blank if it moves around.' },
  { key: 'status', label: 'Status', type: 'select', required: true, options: STATUS },
  { key: 'notes', label: 'Notes', type: 'textarea' },
];

export const weightFields = [
  { key: 'date', label: 'Date', type: 'date', required: true },
  { key: 'lb', label: 'Weight (lb)', type: 'number', required: true, min: 1, max: 5000 },
];

// The supply kinds a treatment can draw on: the animal-health ones, not crop inputs.
export const TREATMENT_KINDS = ['vaccine', 'medicine', 'dewormer'];

export const treatmentFields = [
  { key: 'date', label: 'Date', type: 'date', required: true },
  { key: 'productId', label: 'Medicine from Supplies', type: 'ref', refType: PRODUCT, refFilter: r => TREATMENT_KINDS.includes(r.data.kind), required: true, hint: 'Add it under Supplies first. The withdrawal days come from there.' },
  { key: 'amount', label: 'Amount given', type: 'number', min: 0, max: 1e6, hint: 'In the unit the supply is counted in. Comes out of what you have on hand.' },
  { key: 'route', label: 'How given', type: 'select', options: ROUTE },
  { key: 'reason', label: 'For', type: 'text', max: 80, hint: 'Like "pinkeye", "blackleg shot", "worming".' },
];

export const saleFields = [
  { key: 'date', label: 'Date sold', type: 'date', required: true },
  { key: 'price', label: 'Price received', type: 'money', required: true },
  { key: 'weight', label: 'Sale weight (lb)', type: 'number', min: 0, max: 5000 },
  { key: 'contactId', label: 'Buyer', type: 'ref', refType: CONTACT, hint: 'Pick from Contacts. Optional.' },
  { key: 'note', label: 'Note', type: 'textarea' },
];

const fail = (msg, fields) => Object.assign(new Error(msg), { fields });
const num = v => (v === '' || v == null ? NaN : Number(v));

/** Check, then save, a record this module owns (animal, weight, treatment). Refs must be in this operation. */
async function saveOwn(ops, type, fields, input, id, extra = {}) {
  const data = { ...normalize(fields, input), ...extra };
  const errors = validate(fields, data);
  for (const f of fields) {
    if (f.type === 'ref' && data[f.key] && !(await ops.get(f.refType, data[f.key]))) errors[f.key] = `That isn't in this operation.`;
  }
  if (Object.keys(errors).length) throw fail(`That ${type} has problems.`, errors);
  return ops.put(type, data, { id });
}

export const saveAnimal = (ops, input, id) => saveOwn(ops, ANIMAL, animalFields, { status: 'current', ...input }, id, { species: SPECIES });
export const saveWeight = (ops, animalId, input) => saveOwn(ops, WEIGHT, weightFields, input, undefined, { animalId });

/** Meat and milk withdrawal days from a supply's label, as numbers (null when not given). */
export function withdrawalDays(productData = {}) {
  const meat = num(productData.meatWithdrawalDays), milk = num(productData.milkWithdrawalDays);
  return { meat: Number.isFinite(meat) ? meat : null, milk: Number.isFinite(milk) ? milk : null };
}

/**
 * Record a treatment on one animal. Does three things beyond saving the treatment:
 *   1. takes the amount given out of the supply's stock (so "on hand" stays right),
 *   2. when the label has a meat withdrawal, adds a reminder for the day the animal can ship,
 *   3. keeps the stock and reminder ids on the treatment, so deleting it undoes both.
 */
export async function saveTreatment(ops, animal, input) {
  const base = normalize(treatmentFields, input);
  const errors = validate(treatmentFields, base);
  const product = base.productId ? await ops.get(PRODUCT, base.productId) : null;
  if (base.productId && !product) errors.productId = `That supply isn't in this operation.`;
  if (Object.keys(errors).length) throw fail('That treatment has problems.', errors);

  const { meat, milk } = withdrawalDays(product.data);
  const meatUntil = meat != null ? addDays(base.date, meat) : null;
  // milk 0 means no hold (clears the same day), so only set a milk date when there are days to wait
  const milkUntil = milk != null && milk > 0 ? addDays(base.date, milk) : null;

  // Take it out of stock (only when an amount was given) — and never below zero.
  let stockId = null;
  if (Number.isFinite(base.amount) && base.amount > 0) {
    const have = onHand((await ops.list(STOCK)).map(s => s.data))[base.productId] ?? 0;
    if (base.amount > have + 1e-9) throw fail('That treatment has problems.', { amount: `Only ${Math.round(have * 10000) / 10000} on hand.` });
    const stock = await saveShared(ops, STOCK, {
      productId: base.productId, date: base.date, direction: 'out', qty: base.amount,
      note: `Treated ${animal.data.tag}${base.reason ? ` — ${base.reason}` : ''}`,
    });
    stockId = stock.id;
  }

  const treatment = await ops.put(TREATMENT, { ...base, animalId: animal.id, meatUntil, milkUntil, stockId, reminderId: null, milkReminderId: null });

  // A reminder the day the animal clears each withdrawal, linked back to the animal.
  const patch = {};
  if (meatUntil) {
    const rem = await saveShared(ops, REMINDER, {
      title: `${animal.data.tag} clears meat withdrawal (${product.data.name})`,
      due: meatUntil, note: `Do not sell for slaughter before this date.`,
      source: 'herd', links: [{ type: ANIMAL, id: animal.id }],
    });
    patch.reminderId = rem.id;
  }
  if (milkUntil) {
    const rem = await saveShared(ops, REMINDER, {
      title: `${animal.data.tag} clears milk withdrawal (${product.data.name})`,
      due: milkUntil, note: `Do not sell milk before this date.`,
      source: 'herd', links: [{ type: ANIMAL, id: animal.id }],
    });
    patch.milkReminderId = rem.id;
  }
  if (Object.keys(patch).length) { await ops.put(TREATMENT, { ...treatment.data, ...patch }, { id: treatment.id }); Object.assign(treatment.data, patch); }
  return treatment;
}

/** Delete a treatment and undo its stock-out and reminder. */
export async function removeTreatment(ops, id) {
  const t = await ops.get(TREATMENT, id);
  if (!t) return false;
  if (t.data.stockId) await ops.remove(STOCK, t.data.stockId);
  if (t.data.reminderId) await ops.remove(REMINDER, t.data.reminderId);
  if (t.data.milkReminderId) await ops.remove(REMINDER, t.data.milkReminderId);
  return ops.remove(TREATMENT, id);
}

/** Record a sale: one income entry in the shared ledger, and the animal marked sold. */
export async function recordSale(ops, animal, input) {
  const data = normalize(saleFields, input);
  const errors = validate(saleFields, data);
  if (data.contactId && !(await ops.get(CONTACT, data.contactId))) errors.contactId = `That buyer isn't in this operation.`;
  if (Object.keys(errors).length) throw fail('That sale has problems.', errors);
  const money = await saveShared(ops, MONEY, {
    date: data.date, direction: INCOME, category: 'Cattle sales', cents: data.price,
    contactId: data.contactId || '', note: [`Sold ${animal.data.tag}`, data.weight ? `${data.weight} lb` : '', data.note].filter(Boolean).join(' · '),
    source: { type: ANIMAL, id: animal.id },
  });
  await ops.put(ANIMAL, { ...animal.data, status: 'sold', soldOn: data.date, saleId: money.id }, { id: animal.id });
  return money;
}

/** Animals still in a meat-withdrawal window today (don't ship these), newest clear-date last. */
export async function activeWithdrawals(ops, today) {
  const animals = new Map((await ops.list(ANIMAL)).map(a => [a.id, a]));
  const out = [];
  for (const t of await ops.list(TREATMENT)) {
    const a = animals.get(t.data.animalId);
    if (!a || a.data.status !== 'current' || !t.data.meatUntil || t.data.meatUntil < today) continue;
    const prev = out.find(x => x.animal.id === a.id);
    if (!prev) out.push({ animal: a, until: t.data.meatUntil });
    else if (t.data.meatUntil > prev.until) prev.until = t.data.meatUntil; // show the latest clear date
  }
  return out.sort((x, y) => (x.until < y.until ? -1 : 1));
}

/** Head count and a breakdown by group, for the herd home screen. Only animals on the ranch count. */
export function summarize(animals, landById = {}) {
  const current = animals.filter(a => a.data.status === 'current');
  const byGroup = {};
  for (const a of current) {
    const key = a.data.groupId && landById[a.data.groupId] ? landById[a.data.groupId] : 'No group';
    byGroup[key] = (byGroup[key] || 0) + 1;
  }
  return {
    head: current.length,
    sold: animals.filter(a => a.data.status === 'sold').length,
    died: animals.filter(a => a.data.status === 'died').length,
    byGroup: Object.entries(byGroup).sort((a, b) => b[1] - a[1]),
  };
}

export { showDate };
