import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.SETUP_CODE = 'TESTCODE';
const { start } = await import('../src/server.js');
const { setClock, settle } = await import('../src/money.js');
const { runReminders } = await import('../src/jobs.js');
const { pool, q, one } = await import('../src/db.js');

let server, base;
const R = (n) => n * 100;

class Phone {
  async call(method, path, body, headers = {}) {
    const r = await fetch(base + path, {
      method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), cookie: this.cookie ?? '', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const c = r.headers.get('set-cookie');
    if (c) this.cookie = c.split(';')[0];
    return { status: r.status, body: await r.json().catch(() => null) };
  }
  get(p) { return this.call('GET', p); }
  post(p, b = {}) { return this.call('POST', p, b); }
  patch(p, b) { return this.call('PATCH', p, b); }
  async ok(p, b) { const r = b ? await this.post(p, b) : await this.get(p); assert.ok(r.status < 300, `${p} -> ${r.status} ${JSON.stringify(r.body)}`); return r.body; }
}
const sec = new Phone(), ravi = new Phone(), meena = new Phone(), guard = new Phone(), stranger = new Phone();
const flat = {};
const alerts = async (p) => (await p.ok('/api/notifications')).list;

async function join(phone, member) {
  const m = await sec.ok('/api/members', member);
  await phone.ok('/api/login', { phone: member.phone, pin: m.pin });
  assert.equal((await phone.get('/api/home')).status, 403, 'must choose own PIN before using the app');
  await phone.ok('/api/me/pin', { current: m.pin, pin: '482915' });
  return m;
}

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  setClock('2026-12-05T06:00:00Z');
  server = await start(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.closeAllConnections(); server.close(); await pool.end(); });

test('setup needs the right code and works only once', async () => {
  const s = await stranger.ok('/api/state');
  assert.equal(s.setup, true);
  assert.equal(s.flats.length, 13);
  assert.equal(s.flats.filter((f) => f.type === '2 BHK').length, 6);
  assert.equal(s.flats.filter((f) => f.type === '1 BHK').length, 6);
  for (const f of s.flats) flat[f.code] = f.id;
  const form = { name: 'Asha Secretary', phone: '+91 98765 43210', pin: '739164', startMonth: '2026-12', openingBalance: R(5000), flatId: flat['101'] };
  assert.equal((await stranger.post('/api/setup', { ...form, code: 'WRONG' })).status, 403);
  assert.equal((await stranger.post('/api/setup', { ...form, code: 'TESTCODE', pin: '123456' })).status, 400);
  await sec.ok('/api/setup', { ...form, code: 'testcode' });
  assert.equal((await stranger.post('/api/setup', { ...form, phone: '9876500000', code: 'TESTCODE' })).status, 409);
});

test('members join with a one-time PIN', async () => {
  await join(ravi, { role: 'owner', name: 'Ravi', phone: '9000000201', flatId: flat['201'] });
  await join(meena, { role: 'owner', name: 'Meena', phone: '9000000302', flatId: flat['302'] });
  await join(guard, { role: 'guard', name: 'Gopal', phone: '9000000999' });
  assert.equal((await sec.post('/api/members', { role: 'owner', name: 'Dup', phone: '9000000201', flatId: flat['202'] })).status, 400);
});

