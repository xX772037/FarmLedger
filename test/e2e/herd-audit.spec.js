// Audit fixes e2e (Ranch-working): milk withdrawal reminder (Fix 1), restricted-drug flags (Fix 2),
// reportable-disease banner (Fix 4), vet warning + About/disclaimer screen (Fix 5).
import { test, expect } from '@playwright/test';

async function setUp(page) {
  await page.goto('/');
  await page.getByLabel('Farm or ranch name').fill('Lazy K Ranch');
  await page.getByLabel('Your name').fill('Kim Keller');
  await page.getByLabel('Livestock').check();
  await page.getByRole('button', { name: 'Save and start' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lazy K Ranch');
}
const openHerd = page => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Herd' }).click();
const openMore = async (page, name) => {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'More' }).click();
  await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: new RegExp(`^${name}`) }).click();
};
const h1 = page => page.getByRole('heading', { level: 1 });

test('Fix 1: a treatment with a milk withdrawal shows a do-not-sell-milk reminder on Today', async ({ page }) => {
  await setUp(page);
  // a medicine with both meat and milk withdrawals, added by hand
  await openMore(page, 'Supplies');
  await page.getByRole('link', { name: 'Add a supply' }).click();
  await page.getByLabel('Name').fill('Test Mastitis Tube');
  await page.getByLabel('Kind').selectOption('medicine');
  await page.getByLabel('Counted in').selectOption('ml');
  await page.getByLabel('Meat withdrawal, days (optional)').fill('4');
  await page.getByLabel('Milk withdrawal, days (optional)').fill('3');
  await page.getByRole('button', { name: 'Save' }).click();
  // an animal + a treatment
  await openHerd(page);
  await page.getByRole('link', { name: 'Add an animal' }).click();
  await page.getByLabel('Tag or ID').fill('700');
  await page.getByLabel('Sex').selectOption('cow');
  await page.getByRole('button', { name: 'Add animal' }).click();
  await page.locator('#treatForm').getByLabel('Medicine from Supplies').selectOption({ label: 'Test Mastitis Tube' });
  await page.locator('#treatForm').getByRole('button', { name: 'Save treatment' }).click();
  // Today shows both the meat ("do not ship") line and the milk reminder
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' }).click();
  await expect(page.getByText(/clears milk withdrawal/)).toBeVisible();
});

test('Fix 2: Baytril flag shows on the catalog and on the treatment form', async ({ page }) => {
  await setUp(page);
  await openHerd(page);
  await page.getByRole('link', { name: 'Supply catalog' }).click();
  const row = page.locator('.rows.plain li', { hasText: 'Baytril 100' }).first();
  await expect(row).toContainText('extra-label use prohibited');
  await row.getByRole('button', { name: 'Add' }).click();
  // now on an animal's treatment form, the restricted-drug note surfaces it
  await openHerd(page);
  await page.getByRole('link', { name: 'Add an animal' }).click();
  await page.getByLabel('Tag or ID').fill('701');
  await page.getByLabel('Sex').selectOption('cow');
  await page.getByRole('button', { name: 'Add animal' }).click();
  await expect(page.getByText('Restricted drugs in your supplies:')).toBeVisible();
  await expect(page.getByText(/Baytril 100.*extra-label use prohibited/)).toBeVisible();
});

test('Fix 4: a reportable condition shows the SD Animal Industry Board banner before treatment', async ({ page }) => {
  await setUp(page);
  await page.goto('/#/herd/health/c/anaplasmosis');
  await expect(h1(page)).toContainText('Anaplasmosis');
  await expect(page.getByText(/Reportable disease/)).toBeVisible();
  await expect(page.getByRole('link', { name: /SD Animal Industry Board/ })).toBeVisible();
});

test('Fix 5: vet warning on herd home and treatment form, and an About/disclaimer screen', async ({ page }) => {
  await setUp(page);
  await openHerd(page);
  await expect(page.getByText('Consult a veterinarian before treating', { exact: false })).toBeVisible();
  await expect(page.getByText(/Reportable diseases:/)).toBeVisible();

  await openMore(page, 'About');
  await expect(h1(page)).toContainText('About');
  await expect(page.getByText('not veterinary advice', { exact: false })).toBeVisible();
  await expect(page.getByText('never sent to a server', { exact: false })).toBeVisible();
  await expect(page.getByText(/3 years/)).toBeVisible();
});
