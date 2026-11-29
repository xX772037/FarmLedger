// Herd health / symptom checker (Ranch-working): ranked differential (never one diagnosis), condition
// detail with sources, and logging a treatment that sets the "do not ship" withdrawal reminder.
import { test, expect } from '@playwright/test';

const errorsOf = page => {
  const e = [];
  page.on('pageerror', x => e.push(x.message));
  page.on('console', m => { if (m.type() === 'error') e.push(m.text()); });
  return e;
};
async function setUp(page) {
  await page.goto('/');
  await page.getByLabel('Farm or ranch name').fill('Lazy K Ranch');
  await page.getByLabel('Your name').fill('Kim Keller');
  await page.getByLabel('Livestock').check();
  await page.getByRole('button', { name: 'Save and start' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lazy K Ranch');
}
const openHerd = page => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Herd' }).click();
const h1 = page => page.getByRole('heading', { level: 1 });

test('symptom checker shows a ranked differential, not a single diagnosis, with a vet warning', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  await openHerd(page);
  await page.getByRole('link', { name: 'Herd health' }).click();
  await expect(h1(page)).toHaveText('Herd health');
  await expect(page.getByText('Consult a veterinarian', { exact: false }).first()).toBeVisible();

  await page.getByRole('checkbox', { name: /Fever/ }).check();
  await page.getByRole('checkbox', { name: /Coughing/ }).check();
  await expect(page.getByRole('heading', { name: 'Possible conditions — guidance only, not a diagnosis' })).toBeVisible();

  const items = page.locator('#result .rows li');
  await expect(items.first()).toContainText('Bovine Respiratory Disease');
  await expect(items.first()).toContainText('matches 2');
  expect(await items.count()).toBeGreaterThan(1); // a list, never one answer
});

test('a condition detail shows signs, look-alikes, treatment, care, prevention, withdrawal and sources', async ({ page }) => {
  await setUp(page);
  await openHerd(page);
  await page.getByRole('link', { name: 'Herd health' }).click();
  await page.getByRole('checkbox', { name: /Eye discharge/ }).check();
  await page.getByRole('link', { name: /Pinkeye/ }).click();
  await expect(h1(page)).toContainText('Pinkeye');
  for (const heading of ['Presenting signs', 'Looks like / tell apart from', 'Causes & risk factors', 'First-line treatment', 'Supportive care', 'Prevention', 'Withdrawal', 'Evidence', 'Sources']) {
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
  }
  await expect(page.locator('.card', { hasText: 'Sources' }).getByRole('link').first()).toHaveAttribute('href', /^https?:/);
  await expect(page.getByText('Consult a veterinarian', { exact: false }).first()).toBeVisible();
});

test('a no-dose condition shows the exact "per veterinarian" text, not an invented dose', async ({ page }) => {
  await setUp(page);
  await page.goto('/#/herd/health/c/calf_scours');
  await expect(h1(page)).toContainText('Calf Scours');
  await expect(page.getByText('Per veterinarian / label — no dose published in sources consulted')).toBeVisible();
});

test('log a treatment from a condition: it sets the do-not-ship withdrawal reminder', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  // a medicine with a withdrawal, from the catalog
  await openHerd(page);
  await page.getByRole('link', { name: 'Supply catalog' }).click();
  const draxxin = page.locator('.rows.plain li', { hasText: 'Draxxin' }).first();
  await draxxin.getByRole('button', { name: 'Add' }).click();
  await expect(draxxin.getByText('In your supplies ✓')).toBeVisible();
  // an animal
  await openHerd(page);
  await page.getByRole('link', { name: 'Add an animal' }).click();
  await page.getByLabel('Tag or ID').fill('601');
  await page.getByLabel('Sex').selectOption('cow');
  await page.getByRole('button', { name: 'Add animal' }).click();

  // symptom checker → condition → log treatment
  await openHerd(page);
  await page.getByRole('link', { name: 'Herd health' }).click();
  await page.getByRole('checkbox', { name: /Fever/ }).check();
  await page.getByRole('link', { name: /Bovine Respiratory Disease/ }).click();
  await page.getByRole('link', { name: 'Log a treatment' }).click();
  await expect(h1(page)).toHaveText('Log a treatment');
  await expect(page.getByText('Signs observed')).toBeVisible();
  await page.getByLabel('Animal', { exact: true }).selectOption({ label: '601' });
  await page.getByLabel('Drug given (from Supplies)').selectOption({ label: 'Draxxin' });
  await page.getByLabel('Amount given (optional)').fill('15');
  await page.getByRole('button', { name: 'Save treatment' }).click();

  // lands on the animal, now in withdrawal
  await expect(h1(page)).toHaveText('601');
  await expect(page.getByText('In withdrawal.', { exact: false })).toBeVisible();
  // and Home shows the do-not-ship line
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' }).click();
  await expect(page.getByText(/head still in withdrawal — do not ship/)).toBeVisible();
  expect(errors).toEqual([]);
});
