// Crop logic (Farm-working branch), kept apart from the screens so it can be tested without a browser.
// It leans on the shared core: plantings point at the shared Land (fields); applications take seed,
// fertilizer or chemical out of the shared Supplies, and when the chemical label has a re-entry or
// pre-harvest interval they add reminders so nobody walks a sprayed field too soon or combines too early.
// A sale writes into the one shared money ledger.

import { normalize, validate } from '../../core/schema.js';
import { save as saveShared, PRODUCT, LAND, STOCK, REMINDER, MONEY, CONTACT } from '../../core/entities.js';
import { INCOME } from '../../core/money.js';
import { addDays, showDate } from '../../core/dates.js';
import { onHand } from '../../core/inventory.js';

export const PLANTING = 'planting';
export const APPLICATION = 'application';
export const HARVEST = 'harvest';

export const STATUS = [['growing', 'Growing'], ['harvested', 'Harvested'], ['failed', 'Failed / abandoned']];
const YIELD_UNIT = [['bu', 'bushels'], ['ton', 'tons'], ['bale', 'bales'], ['lb', 'pounds'], ['cwt', 'hundredweight']];
const SALE_CATEGORY = [['Grain and crop sales', 'Grain or crop sale'], ['Hay sales', 'Hay sale']];

const thisYear = () => new Date().getFullYear();

export const plantingFields = [
  { key: 'fieldId', label: 'Field', type: 'ref', refType: LAND, required: true, hint: 'Pick from your Land. Add the field there first.' },
  { key: 'crop', label: 'Crop', type: 'text', required: true, max: 40, hint: 'Like corn, soybeans, spring wheat, alfalfa.' },
  { key: 'variety', label: 'Variety or hybrid', type: 'text', max: 60 },
  { key: 'year', label: 'Crop year', type: 'number', required: true, min: 2000, max: 2100 },
  { key: 'acres', label: 'Acres planted', type: 'number', min: 0, max: 1e6 },
  { key: 'planted', label: 'Date planted', type: 'date' },
  { key: 'status', label: 'Status', type: 'select', required: true, options: STATUS },
  { key: 'notes', label: 'Notes', type: 'textarea' },
];

// South Dakota pesticide application records (ARSD 12:56:07:01) must capture date, location, crop,
// product + EPA reg. no., amount, target pest and applicator (plus weather for aerial). Field and crop
// come from the planting; the product's EPA number is pulled in on save.
// The supply kinds applied to a field: crop inputs, not animal-health products.
export const APPLICATION_KINDS = ['chemical', 'seed', 'fertilizer'];

export const applicationFields = [
  { key: 'date', label: 'Date', type: 'date', required: true },
  { key: 'productId', label: 'Product from Supplies', type: 'ref', refType: PRODUCT, refFilter: r => APPLICATION_KINDS.includes(r.data.kind), required: true, hint: 'Seed, fertilizer or chemical. Add it under Supplies first; re-entry and pre-harvest come from there.' },
  { key: 'pest', label: 'Target pest', type: 'text', required: true, max: 80, hint: 'The weed, insect or disease treated — required on the record.' },
  { key: 'amount', label: 'Amount used', type: 'number', min: 0, max: 1e7, hint: 'In the unit the supply is counted in. Comes out of what you have on hand.' },
  { key: 'acres', label: 'Acres covered', type: 'number', min: 0, max: 1e6 },
  { key: 'ratePerAcre', label: 'Rate per acre', type: 'number', min: 0, max: 1e7, hint: 'Filled in from amount ÷ acres — change it if the label rate differs.' },
  { key: 'applicatorName', label: 'Applicator (who applied it)', type: 'text', required: true, max: 80 },
  { key: 'weatherTemp', label: 'Temperature (°F)', type: 'number', min: -60, max: 140, hint: 'Weather is required for aerial application; good practice for all.' },
  { key: 'weatherWind', label: 'Wind (speed & direction)', type: 'text', max: 40 },
  { key: 'weatherConditions', label: 'Conditions', type: 'text', max: 80, hint: 'Like "clear, calm" or "overcast".' },
  { key: 'note', label: 'Note', type: 'text', max: 120, hint: 'Like "burndown", "V5 side-dress", "fungicide at tassel".' },
];

export const harvestFields = [
  { key: 'date', label: 'Date harvested', type: 'date', required: true },
  { key: 'yieldAmount', label: 'Total yield', type: 'number', required: true, min: 0, max: 1e7 },
  { key: 'unit', label: 'Measured in', type: 'select', required: true, options: YIELD_UNIT },
  { key: 'moisture', label: 'Moisture (%)', type: 'number', min: 0, max: 100 },
];

