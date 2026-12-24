// Guided setup: the pure step-order / position / summary helpers. The screens are covered by e2e.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  wizardSteps, stepPosition, nextStep, prevStep, isWizardStep, firstIncompleteStep, wizardSummary,
} from '../src/core/wizard.js';

const both = { crops: true, livestock: true };
const cropsOnly = { crops: true, livestock: false };
const stockOnly = { crops: false, livestock: true };

test('steps adapt to what the farm runs', () => {
  assert.deepEqual(wizardSteps(both), ['farm', 'land', 'crops', 'herd', 'supplies', 'finish']);
  assert.deepEqual(wizardSteps(cropsOnly), ['farm', 'land', 'crops', 'supplies', 'finish']);
  assert.deepEqual(wizardSteps(stockOnly), ['farm', 'land', 'herd', 'supplies', 'finish']);
  // a crops-only farm never shows a herd step; a livestock-only farm never shows a crops step
  assert.ok(!wizardSteps(cropsOnly).includes('herd'));
  assert.ok(!wizardSteps(stockOnly).includes('crops'));
});

test('position gives a "Step N of total" the farmer can read', () => {
  assert.deepEqual(stepPosition(cropsOnly, 'land'), { index: 1, number: 2, total: 5 });
  assert.deepEqual(stepPosition(both, 'finish'), { index: 5, number: 6, total: 6 });
});

test('next and previous walk the steps and stop at the ends', () => {
  assert.equal(nextStep(cropsOnly, 'farm'), 'land');
  assert.equal(nextStep(cropsOnly, 'land'), 'crops');
  assert.equal(nextStep(cropsOnly, 'crops'), 'supplies'); // herd skipped for crops-only
  assert.equal(nextStep(cropsOnly, 'finish'), null);
  assert.equal(prevStep(stockOnly, 'herd'), 'land'); // crops skipped for livestock-only
  assert.equal(prevStep(cropsOnly, 'farm'), null);
});

test('isWizardStep rejects a step the farm does not have', () => {
  assert.ok(isWizardStep(cropsOnly, 'crops'));
  assert.ok(!isWizardStep(cropsOnly, 'herd'));
});

test('firstIncompleteStep resumes at the earliest empty step', () => {
  assert.equal(firstIncompleteStep(both, { land: 0, plantings: 0, animals: 0, products: 0 }), 'land');
  assert.equal(firstIncompleteStep(both, { land: 2, plantings: 0, animals: 0, products: 0 }), 'crops');
  assert.equal(firstIncompleteStep(stockOnly, { land: 2, plantings: 0, animals: 0, products: 0 }), 'herd');
  assert.equal(firstIncompleteStep(cropsOnly, { land: 2, plantings: 1, animals: 0, products: 0 }), 'supplies');
  assert.equal(firstIncompleteStep(both, { land: 2, plantings: 1, animals: 3, products: 1 }), 'finish');
});

test('summary reads in plain language and pluralizes', () => {
  assert.equal(wizardSummary({ acres: 320, fields: 2, head: 45 }), '320 acres, 2 fields, 45 head — you\'re ready.');
  assert.equal(wizardSummary({ acres: 1, fields: 1, plantings: 1, supplies: 1 }), '1 acre, 1 field, 1 crop, 1 supply — you\'re ready.');
  assert.equal(wizardSummary({}), "You're set up — add your records any time.");
});
