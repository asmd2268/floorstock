/* Crash Cart: a reported quantity that came from more than one batch.

   A cart can hold the same medicine under two dates. A department names ONE date
   when it reports, so it can report more units than that date still holds. The
   pharmacy, answering, then says which batches the units really came from. The
   rules for accepting that answer live in crash-response-validation.js and the
   server (functions/crash-cart-close-core.js); this file only draws the controls
   and reads them back, so modules/80 — which may not grow — stays small.

   No DOM access of its own: callers pass the inputs they found, and the `esc`
   they already use, so every function here is testable with plain objects. */
import { dateKey, datedBatches, quantityAtExpiry, reportedBatchFallsShort, suggestSplit } from './crash-response-validation.js?v=61431703c5';

const num = (value) => { const n = Number(value); return Number.isFinite(n) ? n : 0; };

/* The panel of per-batch quantity inputs, or '' when the reported date still
   covers the report (the usual case, which keeps the screen exactly as it was). */
export function splitPanelHtml(item, reportedExpiry, reportedQty, { esc, disabled = false } = {}) {
  if (!reportedBatchFallsShort(item, reportedExpiry, reportedQty)) return '';
  const date = dateKey(reportedExpiry);
  const have = quantityAtExpiry(item, date);
  const rows = suggestSplit(item, reportedExpiry, reportedQty).map((part) => `<label class="fhint" style="display:flex;gap:6px;align-items:center;margin-top:3px"><span style="min-width:96px">${esc(part.expiry)} (${part.held})</span><input class="ccc-split-qty" type="number" min="0" max="${part.held}" step="any" value="${part.qty}" data-date="${esc(part.expiry)}" style="width:72px" ${disabled ? 'disabled' : ''} data-inputact="ccCrashResponsePreview"></label>`).join('');
  return `<div class="ccc-split" style="margin-top:6px"><div class="fhint" style="color:var(--or,#e67e22)">الدفعة ${esc(date)} لا تحتوي إلا على ${have} من ${num(reportedQty)} المبلّغ عنها — وزّع الكمية على الدفعات التي أُخذت منها فعلاً.<br/>Batch ${esc(date)} holds only ${have} of the ${num(reportedQty)} reported — spread the quantity over the batches it was really taken from.</div>${rows}</div>`;
}

/* What the pharmacist typed, as [{ expiry, qty }] for the parts above zero. */
export function readSources(inputs) {
  return Array.from(inputs || []).map((input) => ({ expiry: dateKey(input.dataset && input.dataset.date), qty: num(input.value) })).filter((part) => part.qty > 0);
}

/* How many units each dated batch holds, by date — what the department's date picker listed. */
export function heldByDate(item) {
  const held = {};
  datedBatches(item).forEach((batch) => { const date = dateKey(batch.expiry); held[date] = (held[date] || 0) + num(batch.qty); });
  return held;
}

/* The per-date figures stored on a report row when the screen was drawn. A damaged value reads as
   "nothing held", which only means no note is shown. */
export function parseHeld(text) {
  try {
    const held = JSON.parse(text || '{}');
    return held && typeof held === 'object' ? held : {};
  } catch (error) {
    return {};
  }
}

/* Said to the department while it fills the report, when the date it picked holds less than the
   quantity it typed. A note, not a refusal: units may truly have come from several dates, and the
   pharmacy spreads them when it answers. '' when there is nothing to say. */
export function reportBatchHint(held, qty, date) {
  const key = dateKey(date);
  const have = num(held && held[key]);
  if (!key || !(num(qty) > 0) || have + 1e-6 >= num(qty)) return '';
  return `التاريخ ${key} فيه ${have} فقط وأنت تبلّغ عن ${num(qty)}. إذا استُخدمت وحدات من أكثر من تاريخ فلا مشكلة: ستوزّعها الصيدلية على الدفعات عند الرد. / Date ${key} holds only ${have} and you are reporting ${num(qty)}. If units came from more than one date that is fine: the pharmacy will assign them to the right batches when it answers.`;
}
