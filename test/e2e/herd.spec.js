// The herd module (Ranch-working): add cattle, weigh them, treat from Supplies (which sets a withdrawal
// reminder shown on Today), and sell one into the shared money ledger.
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
  await page.getByLabel('Livestock').check(); // livestock only → Herd shows, Crops doesn't
  await page.getByRole('button', { name: 'Save and start' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lazy K Ranch');
}
const openMore = async (page, name) => {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'More' }).click();
  await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: new RegExp(`^${name}`) }).click();
};
const h1 = page => page.getByRole('heading', { level: 1 });

test('herd shows on the nav for a livestock operation, with a head-count home', async ({ page }) => {
  await setUp(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link')).toHaveText(['Home', 'Herd', 'More']);
  await nav.getByRole('link', { name: 'Herd' }).click();
  await expect(h1(page)).toHaveText('Herd');
  await expect(page.getByText('No cattle on the ranch yet. Add your first head.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Head count' })).toBeVisible();
});

test('add an animal, weigh it, and see it in the head count', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Herd' }).click();
  await page.getByRole('link', { name: 'Add an animal' }).click();
  await page.getByRole('button', { name: 'Add animal' }).click();
  await expect(page.getByText('Tag or ID is needed.')).toBeVisible();
  await page.getByLabel('Tag or ID').fill('101');
  await page.getByLabel('Sex').selectOption('cow');
  await page.getByLabel('Breed (optional)').fill('Angus');
  await page.getByRole('button', { name: 'Add animal' }).click();
  await expect(h1(page)).toHaveText('101');
  await expect(page.getByText('Cow · Angus')).toBeVisible();

  await page.getByLabel('Weight (lb)').fill('625');
  await page.getByRole('button', { name: 'Save weight' }).click();
  await expect(page.getByText('Latest: 625 lb on', { exact: false })).toBeVisible();

  await page.getByRole('link', { name: '← Herd' }).click();
  await expect(page.locator('.totals')).toContainText('On the ranch');
  await expect(page.locator('.totals .net, .totals div').first()).toContainText('1');
  await expect(page.getByRole('link', { name: /101 · nothing|101/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the treatment medicine list shows only animal-health supplies, not crop inputs', async ({ page }) => {
  await setUp(page);
  await openMore(page, 'Supplies');
  await page.getByRole('link', { name: 'Add a supply' }).click();
  await page.getByLabel('Name').fill('Vision 7');
  await page.getByLabel('Kind').selectOption('vaccine');
  await page.getByLabel('Counted in').selectOption('dose');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('link', { name: 'Add a supply' }).click();
  await page.getByLabel('Name').fill('Roundup');
  await page.getByLabel('Kind').selectOption('chemical'); // a crop input
  await page.getByLabel('Counted in').selectOption('gal');
  await page.getByRole('button', { name: 'Save' }).click();

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Herd' }).click();
  await page.getByRole('link', { name: 'Add an animal' }).click();
  await page.getByLabel('Tag or ID').fill('606');
  await page.getByLabel('Sex').selectOption('cow');
  await page.getByRole('button', { name: 'Add animal' }).click();

  const sel = page.locator('#treatForm').getByLabel('Medicine from Supplies');
  await expect(sel.locator('option', { hasText: 'Vision 7' })).toHaveCount(1);
  await expect(sel.locator('option', { hasText: 'Roundup' })).toHaveCount(0);
});

test('a treatment records how it was given, and shows it in the history', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  await openMore(page, 'Supplies');
  await page.getByRole('link', { name: 'Add a supply' }).click();
  await page.getByLabel('Name').fill('Draxxin');
  await page.getByLabel('Kind').selectOption('medicine');
  await page.getByLabel('Counted in').selectOption('ml');
  await page.getByRole('button', { name: 'Save' }).click();

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Herd' }).click();
  await page.getByRole('link', { name: 'Add an animal' }).click();
  await page.getByLabel('Tag or ID').fill('505');
  await page.getByLabel('Sex').selectOption('steer');
  await page.getByRole('button', { name: 'Add animal' }).click();

  const tf = page.locator('#treatForm');
  await tf.getByLabel('Medicine from Supplies').selectOption({ label: 'Draxxin' });
  await tf.getByLabel('How given').selectOption('IM');
  await tf.getByRole('button', { name: 'Save treatment' }).click();

  await expect(page.locator('.card', { hasText: 'Treatments' })).toContainText('In the muscle (IM)');
  expect(errors).toEqual([]);
});

test('the latest weight is the one entered last when two are on the same day', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Herd' }).click();
  await page.getByRole('link', { name: 'Add an animal' }).click();
  await page.getByLabel('Tag or ID').fill('404');
  await page.getByLabel('Sex').selectOption('cow');
  await page.getByRole('button', { name: 'Add animal' }).click();

  const wf = page.locator('#weightForm');
  await wf.getByLabel('Date').fill('2026-06-01');
  await wf.getByLabel('Weight (lb)').fill('600');
  await wf.getByRole('button', { name: 'Save weight' }).click();
  await expect(page.locator('.rows.plain')).toContainText('600 lb'); // first one recorded before the second
  await wf.getByLabel('Date').fill('2026-06-01');
  await wf.getByLabel('Weight (lb)').fill('650');
  await wf.getByRole('button', { name: 'Save weight' }).click();

  // the heavier weight, entered second, is the latest — on the animal page and in the roster
  await expect(page.getByText('Latest: 650 lb on', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: '← Herd' }).click();
  await expect(page.getByRole('link', { name: /404 .*650 lb/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('treating from Supplies sets a withdrawal reminder that shows on Today', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  // a vaccine with a 21-day meat withdrawal
  await openMore(page, 'Supplies');
  await page.getByRole('link', { name: 'Add a supply' }).click();
  await page.getByLabel('Name').fill('Vision 7');
  await page.getByLabel('Kind').selectOption('vaccine');
  await page.getByLabel('Counted in').selectOption('dose');
  await page.getByLabel('Meat withdrawal, days (optional)').fill('21');
  await page.getByRole('button', { name: 'Save' }).click();

  // an animal
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Herd' }).click();
  await page.getByRole('link', { name: 'Add an animal' }).click();
  await page.getByLabel('Tag or ID').fill('202');
  await page.getByLabel('Sex').selectOption('heifer');
  await page.getByRole('button', { name: 'Add animal' }).click();
  await expect(h1(page)).toHaveText('202');

  // treat it
  await page.getByLabel('Medicine from Supplies').selectOption({ label: 'Vision 7' });
  await page.getByLabel('For (optional)').fill('blackleg');
  await page.getByRole('button', { name: 'Save treatment' }).click();
  await expect(page.getByText('In withdrawal.', { exact: false })).toBeVisible();
  await expect(page.locator('.card', { hasText: 'Treatments' })).toContainText('clears');

  // the home dashboard surfaces it under "Needs attention"
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' }).click();
  await expect(page.getByText(/in withdrawal.*do not ship/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('record a sale: the animal is marked sold and the money lands in the shared ledger', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Herd' }).click();
  await page.getByRole('link', { name: 'Add an animal' }).click();
  await page.getByLabel('Tag or ID').fill('303');
  await page.getByLabel('Sex').selectOption('steer');
  await page.getByRole('button', { name: 'Add animal' }).click();
  await expect(h1(page)).toHaveText('303');

  await page.getByRole('button', { name: 'Record a sale' }).click();
  await page.getByLabel('Price received').fill('1,450.00');
  await page.getByLabel('Sale weight (lb) (optional)').fill('1320');
  await page.getByRole('button', { name: 'Save sale' }).click();
  await expect(h1(page)).toHaveText('Herd');
  await expect(page.locator('.totals')).toContainText('Sold');
  await expect(page.getByRole('link', { name: /See sold and died/ })).toBeVisible();

  await openMore(page, 'Money');
  await expect(page.locator('.totals')).toContainText('$1,450.00');
  await expect(page.locator('.rows')).toContainText('Cattle sales');
  await expect(page.locator('.rows')).toContainText('Sold 303');
  expect(errors).toEqual([]);
});

test('vaccine catalog: add a shot and it lands in Supplies, ready for treatments', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Herd' }).click();
  await page.getByRole('link', { name: 'Supply catalog' }).click();
  await expect(h1(page)).toHaveText('Supply catalog');
  await expect(page.getByText(/not a replacement for the label/)).toBeVisible();
  // the three sections are present
  await expect(page.getByRole('heading', { name: 'Vaccines', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Dewormers & parasite control' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Antibiotics & medicines' })).toBeVisible();

  // add one vaccine from a group
  const row = page.locator('.rows.plain li', { hasText: 'Bovi-Shield Gold 5' }).first();
  await row.getByRole('button', { name: 'Add' }).click();
  await expect(row.getByText('In your supplies ✓')).toBeVisible();

  // add a dewormer (0-day withdrawal), saved as a dewormer
  const dw = page.locator('.rows.plain li', { hasText: 'Cydectin Pour-On' }).first();
  await dw.getByRole('button', { name: 'Add' }).click();
  await expect(dw.getByText('In your supplies ✓')).toBeVisible();

  // it shows up in the shared Supplies with its withdrawal filled in
  await openMore(page, 'Supplies');
  await expect(page.locator('.rows li')).toContainText(['Bovi-Shield Gold 5']);
  await page.getByRole('link', { name: /Bovi-Shield Gold 5/ }).click();
  await expect(page.getByLabel('Meat withdrawal, days (optional)')).toHaveValue('21');

  // and a treatment can now pick it
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Herd' }).click();
  await page.getByRole('link', { name: 'Add an animal' }).click();
  await page.getByLabel('Tag or ID').fill('808');
  await page.getByLabel('Sex').selectOption('cow');
  await page.getByRole('button', { name: 'Add animal' }).click();
  await expect(page.getByLabel('Medicine from Supplies').locator('option')).toContainText(['Bovi-Shield Gold 5']);

  // re-opening the catalog shows it already added
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Herd' }).click();
  await page.getByRole('link', { name: 'Supply catalog' }).click();
  const row2 = page.locator('.rows.plain li', { hasText: 'Bovi-Shield Gold 5' }).first();
  await expect(row2.getByText('In your supplies ✓')).toBeVisible();
  await expect(row2.getByRole('button', { name: 'Add' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
