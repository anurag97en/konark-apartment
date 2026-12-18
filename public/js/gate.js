import { html, useState, useEffect, useRef, useData, post, get, bus, when, dayName, todayIST, share, toast, Link } from './lib.js';
import { Icon, Page, Building, Loading, Sheet, Form, Input, Choice, Photo, Empty, Tag } from './ui.js';
import { tr } from './hindi.js';

const V = { waiting: ['due', 'Waiting'], approved: ['paid', 'Allowed'], denied: ['overdue', 'Not allowed'], inside: ['paid', 'Inside'], exited: ['none', 'Left'], cancelled: ['none', 'Went away'] };
const Face = ({ v, big }) => (v.photo_id ? html`<img class=${`face ${big ? 'big' : ''}`} src=${`/api/files/${v.photo_id}`} alt=${`Photo of ${v.name}`} loading="lazy" />` : html`<b class=${`plate ${big ? 'big' : ''}`}>${v.flat}</b>`);
const act = async (path, done) => { try { await post(path); if (done) toast(done); } catch (e) { toast(e.message, true); } bus.emit('refresh'); };

/* ---------- the guard's screen ---------- */
export function GuardGate() {
  const s = useData('/gate');
  const [flat, setFlat] = useState(null), [code, setCode] = useState(false);
  const d = s.data;
  if (!d) return html`<${Page} title=${tr('Gate')}><${Loading} state=${s} /><//>`;
  return html`<${Page} title=${tr('Gate')} action=${html`<button class="btn small sun" onClick=${() => setCode(true)}>${tr('Enter a code')}</button>`}>
    ${d.open.map((v) => html`<${AtGate} key=${v.id} v=${v} people=${d.flats.find((f) => f.id === v.flat_id)?.people ?? []} />`)}
    <section><h2>${tr('Which flat?')}</h2><${Building} t=${tr} flats=${d.flats} onPick=${setFlat} render=${(f) => f.people[0]?.name.split(' ')[0] ?? ''} /></section>
    <section><h2>${tr('Inside now')}</h2>${d.inside.length ? html`<ul class="list">${d.inside.map((v) => html`<li key=${v.id}><${Face} v=${v} /><div><strong>${v.name}</strong><span>${`${tr('Flat')} ${v.flat}, ${tr(v.purpose)}, ${when(v.entered_at)}`}</span></div>
      <button class="btn small quiet" onClick=${() => act(`/visitors/${v.id}/exit`)}>${tr('Went out')}</button></li>`)}</ul>` : html`<p class="fine">${tr('No visitors are inside.')}</p>`}</section>
    ${d.expected.length > 0 && html`<section><h2>${tr('Expected today')}</h2><ul class="list">${d.expected.map((p) => html`<li key=${p.id}><b class="plate">${p.flat}</b><div><strong>${p.guest_name}</strong><span>${tr(p.purpose)}</span></div></li>`)}</ul></section>`}
    ${flat && html`<${NewVisitor} flat=${flat} purposes=${d.purposes} onClose=${() => setFlat(null)} />`}
    ${code && html`<${Sheet} title=${tr('Enter a code')} onClose=${() => setCode(false)}><p class="lead">${tr('Ask the visitor for the code the flat sent them.')}</p>
      <${Form} button=${tr('Check and let in')} tone="allow" onSubmit=${async (f) => { const r = await post('/passes/use', { code: f.code.trim() }); toast(`${r.name}: ${tr('Flat')} ${r.flat}. ${tr('Allowed. Open the gate.')}`); bus.emit('refresh'); setCode(false); }}>
        <${Input} label=${tr('6-digit code')} name="code" inputmode="numeric" maxlength="6" class="big-code" /><//><//>`}
  <//>`;
}

function AtGate({ v, people }) {
  const tone = v.status === 'approved' ? 'yes' : v.status === 'denied' ? 'no' : '';
  const line = { waiting: 'Asking the flat', approved: 'Allowed. Open the gate.', denied: 'Not allowed.' }[v.status];
  return html`<section class=${`answer ${tone}`} aria-live="assertive"><div class="answer-top"><${Face} v=${v} big /><div><p class="answer-line">${tr(line)}</p><strong>${v.name}</strong><span>${`${tr('Flat')} ${v.flat}, ${tr(v.purpose)}${v.vehicle ? `, ${v.vehicle}` : ''}`}</span></div></div>
    ${v.status === 'waiting' && html`<p class="fine">${tr('No answer in the app? Call the flat.')}</p><div class="row">
      ${people.map((p) => html`<a class="btn small quiet" key=${p.phone} href=${`tel:+91${p.phone}`}><${Icon} n="phone" size="18" />${p.name.split(' ')[0]}</a>`)}
      <button class="btn small allow" onClick=${() => act(`/visitors/${v.id}/phone-ok`)}>${tr('They said yes')}</button><button class="btn small deny" onClick=${() => act(`/visitors/${v.id}/phone-no`)}>${tr('They said no')}</button></div>`}
    <div class="row">${v.status === 'approved' && html`<button class="btn sun" onClick=${() => act(`/visitors/${v.id}/enter`)}>${tr('Let in')}</button>`}
      ${v.status !== 'denied' && html`<button class="btn quiet" onClick=${() => act(`/visitors/${v.id}/left`)}>${tr('They left')}</button>`}</div></section>`;
}

