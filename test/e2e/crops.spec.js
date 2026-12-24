// The crops module (Farm-working): plantings on fields, applications from Supplies that set re-entry
// and pre-harvest reminders, harvest, and a crop sale into the shared money ledger.
import { test, expect } from '@playwright/test';

const errorsOf = page => {
  const e = [];
  page.on('pageerror', x => e.push(x.message));
  page.on('console', m => { if (m.type() === 'error') e.push(m.text()); });
  return e;
};

async function setUp(page) {
  await page.goto('/');
  await page.getByLabel('Farm or ranch name').fill('Halvorsen Farms');
  await page.getByLabel('Your name').fill('Lee Halvorsen');
  await page.getByLabel('Crops').check(); // crops only → Crops shows, Herd doesn't
  await page.getByRole('button', { name: 'Save and start' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Halvorsen Farms');
}
const openMore = async (page, name) => {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'More' }).click();
  await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: new RegExp(`^${name}`) }).click();
};
const h1 = page => page.getByRole('heading', { level: 1 });

// a field in Land, so plantings have something to point at
async function addField(page, name = 'North 80') {
  await openMore(page, 'Land');
  await page.getByRole('link', { name: 'Add land' }).click();
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Used as').selectOption('field');
  await page.getByLabel('Acres (optional)').fill('80');
  await page.getByRole('button', { name: 'Save' }).click();
}

