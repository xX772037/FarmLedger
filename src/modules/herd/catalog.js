// A starter catalog of common cattle supplies (Ranch-working) — vaccines, dewormers and medicines —
// so a rancher can build their Supplies inventory with a tap instead of typing each product. Picking
// one creates a shared Supply (a 'product'), which treatments then draw from and set withdrawal
// reminders against.
//
// IMPORTANT: the withdrawal days here are a typical starting value, not a substitute for the label.
// Products and labels change. The catalog screen says this plainly, and every value stays editable
// under More ▸ Supplies. A longer-than-real withdrawal only errs toward holding an animal back; a
// shorter one is unsafe, so the rancher must confirm against the current product label.

import { save as saveShared, PRODUCT } from '../../core/entities.js';

// builders: V vaccine, D dewormer/parasite, M medicine/antibiotic. `about` = what it's for.
// opts may also carry restricted-drug flags (audit Fix 2): rxOnly, elduProhibited, notFdaApproved, sourceNote.
const V = (name, maker, about, opts = {}) => ({ name, maker, about, kind: 'vaccine', unit: 'dose', meat: 21, ...opts });
const D = (name, maker, about, opts = {}) => ({ name, maker, about, kind: 'dewormer', unit: 'ml', ...opts });
const M = (name, maker, about, opts = {}) => ({ name, maker, about, kind: 'medicine', unit: 'ml', ...opts });

/**
 * Restricted-drug warnings for a catalog item, as plain lines to show wherever the drug is used
 * (catalog, treatment form, animal page). Based on the labels cited in the audit; confirm on the label.
 */
export function flagsFor(item = {}) {
  const f = [];
  if (item.rxOnly && item.elduProhibited) f.push('Rx only — label use only; extra-label use prohibited by federal law.');
  else if (item.rxOnly) f.push('Rx only — a veterinarian must prescribe it.');
  if (item.notFdaApproved) f.push('Not FDA-approved for cattle in the US — vet prescription only' + (item.sourceNote ? `; ${item.sourceNote}` : '.'));
  return f;
}

// Brand names are real products; this is a convenience list, not advice. Withdrawals are typical label
// values to confirm, not guarantees.
export const VACCINE_CATALOG = [
  { group: 'Blackleg & clostridial (7–8 way)', items: [
    V('Vision 7 with SPUR', 'Merck', 'Blackleg and 6 other clostridial diseases'),
    V('Vision 8 with SPUR', 'Merck', '8-way clostridial, incl. redwater'),
    V('Ultrabac 7', 'Zoetis', '7-way clostridial (blackleg group)'),
    V('Ultrabac 8', 'Zoetis', '8-way clostridial, incl. redwater'),
    V('Covexin 8', 'Merck', '8-way clostridial'),
    V('One Shot Ultra 8', 'Zoetis', 'Clostridial 8-way + Mannheimia pneumonia'),
  ] },
  { group: 'Respiratory (BRD / pneumonia)', items: [
    V('Bovi-Shield Gold 5', 'Zoetis', 'IBR, BVD 1&2, PI3, BRSV (viral)'),
    V('Bovi-Shield Gold One Shot', 'Zoetis', 'Viral respiratory + Mannheimia'),
    V('Pyramid 5', 'Boehringer Ingelheim', 'IBR, BVD 1&2, PI3, BRSV (viral)'),
    V('Express 5', 'Boehringer Ingelheim', 'IBR, BVD 1&2, PI3, BRSV (viral)'),
    V('Vista Once SQ', 'Merck', 'Viral respiratory + Mannheimia/Pasteurella'),
    V('Inforce 3', 'Zoetis', 'Intranasal IBR, PI3, BRSV'),
    V('Nuplura PH', 'Elanco', 'Mannheimia haemolytica pneumonia'),
  ] },
  { group: 'Reproductive (pre-breeding)', items: [
    V('Bovi-Shield Gold FP 5 L5', 'Zoetis', 'Viral + 5-way lepto, safe pre-breeding'),
    V('CattleMaster Gold FP 5 L5', 'Zoetis', 'Killed viral + 5-way lepto for pregnant cows'),
    V('Vira Shield 6 + L5 HB', 'Elanco', 'Killed viral + lepto + Haemophilus'),
    V('Express FP 5 VL5', 'Boehringer Ingelheim', 'Viral + vibrio + 5-way lepto'),
  ] },
  { group: 'Scours (pre-calving cows)', items: [
    V('ScourGuard 4KC', 'Zoetis', 'Calf scours: rota, corona, E. coli, clostridium'),
    V('Guardian', 'Merck', 'Calf scours: rota, corona, E. coli'),
    V('ScourBos 9', 'Elanco', 'Calf scours: rota, corona, E. coli'),
  ] },
  { group: 'Pinkeye', items: [
    V('Piliguard Pinkeye-1 Trivalent', 'Merck', 'Moraxella bovis pinkeye'),
    V('Maxi/Guard Pinkeye', 'Addison', 'Moraxella bovis & bovoculi pinkeye'),
  ] },
];

