// A starter catalog of common crop inputs (Farm-working) — chemicals, seed and fertilizer — so a farmer
// can build their Supplies inventory with a tap. Picking a chemical fills in its re-entry interval (REI),
// which applications then use to set a "stay out of the field" reminder.
//
// IMPORTANT: REI and pre-harvest (PHI) come from the product label and the EPA registration, and PHI in
// particular changes with the crop. The values here are a typical starting point to confirm, not advice.
// Everything stays editable under More ▸ Supplies. When in doubt, read the label.

import { save as saveShared, PRODUCT } from '../../core/entities.js';

// builders: C crop chemical, S seed, F fertilizer.
// C(name, maker, ai, type, opts): ai = active ingredient(s); type = 'Herbicide' | 'Insecticide' | 'Fungicide'.
//   opts may carry: about (short use note), unit, rei (re-entry hours), phi (pre-harvest days), rupNote.
// ACCURACY: rei/phi are included only where a specific product label was confirmed; otherwise they are
// left off and the user fills them from the jug in hand. EPA registration number and signal word are not
// pre-filled at all — they always come from the label in front of the user. Picking a product never
// invents a compliance number; a blank stays blank until the user enters it ("from your label").
const C = (name, maker, ai, type, opts = {}) => ({ name, maker, ai, type, about: opts.about || '', kind: 'chemical', unit: 'gal', ...opts });
const S = (name, about, { unit = 'unit' } = {}) => ({ name, about, unit, kind: 'seed' });
const F = (name, about, { unit = 'ton' } = {}) => ({ name, about, unit, kind: 'fertilizer' });

const RUP = 'Restricted-Use Pesticide (RUP) — confirm on the label; RUP needs a certified applicator.';

/** The restricted-use (RUP) note for an item, if any — shown where the chemical is used. Confirm on the label. */
export const rupNoteFor = item => (item && item.rupNote ? [item.rupNote] : []);
export const rupNoteForName = name => {
  const it = catalogItems().find(i => i.name.toLowerCase() === String(name || '').toLowerCase());
  return it ? rupNoteFor(it) : [];
};