function NewVisitor({ flat, purposes, onClose }) {
  const photo = useRef(null);
  const save = async (f) => {
    const r = await post('/visitors', { flatId: flat.id, name: f.name, phone: f.phone, purpose: f.purpose, vehicle: f.vehicle, photo: photo.current });
    toast(tr(r.asked ? 'Asked the flat' : 'No one in this flat has the app. The secretary was asked.'), !r.asked);
    bus.emit('refresh'); onClose();
  };
  return html`<${Sheet} title=${`${tr('Flat')} ${flat.code}`} onClose=${onClose}><${Form} button=${tr('Ask the flat')} onSubmit=${save}>
    <${Choice} label=${tr('Why are they here?')} name="purpose" value="Guest" options=${purposes.map((p) => [p, tr(p)])} />
    <${Input} label=${tr("Visitor's name")} name="name" maxlength="60" />
    <${Photo} label=${tr('Take a photo')} capture="environment" onPhoto=${(d) => { photo.current = d; }} />
    <${Input} label=${tr('Mobile number, if any')} name="phone" type="tel" inputmode="numeric" maxlength="14" />
    <${Input} label=${tr('Vehicle number, if any')} name="vehicle" maxlength="20" autocapitalize="characters" /><//><//>`;
}

/* ---------- lists ---------- */
function VisitorList({ first, showFlat }) {
  const [more, setMore] = useState([]), [end, setEnd] = useState(false);
  useEffect(() => { setMore([]); setEnd(false); }, [first[0]?.id]);
  const list = [...first, ...more.filter((m) => !first.some((f) => f.id === m.id))];
  const load = async () => { try { const r = await get(`/visitors?before=${list.at(-1).id}`); setMore([...more, ...r.list]); if (r.list.length < 40) setEnd(true); } catch (e) { toast(e.message, true); } };
  return html`<ul class="list">${list.map((v) => html`<li key=${v.id}>${showFlat || v.photo_id ? html`<${Face} v=${v} />` : null}<div><strong>${v.name}</strong><span>${`${tr(v.purpose)}, ${when(v.entered_at ?? v.created_at)}${v.exited_at ? ` to ${when(v.exited_at)}` : ''}`}</span>
      ${v.decided_by && html`<span>${v.via === 'pass' ? `Entry code from ${v.decided_by}` : v.via === 'phone' ? `Phone answer noted by ${v.decided_by}` : `${v.status === 'denied' ? 'Refused' : 'Allowed'} by ${v.decided_by}`}</span>`}</div><${Tag} s=${V[v.status][0]}>${V[v.status][1]}<//></li>`)}</ul>
    ${first.length === 40 && !end && html`<button class="btn quiet" onClick=${load}>Show older visitors</button>`}`;
}
export function History() {
  const s = useData('/visitors');
  return html`<${Page} title=${tr('History')}>${s.data ? s.data.list.length ? html`<${VisitorList} first=${s.data.list} showFlat />` : html`<${Empty}><p>Visitors you add at the gate are listed here.</p><//>` : html`<${Loading} state=${s} />`}<//>`;
}

const passText = (p, d) => `Hello ${p.guest_name}, your entry code for ${d.society}, flat ${p.flat} is ${p.code}. Show it to the guard at the gate. ${p.regular ? `It works until ${dayName(p.valid_until)}.` : `It works on ${dayName(p.valid_from)} only.`}${d.map ? `\n\nLocation${d.place ? ` (${d.place} on Google Maps)` : ''}: ${d.map}` : ''}`;

