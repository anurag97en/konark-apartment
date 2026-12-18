import { html, useState, post, bus, monthName, addMonths, native } from './lib.js';
import { Form, Input, Amount, Select, Wheel, paise } from './ui.js';

const Dark = ({ children }) => html`<main class="door-page"><div class="door-in">${children}</div></main>`;
const blank = Array.from({ length: 13 }, (_, i) => ({ id: i, code: '', status: 'paid' }));
const PinInput = (p) => html`<${Input} type="password" inputmode="numeric" maxlength="6" pattern="[0-9]*" ...${p} />`;

export function Login({ society, apk }) {
  return html`<${Dark}><div class="brand"><${Wheel} flats=${blank} big="" small="" /><h1>${society}</h1></div>
    <${Form} button="Sign in" tone="sun" onSubmit=${async (f) => { await post('/login', f); bus.emit('signed-in'); }}>
      <${Input} label="Mobile number" name="phone" type="tel" inputmode="numeric" autocomplete="username" maxlength="14" />
      <${PinInput} label="6-digit PIN" name="pin" autocomplete="current-password" />
    <//><p class="fine">New here, or forgot your PIN? Ask the secretary for a new one.</p>
    ${apk && !native && /Android/.test(navigator.userAgent) && html`<a class="btn ghost" href=${apk} download>Get the Android app</a>`}<//>`;
}

export function NewPin({ first, onDone }) {
  const save = async (f) => {
    if (f.pin !== f.again) throw new Error('The two new PINs do not match.');
    await post('/me/pin', { current: f.current, pin: f.pin });
    bus.emit('signed-in'); onDone?.();
  };
  const form = html`<${Form} button="Save new PIN" tone=${first ? 'sun' : ''} onSubmit=${save} done="PIN changed">
      <${PinInput} label=${first ? 'PIN the secretary gave you' : 'Current PIN'} name="current" autocomplete="current-password" />
      <${PinInput} label="New 6-digit PIN" name="pin" autocomplete="new-password" hint="Pick one only you would know. Not 123456." />
      <${PinInput} label="New PIN again" name="again" autocomplete="new-password" /><//>`;
  return first ? html`<${Dark}><h1>Choose your own PIN</h1><p class="lead">The PIN you were given works only once.</p>${form}<//>` : form;
}

export function Setup({ state }) {
  const [start, setStart] = useState(state.suggestedStart);
  const now = state.today.slice(0, 7);
  const save = async (f) => {
    if (f.pin !== f.again) throw new Error('The two PINs do not match.');
    await post('/setup', { code: f.code, name: f.name, phone: f.phone, pin: f.pin, flatId: Number(f.flatId) || null, startMonth: f.startMonth, openingBalance: f.opening.trim() ? paise(f.opening, 'the money in hand') : 0 });
    bus.emit('signed-in');
  };
  return html`<${Dark}><h1>Set up ${state.society}</h1><p class="lead">You will be the secretary. You can change everything except your setup code later.</p>
    <${Form} button="Open the app" tone="sun" onSubmit=${save}>
      <${Input} label="Setup code" name="code" autocapitalize="characters" hint="The code you were given with the app." />
      <${Input} label="Your name" name="name" autocomplete="name" />
      <${Input} label="Your mobile number" name="phone" type="tel" inputmode="numeric" autocomplete="username" />
      <${PinInput} label="Choose a 6-digit PIN" name="pin" autocomplete="new-password" />
      <${PinInput} label="PIN again" name="again" autocomplete="new-password" />
      <${Select} label="Your flat" name="flatId" options=${[['', 'I do not live here'], ...state.flats.map((f) => [f.id, `${f.code}, ${f.side === 'parking' ? 'parking level' : `${f.side}, ${f.type}`}`])]} />
      <${Amount} label="Society money you hold today" name="opening" placeholder="0" hint="The balance sheet starts from this amount." />
      <${Select} label="First month to collect in the app" name="startMonth" value=${start} onChange=${(e) => setStart(e.target.value)} options=${[-2, -1, 0, 1].map((n) => addMonths(now, n)).map((m) => [m, monthName(m)])}
        hint=${start > now ? 'No flat will owe anything until then.' : 'Every flat will show as unpaid from this month until you record its payment.'} />
    <//><//>`;
}
