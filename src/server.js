import { randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { q, one, tx, migrate, getSettings, setSetting } from './db.js';
import {
  today, thisMonth, addMonths, monthName, dayName, rupees, ensureDues, flatLedgers, fundBalance, balanceSheet,
} from './money.js';
import { notify, emit, changed, openStream, closeStreams, initPush, flatUsers, admins, guards, residents } from './notify.js';
import { startJobs, overdueText } from './jobs.js';
import { helperRoutes, cameraRoutes } from './cameras.js';
import {
  Refused, hashPin, pinMatches, newPin, weakPin, cleanPhone, limit, forgive, startSession, endSession,
  userFor, endAllSessions, needsSetup, setupCode, sameText,
} from './auth.js';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
  });
  if (process.env.NODE_ENV === 'production') res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});
app.get('/healthz', (req, res) => res.json({ ok: true }));

const pub = fileURLToPath(new URL('../public', import.meta.url));
const apk = existsSync(`${pub}/app/konark-apartment.apk`) ? '/app/konark-apartment.apk' : null;
app.use(express.static(pub, {
  setHeaders: (res, path) => res.set('Cache-Control', /\.(woff2|png)$/.test(path) ? 'public, max-age=604800' : 'no-cache'),
}));
app.use('/api/helper', helperRoutes);   // the camera helper has its own key and sends pictures, not JSON
app.use('/api', express.json({ limit: '2mb' }));

/* ---------- checking what people send ---------- */
const bad = (msg) => { throw new Refused(400, msg); };
const text = (v, label, { max = 120, optional = false } = {}) => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (!s) return optional ? null : bad(`Enter ${label}.`);
  if (s.length > max) bad(`Keep ${label} under ${max} characters.`);
  return s;
};
const money = (v, label = 'an amount', { zero = false, negative = false } = {}) => {
  if (!Number.isSafeInteger(v) || Math.abs(v) > 1e11) bad(`Enter ${label} in rupees.`);
  if (!negative && v < 0) bad(`Enter ${label} of zero or more.`);
  if (!zero && v === 0) bad(`Enter ${label} more than zero.`);
  return v;
};
const pickOne = (v, list, label) => (list.includes(v) ? v : bad(`Choose ${label}.`));
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '') && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const pastDate = (v) => (!isDate(v) ? bad('Choose a date.') : v > today() ? bad('The date cannot be in the future.') : v < '2000-01-01' ? bad('Check the year in the date.') : v);
const monthOf = (v) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(v ?? '') ? v : bad('Choose a month.'));
const id = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : bad('That entry was not found.'); };
const pinOf = (v) => {
  if (!/^\d{6}$/.test(v ?? '')) bad('The PIN must be 6 digits.');
  if (weakPin(v)) bad('That PIN is too easy to guess. Avoid repeated digits and runs like 123456.');
  return v;
};
async function savePhoto(dataUrl, kind, userId, client) {
  if (!dataUrl) return null;
  const m = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl) ?? bad('That photo could not be read.');
  const b = Buffer.from(m[1], 'base64');
  const mime = b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.toString('latin1', 1, 4) === 'PNG' ? 'image/png'
    : b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : bad('That photo could not be read.');
  return (await one('INSERT INTO files (kind, mime, bytes, created_by) VALUES ($1,$2,$3,$4) RETURNING id', [kind, mime, b, userId], client)).id;
}
const flatById = async (v) => (await one('SELECT * FROM flats WHERE id=$1 AND active', [id(v)])) ?? bad('Choose a flat.');

/* ---------- who may call what ---------- */
app.use('/api', async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    const from = req.headers.origin;
    if (from && (!URL.canParse(from) || new URL(from).host !== req.headers.host)) throw new Refused(403, 'Open the app again and retry.');
    if (!req.is('application/json')) throw new Refused(415, 'Open the app again and retry.');
    req.body ??= {};
  }
  req.user = await userFor(req);
  next();
});
const may = (...roles) => (req, res, next) => {
  if (!req.user) throw new Refused(401, 'Sign in to continue.');
  if (req.user.must_change_pin) throw new Refused(403, 'Choose your own PIN first.');
  if (!roles.includes(req.user.role)) throw new Refused(403, 'Your account cannot do this.');
  next();
};
const admin = may('admin');
const resident = may('admin', 'owner');
const gate = may('guard', 'admin');
const everyone = may('admin', 'owner', 'guard');

cameraRoutes(app, { admin, everyone });

/* ---------- sign in ---------- */
app.get('/api/state', async (req, res) => {
  const s = await getSettings();
  res.json({
    setup: await needsSetup(), society: s.society_name, user: req.user, apk,
    today: today(), dueDay: s.due_day, camerasOpen: req.user ? req.user.role !== 'owner' || s.owners_see_cameras : undefined, suggestedStart: Number(today().slice(8)) > s.due_day ? addMonths(thisMonth(), 1) : thisMonth(),
    flats: (await needsSetup()) ? await q('SELECT id, code, type, side FROM flats ORDER BY floor, code') : undefined,
  });
});