test('people can only do what their role allows', async () => {
  assert.equal((await stranger.get('/api/accounts')).status, 401);
  for (const p of ['/api/accounts', '/api/home', '/api/flats', '/api/settings']) assert.equal((await guard.get(p)).status, 403, `guard ${p}`);
  for (const p of ['/api/flats', '/api/settings', '/api/gate']) assert.equal((await ravi.get(p)).status, 403, `owner ${p}`);
  assert.equal((await ravi.post('/api/members', { role: 'admin', name: 'X', phone: '9000000000' })).status, 403);
  assert.equal((await ravi.post('/api/incomes', { title: 'x', amount: 1, receivedOn: '2026-12-01' })).status, 403);
  assert.equal((await ravi.post('/api/notices', { title: 'x', body: 'y' })).status, 403);
  assert.equal((await sec.call('POST', '/api/notices', { title: 'x', body: 'y' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await sec.call('POST', '/api/notices', { title: 'x', body: 'y' }, { origin: 'null' })).status, 403);
});

test('every flat owes 1,000 for the month, 13,000 in all', async () => {
  const a = await ravi.ok('/api/accounts');
  assert.equal(a.dues.length, 13);
  assert.equal(a.dues.reduce((t, f) => t + f.outstanding, 0), R(13000));
  assert.equal(a.fund, R(5000));
  assert.ok(a.dues.every((f) => f.month.status === 'due'));
  assert.ok(!JSON.stringify(a).includes('9876543210'), "owners do not see each other's phone numbers");
});

test('an owner payment counts only after the secretary confirms', async () => {
  const { id } = await ravi.ok('/api/payments', { amount: R(1000), method: 'upi', reference: 'UTR1', paidOn: '2026-12-05', flatId: flat['302'] });
  let a = await meena.ok('/api/accounts');
  assert.equal(a.fund, R(5000));
  assert.equal(a.dues.find((f) => f.code === '201').pending, R(1000), 'always recorded against their own flat');
  assert.equal((await ravi.post(`/api/payments/${id}/confirm`)).status, 403);
  await sec.ok(`/api/payments/${id}/confirm`, {});
  assert.equal((await sec.post(`/api/payments/${id}/confirm`, {})).status, 400, 'cannot confirm twice');
  a = await meena.ok('/api/accounts');
  assert.equal(a.fund, R(6000));
  assert.equal(a.dues.find((f) => f.code === '201').month.status, 'paid');
  assert.ok((await alerts(ravi)).some((n) => n.title === 'Payment confirmed'));
});

test('an expense paid by an owner reduces their maintenance, not the fund', async () => {
  const { id } = await meena.ok('/api/expenses', { title: 'Plumber for tank', category: 'Repairs', amount: R(400), spentOn: '2026-12-04', paidByFlat: flat['101'] });
  assert.equal((await ravi.ok('/api/accounts')).spentTotal, 0, 'waits for approval');
  await sec.ok(`/api/expenses/${id}/approve`, {});
  const a = await ravi.ok('/api/accounts');
  const m = a.dues.find((f) => f.code === '302');
  assert.equal(m.outstanding, R(600));
  assert.equal(a.fund, R(6000));
  assert.equal(a.spentTotal, R(400));
  assert.equal(a.ownerPaid, R(400));
  assert.equal(a.expenses[0].paid_by, '302', 'credited to the flat that claimed it');
});

test('the balance sheet adds up', async () => {
  await sec.ok('/api/expenses', { title: 'Lift service', category: 'Lift', amount: R(2500), spentOn: '2026-12-03' });
  await sec.ok('/api/incomes', { title: 'Scrap sale', amount: 35050, receivedOn: '2026-12-02' });
  const a = await ravi.ok('/api/accounts?month=2026-12');
  assert.equal(a.opening, R(5000));
  assert.equal(a.received, R(1000));
  assert.equal(a.other, 35050);
  assert.equal(a.spentTotal, R(2900));
  assert.equal(a.closing, R(5000) + R(1000) + 35050 - R(2500));
  assert.equal(a.closing, a.fund);
  assert.equal((await ravi.ok('/api/accounts?month=2027-01')).opening, a.closing, 'next month opens where this one closed');
});

test('a wrong entry can be cancelled with a reason and the books correct themselves', async () => {
  const { id } = await sec.ok('/api/payments', { flatId: flat['103'], amount: R(1000), method: 'cash', paidOn: '2026-12-05' });
  const before = (await sec.ok('/api/accounts')).fund;
  assert.equal((await sec.post(`/api/payments/${id}/void`, {})).status, 400);
  await sec.ok(`/api/payments/${id}/void`, { reason: 'Wrong flat' });
  const a = await sec.ok('/api/accounts');
  assert.equal(a.fund, before - R(1000));
  assert.equal(a.dues.find((f) => f.code === '103').outstanding, R(1000));
});

test('no warning until the 10th is over, then a warning on the 11th and every 3 days', async () => {
  const late = async (p) => (await alerts(p)).filter((n) => n.title.startsWith('Maintenance overdue')).length;
  setClock('2026-12-10T10:00:00Z'); await runReminders();
  assert.equal(await late(meena), 0);
  assert.equal((await alerts(meena)).filter((n) => n.title === 'Maintenance for December 2026').length, 1, 'heads-up before the date');
  setClock('2026-12-10T19:00:00Z'); await runReminders();
  assert.equal(await late(meena), 0, '12:30 am on the 11th: too early in the day to ring phones');
  setClock('2026-12-11T05:00:00Z'); await runReminders(); await runReminders();
  assert.equal(await late(meena), 1, 'one warning even if the job runs again');
  assert.equal((await alerts(meena))[0].body, 'Please deposit ₹600 for December 2026. The last date was 10 December.');
  assert.equal(await late(ravi), 0, 'flats that paid are left alone');
  setClock('2026-12-13T05:00:00Z'); await runReminders();
  assert.equal(await late(meena), 1);
  setClock('2026-12-14T05:00:00Z'); await runReminders();
  assert.equal(await late(meena), 2);
  await meena.ok('/api/payments', { amount: R(600), method: 'upi', paidOn: '2026-12-14' });
  setClock('2026-12-18T05:00:00Z'); await runReminders();
  assert.equal(await late(meena), 2, 'not nagged while a payment waits for confirmation');
});

test('new month: new dues; old payments settle the oldest month first', async () => {
  setClock('2027-01-02T05:00:00Z');
  const a = await ravi.ok('/api/accounts');
  assert.equal(a.dues.find((f) => f.code === '201').outstanding, R(1000));
  const f104 = a.dues.find((f) => f.code === '104');
  assert.equal(f104.outstanding, R(2000));
  assert.equal(f104.overdue, R(1000));
  await sec.ok('/api/payments', { flatId: flat['104'], amount: R(1500), method: 'cash', paidOn: '2027-01-02' });
  const d = await sec.ok(`/api/flats/${flat['104']}`);
  assert.deepEqual(d.months.map((m) => [m.month, m.paid, m.status]), [['2026-12', R(1000), 'paid'], ['2027-01', R(500), 'due']]);
});

test('extra money becomes an advance', () => {
  const r = settle({ openingDue: 0, dues: [{ month: '2026-12', amount: 100 }], credits: 250, dueDay: 10, date: '2026-12-20' });
  assert.deepEqual([r.outstanding, r.advance, r.months[0].status], [0, 150, 'paid']);
  const o = settle({ openingDue: 300, dues: [{ month: '2026-12', amount: 100 }], credits: 350, dueDay: 10, date: '2026-12-05' });
  assert.deepEqual([o.arrearsLeft, o.outstanding, o.overdue], [0, 50, 0]);
});

test('gate: guard asks, owner answers, guard lets in', async () => {
  const { id, asked } = await guard.ok('/api/visitors', { flatId: flat['201'], name: 'Sunil', purpose: 'Delivery', vehicle: 'OD02 1234' });
  assert.equal(asked, 1);
  assert.equal((await alerts(ravi))[0].title, 'Sunil is at the gate');
  assert.ok(!(await alerts(meena)).some((n) => n.title.includes('Sunil')), 'only that flat is told');
  assert.equal((await meena.post(`/api/visitors/${id}/decision`, { allow: true })).status, 404, 'another flat cannot answer');
  assert.equal((await guard.post(`/api/visitors/${id}/decision`, { allow: true })).status, 403, 'the guard cannot answer for the flat');
  assert.equal((await guard.post(`/api/visitors/${id}/enter`, {})).status, 400, 'no entry before the owner says yes');
  await ravi.ok(`/api/visitors/${id}/decision`, { allow: true });
  assert.equal((await ravi.post(`/api/visitors/${id}/decision`, { allow: false })).status, 409, 'first answer stands');
  assert.equal((await alerts(guard))[0].title, 'Allow Sunil');
  await guard.ok(`/api/visitors/${id}/enter`, {});
  assert.equal((await guard.ok('/api/gate')).inside.length, 1);
  await guard.ok(`/api/visitors/${id}/exit`, {});
  assert.equal((await guard.ok('/api/gate')).inside.length, 0);
  assert.equal((await meena.ok('/api/visitors')).list.length, 0, "owners do not see other flats' visitors");
});

test('gate: deny, and answer by phone call', async () => {
  const a = await guard.ok('/api/visitors', { flatId: flat['201'], name: 'Salesman', purpose: 'Other' });
  await ravi.ok(`/api/visitors/${a.id}/decision`, { allow: false });
  assert.equal((await guard.post(`/api/visitors/${a.id}/enter`, {})).status, 400);
  const b = await guard.ok('/api/visitors', { flatId: flat['302'], name: 'Cousin', purpose: 'Guest' });
  await guard.ok(`/api/visitors/${b.id}/phone-ok`, {});
  assert.match((await alerts(meena))[0].title, /Cousin was allowed by phone call/);
  const c = await guard.ok('/api/visitors', { flatId: flat['303'], name: 'Uncle', purpose: 'Guest' });
  assert.equal(c.asked, 0);
  assert.equal((await alerts(sec))[0].title, 'Uncle is at the gate', 'the secretary is asked when a flat has nobody in the app');
});

test('entry codes work once, on the right day', async () => {
  const p = await ravi.ok('/api/passes', { name: 'Anita', purpose: 'Guest', date: '2027-01-03' });
  assert.match(p.code, /^\d{6}$/);
  assert.equal((await guard.post('/api/passes/use', { code: p.code })).status, 404, 'not today');
  setClock('2027-01-03T05:00:00Z');
  assert.ok(!JSON.stringify((await guard.ok('/api/gate')).expected).includes(p.code), 'the guard is not shown the code');
  assert.deepEqual(await guard.ok('/api/passes/use', { code: p.code }), { name: 'Anita', flat: '201' });
  assert.equal((await guard.post('/api/passes/use', { code: p.code })).status, 404, 'single use');
  const h = await ravi.ok('/api/passes', { name: 'Cook', purpose: 'Helper', date: '2027-01-03', regular: true });
  await guard.ok('/api/passes/use', { code: h.code });
  setClock('2027-01-04T05:00:00Z');
  await guard.ok('/api/passes/use', { code: h.code });
});

test('live alerts reach an open phone, and missed ones arrive on reconnect', async () => {
  const last = (await alerts(ravi))[0].id;
  const open = async (after) => {
    const ac = new AbortController();
    const r = await fetch(`${base}/api/stream`, { headers: { cookie: ravi.cookie, ...(after ? { 'last-event-id': String(after) } : {}) }, signal: ac.signal });
    const reader = r.body.getReader(); let buf = '';
    return { async until(re) { while (!re.test(buf)) buf += new TextDecoder().decode((await reader.read()).value); return buf; }, close: () => ac.abort() };
  };
  const s = await open();
  await s.until(/event: hello/);
  await guard.ok('/api/visitors', { flatId: flat['201'], name: 'Live One', purpose: 'Cab' });
  assert.match(await s.until(/Live One/), /event: notification/);
  s.close();
  const again = await open(last);
  await again.until(/Live One/);
  again.close();
});

test('photos are checked and private', async () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.equal((await guard.post('/api/visitors', { flatId: flat['201'], name: 'P', purpose: 'Guest', photo: 'data:image/png;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64') })).status, 400);
  await guard.ok('/api/visitors', { flatId: flat['201'], name: 'P', purpose: 'Guest', photo: png });
  const fid = (await ravi.ok('/api/visitors')).list[0].photo_id;
  assert.equal((await ravi.call('GET', `/api/files/${fid}`)).status, 200);
  assert.equal((await meena.get(`/api/files/${fid}`)).status, 404);
  assert.equal((await stranger.get(`/api/files/${fid}`)).status, 401);
});

