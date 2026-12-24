// Guided first-time setup. Pure helpers only — the step order, where you are in it, and the finish
// summary. The screens themselves live in app.js and reuse the same entity forms and validation as the
// normal add screens, so there is no parallel set of forms to drift. Progress is saved as real records
// as you go (nothing is held back), and the current step is kept in `meta.wizard` so closing the app
// mid-setup and coming back lands you on the step you left.

export const WIZARD_META = 'wizard';

export const STEP_TITLES = {
  farm: 'Your farm',
  land: 'Your land',
  crops: 'Your crops',
  herd: 'Your herd',
  supplies: 'Supplies',
  finish: 'All set',
};

/**
 * The ordered steps for this farm. Crops and herd steps appear only for what the farm runs, so a
 * crops-only farm never sees a herd step and a livestock-only farm never sees a crops step.
 */
export function wizardSteps(farm) {
  return [
    'farm',
    'land',
    ...(farm && farm.crops ? ['crops'] : []),
    ...(farm && farm.livestock ? ['herd'] : []),
    'supplies',
    'finish',
  ];
}

/** Where `step` sits: its 1-based number and the total, for a "Step 2 of 5" indicator. */
export function stepPosition(farm, step) {
  const steps = wizardSteps(farm);
  const index = steps.indexOf(step);
  return { index, number: index + 1, total: steps.length };
}

/** The step after `step` (null at the end). */
export function nextStep(farm, step) {
  const steps = wizardSteps(farm);
  const i = steps.indexOf(step);
  return i >= 0 && i < steps.length - 1 ? steps[i + 1] : null;
}

/** The step before `step` (null at the start). */
export function prevStep(farm, step) {
  const steps = wizardSteps(farm);
  const i = steps.indexOf(step);
  return i > 0 ? steps[i - 1] : null;
}

/** True when `step` is a valid step for this farm. */
export const isWizardStep = (farm, step) => wizardSteps(farm).includes(step);

/**
 * The first step with nothing recorded yet, used to resume an operation that was left part-set-up when
 * there is no saved position. Counts are simple truthy "has any" flags.
 */
export function firstIncompleteStep(farm, { land, plantings, animals, products }) {
  if (!land) return 'land';
  if (farm && farm.crops && !plantings) return 'crops';
  if (farm && farm.livestock && !animals) return 'herd';
  if (!products) return 'supplies';
  return 'finish';
}

/** A plain-language "you're ready" line from what was entered, e.g. "320 acres, 2 fields, 45 head — you're ready." */
export function wizardSummary({ acres = 0, fields = 0, plantings = 0, head = 0, supplies = 0 } = {}) {
  const n = (count, one, many) => `${count} ${count === 1 ? one : many}`;
  const parts = [];
  if (acres) parts.push(n(acres, 'acre', 'acres'));
  if (fields) parts.push(n(fields, 'field', 'fields'));
  if (plantings) parts.push(n(plantings, 'crop', 'crops'));
  if (head) parts.push(`${head} head`);
  if (supplies) parts.push(n(supplies, 'supply', 'supplies'));
  return parts.length ? `${parts.join(', ')} — you're ready.` : "You're set up — add your records any time.";
}