app.post('/api/setup', async (req, res) => {
  const b = req.body;
  const gateKeeper = limit(`setup:${req.ip}`, 10, 60);
  if (!sameText(String(b.code ?? '').trim().toUpperCase(), (await setupCode()).toUpperCase())) {
    gateKeeper.hit();
    throw new Refused(403, 'That setup code is not right.');
  }
  const name = text(b.name, 'your name', { max: 60 });
  const phone = cleanPhone(b.phone) ?? bad('Enter a 10-digit mobile number.');
  const pin = await hashPin(pinOf(b.pin));
  const opening = money(b.openingBalance ?? 0, 'the money in hand', { zero: true });
  const start = monthOf(b.startMonth);
  if (start < addMonths(thisMonth(), -12) || start > addMonths(thisMonth(), 2)) bad('Choose a first month close to today.');
  const flat = b.flatId ? await flatById(b.flatId) : null;
  const user = await tx(async (c) => {
    await q('LOCK TABLE users IN EXCLUSIVE MODE', [], c);
    if (await one('SELECT 1 FROM users LIMIT 1', [], c)) throw new Refused(409, 'The app is already set up. Sign in instead.');
    await setSetting('opening_balance', opening, c);
    await setSetting('start_month', start, c);
    await q('UPDATE flats SET billing_from=$1', [start], c);
    return one(`INSERT INTO users (name, phone, role, flat_id, pin_hash, must_change_pin) VALUES ($1,$2,'admin',$3,$4,false) RETURNING id`,
      [name, phone, flat?.id ?? null, pin], c);
  });
  await ensureDues();
  await startSession(res, user.id);
  res.json({ ok: true });
});

app.post('/api/login', async (req, res) => {
  const phone = cleanPhone(req.body.phone) ?? bad('Enter a 10-digit mobile number.');
  const a = limit(`in:${phone}:${req.ip}`, 5, 15);
  const b = limit(`in:${phone}`, 20, 60);
  const u = await one('SELECT id, pin_hash FROM users WHERE phone=$1 AND active', [phone]);
  const ok = await pinMatches(String(req.body.pin ?? ''), u?.pin_hash ?? `${'0'.repeat(32)}:${'0'.repeat(64)}`);
  if (!u || !ok) { a.hit(); b.hit(); throw new Refused(401, 'The mobile number or PIN is not right.'); }
  forgive(`in:${phone}:${req.ip}`);
  await startSession(res, u.id);
  res.json({ ok: true });
});
app.post('/api/logout', async (req, res) => { await endSession(req, res); res.json({ ok: true }); });

app.post('/api/me/pin', async (req, res) => {
  if (!req.user) throw new Refused(401, 'Sign in to continue.');
  const guard = limit(`pin:${req.user.id}`, 5, 15);
  const u = await one('SELECT pin_hash FROM users WHERE id=$1', [req.user.id]);
  if (!(await pinMatches(String(req.body.current ?? ''), u.pin_hash))) { guard.hit(); throw new Refused(403, 'Your current PIN is not right.'); }
  const pin = pinOf(req.body.pin);
  if (pin === req.body.current) bad('Choose a PIN different from the current one.');
  await q('UPDATE users SET pin_hash=$1, must_change_pin=false WHERE id=$2', [await hashPin(pin), req.user.id]);
  await endAllSessions(req.user.id, req);
  res.json({ ok: true });
});

/* ---------- home ---------- */
const visitorCols = `v.id, v.name, v.phone, v.purpose, v.vehicle, v.photo_id, v.status, v.via, v.created_at, v.decided_at, v.entered_at, v.exited_at,
  v.flat_id, f.code AS flat, d.name AS decided_by`;
const visitorFrom = `FROM visitors v JOIN flats f ON f.id=v.flat_id LEFT JOIN users d ON d.id=v.decided_by`;

app.get('/api/home', resident, async (req, res) => {
  await ensureDues();
  const s = await getSettings();
  const ledgers = await flatLedgers();
  const month = thisMonth();
  const mine = ledgers.find((f) => f.id === req.user.flat_id) ?? null;
  const isAdmin = req.user.role === 'admin';
  const unread = (await one('SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND read_at IS NULL', [req.user.id])).n;
  res.json({
    month, dueDay: s.due_day, upiId: s.upi_id, upiName: s.upi_name || s.society_name, started: s.start_month,
    fund: await fundBalance(),
    flats: ledgers.map((f) => {
      const m = f.months.find((x) => x.month === month);
      return { id: f.id, code: f.code, floor: f.floor, side: f.side, type: f.type, status: m ? (m.status !== 'paid' && f.pendingPayment ? 'checking' : m.status) : 'none', overdue: f.overdue };
    }),
    mine: mine && {
      ...mine,
      pending: await q(`SELECT id, amount, method, reference, paid_on FROM payments WHERE flat_id=$1 AND status='pending' ORDER BY id`, [mine.id]),
    },
    waiting: req.user.flat_id ? await q(`SELECT ${visitorCols} ${visitorFrom} WHERE v.flat_id=$1 AND v.status='waiting' ORDER BY v.id`, [req.user.flat_id]) : [],
    unread,
    approvals: isAdmin ? {
      payments: await q(`SELECT p.id, p.amount, p.method, p.reference, p.paid_on, f.code AS flat, u.name AS by FROM payments p JOIN flats f ON f.id=p.flat_id JOIN users u ON u.id=p.submitted_by WHERE p.status='pending' ORDER BY p.id`),
      expenses: await q(`SELECT e.id, e.title, e.category, e.amount, e.spent_on, e.note, e.bill_id, f.code AS flat, u.name AS by FROM expenses e LEFT JOIN flats f ON f.id=e.paid_by_flat JOIN users u ON u.id=e.submitted_by WHERE e.status='pending' ORDER BY e.id`),
    } : null,
  });
});

