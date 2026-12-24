// The home dashboard: a read-only view over records already stored, plus navigation shortcuts.
// Covers the empty-operation checklist giving way to the dashboard, the Needs-attention / At-a-glance /
// Recent-activity sections with real seeded data, tap-through and quick-add, and the header photo
// (default, set, survives a reload, remove). The header's backup round-trip is unit-tested in header.test.js.
import { test, expect } from '@playwright/test';

const errorsOf = page => {
  const e = [];
  page.on('pageerror', x => e.push(x.message));
  page.on('console', m => { if (m.type() === 'error') e.push(m.text()); });
  return e;
};

const h1 = page => page.getByRole('heading', { level: 1 });
const nav = page => page.getByRole('navigation', { name: 'Main' });
const openMore = async (page, name) => {
  await nav(page).getByRole('link', { name: 'More' }).click();
  await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: new RegExp(`^${name}`) }).click();
};

async function setUp(page, { crops = true, livestock = true } = {}) {
  await page.goto('/');
  await page.getByLabel('Farm or ranch name').fill('Prairie Creek');
  await page.getByLabel('Your name').fill('Sam Rancher');
  if (crops) await page.getByLabel('Crops').check();
  if (livestock) await page.getByLabel('Livestock').check();
  await page.getByRole('button', { name: 'Save and start' }).click();
  await expect(h1(page)).toHaveText('Prairie Creek');
}

async function addField(page, name = 'North 80', acres = '80') {
  await openMore(page, 'Land');
  await page.getByRole('link', { name: 'Add land' }).click();
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Used as').selectOption('field');
  await page.getByLabel('Acres (optional)').fill(acres);
  await page.getByRole('button', { name: 'Save' }).click();
}

const goHome = page => nav(page).getByRole('link', { name: 'Home' }).click();

test('a brand-new operation shows the getting-started checklist, which gives way to the dashboard', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  // empty: checklist, not dashboard sections
  await expect(page.getByRole('heading', { name: 'Getting started' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Add your land (a field or pasture)' })).toBeVisible();
  await expect(page.locator('.stats')).toHaveCount(0);

  // adding land is enough to switch the home to the dashboard
  await addField(page);
  await goHome(page);
  await expect(page.getByRole('heading', { name: 'Getting started' })).toHaveCount(0);
  await expect(page.locator('.stat', { hasText: 'Land' })).toContainText('80 ac');
  await expect(page.locator('.stat', { hasText: 'Land' })).toContainText('1 field');
  await expect(page.locator('.stat', { hasText: 'Head count' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the dashboard surfaces attention items and recent activity, and taps through', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);

  // a supply with a meat withdrawal
  await openMore(page, 'Supplies');
  await page.getByRole('link', { name: 'Add a supply' }).click();
  await page.getByLabel('Name').fill('Vision 7');
  await page.getByLabel('Kind').selectOption('vaccine');
  await page.getByLabel('Counted in').selectOption('dose');
  await page.getByLabel('Meat withdrawal, days (optional)').fill('21');
  await page.getByRole('button', { name: 'Save' }).click();

  // an animal, treated (→ withdrawal) with a reason (→ recent activity)
  await nav(page).getByRole('link', { name: 'Herd' }).click();
  await page.getByRole('link', { name: 'Add an animal' }).click();
  await page.getByLabel('Tag or ID').fill('202');
  await page.getByLabel('Sex').selectOption('heifer');
  await page.getByRole('button', { name: 'Add animal' }).click();
  await expect(h1(page)).toHaveText('202');
  await page.getByLabel('Medicine from Supplies').selectOption({ label: 'Vision 7' });
  await page.getByLabel('For (optional)').fill('blackleg');
  await page.getByRole('button', { name: 'Save treatment' }).click();
  await expect(page.getByText('In withdrawal.', { exact: false })).toBeVisible();

  // an overdue reminder, by hand
  await openMore(page, 'Reminders');
  await page.getByRole('link', { name: 'Add a reminder' }).click();
  await page.getByLabel('What').fill('Pay cash rent');
  await page.getByLabel('When').fill('2020-03-01');
  await page.getByRole('button', { name: 'Save' }).click();

  // home: Needs attention has the overdue reminder (first) and the withdrawal
  await goHome(page);
  const att = page.locator('.att-list');
  await expect(att).toContainText('Pay cash rent');
  await expect(att.locator('li').first()).toContainText('overdue');
  await expect(att).toContainText(/202 in withdrawal \(Vision 7\) — do not ship/);
  // At a glance counts the head
  await expect(page.locator('.stat', { hasText: 'Head count' })).toContainText('1');
  // Recent activity shows the treatment
  await expect(page.locator('section', { hasText: 'Recent activity' })).toContainText('Treated 202 — Vision 7 (blackleg)');

  // tap the withdrawal row through to the animal
  await att.getByRole('link', { name: /202 in withdrawal/ }).click();
  await expect(h1(page)).toHaveText('202');

  // quick-add reaches the treatment form (one animal → straight to its page)
  await goHome(page);
  await page.getByRole('link', { name: /Record a treatment/ }).click();
  await expect(h1(page)).toHaveText('202');
  await expect(page.getByRole('button', { name: 'Save treatment' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the header photo: default, set from a file, survives a reload, and can be removed', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  const img = page.locator('#heroImg');
  await expect(img).toHaveAttribute('src', 'assets/header-default.svg');

  // pick a photo — it is shrunk on-device to a JPEG data URL and shown
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.locator('#heroFile').setInputFiles({ name: 'barn.png', mimeType: 'image/png', buffer: png });
  await expect(img).toHaveAttribute('src', /^data:image\/jpeg/);

  // it is stored, so it survives a reload
  await page.reload();
  await expect(page.locator('#heroImg')).toHaveAttribute('src', /^data:image\/jpeg/);

  // remove (two-tap confirm) reverts to the bundled default
  const rm = page.locator('#heroRemove');
  await rm.click();
  await rm.click();
  await expect(page.locator('#heroImg')).toHaveAttribute('src', 'assets/header-default.svg');
  await expect(page.locator('#heroRemove')).toHaveCount(0);
  expect(errors).toEqual([]);
});
