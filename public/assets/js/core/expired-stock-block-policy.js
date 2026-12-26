/* Blocking a department from ordering while its own inventory holds expired stock.

   The receive rule (request-receive-block-policy.js) makes a ward record the expiry
   dates of what it was sent. This is its other half: a ward that keeps stock past
   its date cannot order more until that stock has been dealt with. An expired
   batch on the shelf is the thing the expiry list exists to get rid of; ordering
   on top of it only adds to the pile.

   What counts as expired stock — a batch on the department's expiry list that
   - belongs to a medicine the department still lists (a leftover row for a
     medicine that was removed is nobody's stock);
   - carries a date strictly BEFORE today (a batch that expires today is still
     usable today);
   Quantity plays no part: departments do not enter quantities, so a dated batch is
   stock on the shelf. Deleting the date is how a department says it is gone.

   The pharmacy can still override per department, exactly as for the receive rule:
   `allow` lets the department order despite expired stock, `block` already stops
   it outright, and `auto` (the default) applies this rule. A department added
   tomorrow is covered without anyone configuring it.

   Pure: the readers are passed in, so the rule is tested without a page. */

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const SHOWN = 3;

function text(value) { return String(value == null ? '' : value).trim(); }

function dateOf(row) {
  const day = text(row && (row.date || row.expiry || row.expiryDate)).slice(0, 10);
  return DATE_ONLY.test(day) ? day : '';
}

/* Today as a calendar date in the device's own time zone. */
export function todayKey(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/* The expired batches of one department, oldest first:
   [{ medId, name, date, lot, qty }] */
export function findExpiredStock({ medicines = [], expiryRows = [], today = todayKey() } = {}) {
  const names = new Map();
  (Array.isArray(medicines) ? medicines : []).forEach((medicine) => {
    const id = text(medicine && medicine.id);
    if (id) names.set(id, text(medicine.name) || id);
  });
  return (Array.isArray(expiryRows) ? expiryRows : [])
    .map((row) => ({ row, date: dateOf(row), medId: text(row && row.medId) }))
    .filter(({ row, date, medId }) => date && date < today && names.has(medId))
    .map(({ row, date, medId }) => ({
      medId,
      name: names.get(medId),
      date,
      lot: text(row.lot || row.batch || row.batchNo || row.lotNo),
      qty: row.qty == null ? '' : row.qty,
    }))
    .sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : left.name.localeCompare(right.name)));
}

/* Reads one department through the app's own readers. */
export function expiredStockForDepartment(departmentId, {
  getExpiry = globalThis.getExpiry, getMeds = globalThis.getMeds, today,
} = {}) {
  const read = (fn) => (typeof fn === 'function' ? fn(departmentId) || [] : []);
  return findExpiredStock({ medicines: read(getMeds), expiryRows: read(getExpiry), today: today || todayKey() });
}

function listed(expired) {
  const names = [];
  expired.forEach((batch) => { if (names.indexOf(batch.name) < 0) names.push(batch.name); });
  return { shown: names.slice(0, SHOWN), more: Math.max(0, names.length - SHOWN) };
}

/* `mode` is the department's setting from request-receive-block-policy ('auto' |
   'allow' | 'block'); a manual block is reported by that policy, not here. */
export function deriveExpiredStockBlock({ expired = [], mode = 'auto' } = {}) {
  const items = Array.isArray(expired) ? expired : [];
  if (mode === 'allow') return { blocked: false, source: 'exception', items };
  if (!items.length) return { blocked: false, source: 'none', items };
  const { shown, more } = listed(items);
  /* The Arabic message, the medicine names (once, on a line of their own), then the
     English message: Arabic and English never share a line, which scrambles its order. */
  const names = shown.join(', ') + (more ? ` +${more}` : '');
  return {
    blocked: true,
    source: 'expired',
    items,
    names,
    reasonAr: 'لا يمكنكم إنشاء طلب جديد لوجود أصناف منتهية الصلاحية في مخزون القسم، وهي الأدوية الموضحة في الأسفل. أخرجوا الدفعات المنتهية من قائمة الصلاحية (احذفوا تاريخها) ثم حاولوا مرة أخرى.',
    reasonEn: 'You cannot create a new request while your inventory holds expired stock, listed in the medicines above. Remove the expired batches from your expiry list (delete the date), then try again.',
  };
}
