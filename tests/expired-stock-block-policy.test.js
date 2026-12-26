import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  findExpiredStock, deriveExpiredStockBlock, expiredStockForDepartment, todayKey,
} from '../public/assets/js/core/expired-stock-block-policy.js';
import { deriveNewRequestGateState } from '../public/assets/js/core/new-request-gate-policy.js';
import { summarizeDepartmentBlocks } from '../public/assets/js/core/request-receive-block-policy.js';

const TODAY = '2026-12-25';
const meds = [{ id: 'm1', name: 'Paracetamol' }, { id: 'm2', name: 'Insulin' }, { id: 'm3', name: 'Saline' }, { id: 'm4', name: 'Ceftriaxone' }];
const find = (expiryRows, medicines = meds) => findExpiredStock({ medicines, expiryRows, today: TODAY });

test('a batch whose date has passed is expired stock; today and later are not', () => {
  const found = find([
    { medId: 'm1', date: '2026-12-24', lot: 'A1', qty: 5 },
    { medId: 'm2', date: '2026-12-25' },
    { medId: 'm3', date: '2027-01-01' },
  ]);
  assert.deepEqual(found.map((b) => [b.name, b.date, b.lot]), [['Paracetamol', '2026-12-24', 'A1']]);
});

test('quantity plays no part: any dated batch past its date counts, even one recorded as 0', () => {
  const found = find([
    { medId: 'm1', date: '2026-01-01', qty: '' },
    { medId: 'm2', date: '2026-01-01', qty: null },
    { medId: 'm3', date: '2026-01-01' },
    { medId: 'm4', date: '2026-01-01', qty: 0 },
  ]);
  assert.equal(found.length, 4);
});

test('rows for a medicine the department no longer lists, and rows without a usable date, are ignored', () => {
  assert.deepEqual(find([
    { medId: 'gone', date: '2020-01-01' },
    { medId: 'm1', date: '' },
    { medId: 'm1', date: 'soon' },
    { medId: 'm1' },
    null,
  ]), []);
  assert.deepEqual(find([{ medId: 'm1', date: '2020-01-01' }], []), [], 'no medicines listed, no stock');
});

test('the date may be stored under expiry or expiryDate, with a time on it', () => {
  assert.equal(find([{ medId: 'm1', expiry: '2026-05-01T00:00:00.000Z' }, { medId: 'm2', expiryDate: '2026-05-02' }]).length, 2);
});

test('batches come oldest first', () => {
  assert.deepEqual(find([{ medId: 'm2', date: '2026-03-01' }, { medId: 'm1', date: '2026-01-01' }]).map((b) => b.date), ['2026-01-01', '2026-03-01']);
});

test('todayKey is the local calendar date', () => {
  assert.equal(todayKey(new Date(2026, 11, 5, 23, 59)), '2026-12-05');
  assert.equal(todayKey(new Date(2026, 0, 1, 0, 0)), '2026-01-01');
});

test('the names are listed once, capped, and neither message carries them', () => {
  const expired = find(['m1', 'm2', 'm3', 'm4'].map((medId) => ({ medId, date: '2026-01-01' })));
  const block = deriveExpiredStockBlock({ expired });
  assert.equal(block.blocked, true);
  assert.equal(block.source, 'expired');
  assert.equal(block.names, 'Ceftriaxone, Insulin, Paracetamol +1');
  assert.match(block.reasonAr, /منتهية الصلاحية/);
  assert.match(block.reasonAr, /الأسفل/);
  assert.match(block.reasonEn, /medicines above/);
  [block.reasonAr, block.reasonEn].forEach((text) => {
    assert.equal(text.includes('\n'), false);
    assert.equal(/Insulin|Paracetamol/.test(text), false);
  });
  assert.equal(/[\u0600-\u06FF]/.test(block.reasonEn), false, 'the English message has no Arabic');
  assert.equal(/[a-z]/i.test(block.reasonAr), false, 'the Arabic message has no English');
  assert.equal(deriveExpiredStockBlock({ expired: expired.slice(0, 1) }).names, 'Ceftriaxone');
});

test('two expired batches of one medicine are one name in the message', () => {
  const block = deriveExpiredStockBlock({ expired: find([{ medId: 'm1', date: '2026-01-01' }, { medId: 'm1', date: '2026-02-01' }]) });
  assert.equal(block.names, 'Paracetamol');
});