export const DEWORMER_CATALOG = [
  { group: 'Pour-ons', items: [
    D('Cydectin Pour-On', 'Elanco', 'Moxidectin — GI & lung worms, lice, grubs', { meat: 0, milk: 0 }),
    D('Ivomec Pour-On', 'Boehringer Ingelheim', 'Ivermectin — worms, lice, grubs, mange', { meat: 48 }),
    D('Dectomax Pour-On', 'Zoetis', 'Doramectin — worms, lice, grubs', { meat: 45 }),
    D('StandGuard Pour-On', 'Elanco', 'Gamma-cyhalothrin — horn & face flies, ticks', { meat: 0 }),
  ] },
  { group: 'Injectables', items: [
    D('Cydectin Injectable', 'Elanco', 'Moxidectin — internal & external parasites', { meat: 21 }),
    D('Dectomax Injectable', 'Zoetis', 'Doramectin — worms, grubs, lice, mange', { meat: 35 }),
    D('Ivomec Injection', 'Boehringer Ingelheim', 'Ivermectin — worms, grubs, lice, mange', { meat: 35 }),
    D('LongRange', 'Boehringer Ingelheim', 'Eprinomectin — extended-release worm control', { meat: 48 }),
  ] },
  { group: 'Oral drench & paste', items: [
    D('Safe-Guard Drench', 'Merck', 'Fenbendazole — GI worms', { meat: 8 }),
    D('Valbazen Drench', 'Zoetis', 'Albendazole — worms, tapeworms, adult liver flukes', { meat: 27 }),
    D('Synanthic', 'Boehringer Ingelheim', 'Oxfendazole — GI & lung worms', { meat: 7 }),
  ] },
];

export const MEDICINE_CATALOG = [
  { group: 'Antibiotics (most need a vet prescription)', items: [
    M('Draxxin', 'Zoetis', 'Tulathromycin — BRD (pneumonia), foot rot, pinkeye', { meat: 18 }),
    M('Nuflor', 'Merck', 'Florfenicol — BRD, foot rot', { meat: 28 }),
    M('Resflor Gold', 'Merck', 'Florfenicol + flunixin — BRD with fever', { meat: 38 }),
    M('Excede', 'Zoetis', 'Ceftiofur — BRD, foot rot (long-acting)', { meat: 13 }),
    M('LA-200', 'Zoetis', 'Oxytetracycline — pneumonia, foot rot, pinkeye', { meat: 28 }),
    M('Baytril 100', 'Elanco', 'Enrofloxacin — BRD', { meat: 28, rxOnly: true, elduProhibited: true }),
  ] },
  { group: 'Anti-inflammatory & pain', items: [
    M('Banamine', 'Merck', 'Flunixin — fever, pain, inflammation', { meat: 4, milk: 2 }),
    M('Meloxicam', 'Generic', 'NSAID — pain and inflammation (off-label, ask your vet)', { unit: 'dose', meat: 21, notFdaApproved: true, sourceNote: '21-day meat per FARAD, not the label.' }),
  ] },
];

/** All sections, in the order the catalog screen shows them. */
export const CATALOG_SECTIONS = [
  { title: 'Vaccines', note: '', catalog: VACCINE_CATALOG },
  { title: 'Dewormers & parasite control', note: '', catalog: DEWORMER_CATALOG },
  { title: 'Antibiotics & medicines', note: 'Most antibiotics now need a veterinarian’s prescription.', catalog: MEDICINE_CATALOG },
];

/** A flat list of every catalog item (with its group), across all sections. */
export const catalogItems = () => CATALOG_SECTIONS.flatMap(s => s.catalog.flatMap(g => g.items.map(it => ({ ...it, group: g.group }))));

const norm = s => String(s || '').trim().toLowerCase();

/** The operation's supply (product) with this name, if any (case-insensitive). */
export async function findSupply(ops, name) {
  const want = norm(name);
  return (await ops.list(PRODUCT)).find(p => norm(p.data.name) === want) || null;
}

/** Which product names are already in Supplies — a Set of lower-cased names, for the screen. */
export async function addedNames(ops) {
  return new Set((await ops.list(PRODUCT)).map(p => norm(p.data.name)));
}

/**
 * Add one catalog item to Supplies. If a product with that name already exists, returns it untouched.
 * Returns { added, product }. The item's kind (vaccine / dewormer / medicine) is carried through.
 */
export async function addSupplyFromCatalog(ops, item) {
  const existing = await findSupply(ops, item.name);
  if (existing) return { added: false, product: existing };
  const product = await saveShared(ops, PRODUCT, {
    name: item.name,
    kind: item.kind || 'vaccine',
    unit: item.unit || 'dose',
    meatWithdrawalDays: item.meat ?? '',
    milkWithdrawalDays: item.milk ?? '',
    notes: [item.maker, item.about && `For: ${item.about}`, 'Confirm dose and withdrawal on the label.'].filter(Boolean).join(' · '),
  });
  return { added: true, product };
}

/** Restricted-drug flags for a Supply by its name (matches a catalog item case-insensitively). */
export const flagsForName = name => {
  const it = catalogItems().find(i => i.name.toLowerCase() === String(name || '').toLowerCase());
  return it ? flagsFor(it) : [];
};