/* ---------- shared accounts: every owner sees the same books ---------- */
app.get('/api/accounts', resident, async (req, res) => {
  await ensureDues();
  const s = await getSettings();
  const month = req.query.month ? monthOf(req.query.month) : thisMonth();
  const ledgers = await flatLedgers();
  res.json({
    ...(await balanceSheet(month)), fund: await fundBalance(), start: s.start_month, current: thisMonth(),
    dues: ledgers.map((f) => ({ id: f.id, code: f.code, people: f.people.map((p) => p.name), outstanding: f.outstanding, overdue: f.overdue, advance: f.advance, monthly: f.monthlyAmount, pending: f.pendingPayment, month: f.months.find((m) => m.month === month) ?? null })),
    mySubmissions: await q(`SELECT id, title, amount, status, reason, spent_on FROM expenses WHERE submitted_by=$1 AND status IN ('pending','rejected') ORDER BY id DESC LIMIT 10`, [req.user.id]),
  });
});

app.post('/api/payments', resident, async (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const flat = isAdmin && req.body.flatId ? await flatById(req.body.flatId) : await flatById(req.user.flat_id ?? bad('Your account is not linked to a flat.'));
  const amount = money(req.body.amount);
  const method = pickOne(req.body.method, ['upi', 'cash', 'bank'], 'how it was paid');
  const ref = text(req.body.reference, 'the reference', { max: 60, optional: true });
  const on = pastDate(req.body.paidOn);
  const p = await one(`INSERT INTO payments (flat_id, amount, method, reference, paid_on, status, submitted_by, decided_by, decided_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
  [flat.id, amount, method, ref, on, isAdmin ? 'confirmed' : 'pending', req.user.id, isAdmin ? req.user.id : null, isAdmin ? new Date() : null]);
  if (isAdmin) {
    await notify((await flatUsers(flat.id)).filter((u) => u !== req.user.id), { type: 'payment', title: 'Payment received', body: `${rupees(amount)} for flat ${flat.code} is recorded. Thank you.` });
  } else {
    await notify(await admins(), { type: 'payment', title: `Flat ${flat.code} says it has paid`, body: `${rupees(amount)} by ${method === 'upi' ? 'UPI' : method}${ref ? `, reference ${ref}` : ''}. Check and confirm.` });
  }
  changed('money');
  res.status(201).json({ id: p.id });
});

app.post('/api/payments/:id/:action', admin, async (req, res) => {
  const [from, to] = { confirm: ['pending', 'confirmed'], reject: ['pending', 'rejected'], void: ['confirmed', 'void'] }[req.params.action] ?? bad('Unknown action.');
  const reason = to === 'confirmed' ? null : text(req.body.reason, 'a reason', { max: 200 });
  const p = await one(`UPDATE payments SET status=$1, reason=$2, decided_by=$3, decided_at=now() WHERE id=$4 AND status=$5 RETURNING *`,
    [to, reason, req.user.id, id(req.params.id), from]) ?? bad('This payment was already handled.');
  const flat = await one('SELECT code FROM flats WHERE id=$1', [p.flat_id]);
  await notify((await flatUsers(p.flat_id)).filter((u) => u !== req.user.id), to === 'confirmed'
    ? { type: 'payment', title: 'Payment confirmed', body: `${rupees(p.amount)} for flat ${flat.code} is confirmed. Thank you.` }
    : { type: 'payment', title: to === 'void' ? 'Payment entry cancelled' : 'Payment not confirmed', body: `${rupees(p.amount)} for flat ${flat.code}: ${reason}` });
  changed('money');
  res.json({ ok: true });
});

export const CATEGORIES = ['Electricity', 'Water', 'Cleaning', 'Security', 'Lift', 'Repairs', 'Garden', 'Festival', 'Other'];
app.post('/api/expenses', resident, async (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const title = text(req.body.title, 'what the money was spent on', { max: 80 });
  const category = pickOne(req.body.category, CATEGORIES, 'a category');
  const amount = money(req.body.amount);
  const on = pastDate(req.body.spentOn);
  const note = text(req.body.note, 'the note', { max: 300, optional: true });
  // Owners can only claim what their own flat paid. The secretary can spend from the fund or record any flat's spending.
  const flat = isAdmin ? (req.body.paidByFlat ? await flatById(req.body.paidByFlat) : null)
    : await flatById(req.user.flat_id ?? bad('Your account is not linked to a flat.'));
  const e = await tx(async (c) => one(`INSERT INTO expenses (title, category, amount, spent_on, paid_by_flat, note, bill_id, status, submitted_by, decided_by, decided_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
  [title, category, amount, on, flat?.id ?? null, note, await savePhoto(req.body.bill, 'bill', req.user.id, c), isAdmin ? 'approved' : 'pending', req.user.id, isAdmin ? req.user.id : null, isAdmin ? new Date() : null], c));
  if (!isAdmin) {
    await notify(await admins(), { type: 'expense', title: `Flat ${flat.code} paid for something`, body: `${title}, ${rupees(amount)}. Approve it to adjust their maintenance.` });
  } else if (flat) {
    await notify((await flatUsers(flat.id)).filter((u) => u !== req.user.id), { type: 'expense', title: 'Adjusted in your maintenance', body: `${title}, ${rupees(amount)}, paid by flat ${flat.code}.` });
  }
  changed('money');
  res.status(201).json({ id: e.id });
});

