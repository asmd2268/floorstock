import { expect, test } from './fixtures.js';
import { prepare } from './role-walk.js';

/* A department reported two units against a date that holds one; the cart holds the other under
   a second date. The pharmacy could neither save nor change the batch. It now spreads the
   quantity over the batches, and everything else about answering a report is unchanged. */

const cart = (batches) => ({ id: 'cart-b', name: 'ICU cart', deptId: 'dept-a', seal: 'S-1', items: [{ id: 'i-bic', name: 'Sodium Bicarbonate 8.4%', qty: 2, present: 2, batches }] });
const report = (qty, reportedExpiry) => ({ id: 'rep-b', cartId: 'cart-b', deptId: 'dept-a', status: 'pending', openedAt: '2026-12-20T08:00:00.000Z', reason: 'Cardiac arrest', consumed: [{ itemId: 'i-bic', name: 'Sodium Bicarbonate 8.4%', qty, reportedExpiry }] });

async function openAnswer(page, carts, reports) {
  await prepare(page, { role: 'pharmacy' }, 'open');
  await page.evaluate(({ carts, reports }) => {
    window.S.cache.crash_carts = carts;
    window.S.cache.crash_cart_reports = reports;
    window.__calls = [];
    window.fsCallFunction = async (name, payload) => {
      if (name === 'closeCrashCartReport') window.__calls.push({ name, payload });
      return { ok: true, cart: carts[0], report: { ...reports[0], status: 'closed' } };
    };
    window.crashCloseReport(reports[0].id);
  }, { carts, reports });
  await expect(page.locator('#ccc-items tr[data-id]').first()).toBeVisible();
}

test('two units reported against a date holding one are answered by spreading them over both batches', async ({ page }) => {
  await openAnswer(page, [cart([{ batchId: 'b1', expiry: '2028-01-30', qty: 1 }, { batchId: 'b2', expiry: '2027-12-31', qty: 1 }])], [report(2, '2028-01-30')]);
  const parts = page.locator('#ccc-items .ccc-split-qty');
  await expect(parts).toHaveCount(2);
  await page.locator('#ccc-items .ccc-exp-choice').selectOption('2028-01-30');
  await expect(page.locator('#ccc-items .ccc-split')).toContainText('holds only 1 of the 2 reported');
  await expect(parts.nth(0)).toHaveValue('1');
  await expect(parts.nth(1)).toHaveValue('1');
  await expect(page.locator('#ccc-items .ccc-row-result')).toContainText('The cart will hold 2 of 2');
  await expect(page.locator('#ccc-save-btn')).toBeEnabled();

  /* taking both from the date that holds one is still refused, with the figure in the message */
  await parts.nth(0).fill('2');
  await parts.nth(1).fill('0');
  await expect(page.locator('#ccc-items .ccc-row-result')).toContainText('holds only 1');
  await expect(page.locator('#ccc-save-btn')).toBeDisabled();
  await parts.nth(0).fill('1');
  await parts.nth(1).fill('1');
  await expect(page.locator('#ccc-save-btn')).toBeEnabled();

  await page.locator('#ccc-new-seal').fill('NEW-77');
  await page.locator('#ccc-save-btn').click();
  await expect.poll(() => page.evaluate(() => window.__calls.length)).toBe(1);
  const { name, payload } = await page.evaluate(() => window.__calls[0]);
  expect(name).toBe('closeCrashCartReport');
  expect(payload.rows).toEqual([{
    itemId: 'i-bic', unavailable: false, sourceExpiry: '2028-01-30', removeQty: 2, qty: 2, expiry: '2028-01-30',
    sources: [{ expiry: '2028-01-30', qty: 1 }, { expiry: '2027-12-31', qty: 1 }],
  }]);
});

