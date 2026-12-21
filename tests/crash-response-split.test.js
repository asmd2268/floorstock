import assert from 'node:assert/strict';
import { test } from 'node:test';

import { splitPanelHtml, readSources, heldByDate, parseHeld, reportBatchHint } from '../public/assets/js/core/crash-response-split.js';

const esc = (value) => String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const bicarb = { id: 'i9', name: 'Sodium Bicarbonate', qty: 2, present: 2, batches: [{ expiry: '2028-01-30', qty: 1 }, { expiry: '2027-12-31', qty: 1 }] };

test('the panel appears only when the reported date cannot cover the report', () => {
  assert.equal(splitPanelHtml(bicarb, '2028-01-30', 1, { esc }), '', 'the usual case keeps the screen as it was');
  assert.equal(splitPanelHtml({ ...bicarb, batches: [] }, '', 2, { esc }), '');
  const html = splitPanelHtml(bicarb, '2028-01-30', 2, { esc });
  assert.match(html, /holds only 1 of the 2 reported/);
  assert.equal((html.match(/class="ccc-split-qty"/g) || []).length, 2, 'one input per dated batch');
  assert.match(html, /data-date="2028-01-30"[^>]*>/);
  assert.match(html, /value="1" data-date="2027-12-31"/);
});

test('inputs start disabled for a line marked unavailable', () => {
  assert.match(splitPanelHtml(bicarb, '2028-01-30', 2, { esc, disabled: true }), /disabled data-inputact/);
});

test('what the pharmacist typed is read back as parts above zero', () => {
  const inputs = [{ value: '1', dataset: { date: '2028-01-30' } }, { value: '0', dataset: { date: '2027-12-31' } }, { value: '', dataset: { date: '2030-01-01' } }, { value: '1.5', dataset: { date: '2029-01-01T00:00' } }];
  assert.deepEqual(readSources(inputs), [{ expiry: '2028-01-30', qty: 1 }, { expiry: '2029-01-01', qty: 1.5 }]);
  assert.deepEqual(readSources(null), []);
});

test('held quantities are summed per date, ignoring batches with nothing in them', () => {
  assert.deepEqual(heldByDate({ batches: [{ expiry: '2028-01-30', qty: 1 }, { expiry: '2028-01-30', qty: 2 }, { expiry: '2027-01-01', qty: 0 }, { expiry: '', qty: 4 }] }), { '2028-01-30': 3 });
});

test('the department is told only when the date it picked holds less than it typed', () => {
  const held = heldByDate(bicarb);
  assert.match(reportBatchHint(held, 2, '2028-01-30'), /holds only 1 and you are reporting 2/);
  assert.equal(reportBatchHint(held, 1, '2028-01-30'), '');
  assert.equal(reportBatchHint(held, 2, ''), '', 'no date chosen yet: nothing to compare');
  assert.equal(reportBatchHint(held, 0, '2028-01-30'), '');
  assert.equal(reportBatchHint({}, 2, '2028-01-30'), 'التاريخ 2028-01-30 فيه 0 فقط وأنت تبلّغ عن 2. إذا استُخدمت وحدات من أكثر من تاريخ فلا مشكلة: ستوزّعها الصيدلية على الدفعات عند الرد. / Date 2028-01-30 holds only 0 and you are reporting 2. If units came from more than one date that is fine: the pharmacy will assign them to the right batches when it answers.');
});

test('a damaged stored value only means no note is shown', () => {
  assert.deepEqual(parseHeld('{"2028-01-30":1}'), { '2028-01-30': 1 });
  assert.deepEqual(parseHeld('not json'), {});
  assert.deepEqual(parseHeld(undefined), {});
  assert.deepEqual(parseHeld('null'), {});
});
