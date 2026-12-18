import { q, one, getSettings } from './db.js';
import { ensureDues, flatLedgers, today, hourNow, thisMonth, dueDate, dayName, monthName, rupees } from './money.js';
import { notify, flatUsers, admins } from './notify.js';

const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

export function overdueText(flat, dueDay) {
  const late = flat.months.filter((m) => m.status === 'overdue');
  const which = late.length === 1 && !flat.arrearsLeft ? ` for ${monthName(late[0].month)}` : '';
  const last = late.length ? ` The last date was ${dayName(dueDate(late.at(-1).month, dueDay))}.` : '';
  return {
    type: 'dues',
    title: `Maintenance overdue: flat ${flat.code}`,
    body: `Please deposit ${rupees(flat.overdue)}${which}.${last}`,
    link: '/',
  };
}

/** Claims today's slot so the same reminder is never sent twice. */
const claim = async (flatId, kind) => !!(await one(
  'INSERT INTO reminder_log (flat_id, kind, sent_on) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING flat_id',
  [flatId, kind, today()]));

/**
 * Runs through the day. From 9 am to 8 pm India time:
 *  - three days before the due date, a gentle heads-up to flats that have not paid
 *  - from the day after the due date, a warning, repeated every few days until paid
 */
export async function runReminders() {
  const s = await getSettings();
  if (!s.start_month) return;
  await ensureDues();
  const h = hourNow();
  if (h < 9 || h >= 20) return;

  const date = today();
  const month = thisMonth();
  const due = dueDate(month, s.due_day);
  let warned = 0;

  for (const flat of await flatLedgers()) {
    const current = flat.months.find((m) => m.month === month);

    if (flat.overdue > flat.pendingPayment) {
      const last = await one(`SELECT max(sent_on) AS d FROM reminder_log WHERE flat_id=$1 AND kind='overdue'`, [flat.id]);
      const newlyLate = current?.status === 'overdue' && (!last.d || last.d <= due);
      if (newlyLate || !last.d || daysBetween(last.d, date) >= s.reminder_every_days) {
        if (await claim(flat.id, 'overdue')) { await notify(await flatUsers(flat.id), overdueText(flat, s.due_day)); warned++; }
      }
    } else if (current?.status === 'due' && flat.pendingPayment < current.left && daysBetween(date, due) <= 3) {
      const sent = await one(`SELECT 1 FROM reminder_log WHERE flat_id=$1 AND kind='upcoming' AND sent_on >= $2`, [flat.id, `${month}-01`]);
      if (!sent && await claim(flat.id, 'upcoming')) {
        await notify(await flatUsers(flat.id), {
          type: 'dues', title: `Maintenance for ${monthName(month)}`,
          body: `${rupees(current.left)} is due by ${dayName(due)}.`, link: '/',
        });
      }
    }
  }
  if (warned) {
    await notify(await admins(), {
      type: 'dues', title: 'Payment warnings sent',
      body: `${warned} ${warned === 1 ? 'flat has' : 'flats have'} not paid and ${warned === 1 ? 'was' : 'were'} reminded today.`, link: '/flats',
    });
  }
}

export function startJobs() {
  const run = () => runReminders().catch((e) => console.error('Reminder job failed:', e));
  run();
  setInterval(run, 15 * 60 * 1000);
  setInterval(() => {
    q('DELETE FROM sessions WHERE expires_at < now()').catch(() => {});
    // Visitor photos are only needed for a short while; clear them after 60 days.
    q(`WITH old AS (SELECT id FROM files WHERE kind='visitor' AND created_at < now() - interval '60 days'),
            cut AS (UPDATE visitors SET photo_id=NULL WHERE photo_id IN (SELECT id FROM old))
       SELECT 1`).then(() => q(`DELETE FROM files f WHERE kind='visitor' AND created_at < now() - interval '60 days'
            AND NOT EXISTS (SELECT 1 FROM visitors v WHERE v.photo_id=f.id)`)).catch((e) => console.error(e.message));
  }, 6 * 3600 * 1000);
}
