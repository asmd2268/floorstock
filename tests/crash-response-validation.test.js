import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  crashResponseRowIssue, itemPresent, itemStandard, datedBatches, quantityAtExpiry,
} from '../public/assets/js/core/crash-response-validation.js';

/* One line of the pharmacy's answer to a crash-cart report. Every refusal here
   exists because the alternative is a cart whose recorded contents do not match
   what is inside it. */

const item = (over = {}) => ({
  id: 'i1', name: 'Adrenaline', qty: 6, present: 4,
  batches: [{ expiry: '2026-06-01', qty: 3 }, { expiry: '2027-01-01', qty: 1 }],
  ...over,
});
const plan = (over = {}) => ({ itemId: 'i1', reportedQty: 2, removeQty: 2, qty: 2, expiry: '2028-01-01', sourceExpiry: '2026-06-01', unavailable: false, ...over });

const check = (p, it, extra = {}) => crashResponseRowIssue(p, {
  present: itemPresent(it), standard: itemStandard(it),
  datedBatchCount: datedBatches(it).length,
  quantityAtExpiry: quantityAtExpiry(it, p.sourceExpiry),
  ...extra,
});

test('a clean line reports the quantity the cart will hold', () => {
  const outcome = check(plan(), item());
  assert.equal(outcome.error, '');
  assert.equal(outcome.result, 4, '4 present − 2 used + 2 replaced');
});

test('a quantity must be deducted from a named batch when the cart has dated ones', () => {
  /* Deducting from "somewhere" is how a cart's expiry record stops matching. */
  const outcome = check(plan({ sourceExpiry: '' }), item());
  assert.match(outcome.error, /Choose the batch/);
});

test('a cart with no dated batches at all does not demand one', () => {
  const outcome = check(plan({ sourceExpiry: '' }), item({ batches: [] }));
  assert.equal(outcome.error, '');
});

test('the chosen batch must actually hold the reported quantity', () => {
  const outcome = check(plan({ reportedQty: 9, removeQty: 9 }), item());
  assert.match(outcome.error, /no longer has enough quantity/);
});

test('a line with nothing reported still cannot over-draw the batch it names', () => {
  const outcome = check(plan({ reportedQty: 0, removeQty: 5, qty: 0 }), item());
  assert.match(outcome.error, /does not have enough quantity/);
});

test('a replacement quantity needs an expiry, and can never be negative', () => {
  assert.match(check(plan({ qty: 2, expiry: '' }), item()).error, /requires an expiry date/);
  assert.match(check(plan({ qty: -1 }), item()).error, /cannot be negative/);
  assert.equal(check(plan({ qty: 0, expiry: '' }), item()).error, '', 'putting nothing back needs no date');
});

test('a line can never take the item past the cart standard', () => {
  /* The standard is the count the next inspection is checked against. */
  const outcome = check(plan({ reportedQty: 0, removeQty: 0, qty: 3 }), item({ present: 6, qty: 6 }));
  assert.match(outcome.error, /exceeds standard 6/);
  // Below standard is allowed: the pharmacy may not have enough stock today.
  assert.equal(check(plan({ reportedQty: 0, removeQty: 0, qty: 1 }), item({ present: 4, qty: 6 })).error, '');
});

test('a report already deducted at reporting time removes nothing more', () => {
  /* Otherwise the same units come off twice and the cart reads short. */
  const outcome = check(plan({ reportedQty: 2, removeQty: 2, qty: 0 }), item(), { alreadyDeducted: true });
  assert.equal(outcome.error, '');
  assert.equal(outcome.removing, 0);
  assert.equal(outcome.result, 4, 'nothing is taken off a second time');
});

test('a medicine left untouched is recorded without any batch demands', () => {
  const outcome = check(plan({ unavailable: true, reportedQty: 0, removeQty: 0, qty: 0, expiry: '', sourceExpiry: '' }), item());
  assert.equal(outcome.error, '');
});

test('an item marked out of stock with no count holds none, not its standard', () => {
  assert.equal(itemPresent({ qty: 6, stockStatus: 'out_of_stock' }), 0);
  assert.equal(itemPresent({ qty: 6, present: 2, stockStatus: 'out_of_stock' }), 2);
  assert.equal(itemPresent({ qty: 6 }), 6, 'an item with no count recorded is assumed complete');
  assert.equal(itemStandard({ qty: 6 }), 6);
});

test('only batches with both a date and a quantity can be deducted from', () => {
  const mixed = item({ batches: [{ expiry: '2026-06-01', qty: 3 }, { expiry: '', qty: 5 }, { expiry: '2027-01-01', qty: 0 }] });
  assert.equal(datedBatches(mixed).length, 1);
  assert.equal(quantityAtExpiry(mixed, '2026-06-01'), 3);
  assert.equal(quantityAtExpiry(mixed, '2026-06-01T10:00:00Z'), 3, 'a timestamp still names its day');
  assert.equal(quantityAtExpiry(mixed, '2030-01-01'), 0);
});