app.post('/api/expenses/:id/:action', admin, async (req, res) => {
  const [from, to] = { approve: ['pending', 'approved'], reject: ['pending', 'rejected'], void: ['approved', 'void'] }[req.params.action] ?? bad('Unknown action.');
  const reason = to === 'approved' ? null : text(req.body.reason, 'a reason', { max: 200 });
  const e = await one(`UPDATE expenses SET status=$1, reason=$2, decided_by=$3, decided_at=now() WHERE id=$4 AND status=$5 RETURNING *`,
    [to, reason, req.user.id, id(req.params.id), from]) ?? bad('This expense was already handled.');
  if (e.submitted_by !== req.user.id) {
    await notify([e.submitted_by], to === 'approved'
      ? { type: 'expense', title: 'Expense approved', body: `${e.title}: ${rupees(e.amount)} is adjusted in your maintenance.` }
      : { type: 'expense', title: to === 'void' ? 'Expense cancelled' : 'Expense not approved', body: `${e.title}, ${rupees(e.amount)}: ${reason}` });
  }
  changed('money');
  res.json({ ok: true });
});

app.post('/api/incomes', admin, async (req, res) => {
  const r = await one('INSERT INTO incomes (title, amount, received_on, created_by) VALUES ($1,$2,$3,$4) RETURNING id',
    [text(req.body.title, 'where the money came from', { max: 80 }), money(req.body.amount), pastDate(req.body.receivedOn), req.user.id]);
  changed('money');
  res.status(201).json(r);
});
app.post('/api/incomes/:id/void', admin, async (req, res) => {
  await one(`UPDATE incomes SET status='void', reason=$1 WHERE id=$2 AND status='approved' RETURNING id`, [text(req.body.reason, 'a reason', { max: 200 }), id(req.params.id)]) ?? bad('This entry was already cancelled.');
  changed('money');
  res.json({ ok: true });
});

app.get('/api/files/:id', everyone, async (req, res) => {
  const f = await one('SELECT * FROM files WHERE id=$1', [id(req.params.id)]);
  let ok = f && (req.user.role === 'admin' || f.created_by === req.user.id);
  if (f && !ok && f.kind === 'bill') ok = req.user.role === 'owner';
  if (f && !ok && f.kind === 'visitor') {
    ok = req.user.role === 'guard' || !!(await one('SELECT 1 FROM visitors WHERE photo_id=$1 AND flat_id=$2', [f.id, req.user.flat_id]));
  }
  if (!ok) throw new Refused(404, 'That photo was not found.');
  res.set({ 'Content-Type': f.mime, 'Cache-Control': 'private, max-age=86400' }).send(f.bytes);
});

/* ---------- flats and people (secretary) ---------- */
app.get('/api/flats', admin, async (req, res) => {
  await ensureDues();
  res.json({ flats: await flatLedgers(), guards: await q(`SELECT id, name, phone FROM users WHERE active AND role='guard' ORDER BY name`) });
});
app.get('/api/flats/:id', admin, async (req, res) => {
  await ensureDues();
  const f = (await flatLedgers()).find((x) => x.id === id(req.params.id)) ?? bad('That flat was not found.');
  res.json({
    ...f,
    members: await q(`SELECT id, name, phone, role, must_change_pin FROM users WHERE active AND flat_id=$1 ORDER BY id`, [f.id]),
    history: await q(`SELECT 'payment' AS kind, id, amount, paid_on AS on, method AS label, reference AS note, status, reason FROM payments WHERE flat_id=$1
       UNION ALL SELECT 'expense', id, amount, spent_on, title, note, status, reason FROM expenses WHERE paid_by_flat=$1 ORDER BY 4 DESC, 2 DESC LIMIT 60`, [f.id]),
  });
});
app.patch('/api/flats/:id', admin, async (req, res) => {
  const f = await flatById(req.params.id);
  const b = req.body;
  const code = b.code === undefined ? f.code : text(b.code, 'the flat number', { max: 12 });
  if (code !== f.code && await one('SELECT 1 FROM flats WHERE code=$1', [code])) bad(`Flat ${code} already exists.`);
  await q('UPDATE flats SET code=$1, type=$2, monthly_amount=$3, opening_due=$4 WHERE id=$5', [
    code, b.type === undefined ? f.type : text(b.type, 'the flat type', { max: 30 }),
    b.monthlyAmount === undefined ? f.monthly_amount : b.monthlyAmount === null ? null : money(b.monthlyAmount, 'the monthly amount', { zero: true }),
    b.openingDue === undefined ? f.opening_due : money(b.openingDue, 'the old dues', { zero: true, negative: true }), f.id]);
  changed('money');
  res.json({ ok: true });
});
app.patch('/api/dues/:id', admin, async (req, res) => {
  await one('UPDATE dues SET amount=$1 WHERE id=$2 RETURNING id', [money(req.body.amount, 'the amount for this month', { zero: true }), id(req.params.id)]) ?? bad('That month was not found.');
  changed('money');
  res.json({ ok: true });
});

