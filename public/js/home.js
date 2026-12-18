import { html, useState, useData, go, Link, post, rs, monthName, dayName, count, METHODS, copy, toast, todayIST } from './lib.js';
import { Icon, Wheel, Loading, Sheet, Form, Input, Amount, Choice, Reason, Tag, paise } from './ui.js';
import { ExpenseSheet, PaySheet } from './money.js';

export function Home({ me, society }) {
  const s = useData('/home');
  const [open, setOpen] = useState(null);
  const d = s.data;
  if (!d) return html`<main class="page"><${Loading} state=${s} /></main>`;
  const paid = d.flats.filter((f) => f.status === 'paid').length;
  const begun = d.flats.some((f) => f.status !== 'none');
  const unpaid = d.flats.filter((f) => f.status === 'due' || f.status === 'overdue');
  const late = unpaid.some((f) => f.status === 'overdue');
  const admin = me.role === 'admin';
  return html`<main class="page home">
    <section class="hero">
      <header><h1>${society}</h1><${Link} to="/alerts" class="round bell" aria-label=${d.unread ? `${d.unread} new alerts` : 'Alerts'}><${Icon} n="bell" />${d.unread > 0 && html`<b>${d.unread > 9 ? '9+' : d.unread}</b>`}<//></header>
      <${Wheel} flats=${d.flats} mine=${me.flat_id} onPick=${admin ? (f) => go(`/flats/${f.id}`) : null} big=${begun ? `${paid}/${d.flats.length}` : '–'} small="paid" />
      <p class="hero-line"><strong>${monthName(d.month)}</strong>${' '}${!begun ? `Collection starts in ${monthName(d.started)}.` : unpaid.length ? `${late ? 'Overdue' : 'Still to pay'}: ${unpaid.map((f) => f.code).join(', ')}` : 'Every flat has paid or sent its payment.'}</p>
      <${Link} to="/accounts" class="fund"><span>Society fund</span><b>${rs(d.fund)}</b><${Icon} n="next" size="20" /><//>
    </section>

    ${d.waiting.length > 0 && html`<section class="strip">${d.waiting.map((v) => html`<p key=${v.id}><strong>${v.name}</strong> is waiting at the gate.</p>`)}</section>`}
    ${admin && html`<${Approvals} a=${d.approvals} />`}
    ${d.mine && html`<${MyDues} d=${d} society=${society} onPaid=${() => setOpen('paid')} />`}

    <section class="actions">
      ${admin && html`<button class="btn" onClick=${() => setOpen('record')}>Record a payment</button>`}
      <button class=${admin ? 'btn quiet' : 'btn'} onClick=${() => setOpen('expense')}>${admin ? 'Add an expense' : 'I paid for something'}</button>
      ${admin && unpaid.length > 0 && html`<button class="btn quiet" onClick=${async () => { try { const r = await post('/reminders'); toast(`Reminder sent to ${count(r.flats, 'flat')}`); } catch (e) { toast(e.message, true); } }}>Remind ${count(unpaid.length, 'flat')} to pay</button>`}
      ${admin && html`<button class="btn quiet" onClick=${() => setOpen('notice')}>Send a notice</button>`}
    </section>
    ${open === 'paid' && html`<${PaySheet} amount=${d.mine.outstanding - d.mine.pendingPayment} onClose=${() => setOpen(null)} />`}
    ${open === 'record' && html`<${PaySheet} flats=${d.flats} onClose=${() => setOpen(null)} />`}
    ${open === 'expense' && html`<${ExpenseSheet} admin=${admin} flats=${d.flats} onClose=${() => setOpen(null)} />`}
    ${open === 'notice' && html`<${NoticeSheet} onClose=${() => setOpen(null)} />`}
  </main>`;
}

