// Stress-test fixes e2e: double-submit must not duplicate (Fix 2); a malformed backup is rejected
// with data intact (Fix 4); a record missing an optional field still renders (Fix 1).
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
const openMore = async (page, name) => {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'More' }).click();
  await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: new RegExp(`^${name}`) }).click();
};
const openHerd = page => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Herd' }).click();

test('Fix 2: double-clicking Save treatment creates exactly one treatment and one stock deduction', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  // a medicine, stocked to 50 ml
  await openMore(page, 'Supplies');
  await page.getByRole('link', { name: 'Add a supply' }).click();
  await page.getByLabel('Name').fill('Test Antibiotic');
  await page.getByLabel('Kind').selectOption('medicine');
  await page.getByLabel('Counted in').selectOption('ml');
  await page.getByLabel('Meat withdrawal, days (optional)').fill('28');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('link', { name: /Test Antibiotic/ }).click();
  const stock = page.locator('#stockForm');
  await stock.getByLabel('In or out').selectOption('in');
  await stock.getByLabel('Amount').fill('50');
  await stock.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: /On hand: 50/ })).toBeVisible();

  // an animal, then a treatment saved with a fast double-click
  await openHerd(page);
  await page.getByRole('link', { name: 'Add an animal' }).click();
  await page.getByLabel('Tag or ID').fill('900');
  await page.getByLabel('Sex').selectOption('cow');
  await page.getByRole('button', { name: 'Add animal' }).click();
  const tf = page.locator('#treatForm');
  await tf.getByLabel('Medicine from Supplies').selectOption({ label: 'Test Antibiotic' });
  await tf.getByLabel('Amount given (optional)').fill('10');
  await tf.getByRole('button', { name: 'Save treatment' }).dblclick(); // two fast clicks

  // exactly one treatment recorded, one deduction (50 - 10 = 40), one withdrawal reminder
  await expect(page.locator('.card', { hasText: 'Treatments' }).locator('.rows.plain li')).toHaveCount(1);
  await openMore(page, 'Supplies');
  await page.getByRole('link', { name: /Test Antibiotic/ }).click();
  await expect(page.getByRole('heading', { name: /On hand: 40/ })).toBeVisible(); // 50 - 10, one deduction only
  await openMore(page, 'Reminders');
  await expect(page.locator('.rows li', { hasText: /900 clears meat withdrawal/ })).toHaveCount(1);
  expect(errors).toEqual([]);
});

// a complete, valid backup built by hand (one farm + one money entry). `moneyExtra` tweaks the money data.
const backupFile = moneyData => JSON.stringify({
  app: 'FarmLedger', format: 2, dataVersion: 2, exportedAt: new Date().toISOString(), currentOpId: 'farm-1',
  records: [
    { id: 'farm-1', type: 'farm', version: 1, deleted: false, createdAt: 1, updatedAt: 1, opId: 'farm-1', data: { name: 'Restored Ranch', ownerName: 'Pat', state: 'SD', county: 'Meade', crops: false, livestock: true, acres: 100 } },
    { id: 'person-1', type: 'person', version: 1, deleted: false, createdAt: 1, updatedAt: 1, opId: 'farm-1', data: { name: 'Pat', role: 'owner', phone: '' } },
    { id: 'money-1', type: 'money', version: 1, deleted: false, createdAt: 2, updatedAt: 2, opId: 'farm-1', data: moneyData },
  ],
});

test('Fix 4: a malformed backup (money missing its date) is rejected, current data intact', async ({ page }) => {
  await setUp(page);
  await openMore(page, 'Backup');
  await page.locator('#restoreFile').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(backupFile({ cents: 150000, direction: 'income', category: 'Cattle sales' })) });
  await expect(page.getByText(/This backup is damaged: a money record/)).toBeVisible();
  // nothing restored — still the original farm
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lazy K Ranch');
});

test('Fix 1: a money entry missing an optional note still restores and the Money screen renders', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  await openMore(page, 'Backup');
  // note is optional — a backup without it is valid and must not blank the Money screen
  await page.locator('#restoreFile').setInputFiles({ name: 'ok.json', mimeType: 'application/json', buffer: Buffer.from(backupFile({ date: '2026-10-01', cents: 150000, direction: 'income', category: 'Cattle sales' })) });
  await expect(page.getByText(/Restored Ranch/)).toBeVisible();
  const go = page.locator('#restoreGo');
  await go.click(); await go.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Restored Ranch');
  await openMore(page, 'Money');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Money');
  await expect(page.locator('.totals')).toContainText('$1,500.00');
  await expect(page.locator('.rows li')).toContainText('Cattle sales');
  expect(errors).toEqual([]);
});
