// A starter catalog of common crop inputs (Farm-working) — chemicals, seed and fertilizer — so a farmer
// can build their Supplies inventory with a tap. Picking a chemical fills in its re-entry interval (REI),
// which applications then use to set a "stay out of the field" reminder.
//
// IMPORTANT: REI and pre-harvest (PHI) come from the product label and the EPA registration, and PHI in
// particular changes with the crop. The values here are a typical starting point to confirm, not advice.
// Everything stays editable under More ▸ Supplies. When in doubt, read the label.

import { save as saveShared, PRODUCT } from '../../core/entities.js';

// builders: C crop chemical (rei hours, phi days), S seed, F fertilizer.
// opts may carry rupNote (restricted-use pesticide warning, audit Fix 3) — a note to confirm on the label.
const C = (name, maker, about, opts = {}) => ({ name, maker, about, kind: 'chemical', unit: 'gal', ...opts });
const S = (name, about, { unit = 'unit' } = {}) => ({ name, about, unit, kind: 'seed' });
const F = (name, about, { unit = 'ton' } = {}) => ({ name, about, unit, kind: 'fertilizer' });

/** The restricted-use (RUP) note for an item, if any — shown where the chemical is used. Confirm on the label. */
export const rupNoteFor = item => (item && item.rupNote ? [item.rupNote] : []);
export const rupNoteForName = name => {
  const it = catalogItems().find(i => i.name.toLowerCase() === String(name || '').toLowerCase());
  return it ? rupNoteFor(it) : [];
};

// Brand names are real products; this is a convenience list, not advice.
export const CHEMICAL_CATALOG = [
  { group: 'Herbicides', items: [
    C('Roundup PowerMAX 3', 'Bayer', 'Glyphosate — burndown & in-crop broad-spectrum', { rei: 4, phi: 7 }),
    C('Liberty 280 SL', 'BASF', 'Glufosinate — contact broadleaf & grass', { rei: 12 }),
    C('Enlist One', 'Corteva', '2,4-D choline — Enlist broadleaf control', { rei: 48 }),
    C('XtendiMax', 'Bayer', 'Dicamba — Xtend broadleaf control', { rei: 24 }),
    C('Dual II Magnum', 'Syngenta', 'S-metolachlor — residual grass & small-seeded broadleaf', { rei: 24 }),
    C('Warrant', 'Bayer', 'Acetochlor — residual grass & pigweed', { rei: 12 }),
    C('Atrazine 4L', 'Generic', 'Atrazine — corn & sorghum broadleaf/grass', { rei: 12, rupNote: 'Commonly a Restricted-Use Pesticide (RUP) — confirm on the label; RUP needs a certified applicator.' }),
    C('Callisto', 'Syngenta', 'Mesotrione — corn broadleaf', { unit: 'oz', rei: 12 }),
  ] },
  { group: 'Fungicides', items: [
    C('Headline AMP', 'BASF', 'Pyraclostrobin + metconazole — corn & soybean', { unit: 'oz', rei: 12, phi: 20 }),
    C('Veltyma', 'BASF', 'Mefentrifluconazole + pyraclostrobin — corn', { unit: 'oz', rei: 12, phi: 21 }),
    C('Delaro Complete', 'Bayer', 'Three-mode fungicide — corn & soybean', { unit: 'oz', rei: 12, phi: 14 }),
    C('Trivapro', 'Syngenta', 'Benzovindiflupyr + azoxystrobin + propiconazole', { unit: 'oz', rei: 12, phi: 14 }),
  ] },
  { group: 'Insecticides', items: [
    C('Warrior II with Zeon', 'Syngenta', 'Lambda-cyhalothrin — many field pests', { unit: 'oz', rei: 24 }),
    C('Besiege', 'Syngenta', 'Lambda-cyhalothrin + chlorantraniliprole', { unit: 'oz', rei: 24 }),
    C('Sevin XLR Plus', 'Generic', 'Carbaryl — broad-spectrum', { rei: 12 }),
  ] },
];

