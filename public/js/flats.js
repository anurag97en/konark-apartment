import { html, useState, useData, post, patch, go, rs, monthName, dayName, count, share, toast, toRupees, METHODS } from './lib.js';
import { Icon, Page, Building, Loading, Sheet, Form, Input, Amount, Choice, Tag, Amt, paise } from './ui.js';
import { PaySheet } from './money.js';

export function Flats({ society }) {
  const s = useData('/flats');
  const [open, setOpen] = useState(null);
  const d = s.data;
  if (!d) return html`<${Page} title="Flats"><${Loading} state=${s} /><//>`;
  const flats = d.flats.map((f) => ({ ...f, status: f.overdue ? 'overdue' : f.outstanding ? 'due' : f.months.length ? 'paid' : 'none' }));
  const empty = flats.filter((f) => !f.people.length).length;
  return html`<${Page} title="Flats">
    <p class="lead">${empty ? `Tap a flat to add its owner. ${count(empty, 'flat')} ${empty === 1 ? 'has' : 'have'} no one added yet.` : 'Tap a flat to see its payments and people.'}</p>
    <${Building} flats=${flats} onPick=${(f) => go(`/flats/${f.id}`)} render=${(f) => (f.outstanding ? rs(f.outstanding) : f.people[0]?.name.split(' ')[0] ?? 'Add owner')} />
    <section><h2>Guards</h2>${d.guards.length ? html`<ul class="list">${d.guards.map((g) => html`<${Person} key=${g.id} p=${g} society=${society} />`)}</ul>` : html`<p class="fine">Add the guard so visitors can be checked at the gate.</p>`}
      <button class="btn quiet" onClick=${() => setOpen('guard')}>Add a guard</button></section>
    ${open && html`<${AddPerson} role="guard" society=${society} onClose=${() => setOpen(null)} />`}
  <//>`;
}

export function Flat({ id, society }) {
  const s = useData(`/flats/${id}`);
  const [open, setOpen] = useState(null);
  const f = s.data;
  if (!f) return html`<${Page} title="Flat" back="/flats"><${Loading} state=${s} /><//>`;
  const owed = f.outstanding - f.pendingPayment;
  return html`<${Page} title=${`Flat ${f.code}`} back="/flats" action=${html`<button class="btn small quiet" onClick=${() => setOpen('edit')}>Edit</button>`}>
    <section class=${`dues ${f.overdue ? 'late' : ''}`}><p class=${`owed ${f.outstanding ? '' : 'ok'}`}>${f.outstanding ? `${rs(f.outstanding)} to pay` : f.advance ? `${rs(f.advance)} in advance` : 'Nothing to pay'}</p>
      <p>${`${f.type}, ${f.side === 'parking' ? 'parking level' : `floor ${f.floor} ${f.side}`}. ${rs(f.monthlyAmount)} a month.`}</p>
      <div class="row"><button class="btn sun" onClick=${() => setOpen('pay')}>Record a payment</button>
      ${owed > 0 && html`<button class="btn quiet" onClick=${async () => { try { const r = await post('/reminders', { flatId: f.id }); toast(r.people ? 'Reminder sent' : 'No one in this flat has the app yet', !r.people); } catch (e) { toast(e.message, true); } }}>Send a reminder</button>`}</div></section>
    <section><h2>People</h2>${f.members.length ? html`<ul class="list">${f.members.map((m) => html`<${Person} key=${m.id} p=${m} society=${society} />`)}</ul>` : html`<p class="fine">No one added yet. Add the owner so they get payment warnings and gate alerts.</p>`}
      <button class="btn quiet" onClick=${() => setOpen('person')}>Add a person</button></section>
    <section><h2>Month by month</h2><ul class="list">${f.arrearsLeft > 0 && html`<li><div><strong>Old dues</strong><span>From before the app</span></div><${Amt} v=${f.arrearsLeft} /></li>`}
      ${[...f.months].reverse().map((m) => html`<li key=${m.id}><div><strong>${monthName(m.month)}</strong><span>${m.paid && m.left ? `${rs(m.paid)} of ${rs(m.amount)} paid` : rs(m.amount)}</span></div><${Tag} s=${m.status} /><button class="text" onClick=${() => setOpen(m)}>Change</button></li>`)}</ul>
      ${!f.months.length && html`<p class="fine">No months billed yet.</p>`}</section>
    ${f.history.length > 0 && html`<section><h2>Payments and adjustments</h2><ul class="list">${f.history.map((h) => html`<li key=${h.kind + h.id}><div><strong>${h.kind === 'payment' ? METHODS[h.label] : h.label}</strong><span>${`${dayName(h.on)}${h.kind === 'expense' ? ', paid for the building' : h.note ? `, ref ${h.note}` : ''}`}</span>${h.reason && html`<span>${h.reason}</span>`}</div>
      <div class="stack"><${Amt} v=${h.amount} />${!['confirmed', 'approved'].includes(h.status) && html`<small>${{ pending: 'Waiting', rejected: 'Turned down', void: 'Cancelled' }[h.status]}</small>`}</div></li>`)}</ul></section>`}
    ${open === 'pay' && html`<${PaySheet} flatId=${f.id} amount=${owed} onClose=${() => setOpen(null)} />`}
    ${open === 'person' && html`<${AddPerson} role="owner" flat=${f} society=${society} onClose=${() => setOpen(null)} />`}
    ${open === 'edit' && html`<${EditFlat} f=${f} onClose=${() => setOpen(null)} />`}
    ${open?.month && html`<${Sheet} title=${monthName(open.month)} onClose=${() => setOpen(null)}><${Form} button="Save amount" done="Amount changed" onSubmit=${async (x) => { await patch(`/dues/${open.id}`, { amount: paise(x.amount) }); setOpen(null); }}>
      <${Amount} label="Maintenance for this month" name="amount" value=${toRupees(open.amount)} hint="Enter 0 if this flat does not have to pay for the month." /><//><//>`}
  <//>`;
}

