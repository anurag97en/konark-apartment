import { q, one, pool, getSettings } from './db.js';

/* ---------- dates, always in India time ---------- */
const ist = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
const istHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false });

let fakeNow = null;
export const setClock = (iso) => { fakeNow = iso ? new Date(iso) : null; };   // used by the tests only
export const now = () => fakeNow ?? new Date();
export const today = () => ist.format(now());
export const hourNow = () => Number(istHour.format(now())) % 24;
export const thisMonth = () => today().slice(0, 7);

export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}
export function monthsBetween(from, to) {
  const out = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}
export const dueDate = (month, dueDay) => `${month}-${String(dueDay).padStart(2, '0')}`;

const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (m) => `${NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const dayName = (d) => `${Number(d.slice(8, 10))} ${NAMES[Number(d.slice(5, 7)) - 1]}`;
export const rupees = (paise) => '₹' + new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2,
}).format(paise / 100);

/* ---------- maintenance ---------- */

/**
 * Money received settles the oldest month first. Anything left over is an advance.
 * credits = confirmed payments + approved expenses the owner paid for the society.
 */
export function settle({ openingDue, dues, credits, dueDay, date }) {
  let pot = credits + Math.max(0, -openingDue);
  const months = [];
  const take = (amount) => { const used = Math.min(pot, amount); pot -= used; return used; };

  const arrears = Math.max(0, openingDue);
  const arrearsPaid = take(arrears);
  for (const d of [...dues].sort((a, b) => a.month.localeCompare(b.month))) {
    const paid = take(d.amount);
    const left = d.amount - paid;
    const late = date > dueDate(d.month, dueDay);
    months.push({
      id: d.id, month: d.month, amount: d.amount, paid, left,
      status: left === 0 ? 'paid' : late ? 'overdue' : 'due',
    });
  }
  const overdue = (arrears - arrearsPaid) + months.filter((m) => m.status === 'overdue').reduce((s, m) => s + m.left, 0);
  const outstanding = (arrears - arrearsPaid) + months.reduce((s, m) => s + m.left, 0);
  return { months, arrearsLeft: arrears - arrearsPaid, overdue, outstanding, advance: pot };
}

/** Makes sure every active flat has a maintenance entry for each month up to now. */
export async function ensureDues(client = pool) {
  const s = await getSettings(client);
  if (!s.start_month) return;
  const flats = await q('SELECT * FROM flats WHERE active', [], client);
  for (const f of flats) {
    const amount = f.monthly_amount ?? s.maintenance_amount;
    if (!amount) continue;
    for (const m of monthsBetween(f.billing_from ?? s.start_month, thisMonth())) {
      await q('INSERT INTO dues (flat_id, month, amount) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [f.id, m, amount], client);
    }
  }
}

/** Every flat with its settled months, owners' names and what it still owes. */
export async function flatLedgers() {
  const s = await getSettings();
  const [flats, dues, pays, exps, pend, people] = await Promise.all([
    q('SELECT * FROM flats WHERE active ORDER BY floor, code'),
    q('SELECT * FROM dues'),
    q(`SELECT flat_id, sum(amount) AS total FROM payments WHERE status='confirmed' GROUP BY 1`),
    q(`SELECT paid_by_flat AS flat_id, sum(amount) AS total FROM expenses WHERE status='approved' AND paid_by_flat IS NOT NULL GROUP BY 1`),
    q(`SELECT flat_id, sum(amount) AS total FROM payments WHERE status='pending' GROUP BY 1`),
    q(`SELECT id, name, flat_id FROM users WHERE active AND flat_id IS NOT NULL ORDER BY id`),
  ]);
  const sum = (rows, id) => rows.find((r) => r.flat_id === id)?.total ?? 0;
  return flats.map((f) => ({
    id: f.id, code: f.code, floor: f.floor, side: f.side, type: f.type,
    monthlyAmount: f.monthly_amount ?? s.maintenance_amount,
    openingDue: f.opening_due,
    people: people.filter((p) => p.flat_id === f.id).map((p) => ({ id: p.id, name: p.name })),
    pendingPayment: sum(pend, f.id),
    ...settle({
      openingDue: f.opening_due,
      dues: dues.filter((d) => d.flat_id === f.id),
      credits: sum(pays, f.id) + sum(exps, f.id),
      dueDay: s.due_day, date: today(),
    }),
  }));
}

/* ---------- society fund ---------- */

/** Cash in hand at the end of `until` (or before it, when exclusive). */
export async function fundBalance(until = null) {
  const s = await getSettings();
  const lim = until ?? '9999-12-31';
  const r = await one(`SELECT
      (SELECT coalesce(sum(amount),0) FROM payments WHERE status='confirmed' AND paid_on < $1::date) AS paid,
      (SELECT coalesce(sum(amount),0) FROM incomes  WHERE status='approved'  AND received_on < $1::date) AS other,
      (SELECT coalesce(sum(amount),0) FROM expenses WHERE status='approved'  AND paid_by_flat IS NULL AND spent_on < $1::date) AS spent`, [lim]);
  return s.opening_balance + r.paid + r.other - r.spent;
}

export async function balanceSheet(month) {
  const from = `${month}-01`;
  const to = `${addMonths(month, 1)}-01`;
  const [opening, pays, incomes, expenses] = await Promise.all([
    fundBalance(from),
    q(`SELECT p.id, p.amount, p.method, p.paid_on, f.code FROM payments p JOIN flats f ON f.id=p.flat_id
       WHERE p.status='confirmed' AND p.paid_on >= $1 AND p.paid_on < $2 ORDER BY p.paid_on, p.id`, [from, to]),
    q(`SELECT id, title, amount, received_on FROM incomes WHERE status='approved' AND received_on >= $1 AND received_on < $2 ORDER BY received_on, id`, [from, to]),
    q(`SELECT e.id, e.title, e.category, e.amount, e.spent_on, e.note, e.bill_id, f.code AS paid_by, u.name AS added_by
       FROM expenses e LEFT JOIN flats f ON f.id=e.paid_by_flat JOIN users u ON u.id=e.submitted_by
       WHERE e.status='approved' AND e.spent_on >= $1 AND e.spent_on < $2 ORDER BY e.spent_on, e.id`, [from, to]),
  ]);
  const total = (rows) => rows.reduce((t, r) => t + r.amount, 0);
  const received = total(pays);
  const other = total(incomes);
  const spentTotal = total(expenses);
  const ownerPaid = total(expenses.filter((e) => e.paid_by));
  const cats = {};
  for (const e of expenses) cats[e.category] = (cats[e.category] ?? 0) + e.amount;
  return {
    month, opening, received, other, ownerPaid, spentTotal,
    closing: opening + received + other - (spentTotal - ownerPaid),
    categories: Object.entries(cats).map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount),
    payments: pays, incomes, expenses,
  };
}
