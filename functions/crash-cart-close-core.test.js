'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const core = require('./crash-cart-close-core');

/* The pharmacy's answer used to be computed in the browser and written as two
   separate documents. These tests are about the two things that made that
   wrong: the arithmetic was not checked by anything, and the pair was not
   atomic. */

const STAMP = '2026-09-09T10:00:00.000Z';
const ACTOR = { name: 'Ahmed', login: 'ahmed@hospital', id: 'u1' };

function fixture(overrides) {
  return Object.assign({
    carts: [{
      id: 'cart1', seal: 'OLD', items: [
        { id: 'i1', name: 'Magnesium Sulfate', qty: 2, present: 2, batches: [{ expiry: '2026-11-30', qty: 2 }] },
        { id: 'i2', name: 'Lidocaine', qty: 2, present: 1, batches: [{ expiry: '2027-01-31', qty: 1 }] },
      ],
    }],
    reports: [{ id: 'r1', cartId: 'cart1', status: 'pending', consumed: [{ itemId: 'i1', qty: 1, reportedExpiry: '2026-11-30' }] }],
    reportId: 'r1', seal: 'NEW-1', note: 'ok', actor: ACTOR, stamp: STAMP,
  }, overrides);
}

test('the deduction and the replacement are applied to the batches', () => {
  const result = core.closeCrashCartReport(fixture({
    rows: [{ itemId: 'i1', removeQty: 1, sourceExpiry: '2026-11-30', qty: 1, expiry: '2027-06-30' }],
  }));
  const item = result.cart.items.find((row) => row.id === 'i1');
  assert.deepEqual(item.batches.map((b) => [b.expiry, b.qty]), [['2026-11-30', 1], ['2027-06-30', 1]]);
  // The count follows the batches, so the screen and the batches cannot drift.
  assert.equal(item.present, 2);
  assert.equal(item.stockStatus, 'available');
  assert.equal(result.report.status, 'closed');
  assert.equal(result.cart.seal, 'NEW-1');
});

test('a deduction larger than the batch holds is refused', () => {
  /* The browser could send any number; nothing on the server checked it. */
  assert.throws(() => core.closeCrashCartReport(fixture({
    rows: [{ itemId: 'i1', removeQty: 5, sourceExpiry: '2026-11-30', qty: 5, expiry: '2027-06-30' }],
  })), /holds 2, which is less than the 5/);
});

test('a result above the cart standard is refused', () => {
  assert.throws(() => core.closeCrashCartReport(fixture({
    rows: [{ itemId: 'i1', removeQty: 0, sourceExpiry: '', qty: 3, expiry: '2027-06-30' }],
  })), /above the cart standard/);
});

test('a replacement without a date is refused, and an unavailable item needs none and adds nothing', () => {
  assert.throws(() => core.closeCrashCartReport(fixture({
    rows: [{ itemId: 'i1', removeQty: 1, sourceExpiry: '2026-11-30', qty: 1, expiry: '' }],
  })), /needs an expiry date/);

  const result = core.closeCrashCartReport(fixture({
    rows: [{ itemId: 'i1', unavailable: true, removeQty: 1, sourceExpiry: '2026-11-30' }],
  }));
  const item = result.cart.items.find((row) => row.id === 'i1');
  /* Used units leave the cart even when nothing can replace them (this test once expected 2:
     it dates from reports that were deducted when they were filed). */
  assert.equal(item.present, 1, 'the used unit was removed, nothing was added');
  assert.equal(result.replacements[0].unavailable, true);
  assert.equal(result.replacements[0].qty, 0);
});

test('a deduction needs a batch to come off', () => {
  assert.throws(() => core.closeCrashCartReport(fixture({
    rows: [{ itemId: 'i1', removeQty: 1, sourceExpiry: '', qty: 1, expiry: '2027-06-30' }],
  })), /choose the batch this quantity is deducted from/);
});

test('quantities already deducted at report time are not deducted twice', () => {
  /* When the report deducted at submission, the cart already shows the lower
     figure — so closing must add the replacement and take nothing further. */
  const base = fixture({ rows: [{ itemId: 'i1', removeQty: 1, sourceExpiry: '2026-11-30', qty: 1, expiry: '2027-06-30' }] });
  base.reports[0].inventoryDeductedAtReport = true;
  base.carts[0].items[0].batches = [{ expiry: '2026-11-30', qty: 1 }];
  base.carts[0].items[0].present = 1;
  const result = core.closeCrashCartReport(base);
  const item = result.cart.items.find((row) => row.id === 'i1');
  assert.deepEqual(item.batches.map((b) => [b.expiry, b.qty]), [['2026-11-30', 1], ['2027-06-30', 1]]);
  assert.equal(item.present, 2);
  assert.equal(result.replacements[0].reportedQty, 0, 'nothing was taken a second time');
});