app.post('/api/members', admin, async (req, res) => {
  const role = pickOne(req.body.role, ['owner', 'guard', 'admin'], 'a role');
  const name = text(req.body.name, 'a name', { max: 60 });
  const phone = cleanPhone(req.body.phone) ?? bad('Enter a 10-digit mobile number.');
  const flat = role === 'owner' || req.body.flatId ? await flatById(req.body.flatId) : null;
  const old = await one('SELECT id, name, active FROM users WHERE phone=$1', [phone]);
  if (old?.active) bad(`${old.name} already uses this mobile number.`);
  const pin = newPin();
  const hash = await hashPin(pin);
  const u = old
    ? await one('UPDATE users SET name=$1, role=$2, flat_id=$3, pin_hash=$4, must_change_pin=true, active=true WHERE id=$5 RETURNING id', [name, role, role === 'guard' ? null : flat?.id ?? null, hash, old.id])
    : await one('INSERT INTO users (name, phone, role, flat_id, pin_hash) VALUES ($1,$2,$3,$4,$5) RETURNING id', [name, phone, role, role === 'guard' ? null : flat?.id ?? null, hash]);
  changed('people');
  res.status(201).json({ id: u.id, name, phone, pin, flat: flat?.code ?? null, apk });
});
app.post('/api/members/:id/reset-pin', admin, async (req, res) => {
  const pin = newPin();
  const u = await one('UPDATE users SET pin_hash=$1, must_change_pin=true WHERE id=$2 AND active RETURNING id, name, phone', [await hashPin(pin), id(req.params.id)]) ?? bad('That person was not found.');
  await endAllSessions(u.id);
  closeStreams(u.id);
  forgive(`in:${u.phone}`);
  res.json({ ...u, pin, apk });
});
app.post('/api/members/:id/remove', admin, async (req, res) => {
  const uid = id(req.params.id);
  if (uid === req.user.id) bad('You cannot remove yourself.');
  await one('UPDATE users SET active=false WHERE id=$1 AND active RETURNING id', [uid]) ?? bad('That person was already removed.');
  await endAllSessions(uid);
  await q('DELETE FROM push_subscriptions WHERE user_id=$1', [uid]);
  closeStreams(uid);
  changed('people');
  res.json({ ok: true });
});

app.get('/api/settings', admin, async (req, res) => {
  const s = await getSettings();
  res.json({ societyName: s.society_name, maintenanceAmount: s.maintenance_amount, dueDay: s.due_day, reminderEveryDays: s.reminder_every_days, openingBalance: s.opening_balance, startMonth: s.start_month, upiId: s.upi_id, upiName: s.upi_name, placeName: s.place_name, mapUrl: s.map_url, ownersSeeCameras: s.owners_see_cameras });
});
app.patch('/api/settings', admin, async (req, res) => {
  const b = req.body;
  const set = {
    society_name: text(b.societyName, 'the apartment name', { max: 60 }),
    maintenance_amount: money(b.maintenanceAmount, 'the monthly maintenance'),
    due_day: Number.isInteger(b.dueDay) && b.dueDay >= 1 && b.dueDay <= 28 ? b.dueDay : bad('Choose a last date between 1 and 28.'),
    reminder_every_days: Number.isInteger(b.reminderEveryDays) && b.reminderEveryDays >= 1 && b.reminderEveryDays <= 15 ? b.reminderEveryDays : bad('Choose reminders every 1 to 15 days.'),
    opening_balance: money(b.openingBalance, 'the opening balance', { zero: true }),
    upi_id: text(b.upiId, 'the UPI ID', { max: 80, optional: true }) ?? '',
    upi_name: text(b.upiName, 'the account name', { max: 60, optional: true }) ?? '',
    place_name: text(b.placeName, 'the name on Google Maps', { max: 80, optional: true }) ?? '',
    map_url: text(b.mapUrl, 'the map link', { max: 300, optional: true }) ?? '',
    owners_see_cameras: b.ownersSeeCameras === true,
  };
  if (set.map_url && !(URL.canParse(set.map_url) && set.map_url.startsWith('https://'))) bad('The map link must start with https://');
  if (set.upi_id && !/^[\w.-]+@[A-Za-z][\w.-]*$/.test(set.upi_id)) bad('A UPI ID looks like name@bank.');
  const before = await getSettings();
  await tx(async (c) => { for (const [k, v] of Object.entries(set)) await setSetting(k, v, c); });
  if (before.upi_id && before.upi_id !== set.upi_id) {
    await notify(await admins(), { type: 'notice', title: 'UPI ID changed', body: `${req.user.name} changed where maintenance is paid to: ${set.upi_id || 'none'}.` });
  }
  changed('money');
  res.json({ ok: true });
});