export const SEED_CATALOG = [
  { group: 'Row crops', items: [
    S('Corn seed', 'Field corn, sold by 80,000-kernel unit', { unit: 'unit' }),
    S('Soybean seed', 'Soybeans, sold by unit or bag', { unit: 'unit' }),
    S('Grain sorghum (milo) seed', 'Sorghum planting seed', { unit: 'bag' }),
    S('Sunflower seed', 'Oil or confection sunflower seed', { unit: 'bag' }),
  ] },
  { group: 'Small grains & forage', items: [
    S('Spring wheat seed', 'Planting seed, by bushel', { unit: 'bu' }),
    S('Winter wheat seed', 'Planting seed, by bushel', { unit: 'bu' }),
    S('Oats seed', 'Planting seed, by bushel', { unit: 'bu' }),
    S('Alfalfa seed', 'Forage/hay stand, by pound', { unit: 'lb' }),
  ] },
];

export const FERTILIZER_CATALOG = [
  { group: 'Dry', items: [
    F('Urea (46-0-0)', 'Nitrogen', { unit: 'ton' }),
    F('DAP (18-46-0)', 'Nitrogen & phosphorus', { unit: 'ton' }),
    F('MAP (11-52-0)', 'Nitrogen & phosphorus', { unit: 'ton' }),
    F('Potash (0-0-60)', 'Potassium', { unit: 'ton' }),
    F('AMS (21-0-0-24S)', 'Nitrogen & sulfur', { unit: 'ton' }),
  ] },
  { group: 'Liquid & gas', items: [
    F('Anhydrous ammonia (82-0-0)', 'Nitrogen', { unit: 'ton' }),
    F('28% UAN (28-0-0)', 'Liquid nitrogen', { unit: 'gal' }),
    F('10-34-0 starter', 'Liquid phosphorus starter', { unit: 'gal' }),
  ] },
];

/** All sections, in the order the catalog screen shows them. */
export const CATALOG_SECTIONS = [
  { title: 'Crop chemicals', note: 'Re-entry (REI) is per product; the pre-harvest interval (PHI) varies by crop — set it from your label.', catalog: CHEMICAL_CATALOG },
  { title: 'Seed', note: '', catalog: SEED_CATALOG },
  { title: 'Fertilizer', note: '', catalog: FERTILIZER_CATALOG },
];

/** A flat list of every catalog item (with its group), across all sections. */
export const catalogItems = () => CATALOG_SECTIONS.flatMap(s => s.catalog.flatMap(g => g.items.map(it => ({ ...it, group: g.group }))));

const norm = s => String(s || '').trim().toLowerCase();

/** The operation's supply (product) with this name, if any (case-insensitive). */
export async function findSupply(ops, name) {
  const want = norm(name);
  return (await ops.list(PRODUCT)).find(p => norm(p.data.name) === want) || null;
}

/** Which product names are already in Supplies — a Set of lower-cased names. */
export async function addedNames(ops) {
  return new Set((await ops.list(PRODUCT)).map(p => norm(p.data.name)));
}

/**
 * Add one catalog item to Supplies. If a product with that name already exists, returns it untouched.
 * Returns { added, product }. A chemical carries its re-entry (hours) and pre-harvest (days).
 */
export async function addSupplyFromCatalog(ops, item) {
  const existing = await findSupply(ops, item.name);
  if (existing) return { added: false, product: existing };
  const chemical = item.kind === 'chemical';
  const note = chemical
    ? [item.maker, item.about, 'Confirm rates, re-entry and pre-harvest on the label.'].filter(Boolean).join(' · ')
    : [item.maker, item.about].filter(Boolean).join(' · ');
  const product = await saveShared(ops, PRODUCT, {
    name: item.name,
    kind: item.kind,
    unit: item.unit,
    ...(chemical ? { reiHours: item.rei ?? '', phiDays: item.phi ?? '' } : {}),
    notes: note,
  });
  return { added: true, product };
}