test('a report that was already answered cannot be answered again', () => {
  const base = fixture({ rows: [] });
  base.reports[0].status = 'closed';
  assert.throws(() => core.closeCrashCartReport(base), /already been answered/);
});

test('closing needs a new seal, and an unknown report or cart is refused', () => {
  assert.throws(() => core.closeCrashCartReport(fixture({ rows: [], seal: '  ' })), /new seal number is required/);
  assert.throws(() => core.closeCrashCartReport(fixture({ rows: [], reportId: 'nope' })), /no longer exists/);
  const orphan = fixture({ rows: [] });
  orphan.carts = [];
  assert.throws(() => core.closeCrashCartReport(orphan), /Crash Cart for this report no longer exists/);
});

test('nothing is mutated in place: a refused close leaves the inputs untouched', () => {
  /* The browser's version mutated its own copy and then wrote it, which is why a
     failed second write needed a hand-written rollback. */
  const input = fixture({ rows: [{ itemId: 'i1', removeQty: 9, sourceExpiry: '2026-11-30', qty: 1, expiry: '2027-06-30' }] });
  const before = JSON.stringify(input.carts);
  assert.throws(() => core.closeCrashCartReport(input));
  assert.equal(JSON.stringify(input.carts), before);
});

/* The case that blocked a real answer: the medicine sits under two dates, one unit
   each, and the department reported two units against one of the dates. */
function twoDates(overrides) {
  return fixture(Object.assign({
    carts: [{
      id: 'cart1', seal: 'OLD', items: [
        { id: 'i1', name: 'Sodium Bicarbonate', qty: 2, present: 2, batches: [{ expiry: '2028-01-30', qty: 1 }, { expiry: '2027-12-31', qty: 1 }] },
      ],
    }],
    reports: [{ id: 'r1', cartId: 'cart1', status: 'pending', consumed: [{ itemId: 'i1', qty: 2, reportedExpiry: '2028-01-30' }] }],
  }, overrides));
}

test('without batches named, a report larger than its date still cannot be answered (unchanged behaviour)', () => {
  assert.throws(() => core.closeCrashCartReport(twoDates({
    rows: [{ itemId: 'i1', removeQty: 2, sourceExpiry: '2028-01-30', qty: 2, expiry: '2029-01-31' }],
  })), /holds 1, which is less than the 2/);
});

test('a deduction can be spread over the batches it really came from', () => {
  const result = core.closeCrashCartReport(twoDates({
    rows: [{
      itemId: 'i1', removeQty: 2, sourceExpiry: '2028-01-30', qty: 2, expiry: '2029-01-31',
      sources: [{ expiry: '2028-01-30', qty: 1 }, { expiry: '2027-12-31', qty: 1 }],
    }],
  }));
  const item = result.cart.items[0];
  assert.deepEqual(item.batches.map((b) => [b.expiry, b.qty]), [['2029-01-31', 2]]);
  assert.equal(item.present, 2);
  assert.deepEqual(result.replacements[0].sources, [{ expiry: '2028-01-30', qty: 1 }, { expiry: '2027-12-31', qty: 1 }]);
  assert.equal(result.replacements[0].reportedQty, 2);
  assert.equal(result.replacements[0].sourceExpiry, '2028-01-30', 'older readers still find a single date');
});

test('the parts must add up to the quantity being deducted', () => {
  assert.throws(() => core.closeCrashCartReport(twoDates({
    rows: [{ itemId: 'i1', removeQty: 2, sourceExpiry: '2028-01-30', qty: 2, expiry: '2029-01-31', sources: [{ expiry: '2028-01-30', qty: 1 }] }],
  })), /add up to 1, but the quantity being deducted is 2/);
});

test('every part is checked against its own batch, and a refusal leaves the cart untouched', () => {
  const input = twoDates({
    rows: [{ itemId: 'i1', removeQty: 2, sourceExpiry: '', qty: 2, expiry: '2029-01-31', sources: [{ expiry: '2028-01-30', qty: 2 }] }],
  });
  const before = JSON.stringify(input.carts);
  assert.throws(() => core.closeCrashCartReport(input), /holds 1, which is less than the 2/);
  assert.equal(JSON.stringify(input.carts), before);
});