app.post('/api/reminders', admin, async (req, res) => {
  await ensureDues();
  const s = await getSettings();
  const only = req.body.flatId ? id(req.body.flatId) : null;
  const month = thisMonth();
  let flats = 0, people = 0;
  for (const f of await flatLedgers()) {
    if ((only && f.id !== only) || f.outstanding <= f.pendingPayment) continue;
    const users = await flatUsers(f.id);
    flats++; people += users.length;
    await notify(users, f.overdue ? overdueText(f, s.due_day)
      : { type: 'dues', title: `Maintenance for ${monthName(month)}`, body: `Please deposit ${rupees(f.outstanding)} by ${dayName(`${month}-${String(s.due_day).padStart(2, '0')}`)}.` });
  }
  if (!flats) bad('Nothing to remind about. Everyone has paid.');
  res.json({ flats, people });
});
app.post('/api/notices', admin, async (req, res) => {
  const title = text(req.body.title, 'a title', { max: 80 });
  const body = text(req.body.body, 'the message', { max: 500 });
  const to = [...await residents(), ...(req.body.guards ? await guards() : [])];
  await notify(to, { type: 'notice', title, body, link: '/alerts' });
  res.json({ people: to.length });
});

/* ---------- gate ---------- */
const PURPOSES = ['Guest', 'Delivery', 'Cab', 'Helper', 'Repair', 'Other'];
async function tellGate(v) {
  emit([...await guards(), ...await admins(), ...await flatUsers(v.flat_id)], 'visitor', { id: v.id, status: v.status });
}

app.get('/api/gate', gate, async (req, res) => {
  const day = today();
  res.json({
    purposes: PURPOSES,
    flats: await q(`SELECT f.id, f.code, f.floor, f.side, f.type,
        coalesce(json_agg(json_build_object('name', u.name, 'phone', u.phone) ORDER BY u.id) FILTER (WHERE u.id IS NOT NULL), '[]') AS people
      FROM flats f LEFT JOIN users u ON u.flat_id=f.id AND u.active WHERE f.active GROUP BY f.id ORDER BY f.floor, f.code`),
    open: await q(`SELECT ${visitorCols} ${visitorFrom} WHERE v.status IN ('waiting','approved') OR (v.status='denied' AND v.decided_at > now() - interval '10 minutes') ORDER BY v.id DESC`),
    inside: await q(`SELECT ${visitorCols} ${visitorFrom} WHERE v.status='inside' ORDER BY v.entered_at DESC`),
    expected: await q(`SELECT p.id, p.guest_name, p.purpose, p.regular, f.code AS flat FROM passes p JOIN flats f ON f.id=p.flat_id
      WHERE NOT p.cancelled AND p.valid_from <= $1 AND p.valid_until >= $1 AND (p.regular OR p.used_at IS NULL) ORDER BY f.code, p.guest_name`, [day]),
  });
});

app.get('/api/visitors', everyone, async (req, res) => {
  const before = req.query.before ? id(req.query.before) : 2 ** 31 - 1;
  const all = req.user.role !== 'owner';
  const list = await q(`SELECT ${visitorCols} ${visitorFrom} WHERE v.id < $1 AND ($2 OR v.flat_id=$3) ORDER BY v.id DESC LIMIT 40`, [before, all, req.user.flat_id]);
  const passes = req.user.flat_id ? await q(`SELECT id, guest_name, purpose, code, regular, valid_from, valid_until FROM passes
      WHERE flat_id=$1 AND NOT cancelled AND valid_until >= $2 AND (regular OR used_at IS NULL) ORDER BY valid_from, id`, [req.user.flat_id, today()]) : [];
  const s = await getSettings();
  res.json({ list, passes, purposes: PURPOSES, society: s.society_name, place: s.place_name, map: s.map_url });
});

app.post('/api/visitors', gate, async (req, res) => {
  const flat = await flatById(req.body.flatId);
  const name = text(req.body.name, "the visitor's name", { max: 60 });
  const phone = req.body.phone ? cleanPhone(req.body.phone) ?? bad("The visitor's mobile number must be 10 digits.") : null;
  const purpose = pickOne(req.body.purpose, PURPOSES, 'a reason for the visit');
  const vehicle = text(req.body.vehicle, 'the vehicle number', { max: 20, optional: true });
  const v = await tx(async (c) => one(`INSERT INTO visitors (flat_id, name, phone, purpose, vehicle, photo_id, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,'waiting',$7) RETURNING *`,
    [flat.id, name, phone, purpose, vehicle, await savePhoto(req.body.photo, 'visitor', req.user.id, c), req.user.id], c));
  const people = await flatUsers(flat.id);
  await notify(people.length ? people : await admins(), {
    type: 'visitor', title: `${name} is at the gate`,
    body: `${purpose} for flat ${flat.code}${vehicle ? `, vehicle ${vehicle}` : ''}. Allow entry?`, link: '/', data: { visitorId: v.id },
  });
  await tellGate(v);
  res.status(201).json({ id: v.id, asked: people.length });
});

