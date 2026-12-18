import { html, useState, useData, post, rs, monthName, dayName, addMonths, count, share, printPage, METHODS } from './lib.js';
import { Icon, Page, Loading, Sheet, Reason, Amt, Tag, Empty } from './ui.js';
import { ExpenseSheet, IncomeSheet } from './money.js';

const summary = (d, society) => [
  `${society}: accounts for ${monthName(d.month)}`, '',
  `Opening balance: ${rs(d.opening)}`, `Maintenance received: ${rs(d.received)}`,
  ...(d.other ? [`Other income: ${rs(d.other)}`] : []),
  `Spent from the fund: ${rs(d.spentTotal - d.ownerPaid)}`, ...d.categories.map((c) => `  ${c.name}: ${rs(c.amount)}`),
  ...(d.ownerPaid ? [`Paid by owners and adjusted: ${rs(d.ownerPaid)}`] : []),
  `Closing balance: ${rs(d.closing)}`,
].join('\n');

export function Accounts({ me, society }) {
  const [month, setMonth] = useState('');
  const [view, setView] = useState('sheet');
  const [open, setOpen] = useState(null);
  const s = useData(`/accounts${month ? `?month=${month}` : ''}`);
  const d = s.data;
  const admin = me.role === 'admin';
  if (!d) return html`<${Page} title="Accounts"><${Loading} state=${s} /><//>`;
  const step = (n) => setMonth(addMonths(d.month, n));
  return html`<${Page} title="Accounts">
    <div class="month"><button class="round" aria-label="Month before" onClick=${() => step(-1)}><${Icon} n="back" /></button><h2>${monthName(d.month)}</h2>
      <button class="round" aria-label="Month after" disabled=${d.month >= d.current} onClick=${() => step(1)}><${Icon} n="next" /></button></div>
    <div class="switch" role="tablist"><button role="tab" aria-selected=${String(view === 'sheet')} onClick=${() => setView('sheet')}>Balance sheet</button><button role="tab" aria-selected=${String(view === 'flats')} onClick=${() => setView('flats')}>Flat by flat</button></div>
    ${view === 'sheet' ? html`<${BalanceSheet} d=${d} society=${society} onOpen=${setOpen} />` : html`<${FlatDues} d=${d} />`}
    <section class="actions no-print">
      <button class="btn" onClick=${() => setOpen({ kind: 'add' })}>${admin ? 'Add an expense' : 'I paid for something'}</button>
      ${admin && html`<button class="btn quiet" onClick=${() => setOpen({ kind: 'income' })}>Add other income</button>`}
      <button class="btn quiet" onClick=${() => share(summary(d, society))}>Share summary</button>
      <button class="btn quiet" onClick=${() => { setView('sheet'); setTimeout(printPage, 150); }}>Save as PDF</button>
    </section>
    ${d.mySubmissions.length > 0 && html`<section class="no-print"><h2>Your expenses</h2><ul class="list">${d.mySubmissions.map((e) => html`<li key=${e.id}><div><strong>${e.title}</strong><span>${e.status === 'pending' ? 'Waiting for approval' : `Turned down: ${e.reason}`}</span></div><${Amt} v=${e.amount} /></li>`)}</ul></section>`}
    ${open?.kind === 'add' && html`<${ExpenseSheet} admin=${admin} flats=${d.dues} onClose=${() => setOpen(null)} />`}
    ${open?.kind === 'income' && html`<${IncomeSheet} onClose=${() => setOpen(null)} />`}
    ${open?.row && html`<${Entry} e=${open} admin=${admin} onClose=${() => setOpen(null)} />`}
  <//>`;
}