export const saleFields = [
  { key: 'date', label: 'Date sold', type: 'date', required: true },
  { key: 'category', label: 'Kind', type: 'select', required: true, options: SALE_CATEGORY },
  { key: 'price', label: 'Amount received', type: 'money', required: true },
  { key: 'quantity', label: 'Quantity sold', type: 'text', max: 40, hint: 'Like "4200 bu" or "60 ton". Optional.' },
  { key: 'contactId', label: 'Buyer', type: 'ref', refType: CONTACT, hint: 'Pick from Contacts. Optional.' },
  { key: 'note', label: 'Note', type: 'textarea' },
];

const fail = (msg, fields) => Object.assign(new Error(msg), { fields });
const num = v => (v === '' || v == null ? NaN : Number(v));

async function saveOwn(ops, type, fields, input, id, extra = {}) {
  const data = { ...normalize(fields, input), ...extra };
  const errors = validate(fields, data);
  for (const f of fields) {
    if (f.type === 'ref' && data[f.key] && !(await ops.get(f.refType, data[f.key]))) errors[f.key] = `That isn't in this operation.`;
  }
  if (Object.keys(errors).length) throw fail(`That ${type} has problems.`, errors);
  return ops.put(type, data, { id });
}

export const savePlanting = (ops, input, id) =>
  saveOwn(ops, PLANTING, plantingFields, { year: thisYear(), status: 'growing', ...input }, id);

/** Re-entry days (from the label's hours) and pre-harvest days for a product. null when not given. */
export function intervals(productData = {}) {
  const reiHours = num(productData.reiHours), phiDays = num(productData.phiDays);
  return {
    reiDays: Number.isFinite(reiHours) ? Math.ceil(reiHours / 24) : null,
    phiDays: Number.isFinite(phiDays) ? phiDays : null,
  };
}

/**
 * Record an application on a planting. Beyond saving it:
 *   1. takes the amount used out of the supply's stock,
 *   2. for a chemical with a re-entry interval, a reminder for when the field is safe to walk,
 *   3. for a chemical with a pre-harvest interval, a reminder for the earliest harvest date,
 *   4. keeps the stock and reminder ids on the record so deleting it undoes them.
 */
export async function saveApplication(ops, planting, input) {
  const base = normalize(applicationFields, input);
  const errors = validate(applicationFields, base);
  const product = base.productId ? await ops.get(PRODUCT, base.productId) : null;
  if (base.productId && !product) errors.productId = `That supply isn't in this operation.`;
  if (Object.keys(errors).length) throw fail('That application has problems.', errors);

  const { reiDays, phiDays } = intervals(product.data);
  const field = await ops.get(LAND, planting.data.fieldId);
  const where = field ? field.data.name : planting.data.crop;
  const reiUntil = reiDays != null ? addDays(base.date, reiDays) : null;
  const phiUntil = phiDays != null ? addDays(base.date, phiDays) : null;
  // auto rate per acre (amount ÷ acres) unless the user gave one; keep the product's EPA no. on the record
  if (!(Number.isFinite(base.ratePerAcre) && base.ratePerAcre > 0) && Number.isFinite(base.amount) && Number.isFinite(base.acres) && base.acres > 0) {
    base.ratePerAcre = Math.round((base.amount / base.acres) * 1000) / 1000;
  }
  base.epa = product.data.epa || '';

  let stockId = null;
  if (Number.isFinite(base.amount) && base.amount > 0) {
    const have = onHand((await ops.list(STOCK)).map(s => s.data))[base.productId] ?? 0;
    if (base.amount > have + 1e-9) throw fail('That application has problems.', { amount: `Only ${Math.round(have * 10000) / 10000} on hand.` });
    const stock = await saveShared(ops, STOCK, {
      productId: base.productId, date: base.date, direction: 'out', qty: base.amount,
      note: `${product.data.name} on ${where}${base.note ? ` — ${base.note}` : ''}`,
    });
    stockId = stock.id;
  }

  const app = await ops.put(APPLICATION, { ...base, plantingId: planting.id, reiUntil, phiUntil, stockId, reiReminderId: null, phiReminderId: null });

  const link = [{ type: PLANTING, id: planting.id }];
  const patch = {};
  if (reiUntil) {
    const r = await saveShared(ops, REMINDER, { title: `${where}: safe to re-enter (${product.data.name})`, due: reiUntil, note: 'Stay out of the field until this date.', source: 'crops', links: link });
    patch.reiReminderId = r.id;
  }
  if (phiUntil) {
    const r = await saveShared(ops, REMINDER, { title: `${where}: earliest harvest (${product.data.name})`, due: phiUntil, note: 'Do not harvest before this date.', source: 'crops', links: link });
    patch.phiReminderId = r.id;
  }
  if (Object.keys(patch).length) { await ops.put(APPLICATION, { ...app.data, ...patch }, { id: app.id }); Object.assign(app.data, patch); }
  return app;
}