async function decide(req, v, allow, via) {
  const done = await one(`UPDATE visitors SET status=$1, decided_by=$2, decided_at=now(), via=$3 WHERE id=$4 AND status='waiting' RETURNING *`,
    [allow ? 'approved' : 'denied', req.user.id, via, v.id]);
  if (!done) {
    const cur = await one('SELECT v.status, u.name FROM visitors v LEFT JOIN users u ON u.id=v.decided_by WHERE v.id=$1', [v.id]);
    throw new Refused(409, cur.status === 'cancelled' ? 'This visitor has already left.' : `${cur.name ?? 'Someone'} already answered this.`);
  }
  await q(`UPDATE notifications SET read_at=now() WHERE type='visitor' AND (data->>'visitorId')::int=$1 AND read_at IS NULL`, [v.id]);
  return done;
}
app.post('/api/visitors/:id/decision', resident, async (req, res) => {
  const v = await one('SELECT * FROM visitors WHERE id=$1', [id(req.params.id)]);
  if (!v || (v.flat_id !== req.user.flat_id && req.user.role !== 'admin')) throw new Refused(404, 'That visitor was not found.');
  if (typeof req.body.allow !== 'boolean') bad('Choose allow or deny.');
  const d = await decide(req, v, req.body.allow, 'app');
  const flat = await one('SELECT code FROM flats WHERE id=$1', [v.flat_id]);
  await notify(await guards(), {
    type: 'decision', title: d.status === 'approved' ? `Allow ${v.name}` : `Do not allow ${v.name}`,
    body: `Flat ${flat.code} said ${d.status === 'approved' ? 'yes' : 'no'}.`, data: { visitorId: v.id, allow: req.body.allow },
  });
  await tellGate(d);
  res.json({ status: d.status });
});
app.post('/api/visitors/:id/:action', gate, async (req, res) => {
  const v = await one('SELECT * FROM visitors WHERE id=$1', [id(req.params.id)]) ?? bad('That visitor was not found.');
  let out;
  if (req.params.action === 'phone-ok' || req.params.action === 'phone-no') {
    // The guard rang the flat because nobody answered in the app. The flat is told, so it stays honest.
    out = await decide(req, v, req.params.action === 'phone-ok', 'phone');
    await notify(await flatUsers(v.flat_id), { type: 'decision', title: `${v.name} was ${out.status === 'approved' ? 'allowed' : 'turned away'} by phone call`, body: `${req.user.name} at the gate recorded your answer. Tell the secretary if this is wrong.` });
  } else if (req.params.action === 'enter') {
    out = await one(`UPDATE visitors SET status='inside', entered_at=now() WHERE id=$1 AND status='approved' RETURNING *`, [v.id]) ?? bad('This visitor has not been allowed yet.');
    await notify(await flatUsers(v.flat_id), { type: 'entry', title: `${v.name} has come in`, body: `${v.purpose}, let in by ${req.user.name}.` });
  } else if (req.params.action === 'exit') {
    out = await one(`UPDATE visitors SET status='exited', exited_at=now() WHERE id=$1 AND status='inside' RETURNING *`, [v.id]) ?? bad('This visitor is not inside.');
  } else if (req.params.action === 'left') {
    out = await one(`UPDATE visitors SET status='cancelled' WHERE id=$1 AND status IN ('waiting','approved') RETURNING *`, [v.id]) ?? bad('This visitor was already handled.');
    await q(`UPDATE notifications SET read_at=now() WHERE type='visitor' AND (data->>'visitorId')::int=$1 AND read_at IS NULL`, [v.id]);
  } else throw new Refused(404, 'Unknown action.');
  await tellGate(out);
  res.json({ status: out.status });
});

/* ---------- guests the owner approves in advance ---------- */
app.post('/api/passes', resident, async (req, res) => {
  const flat = await flatById(req.user.flat_id ?? bad('Your account is not linked to a flat.'));
  const regular = req.body.regular === true;
  const from = isDate(req.body.date) && req.body.date >= today() && req.body.date <= `${addMonths(thisMonth(), 3)}-28` ? req.body.date : bad('Choose a date in the next three months.');
  const until = regular ? new Date(Date.parse(from) + 29 * 86400000).toISOString().slice(0, 10) : from;
  let code;
  do code = String(randomInt(100000, 1000000));
  while (await one('SELECT 1 FROM passes WHERE code=$1 AND valid_until >= $2 AND NOT cancelled', [code, today()]));
  const p = await one(`INSERT INTO passes (flat_id, guest_name, purpose, code, regular, valid_from, valid_until, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, code, guest_name, regular, valid_from, valid_until`,
    [flat.id, text(req.body.name, "the guest's name", { max: 60 }), pickOne(req.body.purpose, PURPOSES, 'a reason for the visit'), code, regular, from, until, req.user.id]);
  emit([...await guards(), ...await flatUsers(flat.id)], 'changed', { topic: 'gate' });
  const s = await getSettings();
  res.status(201).json({ ...p, flat: flat.code, society: s.society_name, place: s.place_name, map: s.map_url });
});
app.post('/api/passes/:id/cancel', resident, async (req, res) => {
  await one('UPDATE passes SET cancelled=true WHERE id=$1 AND flat_id=$2 RETURNING id', [id(req.params.id), req.user.flat_id]) ?? bad('That pass was not found.');
  emit(await guards(), 'changed', { topic: 'gate' });
  res.json({ ok: true });
});
app.post('/api/passes/use', gate, async (req, res) => {
  const tries = limit(`pass:${req.user.id}`, 15, 15);
  const day = today();
  const v = await tx(async (c) => {
    const p = await one(`SELECT * FROM passes WHERE code=$1 AND NOT cancelled AND valid_from <= $2 AND valid_until >= $2 AND (regular OR used_at IS NULL) FOR UPDATE`, [String(req.body.code ?? ''), day], c);
    if (!p) { tries.hit(); throw new Refused(404, 'This code is not valid today. Ask the visitor to check it, or add them as a new visitor.'); }
    await q('UPDATE passes SET used_at=now() WHERE id=$1', [p.id], c);
    return one(`INSERT INTO visitors (flat_id, name, purpose, pass_id, status, via, created_by, decided_by, decided_at, entered_at) VALUES ($1,$2,$3,$4,'inside','pass',$5,$6,now(),now()) RETURNING *`,
      [p.flat_id, p.guest_name, p.purpose, p.id, req.user.id, p.created_by], c);
  });
  const flat = await one('SELECT code FROM flats WHERE id=$1', [v.flat_id]);
  await notify(await flatUsers(v.flat_id), { type: 'entry', title: `${v.name} has come in`, body: 'They used the entry code you shared.' });
  await tellGate(v);
  res.json({ name: v.name, flat: flat.code });
});

