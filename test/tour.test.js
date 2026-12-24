// "Show me around": the step list adapts to what the farm runs (the overlay itself is covered by e2e).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOUR_STEPS, tourFor } from '../src/core/tour.js';

test('every tip has a title and body text', () => {
  for (const s of TOUR_STEPS) assert.ok(s.key && s.title && s.text, `well-formed tip: ${s.key}`);
});

test('tips adapt: spray only for crops, treatment only for livestock', () => {
  const both = tourFor({ crops: true, livestock: true }).map(s => s.key);
  assert.deepEqual(both, ['home', 'spray', 'treatment', 'money', 'backup']);

  const crops = tourFor({ crops: true, livestock: false }).map(s => s.key);
  assert.deepEqual(crops, ['home', 'spray', 'money', 'backup']);
  assert.ok(!crops.includes('treatment'));

  const stock = tourFor({ crops: false, livestock: true }).map(s => s.key);
  assert.deepEqual(stock, ['home', 'treatment', 'money', 'backup']);
  assert.ok(!stock.includes('spray'));
});