test('cameras: pictures flow only with the right key and to the right people', async () => {
  const { key } = await sec.ok('/api/cameras/key', {});
  const helper = (path, opt = {}) => fetch(`${base}/api/helper${path}`, { ...opt, headers: { authorization: `Bearer ${opt.key ?? key}`, ...opt.headers } });
  assert.equal((await helper('/stream', { key: 'cam_wrong' })).status, 401);
  assert.equal((await meena.post('/api/cameras/key', {})).status, 403);
  await helper('/hello', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cameras: [{ key: 'cam-1', name: 'Parking' }] }) });
  assert.equal((await guard.get('/api/cameras/cam-1/frame')).status, 503, 'offline until the helper connects');
  const ac = new AbortController();
  const stream = (await helper('/stream', { signal: ac.signal })).body.getReader();
  const waiting = guard.call('GET', '/api/cameras/cam-1/frame');
  let buf = ''; while (!buf.includes('cam-1')) buf += new TextDecoder().decode((await stream.read()).value);
  assert.equal((await helper('/frame/cam-1', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: Buffer.from('not a picture') })).status, 400);
  assert.equal((await helper('/frame/cam-1', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: Buffer.from([0xff, 0xd8, 1, 2]) })).status, 204);
  assert.equal((await waiting).status, 200);
  assert.equal((await meena.get('/api/cameras/cam-1/frame')).status, 403, 'owners only when the secretary allows it');
  assert.equal((await stranger.get('/api/cameras')).status, 401);
  ac.abort();
});

