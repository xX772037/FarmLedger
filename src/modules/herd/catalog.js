// A starter catalog of common cattle vaccines (Ranch-working), so a rancher can build their Supplies
// inventory with a tap instead of typing each product. Picking one creates a shared Supply (a 'product'
// of kind 'vaccine'), which treatments then draw from and set withdrawal reminders against.
//
// IMPORTANT: the withdrawal days here are a typical starting value, not a substitute for the label.
// Products and labels change. The catalog screen says this plainly, and every value stays editable
// under More ▸ Supplies. A longer-than-real withdrawal only errs toward holding an animal back; a
// shorter one is unsafe, so the rancher must confirm against the current product label.

import { save as saveShared, PRODUCT } from '../../core/entities.js';

const V = (name, maker, protects, { unit = 'dose', meat = 21 } = {}) => ({ name, maker, protects, unit, meat });

// Grouped by what the shot is for. Brand names are real products; this is a convenience list, not advice.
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

/** A flat list of every catalog item (with its group), e.g. for searching. */
export const catalogItems = () => VACCINE_CATALOG.flatMap(g => g.items.map(it => ({ ...it, group: g.group })));

const norm = s => String(s || '').trim().toLowerCase();

/** The operation's supply (product) with this name, if any (case-insensitive). */
export async function findSupply(ops, name) {
  const want = norm(name);
  return (await ops.list(PRODUCT)).find(p => norm(p.data.name) === want) || null;
}

/** Which catalog item names are already in Supplies — a Set of lower-cased names, for the screen. */
export async function addedNames(ops) {
  return new Set((await ops.list(PRODUCT)).map(p => norm(p.data.name)));
}

/**
 * Add one catalog item to Supplies. If a product with that name already exists, returns it untouched.
 * Returns { added, product }.
 */
export async function addSupplyFromCatalog(ops, item) {
  const existing = await findSupply(ops, item.name);
  if (existing) return { added: false, product: existing };
  const product = await saveShared(ops, PRODUCT, {
    name: item.name,
    kind: 'vaccine',
    unit: item.unit || 'dose',
    meatWithdrawalDays: item.meat ?? '',
    notes: [item.maker, item.protects && `Protects: ${item.protects}`, 'Confirm dose and withdrawal on the label.'].filter(Boolean).join(' · '),
  });
  return { added: true, product };
}