// Brand names are real products; this is a convenience pick-list, not advice. Where an REI/PHI is shown
// it is a common label value to confirm; a blank means "enter it from your own label". The group a
// chemical sits in is its type, used by the catalog screen's type filter.
export const CHEMICAL_CATALOG = [
  { group: 'Herbicides', items: [
    C('Roundup PowerMAX 3', 'Bayer', 'Glyphosate', 'Herbicide', { about: 'Burndown & in-crop broad-spectrum', rei: 4, phi: 7 }),
    C('Buccaneer Plus', 'Generic', 'Glyphosate', 'Herbicide', { about: 'Burndown & in-crop broad-spectrum' }),
    C('Liberty 280 SL', 'BASF', 'Glufosinate', 'Herbicide', { about: 'Contact broadleaf & grass', rei: 12 }),
    C('Enlist One', 'Corteva', '2,4-D choline', 'Herbicide', { about: 'Enlist broadleaf control', rei: 48 }),
    C('Enlist Duo', 'Corteva', '2,4-D choline + glyphosate', 'Herbicide', { about: 'Enlist broadleaf & grass', rei: 48 }),
    C('2,4-D LV4', 'Generic', '2,4-D ester', 'Herbicide', { about: 'Broadleaf burndown & pasture' }),
    C('XtendiMax', 'Bayer', 'Dicamba', 'Herbicide', { about: 'Xtend broadleaf control', rei: 24 }),
    C('Clarity', 'BASF', 'Dicamba', 'Herbicide', { about: 'Broadleaf burndown & corn' }),
    C('Dual II Magnum', 'Syngenta', 'S-metolachlor', 'Herbicide', { about: 'Residual grass & small-seeded broadleaf', rei: 24 }),
    C('Warrant', 'Bayer', 'Acetochlor', 'Herbicide', { about: 'Residual grass & pigweed', rei: 12 }),
    C('Harness', 'Bayer', 'Acetochlor', 'Herbicide', { about: 'Residual grass & broadleaf' }),
    C('Prowl H2O', 'BASF', 'Pendimethalin', 'Herbicide', { about: 'Residual grass & broadleaf' }),
    C('Outlook', 'BASF', 'Dimethenamid-P', 'Herbicide', { about: 'Residual small-seeded weeds', unit: 'oz' }),
    C('Atrazine 4L', 'Generic', 'Atrazine', 'Herbicide', { about: 'Corn & sorghum broadleaf/grass', rei: 12, rupNote: RUP }),
    C('Callisto', 'Syngenta', 'Mesotrione', 'Herbicide', { about: 'Corn broadleaf', unit: 'oz', rei: 12 }),
    C('Status', 'BASF', 'Dicamba + diflufenzopyr', 'Herbicide', { about: 'Corn broadleaf', unit: 'oz' }),
    C('Sharpen', 'BASF', 'Saflufenacil', 'Herbicide', { about: 'Burndown broadleaf', unit: 'oz' }),
    C('Flexstar', 'Syngenta', 'Fomesafen', 'Herbicide', { about: 'Soybean broadleaf', unit: 'oz' }),
    C('Cobra', 'Valent', 'Lactofen', 'Herbicide', { about: 'Soybean broadleaf', unit: 'oz' }),
    C('Pursuit', 'BASF', 'Imazethapyr', 'Herbicide', { about: 'Legume broadleaf & grass', unit: 'oz' }),
    C('Raptor', 'BASF', 'Imazamox', 'Herbicide', { about: 'Legume broadleaf & grass', unit: 'oz' }),
    C('Select Max', 'Valent', 'Clethodim', 'Herbicide', { about: 'Grass control in broadleaf crops', unit: 'oz' }),
    C('Facet L', 'BASF', 'Quinclorac', 'Herbicide', { about: 'Grass & broadleaf in corn/sorghum' }),
    C('Tordon 22K', 'Corteva', 'Picloram', 'Herbicide', { about: 'Pasture & rangeland brush/broadleaf', rupNote: RUP }),
    C('Remedy Ultra', 'Corteva', 'Triclopyr', 'Herbicide', { about: 'Pasture & rangeland brush' }),
    C('GrazonNext HL', 'Corteva', 'Aminopyralid + 2,4-D', 'Herbicide', { about: 'Pasture broadleaf weeds' }),
  ] },
  { group: 'Insecticides', items: [
    C('Warrior II with Zeon', 'Syngenta', 'Lambda-cyhalothrin', 'Insecticide', { about: 'Many field pests', unit: 'oz', rei: 24 }),
    C('Besiege', 'Syngenta', 'Lambda-cyhalothrin + chlorantraniliprole', 'Insecticide', { about: 'Caterpillars & chewing pests', unit: 'oz', rei: 24 }),
    C('Brigade 2EC', 'FMC', 'Bifenthrin', 'Insecticide', { about: 'Broad-spectrum field pests', unit: 'oz' }),
    C('Mustang Maxx', 'FMC', 'Zeta-cypermethrin', 'Insecticide', { about: 'Broad-spectrum field pests', unit: 'oz' }),
    C('Prevathon', 'FMC', 'Chlorantraniliprole', 'Insecticide', { about: 'Caterpillar pests' }),
    C('Transform WG', 'Corteva', 'Sulfoxaflor', 'Insecticide', { about: 'Aphids & sap-feeding pests', unit: 'oz' }),
    C('Lannate LV', 'Corteva', 'Methomyl', 'Insecticide', { about: 'Broad-spectrum, fast knockdown', rupNote: RUP }),
    C('Sevin XLR Plus', 'Generic', 'Carbaryl', 'Insecticide', { about: 'Broad-spectrum', rei: 12 }),
  ] },
  { group: 'Fungicides', items: [
    C('Headline AMP', 'BASF', 'Pyraclostrobin + metconazole', 'Fungicide', { about: 'Corn & soybean', unit: 'oz', rei: 12, phi: 20 }),
    C('Veltyma', 'BASF', 'Mefentrifluconazole + pyraclostrobin', 'Fungicide', { about: 'Corn', unit: 'oz', rei: 12, phi: 21 }),
    C('Delaro Complete', 'Bayer', 'Prothioconazole + trifloxystrobin + fluopyram', 'Fungicide', { about: 'Corn & soybean', unit: 'oz', rei: 12, phi: 14 }),
    C('Trivapro', 'Syngenta', 'Benzovindiflupyr + azoxystrobin + propiconazole', 'Fungicide', { about: 'Corn, soybean & wheat', unit: 'oz', rei: 12, phi: 14 }),
    C('Quilt Xcel', 'Syngenta', 'Azoxystrobin + propiconazole', 'Fungicide', { about: 'Corn & wheat', unit: 'oz' }),
    C('Priaxor', 'BASF', 'Fluxapyroxad + pyraclostrobin', 'Fungicide', { about: 'Corn & soybean', unit: 'oz' }),
    C('Tilt', 'Syngenta', 'Propiconazole', 'Fungicide', { about: 'Wheat & corn', unit: 'oz' }),
    C('Folicur 3.6F', 'Generic', 'Tebuconazole', 'Fungicide', { about: 'Wheat & soybean', unit: 'oz' }),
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
  { title: 'Crop chemicals', note: 'Re-entry (REI) is per product; the pre-harvest interval (PHI) varies by crop — set it from your label. EPA No. and signal word come from your own jug.', catalog: CHEMICAL_CATALOG, searchable: true },
  { title: 'Seed', note: '', catalog: SEED_CATALOG },
  { title: 'Fertilizer', note: '', catalog: FERTILIZER_CATALOG },
];

/** The type-filter choices for the chemical catalog (singular types match each item's `type`). */
export const CHEMICAL_TYPES = ['Herbicide', 'Insecticide', 'Fungicide'];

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
    ? [item.maker, item.ai, item.about, 'Confirm rates, re-entry, pre-harvest, EPA No. and signal word on the label.'].filter(Boolean).join(' · ')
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