test('settings change the rules, and guessing PINs gets locked out', async () => {
  const s = await sec.ok('/api/settings');
  const r = await sec.patch('/api/settings', { ...s, upiId: 'bad id' });
  assert.equal(r.status, 400);
  assert.equal((await sec.patch('/api/settings', { ...s, upiId: 'konark@sbi', maintenanceAmount: R(1200) })).status, 200);
  setClock('2027-02-01T05:00:00Z');
  const d = await sec.ok(`/api/flats/${flat['104']}`);
  assert.deepEqual(d.months.map((m) => m.amount), [R(1000), R(1000), R(1200)], 'old months keep their old amount');
  for (let i = 0; i < 5; i++) assert.equal((await stranger.post('/api/login', { phone: '9000000201', pin: '000000' })).status, 401);
  assert.equal((await stranger.post('/api/login', { phone: '9000000201', pin: '482915' })).status, 429);
});

test('removing a person signs them out at once', async () => {
  const u = await one(`SELECT id FROM users WHERE phone='9000000201'`);
  await sec.ok(`/api/members/${u.id}/remove`, {});
  assert.equal((await ravi.get('/api/home')).status, 401);
  const me = await one(`SELECT id FROM users WHERE role='admin'`);
  assert.equal((await sec.post(`/api/members/${me.id}/remove`, {})).status, 400);
});
