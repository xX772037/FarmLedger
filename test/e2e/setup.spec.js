// Guided first-time setup wizard and the demo operation (Home-dashboard branch).
import { test, expect } from '@playwright/test';

const errorsOf = page => {
  const e = [];
  page.on('pageerror', x => e.push(x.message));
  page.on('console', m => { if (m.type() === 'error') e.push(m.text()); });
  return e;
};
const h1 = page => page.getByRole('heading', { level: 1 });

async function startWizard(page, { name, owner, crops, livestock }) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Walk me through it' }).click();
  await expect(h1(page)).toHaveText('Your farm');
  await page.getByLabel('Farm or ranch name').fill(name);
  await page.getByLabel('Your name').fill(owner);
  if (crops) await page.getByLabel('Crops').check();
  if (livestock) await page.getByLabel('Livestock').check();
  await page.getByRole('button', { name: 'Continue' }).click();
}

async function addField(page, name = 'North 80', acres = '80') {
  await expect(h1(page)).toHaveText('Your land');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Used as').selectOption('field');
  await page.getByLabel('Acres', { exact: false }).first().fill(acres);
  await page.getByRole('button', { name: 'Add this field' }).click();
  await expect(page.locator('.wiz-added li', { hasText: name })).toBeVisible();
}

test('guided setup for a crops-only farm skips the herd step and finishes on a populated dashboard', async ({ page }) => {
  const errors = errorsOf(page);
  await startWizard(page, { name: 'Halvorsen Farms', owner: 'Lee', crops: true, livestock: false });

  // Step 2 of 5: land
  await expect(page.getByText('Step 2 of 5')).toBeVisible();
  await addField(page, 'North 80', '80');
  await page.getByRole('button', { name: 'Continue' }).click();

  // Step 3 of 5: crops (no herd step for a crops-only farm)
  await expect(h1(page)).toHaveText('Your crops');
  await expect(page.getByText('Step 3 of 5')).toBeVisible();
  await page.getByLabel('Field').selectOption({ label: 'North 80' });
  await page.getByLabel('Crop', { exact: true }).fill('Corn');
  await page.getByRole('button', { name: 'Add this crop' }).click();
  await expect(page.locator('.wiz-added li', { hasText: 'Corn' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();

  // Step 4 of 5: supplies — never a herd step
  await expect(h1(page)).toHaveText('Supplies');
  await expect(page.getByText('Step 4 of 5')).toBeVisible();
  await page.getByRole('button', { name: 'Skip for now' }).click();

  // Step 5 of 5: finish with a plain-language summary
  await expect(h1(page)).toHaveText('All set');
  await expect(page.locator('.wiz-summary')).toContainText('80 acres');
  await expect(page.locator('.wiz-summary')).toContainText('1 field');
  await expect(page.locator('.wiz-summary')).toContainText('1 crop');
  await page.getByRole('button', { name: 'Go to my dashboard' }).click();

  // Populated dashboard, no herd anywhere in the flow
  await expect(h1(page)).toHaveText('Halvorsen Farms');
  await expect(page.locator('.stats')).toContainText('Land');
  await expect(page.getByRole('navigation', { name: 'Main' })).not.toContainText('Herd');
  expect(errors).toEqual([]);
});

test('guided setup for a livestock-only farm skips the crops step', async ({ page }) => {
  const errors = errorsOf(page);
  await startWizard(page, { name: 'Bar X Ranch', owner: 'Sam', crops: false, livestock: true });

  await expect(page.getByText('Step 2 of 5')).toBeVisible();
  await addField(page, 'Home pasture', '240');
  await page.getByRole('button', { name: 'Continue' }).click();

  // Step 3 of 5: herd (no crops step for a livestock-only farm)
  await expect(h1(page)).toHaveText('Your herd');
  await expect(page.getByText('Step 3 of 5')).toBeVisible();
  await page.getByLabel('Tag or ID').fill('202');
  await page.getByLabel('Sex').selectOption('cow');
  await page.getByRole('button', { name: 'Add this animal' }).click();
  await expect(page.locator('.wiz-added li', { hasText: '202' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(h1(page)).toHaveText('Supplies');
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await expect(h1(page)).toHaveText('All set');
  await expect(page.locator('.wiz-summary')).toContainText('1 head');
  await page.getByRole('button', { name: 'Go to my dashboard' }).click();
  await expect(h1(page)).toHaveText('Bar X Ranch');
  expect(errors).toEqual([]);
});

test('skipping mid-wizard lands on the dashboard checklist, and the entries and step are kept on reopen', async ({ page }) => {
  const errors = errorsOf(page);
  await startWizard(page, { name: 'Prairie View', owner: 'Pat', crops: true, livestock: true });
  await addField(page, 'North 80', '120');

  // leave from the land step straight to the dashboard (never hard-blocked)
  await page.getByRole('link', { name: /Finish setting up later/ }).click();
  await expect(h1(page)).toHaveText('Prairie View');
  await expect(page.locator('.demo-banner')).toContainText('paused the setup');

  // the field entered during the wizard is really saved
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'More' }).click();
  await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: /^Land/ }).click();
  await expect(page.getByText('North 80')).toBeVisible();

  // resume from the dashboard banner: we come back to the step we left on (land)
  await page.goto('/');
  await page.getByRole('link', { name: 'Finish setting up' }).click();
  await expect(h1(page)).toHaveText('Your land');
  await expect(page.locator('.wiz-added li', { hasText: 'North 80' })).toBeVisible(); // entry still there

  // move on a step, then close/reopen (reload) comes back to that same step
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(h1(page)).toHaveText('Your crops');
  await page.reload();
  await expect(h1(page)).toHaveText('Your crops');
  expect(errors).toEqual([]);
});

test('the demo operation is clearly labeled, populated, and separate from a real farm', async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Explore the demo first' }).click();

  await expect(h1(page)).toHaveText('Sunny Acres (Demo)');
  await expect(page.locator('.demo-banner')).toContainText("exploring the demo");
  // real-looking records drive the dashboard
  await expect(page.getByRole('heading', { name: 'Needs attention' })).toBeVisible();
  await expect(page.locator('.stats')).toContainText('Head count');
  await expect(page.getByRole('heading', { name: 'Recent activity' })).toBeVisible();

  // leaving the demo to set up a real farm keeps the demo as its own separate operation
  await page.getByRole('link', { name: 'Set up my own farm' }).click();
  await expect(h1(page)).toHaveText('Add another operation');
  expect(errors).toEqual([]);
});