function BalanceSheet({ d, society, onOpen }) {
  const row = (label, v, opts = {}) => html`<tr class=${opts.cls ?? ''}><th scope="row">${opts.onClick ? html`<button class="entry" onClick=${opts.onClick}>${label}</button>` : label}${opts.sub && html`<small>${opts.sub}</small>`}</th><td>${opts.out ? html`<span class="amt">−${rs(v)}</span>` : html`<${Amt} v=${v} sign=${opts.plus} />`}</td></tr>`;
  const fundSpent = d.spentTotal - d.ownerPaid;
  return html`<section class="ledger"><p class="print-only"><strong>${society}</strong>, accounts for ${monthName(d.month)}</p><table>
    <caption class="sr">Balance sheet for ${monthName(d.month)}</caption>
    <tbody>${row('Opening balance', d.opening, { cls: 'bal' })}</tbody>
    <tbody><tr class="group"><th colspan="2">Money in</th></tr>
      ${d.payments.map((p) => row(`Flat ${p.code}`, p.amount, { sub: `${METHODS[p.method]}, ${dayName(p.paid_on)}`, onClick: () => onOpen({ row: 'payments', id: p.id, title: `Maintenance from flat ${p.code}`, amount: p.amount, lines: [`${METHODS[p.method]} on ${dayName(p.paid_on)}`] }) }))}
      ${d.incomes.map((i) => row(i.title, i.amount, { sub: dayName(i.received_on), onClick: () => onOpen({ row: 'incomes', id: i.id, title: i.title, amount: i.amount, lines: [`Received on ${dayName(i.received_on)}`] }) }))}
      ${row('Total in', d.received + d.other, { cls: 'sub' })}</tbody>
    <tbody><tr class="group"><th colspan="2">Money out</th></tr>
      ${d.expenses.map((e) => row(e.title, e.amount, { out: true, cls: e.paid_by ? 'adjusted' : '', sub: `${e.category}, ${dayName(e.spent_on)}${e.paid_by ? `, paid by flat ${e.paid_by}` : ''}`,
        onClick: () => onOpen({ row: 'expenses', id: e.id, title: e.title, amount: e.amount, bill: e.bill_id, lines: [`${e.category}, ${dayName(e.spent_on)}`, e.paid_by ? `Paid by flat ${e.paid_by} and taken off its maintenance` : 'Paid from the society fund', `Added by ${e.added_by}`, e.note] }) }))}
      ${d.ownerPaid > 0 && row('Paid by owners, adjusted in their maintenance', d.ownerPaid, { cls: 'back', plus: true })}
      ${row('Total out of the fund', fundSpent, { out: fundSpent > 0, cls: 'sub' })}</tbody>
    <tbody>${row('Closing balance', d.closing, { cls: 'close' })}</tbody></table>
    ${!d.payments.length && !d.expenses.length && !d.incomes.length && html`<p class="fine">Nothing was recorded in ${monthName(d.month)}.</p>`}
    ${d.categories.length > 1 && html`<h3>Where the money went</h3><ul class="cats">${d.categories.map((c) => html`<li key=${c.name}><span>${c.name}</span><i style=${`width:${Math.max(2, (c.amount / d.categories[0].amount) * 100)}%`}></i><${Amt} v=${c.amount} /></li>`)}</ul>`}
  </section>`;
}

function FlatDues({ d }) {
  const owed = d.dues.reduce((t, f) => t + f.outstanding, 0);
  return html`<section><p class="lead">${owed ? `${rs(owed)} is still to come from ${count(d.dues.filter((f) => f.outstanding).length, 'flat')}.` : 'No flat owes anything.'}</p>
    <ul class="list">${d.dues.map((f) => {
      const m = f.month, st = !m ? 'none' : m.status !== 'paid' && f.pending ? 'checking' : m.status;
      return html`<li key=${f.id} class="flat-row"><b class="plate">${f.code}</b><div><strong>${f.people.join(', ') || 'No one added yet'}</strong>
        <span>${f.outstanding ? `Owes ${rs(f.outstanding)} in all` : f.advance ? `${rs(f.advance)} in advance` : m && m.paid ? `${rs(m.paid)} received` : ' '}</span></div><${Tag} s=${st} /></li>`;
    })}</ul></section>`;
}

function Entry({ e, admin, onClose }) {
  const [cancel, setCancel] = useState(false);
  if (cancel) return html`<${Reason} title="Cancel this entry" what=${`${e.title}, ${rs(e.amount)}. It will be taken out of the accounts.`} button="Cancel entry" onClose=${onClose} onDone=${(reason) => post(`/${e.row}/${e.id}/void`, { reason })} />`;
  return html`<${Sheet} title=${e.title} onClose=${onClose}><p class="owed">${rs(e.amount)}</p>${e.lines.filter(Boolean).map((l) => html`<p>${l}</p>`)}
    ${e.bill && html`<img class="full" src=${`/api/files/${e.bill}`} alt="Photo of the bill" />`}
    ${admin && html`<button class="btn quiet" onClick=${() => setCancel(true)}>Entered by mistake? Cancel it</button>`}<//>`;
}
