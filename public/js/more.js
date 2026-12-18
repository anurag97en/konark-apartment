import { html, useState, useEffect, useData, post, patch, bus, go, Link, when, toast, alertState, alertsOn, alertsOff, native, toRupees } from './lib.js';
import { Icon, Page, Loading, Form, Input, Amount, Sheet, Empty, paise } from './ui.js';
import { NewPin } from './start.js';
import { language, setLanguage } from './hindi.js';

function AlertSwitch({ me }) {
  const [st, set] = useState(null), [busy, setBusy] = useState(false);
  const look = () => alertState().then(set, () => set('unsupported'));
  useEffect(() => { look(); const f = () => { if (!document.hidden) look(); }; document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f); }, []);
  if (!st) return null;
  const why = me.role === 'guard' ? "Rings this phone when a flat answers." : 'Rings this phone when someone is at the gate or a payment is due.';
  if (st === 'unsupported') return html`<li><div><strong>Alerts on this phone</strong><span>${/iPhone|iPad/.test(navigator.userAgent) ? 'On an iPhone, first tap Share, then Add to Home Screen, and open the app from there.' : 'This browser cannot show alerts. Use Chrome or the Android app.'}</span></div></li>`;
  if (st === 'blocked') return html`<li><div><strong>Alerts are blocked</strong><span>Allow notifications for this app in your phone settings.</span></div></li>`;
  const flip = async () => { setBusy(true); try { st === 'on' ? await alertsOff() : await alertsOn(); } catch (e) { toast(e.message, true); } setTimeout(() => { look(); setBusy(false); }, native ? 800 : 0); };
  return html`<li><div><strong>Alerts on this phone</strong><span>${why}</span></div><button class=${`toggle ${st === 'on' ? 'on' : ''}`} role="switch" aria-checked=${String(st === 'on')} aria-label="Alerts on this phone" disabled=${busy} onClick=${flip}><i></i></button></li>`;
}

export function More({ me, society, camerasOpen }) {
  const [pin, setPin] = useState(false), [inst, setInst] = useState(!!window.installApp);
  useEffect(() => bus.on('can-install', () => setInst(true)), []);
  const out = async () => { if (native) native.signedOut(); else { try { await alertsOff(); } catch { /* not on */ } } await post('/logout').catch(() => {}); go('/', true); bus.emit('signed-in'); };
  return html`<${Page} title=${me.name}><p class="lead">${me.role === 'guard' ? 'Guard' : me.role === 'admin' ? `Secretary${me.flat_code ? `, flat ${me.flat_code}` : ''}` : `Flat ${me.flat_code}`} at ${society}</p>
    <ul class="list links"><${AlertSwitch} me=${me} />
      ${me.role === 'guard' && html`<li><div><strong>भाषा / Language</strong></div><div class="row"><button class=${`btn small ${language() === 'hi' ? '' : 'quiet'}`} onClick=${() => setLanguage('hi')}>हिन्दी</button><button class=${`btn small ${language() === 'en' ? '' : 'quiet'}`} onClick=${() => setLanguage('en')}>English</button></div></li>`}
      ${me.role !== 'guard' && html`<li><${Link} to="/alerts"><strong>Past alerts</strong><${Icon} n="next" size="20" /><//></li>`}
      ${me.role !== 'guard' && camerasOpen && html`<li><${Link} to="/cameras"><strong>Cameras</strong><${Icon} n="next" size="20" /><//></li>`}
      ${me.role === 'admin' && html`<li><${Link} to="/more/settings"><strong>Society settings</strong><${Icon} n="next" size="20" /><//></li>`}
      ${inst && html`<li><button onClick=${async () => { await window.installApp.prompt(); setInst(false); }}><strong>Install the app on this phone</strong><${Icon} n="next" size="20" /></button></li>`}
      <li><button onClick=${() => setPin(true)}><strong>Change PIN</strong><${Icon} n="next" size="20" /></button></li>
      <li><button onClick=${out}><strong>Sign out</strong><${Icon} n="next" size="20" /></button></li></ul>
    ${pin && html`<${Sheet} title="Change PIN" onClose=${() => setPin(false)}><${NewPin} onDone=${() => setPin(false)} /><//>`}
  <//>`;
}

export function Alerts({ me }) {
  const s = useData('/notifications');
  useEffect(() => { const t = setTimeout(() => post('/notifications/read').catch(() => {}), 1200); return () => clearTimeout(t); }, []);
  return html`<${Page} title="Alerts" back="/">${!s.data ? html`<${Loading} state=${s} />` : s.data.list.length ? html`<ul class="list">${s.data.list.map((n) => html`<li key=${n.id} class=${n.read_at ? '' : 'new'}><div><strong>${n.title}</strong><span>${n.body}</span><small>${when(n.created_at)}</small></div></li>`)}</ul>` : html`<${Empty}><p>Payment warnings, gate requests and notices will be listed here.</p><//>`}<//>`;
}

export function Settings() {
  const s = useData('/settings');
  const d = s.data;
  if (!d) return html`<${Page} title="Society settings" back="/more"><${Loading} state=${s} /><//>`;
  const save = async (f) => {
    await patch('/settings', { societyName: f.societyName, maintenanceAmount: paise(f.maintenance, 'the monthly maintenance'), dueDay: Number(f.dueDay), reminderEveryDays: Number(f.every), openingBalance: f.opening.trim() ? paise(f.opening, 'the opening balance') : 0,
      upiId: f.upiId, upiName: f.upiName, placeName: f.placeName, mapUrl: f.mapUrl, ownersSeeCameras: f.ownersSeeCameras === 'on' });
    bus.emit('signed-in');
  };
  return html`<${Page} title="Society settings" back="/more"><${Form} button="Save settings" done="Settings saved" onSubmit=${save}>
    <${Input} label="Apartment name" name="societyName" value=${d.societyName} maxlength="60" />
    <h2>Maintenance</h2>
    <${Amount} label="Maintenance for each flat, every month" name="maintenance" value=${toRupees(d.maintenanceAmount)} hint="A change applies to new months. Earlier months stay as they were." />
    <${Input} label="Last date to pay" name="dueDay" type="number" inputmode="numeric" min="1" max="28" value=${d.dueDay} hint="Warnings start the day after." />
    <${Input} label="Repeat the warning every how many days?" name="every" type="number" inputmode="numeric" min="1" max="15" value=${d.reminderEveryDays} />
    <${Amount} label="Opening balance" name="opening" value=${toRupees(d.openingBalance)} hint="Society money in hand when you started using the app." />
    <h2>UPI</h2>
    <${Input} label="UPI ID to receive maintenance" name="upiId" value=${d.upiId} maxlength="80" placeholder="name@bank" hint="Owners get a Pay by UPI button. You still confirm each payment." />
    <${Input} label="Name on that account" name="upiName" value=${d.upiName} maxlength="60" />
    <h2>Location for guests</h2>
    <${Input} label="Name on Google Maps" name="placeName" value=${d.placeName} maxlength="80" />
    <${Input} label="Google Maps link" name="mapUrl" type="url" value=${d.mapUrl} maxlength="300" hint="Sent to guests with their entry code." />
    <h2>Cameras</h2>
    <label class="check"><input type="checkbox" name="ownersSeeCameras" checked=${d.ownersSeeCameras} /> Let owners watch the cameras</label>
  <//><//>`;
}
