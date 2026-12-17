import { expect, test } from './fixtures.js';

/* Saving the Groups and Cabinets dialogs: the delete button on each row carries data-rid too,
   and reading it as a row threw before anything was written, so Save looked dead. */
for (const [open, save, saved] of [['groups', 'save-group', 'groups'], ['cabinets', 'save-cabinet', 'cabinets']]) {
  test(`medical supplies: ${open} can be saved`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    await expect.poll(async () => page.locator('html').getAttribute('data-asdh-modules')).toBe('ready');
    await page.evaluate(() => {
      window.__writes = [];
      const data = { deptId: 'dept-a', items: {}, groups: {}, cabinets: {} };
      const ref = {
        onSnapshot(options, next) { setTimeout(() => next({ exists: true, data: () => data, metadata: { fromCache: false } }), 0); return () => {}; },
        update: async (fields) => { window.__writes.push(Object.keys(fields)); },
        set: async () => {},
        doc: () => ref,
        collection: () => ref,
      };
      window.FB_DB = ref;
      window.firebase = { firestore: { FieldValue: { delete: () => null } } };
      window.CU = { username: 'd', name: 'D', role: 'department', deptId: 'dept-a' };
      window.MASTER_ACTUAL = null;
      window.MASTER_EFFECTIVE = null;
      window.showPg('pg-medical-supplies');
    });
    /* The app stays on the sign-in screen here, so the buttons are pressed from script. */
    const press = (selector) => page.locator(selector).dispatchEvent('click');
    await press(`#pg-medical-supplies [data-sact="${open}"]`);
    await press('#si-modal [data-sact="add-name"]');
    await page.locator('#si-names [data-f="name"]').evaluate((input) => { input.value = 'A1'; });
    await press(`#si-modal [data-sact="${save}"]`);
    await expect(page.locator('#si-modal')).toHaveCount(0);
    const paths = await page.evaluate(() => window.__writes.flat());
    expect(paths.some((path) => path.startsWith(`${saved}.`))).toBe(true);
    expect(errors).toEqual([]);
  });
}