/* ---------- alerts ---------- */
app.get('/api/notifications', everyone, async (req, res) => {
  res.json({ list: await q('SELECT id, type, title, body, link, data, read_at, created_at FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 60', [req.user.id]) });
});
app.post('/api/notifications/read', everyone, async (req, res) => {
  await q(`UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL`, [req.user.id]);
  res.json({ ok: true });
});
app.get('/api/stream', everyone, async (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 4000\n\n');
  // Catch up on anything missed while the phone was offline (last 15 minutes of gate requests, everything else from the last id).
  const last = Number(req.headers['last-event-id'] ?? req.query.after);
  if (Number.isInteger(last) && last > 0) {
    for (const n of await q(`SELECT id, type, title, body, link, data, created_at FROM notifications WHERE user_id=$1 AND id>$2
        AND (type <> 'visitor' OR (read_at IS NULL AND created_at > now() - interval '15 minutes')) ORDER BY id LIMIT 50`, [req.user.id, last])) {
      res.write(`id: ${n.id}\nevent: notification\ndata: ${JSON.stringify(n)}\n\n`);
    }
  } else {
    const n = await one('SELECT max(id) AS id FROM notifications WHERE user_id=$1', [req.user.id]);
    res.write(`id: ${n.id ?? 0}\nevent: hello\ndata: {}\n\n`);
  }
  openStream(req.user.id, res);
});
let pushKey;
app.get('/api/push/key', everyone, (req, res) => res.json({ key: pushKey }));
app.post('/api/push/subscribe', everyone, async (req, res) => {
  const s = req.body;
  // Only the browsers' own push services, so the server can't be pointed at other addresses.
  const host = typeof s.endpoint === 'string' && URL.canParse(s.endpoint) && s.endpoint.startsWith('https://') ? new URL(s.endpoint).hostname : '';
  if (!/(^|\.)(googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/.test(host) || s.endpoint.length > 1000 || typeof s.keys?.p256dh !== 'string' || typeof s.keys?.auth !== 'string') bad('Alerts could not be turned on.');
  await q(`INSERT INTO push_subscriptions (endpoint, user_id, keys) VALUES ($1,$2,$3) ON CONFLICT (endpoint) DO UPDATE SET user_id=$2, keys=$3`,
    [s.endpoint, req.user.id, JSON.stringify({ p256dh: s.keys.p256dh, auth: s.keys.auth })]);
  res.json({ ok: true });
});
app.post('/api/push/unsubscribe', everyone, async (req, res) => {
  await q('DELETE FROM push_subscriptions WHERE endpoint=$1 AND user_id=$2', [String(req.body.endpoint ?? ''), req.user.id]);
  res.json({ ok: true });
});

app.use('/api', (req, res) => { throw new Refused(404, 'That page was not found.'); });
app.get(/.*/, (req, res) => res.set('Cache-Control', 'no-cache').sendFile('index.html', { root: pub }));

app.use((err, req, res, next) => {
  const status = err.status ?? err.statusCode ?? 500;
  if (status >= 500 && !(err instanceof Refused)) console.error(err);
  if (res.headersSent) return res.end();
  res.status(status).json({ error: err instanceof Refused ? err.message : status === 413 ? 'That photo is too large.' : status >= 500 ? 'Something went wrong on the server. Try again in a minute.' : 'That request could not be read.' });
});

export async function start(port = Number(process.env.PORT) || 3000) {
  await migrate();
  pushKey = await initPush();
  if (await needsSetup()) console.log(`First-time setup is open. Setup code: ${process.env.SETUP_CODE ? '(the SETUP_CODE variable)' : await setupCode()}`);
  if (process.env.NODE_ENV !== 'test') startJobs();
  return new Promise((ok) => { const s = app.listen(port, '0.0.0.0', () => { console.log(`Konark Apartment is running on port ${port}`); ok(s); }); });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  start().then((s) => process.on('SIGTERM', () => { s.closeAllConnections?.(); s.close(() => process.exit(0)); }));
}