export async function removeApplication(ops, id) {
  const a = await ops.get(APPLICATION, id);
  if (!a) return false;
  if (a.data.stockId) await ops.remove(STOCK, a.data.stockId);
  if (a.data.reiReminderId) await ops.remove(REMINDER, a.data.reiReminderId);
  if (a.data.phiReminderId) await ops.remove(REMINDER, a.data.phiReminderId);
  return ops.remove(APPLICATION, id);
}

/** Record a harvest and mark the planting harvested. */
export async function saveHarvest(ops, planting, input) {
  const h = await saveOwn(ops, HARVEST, harvestFields, input, undefined, { plantingId: planting.id });
  await ops.put(PLANTING, { ...planting.data, status: 'harvested', harvestedOn: h.data.date }, { id: planting.id });
  return h;
}

/** Record a crop sale: one income entry in the shared ledger, tagged back to the planting. */
export async function recordSale(ops, planting, input) {
  const data = normalize(saleFields, input);
  const errors = validate(saleFields, data);
  if (data.contactId && !(await ops.get(CONTACT, data.contactId))) errors.contactId = `That buyer isn't in this operation.`;
  if (Object.keys(errors).length) throw fail('That sale has problems.', errors);
  return saveShared(ops, MONEY, {
    date: data.date, direction: INCOME, category: data.category, cents: data.price,
    contactId: data.contactId || '',
    note: [`${planting.data.crop} (${planting.data.year})`, data.quantity ? `${data.quantity}` : '', data.note].filter(Boolean).join(' · '),
    source: { type: PLANTING, id: planting.id },
  });
}

/** Growing fields still inside a re-entry window today (stay out), earliest clear date first. */
export async function activeReentry(ops, today) {
  const plantings = new Map((await ops.list(PLANTING)).map(p => [p.id, p]));
  const fields = new Map((await ops.list(LAND)).map(l => [l.id, l.data.name]));
  const out = [];
  for (const a of await ops.list(APPLICATION)) {
    const p = plantings.get(a.data.plantingId);
    if (!p || p.data.status !== 'growing' || !a.data.reiUntil || a.data.reiUntil < today) continue;
    const name = fields.get(p.data.fieldId) || p.data.crop;
    const prev = out.find(x => x.planting.id === p.id);
    if (!prev) out.push({ planting: p, name, until: a.data.reiUntil });
    else if (a.data.reiUntil > prev.until) prev.until = a.data.reiUntil;
  }
  return out.sort((x, y) => (x.until < y.until ? -1 : 1));
}

/** Growing fields that can't be harvested yet because a pre-harvest interval (PHI) hasn't passed,
 *  earliest-harvest date first. Reads the stored phiUntil — the same date shown on the planting page. */
export async function activePreharvest(ops, today) {
  const plantings = new Map((await ops.list(PLANTING)).map(p => [p.id, p]));
  const fields = new Map((await ops.list(LAND)).map(l => [l.id, l.data.name]));
  const out = [];
  for (const a of await ops.list(APPLICATION)) {
    const p = plantings.get(a.data.plantingId);
    if (!p || p.data.status !== 'growing' || !a.data.phiUntil || a.data.phiUntil <= today) continue;
    const name = fields.get(p.data.fieldId) || p.data.crop;
    const prev = out.find(x => x.planting.id === p.id);
    if (!prev) out.push({ planting: p, name, until: a.data.phiUntil });
    else if (a.data.phiUntil > prev.until) prev.until = a.data.phiUntil;
  }
  return out.sort((x, y) => (x.until < y.until ? -1 : 1));
}

/** Acres by crop and a count of growing fields, for the crops home screen. */
export function summarize(plantings) {
  const growing = plantings.filter(p => p.data.status === 'growing');
  const byCrop = {};
  for (const p of growing) {
    const crop = p.data.crop || 'Unnamed';
    byCrop[crop] = (byCrop[crop] || 0) + (num(p.data.acres) || 0);
  }
  return {
    fields: growing.length,
    acres: Object.values(byCrop).reduce((a, b) => a + b, 0),
    harvested: plantings.filter(p => p.data.status === 'harvested').length,
    byCrop: Object.entries(byCrop).sort((a, b) => b[1] - a[1]),
  };
}

export { showDate };
