/* Whether one line of a pharmacy's answer to a crash-cart report can be saved.

   A department reports what it used from a sealed cart; the pharmacy answers
   each line with what it is putting back and from which batch. Every refusal
   below exists because the alternative leaves a cart whose recorded contents do
   not match what is in it:

   A quantity must come off a real batch. When the cart has dated batches, the
   pharmacist has to say which one — and that batch has to hold enough. Deducting
   from "somewhere" is how a cart's expiry record stops matching its contents.

   An item with NO dated batches is the exception, and it has to be: those items
   exist from before batches were recorded at all, and demanding a batch that
   cannot be named left the pharmacist unable to answer the report — the same
   dead end the batch picker was added to remove. The quantity comes off the
   item's own count, which the result checks below still bound.

   Replacements need an expiry, are never negative, and can never take the item
   past its approved standard — the cart's standard is the count the next
   inspection is checked against.

   A report whose consumption was already deducted at reporting time removes
   nothing more. Otherwise the same units come off twice and the cart reads
   short.

   A line can also name SEVERAL batches (`plan.sources`, [{ expiry, qty }]) when
   the quantity really came from more than one date — a cart holding the same
   medicine under two dates, and a report of two units against a date that holds
   one. Each part has to fit its own batch and the parts have to add up to what
   was reported. Without `sources` everything above applies unchanged.

   Lifted out of a DOM handler in modules/80. It returns the resulting quantity
   alongside the message, so the screen can show a pharmacist the number their
   line will produce before they commit to it. */

function num(value) { const n = Number(value); return Number.isFinite(n) ? n : 0; }

const EPSILON = 1e-6;

export function crashResponseRowIssue(plan, {
  present = 0,
  standard = 0,
  alreadyDeducted = false,
  datedBatchCount = 0,
  quantityAtExpiry = 0,
  quantityAtDate = () => 0,
} = {}) {
  const reported = num(plan && plan.reportedQty);
  const replacing = num(plan && plan.qty);
  const removing = alreadyDeducted ? 0 : num(plan && plan.removeQty);
  const result = num(present) - removing + replacing;
  const unavailable = !!(plan && plan.unavailable);
  const sources = Array.isArray(plan && plan.sources) ? plan.sources.filter((part) => num(part && part.qty) > 0) : [];
  const splitting = sources.length > 0 && !unavailable && !alreadyDeducted;

  let error = splitting ? splitIssue(sources, reported, quantityAtDate) : '';
  if (error) {
    /* a refused split is reported as it is */
  } else if (!splitting && !unavailable && !alreadyDeducted && !(plan && plan.sourceExpiry) && reported > 0 && datedBatchCount > 0) {
    error = 'Choose the batch this quantity is deducted from. / اختر الدفعة التي تُخصم منها الكمية.';
  } else if (!splitting && !unavailable && !alreadyDeducted && datedBatchCount > 0 && reported > 0 && quantityAtExpiry < reported) {
    error = 'The reported expiry no longer has enough quantity to deduct.';
  } else if (!splitting && !unavailable && !alreadyDeducted && datedBatchCount > 0 && reported === 0 && removing > 0 && quantityAtExpiry < removing) {
    error = 'Selected batch does not have enough quantity. / الدفعة المحددة لا تحتوي على كمية كافية.';
  } else if (replacing < 0) {
    error = 'Replacement quantity cannot be negative.';
  } else if (!unavailable && replacing > 0 && !(plan && plan.expiry)) {
    error = 'Every replacement quantity requires an expiry date.';
  } else if (result < 0) {
    error = 'Resulting quantity cannot be negative.';
  } else if (result > num(standard) + EPSILON) {
    error = 'Result ' + result + ' exceeds standard ' + num(standard) + '.';
  }

  return { error, result, removing, replacing };
}

function splitIssue(sources, reported, quantityAtDate) {
  const total = sources.reduce((sum, part) => sum + num(part.qty), 0);
  if (Math.abs(total - reported) > EPSILON) {
    return 'The quantities taken from each batch add up to ' + total + ', but ' + reported + ' was reported. / مجموع الكميات من الدفعات ' + total + ' بينما المبلّغ عنه ' + reported + '.';
  }
  const over = sources.find((part) => num(part.qty) > num(quantityAtDate(part.expiry)) + EPSILON);
  if (over) {
    return 'Batch ' + dateKey(over.expiry) + ' holds only ' + num(quantityAtDate(over.expiry)) + '. / الدفعة ' + dateKey(over.expiry) + ' لا تحتوي إلا على ' + num(quantityAtDate(over.expiry)) + '.';
  }
  return '';
}

/* The quantity a cart item is holding now. An item marked out of stock with no
   count recorded holds none — not "as many as the standard says". */
export function itemPresent(item) {
  if (item && item.stockStatus === 'out_of_stock' && item.present == null) return 0;
  return num(item && item.present != null ? item.present : item && item.qty);
}

export function itemStandard(item) { return num(item && item.qty); }

export function dateKey(value) { return String(value || '').slice(0, 10); }

/* Only batches that carry both a date and a quantity can be deducted from. */
export function datedBatches(item) {
  return ((item && item.batches) || []).filter((batch) => dateKey(batch.expiry) && num(batch.qty) > 0);
}

export function quantityAtExpiry(item, date) {
  return datedBatches(item)
    .filter((batch) => dateKey(batch.expiry) === dateKey(date))
    .reduce((sum, batch) => sum + num(batch.qty), 0);
}

/* True when the date a department reported no longer holds the quantity it
   reported — the case the pharmacist has to spread over other batches. */
export function reportedBatchFallsShort(item, reportedExpiry, reportedQty) {
  return !!dateKey(reportedExpiry) && datedBatches(item).length > 0
    && quantityAtExpiry(item, reportedExpiry) + EPSILON < num(reportedQty);
}

/* A starting point for that spread: the reported date first, up to what it
   holds, then the earliest remaining dates — the order a pharmacy would take
   them in anyway. The pharmacist can change every figure; this only saves
   typing. Returns one row per dated batch date, quantity 0 where none is taken,
   so the screen can show every date the cart holds. */
export function suggestSplit(item, reportedExpiry, reportedQty) {
  const held = new Map();
  datedBatches(item).forEach((batch) => {
    const date = dateKey(batch.expiry);
    held.set(date, (held.get(date) || 0) + num(batch.qty));
  });
  const first = dateKey(reportedExpiry);
  const order = Array.from(held.keys()).sort((a, b) => (a === first ? -1 : b === first ? 1 : a.localeCompare(b)));
  let left = num(reportedQty);
  return order.map((expiry) => {
    const take = Math.max(0, Math.min(left, held.get(expiry)));
    left -= take;
    return { expiry, held: held.get(expiry), qty: take };
  });
}