test('repeated dates in the parts are merged, not counted twice against the same stock', () => {
  assert.deepEqual(core.cleanSources([{ expiry: '2028-01-30', qty: 1 }, { expiry: '2028-01-30', qty: 1 }, { expiry: '2027-12-31', qty: 0 }], 'X'), [{ expiry: '2028-01-30', qty: 2 }]);
  assert.throws(() => core.closeCrashCartReport(twoDates({
    rows: [{ itemId: 'i1', removeQty: 2, sourceExpiry: '', qty: 0, expiry: '', sources: [{ expiry: '2028-01-30', qty: 1 }, { expiry: '2028-01-30', qty: 1 }] }],
  })), /holds 1, which is less than the 2/);
});

test('parts with a negative quantity, a missing date, or too many entries are refused', () => {
  assert.throws(() => core.cleanSources([{ expiry: '2028-01-30', qty: -1 }], 'X'), /cannot be negative/);
  assert.throws(() => core.cleanSources([{ expiry: '', qty: 1 }], 'X'), /needs an expiry date/);
  assert.throws(() => core.cleanSources(Array.from({ length: 21 }, (_, i) => ({ expiry: `2028-01-${String(i + 1).padStart(2, '0')}`, qty: 1 })), 'X'), /too many batches/);
  assert.equal(core.cleanSources([], 'X'), null);
  assert.equal(core.cleanSources(undefined, 'X'), null);
});

test('parts are ignored when nothing is being deducted (already deducted at report time)', () => {
  const result = core.closeCrashCartReport(twoDates({
    reports: [{ id: 'r1', cartId: 'cart1', status: 'pending', inventoryDeductedAtReport: true, consumed: [{ itemId: 'i1', qty: 2, reportedExpiry: '2028-01-30' }] }],
    rows: [{ itemId: 'i1', removeQty: 2, sourceExpiry: '', qty: 0, expiry: '', sources: [{ expiry: '2028-01-30', qty: 2 }] }],
  }));
  assert.equal(result.cart.items[0].batches.length, 2, 'nothing taken off a second time');
  assert.equal(result.replacements[0].sources, undefined);
});

/* "I have none of this medicine": nothing is put back, but what the department used still leaves the cart. */
test('an unavailable medicine still has its used quantity taken off the cart, and nothing is added', () => {
  const result = core.closeCrashCartReport(twoDates({
    rows: [{ itemId: 'i1', unavailable: true, removeQty: 2, sourceExpiry: '2028-01-30', qty: 5, expiry: '2029-01-31',
      sources: [{ expiry: '2028-01-30', qty: 1 }, { expiry: '2027-12-31', qty: 1 }] }],
  }));
  const item = result.cart.items[0];
  assert.deepEqual(item.batches, []);
  assert.equal(item.present, 0);
  assert.equal(item.stockStatus, 'out_of_stock');
  assert.equal(result.replacements[0].unavailable, true);
  assert.equal(result.replacements[0].reportedQty, 2);
  assert.equal(result.replacements[0].qty, 0, 'a replacement quantity sent with an unavailable line is ignored');
});

test('an unavailable medicine from a single batch deducts from that batch', () => {
  const result = core.closeCrashCartReport(twoDates({
    reports: [{ id: 'r1', cartId: 'cart1', status: 'pending', consumed: [{ itemId: 'i1', qty: 1, reportedExpiry: '2028-01-30' }] }],
    rows: [{ itemId: 'i1', unavailable: true, removeQty: 1, sourceExpiry: '2028-01-30', qty: 0, expiry: '' }],
  }));
  assert.deepEqual(result.cart.items[0].batches.map((b) => [b.expiry, b.qty]), [['2027-12-31', 1]]);
  assert.equal(result.cart.items[0].present, 1);
});

test('a medicine left untouched (nothing to remove) changes nothing', () => {
  const result = core.closeCrashCartReport(twoDates({
    rows: [{ itemId: 'i1', unavailable: true, removeQty: 0, sourceExpiry: '', qty: 0, expiry: '' }],
  }));
  assert.equal(result.cart.items[0].present, 2);
  assert.equal(result.replacements[0].reportedQty, 0);
});

test('an unavailable line that removes something must say which batch', () => {
  assert.throws(() => core.closeCrashCartReport(twoDates({
    rows: [{ itemId: 'i1', unavailable: true, removeQty: 2, sourceExpiry: '', qty: 0, expiry: '' }],
  })), /choose the batch/);
});

test('an unavailable line is not deducted again when the report already deducted at report time', () => {
  const result = core.closeCrashCartReport(twoDates({
    reports: [{ id: 'r1', cartId: 'cart1', status: 'pending', inventoryDeductedAtReport: true, consumed: [{ itemId: 'i1', qty: 2, reportedExpiry: '2028-01-30' }] }],
    rows: [{ itemId: 'i1', unavailable: true, removeQty: 2, sourceExpiry: '2028-01-30', qty: 0, expiry: '' }],
  }));
  assert.equal(result.cart.items[0].batches.length, 2);
});