test('a report its date covers looks and behaves exactly as before', async ({ page }) => {
  await openAnswer(page, [cart([{ batchId: 'b1', expiry: '2028-01-30', qty: 2 }])], [report(2, '2028-01-30')]);
  await expect(page.locator('#ccc-items .ccc-split-qty')).toHaveCount(0);
  await page.locator('#ccc-items .ccc-exp-choice').selectOption('2028-01-30');
  await expect(page.locator('#ccc-save-btn')).toBeEnabled();
  await page.locator('#ccc-new-seal').fill('NEW-78');
  await page.locator('#ccc-save-btn').click();
  await expect.poll(() => page.evaluate(() => window.__calls.length)).toBe(1);
  const { payload } = await page.evaluate(() => window.__calls[0]);
  expect(payload.rows[0]).not.toHaveProperty('sources');
  expect(payload.rows[0]).toMatchObject({ sourceExpiry: '2028-01-30', removeQty: 2, qty: 2 });
});

test('"I have none of this medicine" still takes the used units off the batches they came from', async ({ page }) => {
  await openAnswer(page, [cart([{ batchId: 'b1', expiry: '2028-01-30', qty: 1 }, { batchId: 'b2', expiry: '2027-12-31', qty: 1 }])], [report(2, '2028-01-30')]);
  const parts = page.locator('#ccc-items .ccc-split-qty');
  await page.evaluate(() => { window.uiConfirm = async () => true; });
  await page.locator('#ccc-items .ccc-unavailable').check();
  await expect(parts.first()).toBeEnabled();
  await expect(page.locator('#ccc-items .ccc-row-result')).toContainText('cart will hold 0 of 2');
  await expect(page.locator('#ccc-save-btn')).toBeEnabled();
  await page.locator('#ccc-new-seal').fill('NEW-79');
  await page.locator('#ccc-save-btn').click();
  await expect.poll(() => page.evaluate(() => window.__calls.length)).toBe(1);
  const { payload } = await page.evaluate(() => window.__calls[0]);
  expect(payload.rows[0]).toEqual({
    itemId: 'i-bic', unavailable: true, sourceExpiry: '2028-01-30', removeQty: 2, qty: 0, expiry: '',
    sources: [{ expiry: '2028-01-30', qty: 1 }, { expiry: '2027-12-31', qty: 1 }],
  });
});

test('"I have none" on a report its date covers sends the single batch, as a plain deduction', async ({ page }) => {
  await openAnswer(page, [cart([{ batchId: 'b1', expiry: '2028-01-30', qty: 2 }])], [report(2, '2028-01-30')]);
  await page.evaluate(() => { window.uiConfirm = async () => true; });
  await page.locator('#ccc-items .ccc-unavailable').check();
  await page.locator('#ccc-new-seal').fill('NEW-80');
  await page.locator('#ccc-save-btn').click();
  await expect.poll(() => page.evaluate(() => window.__calls.length)).toBe(1);
  const { payload } = await page.evaluate(() => window.__calls[0]);
  expect(payload.rows[0]).toEqual({ itemId: 'i-bic', unavailable: true, sourceExpiry: '2028-01-30', removeQty: 2, qty: 0, expiry: '' });
});

test('the department is told, not blocked, when it reports more than the chosen date holds', async ({ page }) => {
  await prepare(page, { role: 'department', deptId: 'dept-a', deptName: 'Ward A' }, 'open');
  await page.evaluate((cartData) => {
    window.S.cache.crash_carts = [cartData];
    window.S.cache.crash_cart_reports = [];
    window.crashReportOpen('cart-b');
  }, cart([{ batchId: 'b1', expiry: '2028-01-30', qty: 1 }, { batchId: 'b2', expiry: '2027-12-31', qty: 1 }]));
  const row = page.locator('#ccr-items .cc-med-choice').first();
  const hint = row.locator('.ccr-batch-hint');
  await expect(hint).toBeHidden();
  await row.locator('input[type="checkbox"]').check();
  await row.locator('.ccr-expiry').selectOption('2028-01-30');
  await row.locator('.ccr-qty').fill('1');
  await expect(hint).toBeHidden();
  await row.locator('.ccr-qty').fill('2');
  await expect(hint).toBeVisible();
  await expect(hint).toContainText('holds only 1 and you are reporting 2');
  await row.locator('.ccr-expiry').selectOption('2027-12-31');
  await expect(hint).toContainText('Date 2027-12-31 holds only 1');
});
