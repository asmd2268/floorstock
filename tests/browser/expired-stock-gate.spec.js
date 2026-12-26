import { expect, test } from './fixtures.js';
import { prepare } from './role-walk.js';

/* A department whose own inventory holds an expired batch cannot start a new request. */

const past = '2020-01-01';
const future = '2099-01-01';

async function openNewRequest(page, rows, settings) {
  await prepare(page, { role: 'department', deptId: 'dept-a', deptName: 'Ward A' }, 'open');
  await page.evaluate(({ rows, settings }) => {
    window.S.cache.requests = [];
    window.S.cache['expiry_dept-a'] = rows;
    if (settings) window.S.cache.request_receive_blocks_v1 = settings;
    window.showPg('pg-newreq');
  }, { rows, settings });
  await page.waitForTimeout(300);
  return page.evaluate(() => {
    const state = window.refreshNewRequestGate();
    return { kind: state.kind, blocked: state.blocked, locked: document.getElementById('pg-newreq').classList.contains('new-request-gate-locked') };
  });
}

test('an expired batch blocks the new request page and names the medicine', async ({ page }) => {
  const state = await openNewRequest(page, [{ id: 'e1', medId: 'med-a', expiry: past, qty: 3 }]);
  expect(state).toEqual({ kind: 'expired-stock', blocked: true, locked: true });
  /* Arabic message, then the names once, then the English message */
  const lines = await page.locator('#r670-new-request-gate-warning > div').allTextContents();
  expect(lines).toHaveLength(3);
  expect(lines[0]).toMatch(/الأسفل/);
  expect(lines[1]).toBe('Medication A');
  expect(lines[2]).toMatch(/medicines above/);
});

test('deleting the expired date opens the page again', async ({ page }) => {
  await openNewRequest(page, [{ id: 'e1', medId: 'med-a', expiry: past, qty: 3 }]);
  const state = await page.evaluate(() => { window.S.cache['expiry_dept-a'] = []; window.showPg('pg-newreq'); return window.refreshNewRequestGate(); });
  expect(state.blocked).toBe(false);
  await expect(page.locator('#r670-new-request-gate-warning')).toHaveCount(0);
});

test('future dates and an allow exception do not block; a zero quantity does not clear it', async ({ page }) => {
  expect((await openNewRequest(page, [{ id: 'e1', medId: 'med-a', expiry: future, qty: 3 }])).blocked).toBe(false);
  expect((await openNewRequest(page, [{ id: 'e1', medId: 'med-a', expiry: past, qty: 0 }])).blocked).toBe(true);
  expect((await openNewRequest(page, [{ id: 'e1', medId: 'med-a', expiry: past, qty: 3 }], { 'dept-a': { mode: 'allow' } })).blocked).toBe(false);
});