/* ---- a report larger than the date it names: the pharmacist spreads it ---- */
import { reportedBatchFallsShort, suggestSplit } from '../public/assets/js/core/crash-response-validation.js';

const bicarb = () => item({ id: 'i9', name: 'Sodium Bicarbonate', qty: 2, present: 2, batches: [{ expiry: '2028-01-30', qty: 1 }, { expiry: '2027-12-31', qty: 1 }] });
const splitPlan = (over = {}) => plan({
  reportedQty: 2, removeQty: 2, qty: 2, expiry: '2029-01-31', sourceExpiry: '2028-01-30',
  sources: [{ expiry: '2028-01-30', qty: 1 }, { expiry: '2027-12-31', qty: 1 }], ...over,
});
const checkSplit = (p, it) => check(p, it, { quantityAtDate: (date) => quantityAtExpiry(it, date) });

test('the original refusal still stands when no batches are named', () => {
  const outcome = check(plan({ reportedQty: 2, removeQty: 2, qty: 2, sourceExpiry: '2028-01-30' }), bicarb());
  assert.match(outcome.error, /no longer has enough quantity/);
});

test('the same line is accepted once the quantity is spread over the batches it came from', () => {
  const outcome = checkSplit(splitPlan(), bicarb());
  assert.equal(outcome.error, '');
  assert.equal(outcome.result, 2, '2 present − 2 used + 2 replaced');
});

test('parts must add up to the reported quantity and each must fit its batch', () => {
  assert.match(checkSplit(splitPlan({ sources: [{ expiry: '2028-01-30', qty: 1 }] }), bicarb()).error, /add up to 1, but 2 was reported/);
  assert.match(checkSplit(splitPlan({ sources: [{ expiry: '2028-01-30', qty: 2 }] }), bicarb()).error, /Batch 2028-01-30 holds only 1/);
  assert.match(checkSplit(splitPlan({ sources: [{ expiry: '2030-01-01', qty: 1 }, { expiry: '2028-01-30', qty: 1 }] }), bicarb()).error, /Batch 2030-01-01 holds only 0/);
});

test('the other refusals still apply to a split line', () => {
  assert.match(checkSplit(splitPlan({ qty: 2, expiry: '' }), bicarb()).error, /requires an expiry date/);
  assert.match(checkSplit(splitPlan({ qty: 3 }), bicarb()).error, /exceeds standard 2/);
});

test('a medicine marked unavailable still has to take what was used off a batch that holds it', () => {
  const none = { unavailable: true, qty: 0, expiry: '' };
  assert.equal(checkSplit(splitPlan(none), bicarb()).error, '', 'spread over both batches, nothing replaced');
  assert.equal(checkSplit(splitPlan(none), bicarb()).result, 0, 'the cart stays short: 2 present - 2 used');
  assert.match(check(plan({ reportedQty: 2, removeQty: 2, ...none, sourceExpiry: '' }), bicarb()).error, /Choose the batch/);
  assert.match(check(plan({ reportedQty: 2, removeQty: 2, ...none, sourceExpiry: '2028-01-30' }), bicarb()).error, /no longer has enough quantity/);
  /* a medicine left untouched removes nothing and needs no batch */
  assert.equal(check(plan({ reportedQty: 0, removeQty: 0, ...none, sourceExpiry: '' }), bicarb()).error, '');
});

test('parts are ignored for a report already deducted at report time', () => {
  const deducted = check(splitPlan({ qty: 0, expiry: '', sources: [{ expiry: '2030-01-01', qty: 2 }] }), bicarb(), { alreadyDeducted: true });
  assert.equal(deducted.error, '');
});

test('the split is offered only when the reported date cannot cover the report', () => {
  assert.equal(reportedBatchFallsShort(bicarb(), '2028-01-30', 2), true);
  assert.equal(reportedBatchFallsShort(bicarb(), '2028-01-30', 1), false);
  assert.equal(reportedBatchFallsShort(item({ batches: [] }), '', 2), false, 'undated carts keep the old path');
  assert.equal(reportedBatchFallsShort(bicarb(), '', 2), false, 'no reported date: the existing picker handles it');
});

test('the suggested split starts at the reported date, then the earliest others', () => {
  assert.deepEqual(suggestSplit(bicarb(), '2028-01-30', 2), [
    { expiry: '2028-01-30', held: 1, qty: 1 },
    { expiry: '2027-12-31', held: 1, qty: 1 },
  ]);
  const three = item({ batches: [{ expiry: '2027-03-01', qty: 5 }, { expiry: '2026-01-01', qty: 1 }, { expiry: '2028-06-01', qty: 1 }] });
  assert.deepEqual(suggestSplit(three, '2028-06-01', 3).map((r) => [r.expiry, r.qty]), [['2028-06-01', 1], ['2026-01-01', 1], ['2027-03-01', 1]]);
  assert.equal(suggestSplit(three, '2028-06-01', 99).reduce((sum, r) => sum + r.qty, 0), 7, 'never more than the cart holds');
});