function MyDues({ d, society, onPaid }) {
  const m = d.mine, owed = m.outstanding - m.pendingPayment;
  const [pay, setPay] = useState(false);
  const month = m.months.find((x) => x.month === d.month);
  const late = m.overdue > m.pendingPayment;
  const link = `upi://pay?pa=${encodeURIComponent(d.upiId)}&pn=${encodeURIComponent(d.upiName)}&am=${(owed / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Flat ${m.code} maintenance`)}`;
  return html`<section class=${`dues ${late ? 'late' : ''}`}>
    <h2>Your flat, ${m.code}</h2>
    ${owed > 0 ? html`<p class="owed">${rs(owed)}</p>
      <p>${late ? `Please deposit this payment. ${month?.status === 'overdue' ? `The last date was ${dayName(`${d.month}-${String(d.dueDay).padStart(2, '0')}`)}.` : 'It is from an earlier month.'}` : `Due by ${dayName(`${d.month}-${String(d.dueDay).padStart(2, '0')}`)}.`}</p>
      <div class="row">${d.upiId && html`<a class="btn sun" href=${link} onClick=${() => setTimeout(() => setPay(true), 600)}>Pay by UPI</a>`}<button class="btn quiet" onClick=${onPaid}>I have paid</button></div>
      ${d.upiId && html`<p class="fine">UPI ID: <button class="text" onClick=${() => copy(d.upiId)}>${d.upiId}</button></p>`}`
    : html`<p class="owed ok">${m.advance > 0 ? `${rs(m.advance)} in advance` : m.pendingPayment ? 'Nothing more to pay' : month ? 'All paid' : 'Nothing due'}</p>`}
    ${d.mine.pending.map((p) => html`<p class="note" key=${p.id}>${rs(p.amount)} sent on ${dayName(p.paid_on)} is waiting for the secretary to confirm.</p>`)}
    ${pay && html`<${PaySheet} amount=${owed} method="upi" title="Did the payment go through?" onClose=${() => setPay(false)} />`}
  </section>`;
}

function Approvals({ a }) {
  const [no, setNo] = useState(null), [bill, setBill] = useState(null), [busy, setBusy] = useState(null);
  const n = a.payments.length + a.expenses.length;
  if (!n) return null;
  const act = async (key, path, done) => { setBusy(key); try { await post(path); toast(done); } catch (e) { toast(e.message, true); } setBusy(null); };
  return html`<section><h2>Waiting for you</h2><ul class="list">
    ${a.payments.map((p) => html`<li key=${`p${p.id}`} class="ask"><div><strong>${`Flat ${p.flat} paid ${rs(p.amount)}`}</strong><span>${`${METHODS[p.method]} on ${dayName(p.paid_on)}${p.reference ? `, ref ${p.reference}` : ''}. Sent by ${p.by}.`}</span></div>
      <div class="row"><button class="btn small allow" disabled=${busy === `p${p.id}`} onClick=${() => act(`p${p.id}`, `/payments/${p.id}/confirm`, 'Payment confirmed')}>Confirm</button><button class="btn small quiet" onClick=${() => setNo({ kind: 'payments', id: p.id, what: `${rs(p.amount)} from flat ${p.flat}` })}>Not received</button></div></li>`)}
    ${a.expenses.map((e) => html`<li key=${`e${e.id}`} class="ask"><div><strong>${`Flat ${e.flat} spent ${rs(e.amount)} on ${e.title}`}</strong><span>${`${e.category}, ${dayName(e.spent_on)}. Added by ${e.by}.${e.note ? ` ${e.note}` : ''}`}</span>
        ${e.bill_id && html`<button class="text" onClick=${() => setBill(e.bill_id)}>See the bill</button>`}</div>
      <div class="row"><button class="btn small allow" disabled=${busy === `e${e.id}`} onClick=${() => act(`e${e.id}`, `/expenses/${e.id}/approve`, 'Approved and adjusted')}>Approve</button><button class="btn small quiet" onClick=${() => setNo({ kind: 'expenses', id: e.id, what: `${e.title}, ${rs(e.amount)}, from flat ${e.flat}` })}>Turn down</button></div></li>`)}
  </ul>
  ${no && html`<${Reason} title=${no.kind === 'payments' ? 'Payment not received' : 'Turn down this expense'} what=${no.what} button=${no.kind === 'payments' ? 'Tell the flat' : 'Turn down'} onClose=${() => setNo(null)} onDone=${(reason) => post(`/${no.kind}/${no.id}/reject`, { reason })} />`}
  ${bill && html`<${Sheet} title="Bill" onClose=${() => setBill(null)}><img class="full" src=${`/api/files/${bill}`} alt="Photo of the bill" /><//>`}
  </section>`;
}

function NoticeSheet({ onClose }) {
  return html`<${Sheet} title="Send a notice" onClose=${onClose}><${Form} button="Send notice" onSubmit=${async (f) => { const r = await post('/notices', { title: f.title, body: f.body, guards: f.guards === 'on' }); toast(`Notice sent to ${count(r.people, 'person', 'people')}`); onClose(); }}>
    <${Input} label="Title" name="title" maxlength="80" placeholder="Water tank cleaning on Sunday" />
    <label class="field"><span>Message</span><textarea name="body" rows="4" maxlength="500"></textarea></label>
    <label class="check"><input type="checkbox" name="guards" /> Send to the guard too</label><//><//>`;
}
