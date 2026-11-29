// Robustness round 2 e2e: automatic snapshot then restore, and on-load quarantine of a bad record.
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
const openMore = async (page, name) => {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'More' }).click();
  await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: new RegExp(`^${name}`) }).click();
};

test('deleting an animal saves a snapshot that restores it', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  await openHerd(page);
  await page.getByRole('link', { name: 'Add an animal' }).click();
  await page.getByLabel('Tag or ID').fill('500');
  await page.getByLabel('Sex').selectOption('cow');
  await page.getByRole('button', { name: 'Add animal' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('500');

  // delete it (two-tap) — a snapshot is saved automatically first
  const del = page.locator('#delAnimal');
  await del.click(); await del.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Herd');
  await expect(page.getByText('No cattle on the ranch yet. Add your first head.')).toBeVisible();

  // restore the snapshot
  await openMore(page, 'Snapshots');
  const snap = page.locator('.people li', { hasText: 'Before deleting an animal' }).first();
  await expect(snap).toBeVisible();
  const restore = snap.locator('[data-restore]'); // stable selector; its label changes on the first tap
  await restore.click(); await restore.click();
  // back on home, and the animal is back
  await openHerd(page);
  await expect(page.getByRole('link', { name: /500/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a bad record on the device is quarantined: screens still render and it shows in Needs review', async ({ page }) => {
  const errors = errorsOf(page);
  await setUp(page);
  // inject a damaged money record (missing its date) straight into IndexedDB, bypassing validation
  await page.evaluate(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('farmledger', 2); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const opId = await new Promise(res => { const tx = db.transaction('meta'); const g = tx.objectStore('meta').get('currentOpId'); g.onsuccess = () => res(g.result?.value); });
    await new Promise((res, rej) => {
      const tx = db.transaction('records', 'readwrite');
      tx.objectStore('records').put({ id: 'bad-money-1', type: 'money', opId, data: { cents: 150000, direction: 'income', category: 'Cattle sales' }, createdAt: 1, updatedAt: 1, version: 1, deleted: false });
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
    db.close();
  });
  await page.reload();

  // the Money screen still renders (not blank, no crash)
  await openMore(page, 'Money');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Money');

  // and the bad record appears under Needs review
  await openMore(page, 'Needs review');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Needs review');
  const row = page.locator('.people li', { hasText: 'money' }).first();
  await expect(row).toContainText('date');
  // it can be deleted from there
  const del = row.getByRole('button', { name: 'Delete' });
  await del.click(); await del.click();
  await expect(page.getByText('Nothing needs review. 🎉')).toBeVisible();
  expect(errors).toEqual([]);
});
