// Herd-health symptom checker logic (Ranch-working), kept apart from the screens so it can be tested
// without a browser. It only ever reads the embedded data (health-data.js) and the data's OWN authored
// associations — it invents no medicine, no dose, and no symptom-to-condition link of its own.
//
// Safety rules baked in here:
//   - rankConditions returns a LIST, never a single answer.
//   - doseText returns exactly what the data says, including "Per veterinarian / label — no dose…".
//   - red flags for the matched conditions are collected so the screen can show them first.

import { HEALTH_DATA } from './health-data.js';

export const DATA = HEALTH_DATA;
export const DISCLAIMER = HEALTH_DATA.disclaimer;
export const conditions = HEALTH_DATA.conditions;
export const triage = HEALTH_DATA.symptom_cluster_triage;
export const normalVitals = HEALTH_DATA.normal_vitals;
export const dehydrationScale = HEALTH_DATA.calf_dehydration_scale;

const byId = Object.fromEntries(conditions.map(c => [c.id, c]));
export const conditionById = id => byId[id] || null;

// Animal age classes for the checker's context inputs (not a ranking factor — captured for the record).
export const AGE_CLASSES = [['calf', 'Calf'], ['young', 'Young stock'], ['cow', 'Adult cow'], ['bull', 'Bull']];

const slug = s => String(s).toLowerCase().split('(')[0].trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const idSet = new Set(conditions.map(c => c.id));

/**
 * The symptom picker, built straight from the data's symptom-cluster-triage table — the data's own
 * symptom vocabulary. Each symptom carries the FULL-condition ids that the data lists under it.
 */
export const SYMPTOMS = triage.map(row => {
  const ids = [];
  for (const diff of row.differentials) {
    for (const m of String(diff).matchAll(/\(([a-z_]+)\)/g)) if (idSet.has(m[1]) && !ids.includes(m[1])) ids.push(m[1]);
  }
  return { key: slug(row.presenting_symptom), label: row.presenting_symptom, ids, firstAction: row.first_action };
});
const symptomByKey = Object.fromEntries(SYMPTOMS.map(s => [s.key, s]));
export const symptomByKeyLookup = key => symptomByKey[key] || null;

/**
 * Rank conditions by how many of the selected symptoms list them in the data. Most matches first,
 * ties broken by name. Always a list ("possible conditions"), never a single diagnosis — an empty
 * selection, or symptoms that match nothing, give [].
 */
export function rankConditions(selectedKeys = []) {
  const counts = new Map();
  for (const key of selectedKeys) {
    const s = symptomByKey[key];
    if (!s) continue;
    for (const id of s.ids) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([id, matches]) => ({ id, matches, condition: byId[id] }))
    .filter(x => x.condition)
    .sort((a, b) => b.matches - a.matches || a.condition.name.localeCompare(b.condition.name));
}

/** Red flags for a ranked list, in rank order, only for conditions that have them. */
export function redFlagsFor(ranked = []) {
  return ranked
    .filter(r => r.condition && (r.condition.red_flags_call_vet || []).length)
    .map(r => ({ id: r.id, name: r.condition.name, flags: r.condition.red_flags_call_vet }));
}

// The exact text the data uses when no dose is published. Shown verbatim; never replaced with a number.
export const NO_DOSE = 'Per veterinarian / label — no dose published in sources consulted';
export const doseText = c => c?.first_line_treatment?.dose ?? '';
export const hasPublishedDose = c => doseText(c).trim() !== '' && doseText(c).trim() !== NO_DOSE;