test('nothing expired, no block; the pharmacy can allow a department despite expired stock', () => {
  assert.equal(deriveExpiredStockBlock({ expired: [] }).blocked, false);
  const expired = find([{ medId: 'm1', date: '2026-01-01' }]);
  assert.equal(deriveExpiredStockBlock({ expired, mode: 'allow' }).blocked, false);
  assert.equal(deriveExpiredStockBlock({ expired, mode: 'auto' }).blocked, true);
});

test('a department is read through the app readers', () => {
  const asked = [];
  const found = expiredStockForDepartment('d7', {
    getMeds: (id) => { asked.push(['meds', id]); return meds; },
    getExpiry: (id) => { asked.push(['expiry', id]); return [{ medId: 'm1', date: '2026-01-01' }]; },
    today: TODAY,
  });
  assert.equal(found.length, 1);
  assert.deepEqual(asked, [['meds', 'd7'], ['expiry', 'd7']]);
  assert.deepEqual(expiredStockForDepartment('d7', { getMeds: null, getExpiry: null, today: TODAY }), [], 'no readers, no stock');
});

/* ---- the ordering gate ---- */
const expired = find([{ medId: 'm1', date: '2026-01-01' }]);
const gate = (over = {}) => deriveNewRequestGateState({ isDepartment: true, departmentId: 'd1', requests: [], expiredStock: expired, ...over });

test('expired stock stops a department ordering, and says why', () => {
  const state = gate();
  assert.equal(state.blocked, true);
  assert.equal(state.kind, 'expired-stock');
  assert.equal(state.expiredItems.length, 1);
  assert.equal(state.expiredNames, 'Paracetamol');
});

test('without expired stock the gate is open exactly as before', () => {
  assert.deepEqual(gate({ expiredStock: [] }), { blocked: false, kind: 'allowed' });
  assert.deepEqual(deriveNewRequestGateState({ isDepartment: true, departmentId: 'd1', requests: [] }), { blocked: false, kind: 'allowed' });
});

test('the pharmacy setting decides: allow overrides, block keeps its own message', () => {
  assert.equal(gate({ blockSettings: { d1: { mode: 'allow' } } }).blocked, false);
  assert.equal(gate({ blockSettings: { d1: { mode: 'block' } } }).kind, 'receive-block');
  assert.equal(gate({ blockSettings: { d2: { mode: 'allow' } } }).kind, 'expired-stock', 'another department is unaffected');
});

test('an unreceived last order is reported before expired stock, and a pending request before both', () => {
  const unreceived = [{ id: 'r1', deptId: 'd1', status: 'fulfilled', fulfilledAt: '2026-12-01T08:00:00Z', dispensed: [{ medId: 'm1', qty: 5 }] }];
  assert.equal(gate({ requests: unreceived }).kind, 'receive-block');
  const pending = [{ id: 'r2', deptId: 'd1', status: 'pending', created: '2026-12-20T08:00:00Z' }];
  assert.equal(gate({ requests: pending }).kind, 'pending');
});

test('expired stock is checked before the ordering window, like the receipt rule', () => {
  assert.equal(gate({ schedule: { allowed: false } }).kind, 'expired-stock');
  assert.equal(gate({ expiredStock: [], schedule: { allowed: false } }).kind, 'schedule');
});

/* ---- the Request Blocks page ---- */
const rows = (over = {}) => summarizeDepartmentBlocks({ departments: [{ id: 'd1', name: 'Ward A' }, { id: 'd2', name: 'Ward B' }], requests: [], ...over });

test('the management page shows an automatic department with expired stock as blocked', () => {
  const [a, b] = rows({ expiredCounts: { d1: 2 } });
  assert.deepEqual([a.blocked, a.source, a.expiredCount], [true, 'expired', 2]);
  assert.deepEqual([b.blocked, b.source, b.expiredCount], [false, 'none', 0]);
});

test('on the management page allow and block settings win over expired stock, and no counts change nothing', () => {
  const settings = { d1: { mode: 'allow' }, d2: { mode: 'block' } };
  const [a, b] = rows({ settings, expiredCounts: { d1: 2, d2: 2 } });
  assert.deepEqual([a.blocked, a.source], [false, 'exception']);
  assert.deepEqual([b.blocked, b.source], [true, 'manual']);
  assert.deepEqual(rows().map((r) => [r.blocked, r.source]), [[false, 'none'], [false, 'none']]);
});

test('an unreceived order keeps its own reason on the management page', () => {
  const requests = [{ id: 'r1', deptId: 'd1', status: 'fulfilled', fulfilledAt: '2026-12-01T08:00:00Z', dispensed: [{ medId: 'm1', qty: 5 }] }];
  assert.equal(rows({ requests, expiredCounts: { d1: 1 } })[0].source, 'auto');
});