test('crops shows on the nav for a crop operation, with an acres-by-crop home', async ({ page }) => {
  await setUp(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link')).toHaveText(['Home', 'Crops', 'More']);
  await nav.getByRole('link', { name: 'Crops' }).click();
  await expect(h1(page)).toHaveText('Crops');
  await expect(page.getByText('Nothing growing yet. Add your first planting.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'This season' })).toBeVisible();
});

test('add a planting on a field and see it in the acres summary', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  await addField(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Crops' }).click();
  await page.getByRole('link', { name: 'Add a planting' }).click();
  await page.getByRole('button', { name: 'Add planting' }).click();
  await expect(page.getByText('Crop is needed.')).toBeVisible();
  await page.getByLabel('Field').selectOption({ label: 'North 80' });
  await page.getByLabel('Crop', { exact: true }).fill('Corn');
  await page.getByLabel('Variety or hybrid (optional)').fill('DKC 52-08');
  await page.getByLabel('Acres planted (optional)').fill('80');
  await page.getByRole('button', { name: 'Add planting' }).click();
  await expect(h1(page)).toContainText('Corn');

  await page.getByRole('link', { name: '← Crops' }).click();
  await expect(page.locator('.totals')).toContainText('Acres planted');
  await expect(page.getByText('By crop: Corn 80 ac')).toBeVisible();
  expect(errors).toEqual([]);
});

test('an application from Supplies sets a re-entry reminder shown on Today', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  await addField(page);
  // a chemical with a 48-hour re-entry and 30-day pre-harvest
  await openMore(page, 'Supplies');
  await page.getByRole('link', { name: 'Add a supply' }).click();
  await page.getByLabel('Name').fill('Roundup PowerMAX');
  await page.getByLabel('Kind').selectOption('chemical');
  await page.getByLabel('Counted in').selectOption('gal');
  await page.getByLabel('Re-entry interval, hours (optional)').fill('48');
  await page.getByLabel('Pre-harvest interval, days (optional)').fill('30');
  await page.getByRole('button', { name: 'Save' }).click();

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Crops' }).click();
  await page.getByRole('link', { name: 'Add a planting' }).click();
  await page.getByLabel('Field').selectOption({ label: 'North 80' });
  await page.getByLabel('Crop', { exact: true }).fill('Soybeans');
  await page.getByRole('button', { name: 'Add planting' }).click();
  await expect(h1(page)).toContainText('Soybeans');

  await page.getByLabel('Product from Supplies').selectOption({ label: 'Roundup PowerMAX' });
  await page.getByLabel('Target pest').fill('waterhemp');
  await page.getByLabel('Note (optional)').fill('burndown');
  await page.getByRole('button', { name: 'Save application' }).click();
  await expect(page.getByText('In re-entry.', { exact: false })).toBeVisible();
  await expect(page.getByText(/harvest after/)).toBeVisible();

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' }).click();
  await expect(page.getByText(/in re-entry.*stay out/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('the input catalog searches by name and active ingredient, and filters by type', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Crops' }).click();
  await page.getByRole('link', { name: 'Input catalog' }).click();
  await expect(h1(page)).toHaveText('Input catalog');

  const li = name => page.locator('li', { hasText: name });
  const search = page.getByLabel('Search chemicals');

  // search by active ingredient: "glyph" finds the glyphosate products, not glufosinate
  await search.fill('glyph');
  await expect(li('Roundup PowerMAX 3')).toBeVisible();
  await expect(li('Buccaneer Plus')).toBeVisible();
  await expect(li('Liberty 280 SL')).toBeHidden();

  // search by active ingredient name that isn't in the product name
  await search.fill('bifenthrin');
  await expect(li('Brigade 2EC')).toBeVisible();
  await expect(li('Roundup PowerMAX 3')).toBeHidden();

  // type filter: Insecticides only
  await search.fill('');
  await page.getByRole('button', { name: 'Insecticides' }).click();
  await expect(li('Warrior II with Zeon')).toBeVisible();
  await expect(li('Roundup PowerMAX 3')).toBeHidden();

  // back to All, then add a product whose label values are blank — it still adds, with no invented REI
  await page.getByRole('button', { name: 'All' }).click();
  await li('Select Max').getByRole('button', { name: 'Add' }).click();
  await expect(li('Select Max').getByText('In your supplies ✓')).toBeVisible();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'More' }).click();
  await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: /^Supplies/ }).click();
  await page.getByRole('link', { name: /Select Max/ }).click();
  await expect(page.getByLabel('Re-entry interval, hours (optional)')).toHaveValue('');
  expect(errors).toEqual([]);
});

test('the application product list shows only crop inputs, not animal medicines', async ({ page }) => {
  await setUp(page);
  await addField(page);
  await openMore(page, 'Supplies');
  await page.getByRole('link', { name: 'Add a supply' }).click();
  await page.getByLabel('Name').fill('Roundup PowerMAX');
  await page.getByLabel('Kind').selectOption('chemical');
  await page.getByLabel('Counted in').selectOption('gal');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('link', { name: 'Add a supply' }).click();
  await page.getByLabel('Name').fill('Vision 7');
  await page.getByLabel('Kind').selectOption('vaccine'); // an animal medicine
  await page.getByLabel('Counted in').selectOption('dose');
  await page.getByRole('button', { name: 'Save' }).click();

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Crops' }).click();
  await page.getByRole('link', { name: 'Add a planting' }).click();
  await page.getByLabel('Field').selectOption({ label: 'North 80' });
  await page.getByLabel('Crop', { exact: true }).fill('Corn');
  await page.getByRole('button', { name: 'Add planting' }).click();

  const sel = page.locator('#appForm').getByLabel('Product from Supplies');
  await expect(sel.locator('option', { hasText: 'Roundup PowerMAX' })).toHaveCount(1);
  await expect(sel.locator('option', { hasText: 'Vision 7' })).toHaveCount(0);
});

test('harvest marks the planting done, and a sale lands in the shared ledger', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  await addField(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Crops' }).click();
  await page.getByRole('link', { name: 'Add a planting' }).click();
  await page.getByLabel('Field').selectOption({ label: 'North 80' });
  await page.getByLabel('Crop', { exact: true }).fill('Corn');
  await page.getByLabel('Acres planted (optional)').fill('80');
  await page.getByRole('button', { name: 'Add planting' }).click();

  // harvest
  await page.getByLabel('Total yield').fill('16000');
  await page.getByLabel('Measured in').selectOption('bu');
  await page.getByRole('button', { name: 'Save harvest' }).click();
  await expect(page.getByText('16000 bu')).toBeVisible();
  await expect(page.getByText('200/ac')).toBeVisible();

  // sale
  await page.getByRole('button', { name: 'Record a sale' }).click();
  await page.getByLabel('Kind').selectOption('Grain and crop sales');
  await page.getByLabel('Amount received').fill('64,000.00');
  await page.getByLabel('Quantity sold (optional)').fill('16000 bu');
  await page.getByRole('button', { name: 'Save sale' }).click();
  await expect(h1(page)).toHaveText('Crops');

  await openMore(page, 'Money');
  await expect(page.locator('.totals')).toContainText('$64,000.00');
  await expect(page.locator('.rows')).toContainText('Grain and crop sales');
  await expect(page.locator('.rows')).toContainText('Corn');
  expect(errors).toEqual([]);
});

test('input catalog: add a chemical and it lands in Supplies with its re-entry filled in', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Crops' }).click();
  await page.getByRole('link', { name: 'Input catalog' }).click();
  await expect(h1(page)).toHaveText('Input catalog');
  await expect(page.getByText(/not a replacement for the label/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Crop chemicals' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Seed', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Fertilizer', exact: true })).toBeVisible();

  // add a chemical
  const row = page.locator('.rows.plain li', { hasText: 'Roundup PowerMAX 3' }).first();
  await row.getByRole('button', { name: 'Add' }).click();
  await expect(row.getByText('In your supplies ✓')).toBeVisible();
  // add a fertilizer too
  const fert = page.locator('.rows.plain li', { hasText: 'Urea (46-0-0)' }).first();
  await fert.getByRole('button', { name: 'Add' }).click();
  await expect(fert.getByText('In your supplies ✓')).toBeVisible();

  // the chemical shows in Supplies with its re-entry hours
  await openMore(page, 'Supplies');
  await expect(page.locator('.rows li')).toContainText(['Roundup PowerMAX 3']);
  await page.getByRole('link', { name: /Roundup PowerMAX 3/ }).click();
  await expect(page.getByLabel('Re-entry interval, hours (optional)')).toHaveValue('4');
  await expect(page.getByLabel('Pre-harvest interval, days (optional)')).toHaveValue('7');

  // it's selectable in an application
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Crops' }).click();
  await page.getByRole('link', { name: 'Input catalog' }).click();
  const row2 = page.locator('.rows.plain li', { hasText: 'Roundup PowerMAX 3' }).first();
  await expect(row2.getByText('In your supplies ✓')).toBeVisible();
  await expect(row2.getByRole('button', { name: 'Add' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Fix 3: a pesticide application records pest, applicator, rate/acre, EPA and weather', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  await addField(page); // North 80, 80 ac
  // a chemical supply with an EPA number
  await openMore(page, 'Supplies');
  await page.getByRole('link', { name: 'Add a supply' }).click();
  await page.getByLabel('Name').fill('Dual II Magnum');
  await page.getByLabel('Kind').selectOption('chemical');
  await page.getByLabel('Counted in').selectOption('gal');
  await page.getByLabel('Re-entry interval, hours (optional)').fill('24');
  await page.getByLabel('EPA Reg. No. (optional)').fill('100-816');
  await page.getByRole('button', { name: 'Save' }).click();
  // stock it so the application (which deducts stock) isn't refused
  await page.getByRole('link', { name: /Dual II Magnum/ }).click();
  const stock = page.locator('#stockForm');
  await stock.getByLabel('In or out').selectOption('in');
  await stock.getByLabel('Amount').fill('500');
  await stock.getByRole('button', { name: 'Save' }).click();

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Crops' }).click();
  await page.getByRole('link', { name: 'Add a planting' }).click();
  await page.getByLabel('Field').selectOption({ label: 'North 80' });
  await page.getByLabel('Crop', { exact: true }).fill('Corn');
  await page.getByLabel('Acres planted (optional)').fill('80');
  await page.getByRole('button', { name: 'Add planting' }).click();

  // applicator pre-filled from the farm profile
  await expect(page.getByLabel('Applicator (who applied it)')).toHaveValue('Lee Halvorsen');
  await page.getByLabel('Product from Supplies').selectOption({ label: 'Dual II Magnum' });
  await page.getByLabel('Target pest').fill('waterhemp');
  await page.getByLabel('Amount used (optional)').fill('40');
  await page.getByLabel('Acres covered (optional)').fill('80');
  await page.getByLabel('Temperature (°F) (optional)').fill('71');
  await page.getByLabel('Wind (speed & direction) (optional)').fill('SSE 5');
  await page.getByRole('button', { name: 'Save application' }).click();

  const rec = page.locator('.card', { hasText: 'Applications' });
  await expect(rec).toContainText('pest: waterhemp');
  await expect(rec).toContainText('EPA 100-816');
  await expect(rec).toContainText('0.5/ac');
  await expect(rec).toContainText('by Lee Halvorsen');
  await expect(rec).toContainText('71°F');
  await expect(rec).toContainText('kept 3 years');
  expect(errors).toEqual([]);
});
