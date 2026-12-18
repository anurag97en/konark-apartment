import { html, useState, useRef, post, todayIST, toRupees, CATEGORIES } from './lib.js';
import { Sheet, Form, Input, Amount, Select, Choice, Photo, paise } from './ui.js';

const flatOptions = (flats) => flats.map((f) => [f.id, `Flat ${f.code}`]);

export function PaySheet({ flats, flatId, amount, method = 'upi', title, onClose }) {
  const admin = !!(flats || flatId);
  const save = async (f) => {
    if (flats && !f.flatId) throw new Error('Choose a flat.');
    await post('/payments', { flatId: Number(f.flatId ?? flatId) || undefined, amount: paise(f.amount), method: f.method, reference: f.reference, paidOn: f.paidOn });
    onClose();
  };
  return html`<${Sheet} title=${title ?? (admin ? 'Record a payment' : 'I have paid')} onClose=${onClose}>
    <${Form} button=${admin ? 'Record payment' : 'Send to the secretary'} done=${admin ? 'Payment recorded' : 'Sent. The secretary will confirm it.'} onSubmit=${save}>
      ${flats && html`<${Select} label="Flat" name="flatId" options=${[['', 'Choose a flat'], ...flatOptions(flats)]} />`}
      <${Amount} name="amount" value=${amount > 0 ? toRupees(amount) : admin ? '1000' : ''} />
      <${Choice} label="Paid by" name="method" value=${method} options=${[['upi', 'UPI'], ['cash', 'Cash'], ['bank', 'Bank']]} />
      <${Input} label="Date paid" name="paidOn" type="date" value=${todayIST()} max=${todayIST()} />
      <${Input} label="Reference number, if any" name="reference" maxlength="60" hint=${admin ? null : 'The UTR number in your UPI app helps the secretary find your payment.'} />
    <//><//>`;
}

export function ExpenseSheet({ admin, flats, onClose }) {
  const bill = useRef(null);
  const [from, setFrom] = useState('fund');
  const save = async (f) => {
    if (admin && from === 'flat' && !f.paidByFlat) throw new Error('Choose the flat that paid.');
    await post('/expenses', { title: f.title, category: f.category, amount: paise(f.amount), spentOn: f.spentOn, note: f.note, bill: bill.current, paidByFlat: admin && from === 'flat' ? Number(f.paidByFlat) : undefined });
    onClose();
  };
  return html`<${Sheet} title=${admin ? 'Add an expense' : 'I paid for something'} onClose=${onClose}>
    ${!admin && html`<p class="lead">If you paid for something the building needed, add it here. Once the secretary approves it, the amount comes off your maintenance.</p>`}
    <${Form} button=${admin ? 'Add expense' : 'Send for approval'} done=${admin ? 'Expense added' : 'Sent for approval'} onSubmit=${save}>
      <${Input} label="What was it for?" name="title" maxlength="80" placeholder="Water pump repair" />
      <${Amount} name="amount" />
      <${Select} label="Category" name="category" value="Repairs" options=${CATEGORIES.map((c) => [c, c])} />
      <${Input} label="Date" name="spentOn" type="date" value=${todayIST()} max=${todayIST()} />
      ${admin && html`<${Choice} label="Who paid?" name="from" value="fund" onChange=${setFrom} options=${[['fund', 'Society fund'], ['flat', 'An owner']]} />
        ${from === 'flat' && html`<${Select} label="Which flat paid?" name="paidByFlat" options=${[['', 'Choose a flat'], ...flatOptions(flats)]} hint="The amount comes off this flat's maintenance." />`}`}
      <${Photo} label="Add a photo of the bill" onPhoto=${(d) => { bill.current = d; }} />
      <${Input} label="Note, if any" name="note" maxlength="300" />
    <//><//>`;
}

export function IncomeSheet({ onClose }) {
  return html`<${Sheet} title="Add other income" onClose=${onClose}><p class="lead">For money that is not maintenance, such as a scrap sale or bank interest.</p>
    <${Form} button="Add income" done="Income added" onSubmit=${async (f) => { await post('/incomes', { title: f.title, amount: paise(f.amount), receivedOn: f.on }); onClose(); }}>
      <${Input} label="Where did it come from?" name="title" maxlength="80" /><${Amount} name="amount" />
      <${Input} label="Date received" name="on" type="date" value=${todayIST()} max=${todayIST()} /><//><//>`;
}