export function Visitors({ me, camerasOpen }) {
  const s = useData('/visitors');
  const [add, setAdd] = useState(false), [made, setMade] = useState(null);
  const d = s.data;
  return html`<${Page} title=${me.role === 'admin' ? 'Gate' : 'Visitors'} action=${camerasOpen && html`<${Link} to="/cameras" class="btn small quiet"><${Icon} n="camera" size="18" />Cameras<//>`}>
    ${!d ? html`<${Loading} state=${s} />` : html`
      ${me.flat_id && html`<section class="actions"><button class="btn" onClick=${() => setAdd(true)}>Expecting someone?</button></section>`}
      ${d.passes.length > 0 && html`<section><h2>Expected guests</h2><ul class="list">${d.passes.map((p) => html`<li key=${p.id}><div><strong>${p.guest_name}</strong><span>${p.regular ? `Every day until ${dayName(p.valid_until)}` : p.valid_from === todayIST() ? 'Today' : dayName(p.valid_from)}</span><b class="code">${p.code}</b></div>
        <div class="stack"><button class="btn small quiet" onClick=${() => share(passText({ ...p, flat: me.flat_code }, d))}>Share</button><button class="text" onClick=${() => act(`/passes/${p.id}/cancel`, 'Code cancelled')}>Cancel</button></div></li>`)}</ul></section>`}
      <section><h2>${me.role === 'admin' ? 'All visitors' : 'Your visitors'}</h2>${d.list.length ? html`<${VisitorList} first=${d.list} showFlat=${me.role === 'admin'} />` : html`<p class="fine">When someone comes to the gate for you, the guard adds them here and you are asked to allow them.</p>`}</section>`}
    ${add && html`<${Sheet} title="Expecting someone?" onClose=${() => setAdd(false)}><p class="lead">They get a code to show the guard, so you are not disturbed when they arrive.</p>
      <${Form} button="Make entry code" onSubmit=${async (f) => { setMade(await post('/passes', { name: f.name, purpose: f.purpose, date: f.date, regular: f.kind === 'regular' })); setAdd(false); bus.emit('refresh'); }}>
        <${Input} label="Their name" name="name" maxlength="60" />
        <${Choice} label="Why are they coming?" name="purpose" value="Guest" options=${d.purposes.map((p) => [p, p])} />
        <${Choice} label="How often?" name="kind" value="once" options=${[['once', 'One visit'], ['regular', 'Daily, for 30 days']]} />
        <${Input} label="From" name="date" type="date" value=${todayIST()} min=${todayIST()} /><//><//>`}
    ${made && html`<${Sheet} title="Entry code ready" onClose=${() => setMade(null)}><p class="owed">${made.code}</p><p>${made.regular ? `${made.guest_name} can use it every day until ${dayName(made.valid_until)}.` : `${made.guest_name} can use it once on ${dayName(made.valid_from)}.`}</p>
      <button class="btn" onClick=${() => share(passText(made, { society: made.society, place: made.place, map: made.map }))}>Share with ${made.guest_name}</button><//>`}
  <//>`;
}

/* ---------- "someone is at the gate" covers the whole screen for the owner ---------- */
export function AskSheet() {
  const [list, setList] = useState([]), [later, setLater] = useState([]), [busy, setBusy] = useState(false);
  const ref = useRef();
  useEffect(() => {
    let on = true;
    const load = () => get('/home').then((d) => on && setList(d.waiting), () => {});
    load();
    let t; const off = bus.on('refresh', () => { clearTimeout(t); t = setTimeout(load, 100); });
    return () => { on = false; off(); clearTimeout(t); };
  }, []);
  const v = list.find((x) => !later.includes(x.id));
  useEffect(() => { const d = ref.current; if (v && d && !d.open) d.showModal(); }, [v?.id]);
  if (!v) return null;
  const answer = async (allow) => {
    setBusy(true);
    try { await post(`/visitors/${v.id}/decision`, { allow }); toast(allow ? `The guard will let ${v.name} in` : `The guard will turn ${v.name} away`); } catch (e) { toast(e.message, true); }
    setList((l) => l.filter((x) => x.id !== v.id)); setBusy(false); bus.emit('refresh');
  };
  return html`<dialog key=${v.id} ref=${ref} class="ask-screen" aria-label="Visitor at the gate" onCancel=${(e) => { e.preventDefault(); setLater([...later, v.id]); }}>
    <div class="ask-who">${v.photo_id ? html`<img src=${`/api/files/${v.photo_id}`} alt=${`Photo of ${v.name}`} />` : html`<b class="plate huge">${v.flat}</b>`}
      <h2 tabindex="-1" autofocus>${v.name}</h2><p>${`${v.purpose} at the gate, ${when(v.created_at)}`}${v.vehicle ? html`<br />Vehicle ${v.vehicle}` : ''}</p>${v.phone && html`<a class="text" href=${`tel:+91${v.phone}`}>Call ${v.phone}</a>`}</div>
    <div class="ask-btns"><button class="deny" disabled=${busy} onClick=${() => answer(false)}>Deny</button><button class="allow" disabled=${busy} onClick=${() => answer(true)}>Allow</button></div>
    <button class="text light" onClick=${() => { setLater([...later, v.id]); ref.current.close(); }}>Decide later</button></dialog>`;
}