function EditFlat({ f, onClose }) {
  return html`<${Sheet} title=${`Edit flat ${f.code}`} onClose=${onClose}><${Form} button="Save changes" done="Flat saved" onSubmit=${async (x) => {
    await patch(`/flats/${f.id}`, { code: x.code, type: x.type, monthlyAmount: paise(x.monthly, 'the monthly amount'), openingDue: x.old.trim() ? paise(x.old, 'the old dues') : 0 }); onClose();
  }}><${Input} label="Flat number" name="code" value=${f.code} maxlength="12" /><${Input} label="Type" name="type" value=${f.type} maxlength="30" />
    <${Amount} label="Monthly maintenance" name="monthly" value=${toRupees(f.monthlyAmount)} hint="Used for new months. Enter 0 if this flat does not pay." />
    <${Amount} label="Old dues from before the app" name="old" value=${toRupees(f.openingDue)} hint="Enter a minus amount if they had paid in advance." /><//><//>`;
}

const invite = (m, society) => `Hello ${m.name}, you are added to the ${society} app.\n\n${m.apk ? `Android app: ${location.origin}${m.apk}\niPhone or computer: ${location.origin}` : `Open: ${location.origin}`}\n\nMobile: ${m.phone}\nPIN: ${m.pin}\n\nYou will choose your own PIN the first time you sign in. Please do not forward this message.`;
function Invite({ m, society, onClose }) {
  return html`<${Sheet} title=${`${m.name} can sign in`} onClose=${onClose}><p>Their one-time PIN is shown only now. Send it to them privately.</p><p class="owed">${m.pin}</p><p class="fine">Mobile number: ${m.phone}</p>
    <button class="btn" onClick=${() => share(invite(m, society))}>Share sign-in details</button><//>`;
}

function AddPerson({ role, flat, society, onClose }) {
  const [made, setMade] = useState(null);
  if (made) return html`<${Invite} m=${made} society=${society} onClose=${onClose} />`;
  return html`<${Sheet} title=${role === 'guard' ? 'Add a guard' : `Add a person to flat ${flat.code}`} onClose=${onClose}><${Form} button="Add" onSubmit=${async (x) => setMade(await post('/members', { role: x.role ?? role, name: x.name, phone: x.phone, flatId: flat?.id }))}>
    <${Input} label="Name" name="name" maxlength="60" /><${Input} label="Mobile number" name="phone" type="tel" inputmode="numeric" maxlength="14" />
    ${flat && html`<${Choice} label="Can they manage the society?" name="role" value="owner" options=${[['owner', 'No, owner only'], ['admin', 'Yes, like the secretary']]} />`}<//><//>`;
}

function Person({ p, society }) {
  const [open, setOpen] = useState(false), [made, setMade] = useState(null), [sure, setSure] = useState(false);
  const close = () => { setOpen(false); setMade(null); setSure(false); };
  return html`<li><div><strong>${p.name}</strong><span>${p.phone}${p.role === 'admin' ? ', manages the society' : ''}${p.must_change_pin ? ', not signed in yet' : ''}</span></div>
    <a class="round" href=${`tel:+91${p.phone}`} aria-label=${`Call ${p.name}`}><${Icon} n="phone" size="20" /></a><button class="text" onClick=${() => setOpen(true)}>Manage</button>
    ${open && !made && html`<${Sheet} title=${p.name} onClose=${close}><p class="lead">${p.phone}</p>
      <${Form} button="Make a new PIN" onSubmit=${async () => setMade(await post(`/members/${p.id}/reset-pin`))}><p class="fine">Use this if they forgot their PIN. They will be signed out everywhere.</p><//>
      ${sure ? html`<${Form} button=${`Yes, remove ${p.name}`} tone="deny" done=${`${p.name} was removed`} onSubmit=${async () => { await post(`/members/${p.id}/remove`); close(); }}><p>They will lose access at once. Their past payments stay in the accounts.</p><//>` : html`<button class="btn quiet" onClick=${() => setSure(true)}>Remove from the app</button>`}<//>`}
    ${made && html`<${Invite} m=${made} society=${society} onClose=${close} />`}</li>`;
}
