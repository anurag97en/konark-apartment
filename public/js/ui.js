import { html, useState, useEffect, useRef, bus, rs, toast, shrinkPhoto, toPaise, go } from './lib.js';

const P = {
  home: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z', book: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11M9 8h6',
  gate: 'M4 20V8l8-4 8 4v12M8 20v-8M12 20v-8M16 20v-8M4 12h16', flats: 'M6 21V3h12v18M10 7h.01M14 7h.01M10 11h.01M14 11h.01M10 15h.01M14 15h.01M3 21h18',
  more: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.6-6 8-6s8 2 8 6', bell: 'M6 16V10a6 6 0 1 1 12 0v6l2 2H4zM10 21h4',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2', back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', close: 'M6 6l12 12M18 6 6 18',
  phone: 'M6 3h4l2 5-3 2a12 12 0 0 0 5 5l2-3 5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2z', camera: 'M4 8h4l2-3h4l2 3h4v12H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
};
export const Icon = ({ n, size = 24 }) => html`<svg class="icon" width=${size} height=${size} viewBox="0 0 24 24" aria-hidden="true"><path d=${P[n]} /></svg>`;

/** The Konark wheel: one spoke for each flat, lit when that flat has paid for the month. */
export function Wheel({ flats, mine, onPick, big, small }) {
  const n = flats.length, c = 160;
  const at = (r, i, off = 0) => { const a = ((i + off) / n) * 2 * Math.PI - Math.PI / 2; return [c + r * Math.cos(a), c + r * Math.sin(a)]; };
  const paid = flats.filter((f) => f.status === 'paid').length;
  const words = { paid: 'paid', due: 'not paid yet', overdue: 'overdue', checking: 'payment being checked', none: 'nothing due' };
  return html`<svg class="wheel" viewBox="0 0 320 320" role="img" aria-label=${`${paid} of ${n} flats have paid. ${flats.map((f) => `${f.code} ${words[f.status]}`).join(', ')}.`}>
    <circle class="rim" cx=${c} cy=${c} r="126" /><circle class="rim" cx=${c} cy=${c} r="112" />
    ${flats.map((f, i) => {
      const [bx, by] = at(119, i, 0.5), [x1, y1] = at(50, i, 0.5), [x2, y2] = at(112, i, 0.5), [lx, ly] = at(143, i);
      return html`<line class="thin" x1=${x1} y1=${y1} x2=${x2} y2=${y2} /><circle class="bead" cx=${bx} cy=${by} r="2.6" />
        <g class=${`spoke ${f.status}`} onClick=${onPick && (() => onPick(f))} style=${onPick ? 'cursor:pointer' : ''}>
          <g transform=${`rotate(${(i / n) * 360} ${c} ${c})`}>
            <rect x=${c - 17} y="30" width="34" height="86" fill="transparent" />
            <path d="M156 112 L153.5 82 L157 49 H163 L166.5 82 L164 112 Z" /><circle cx=${c} cy="80" r="8.5" />
          </g>
          <text class=${f.id === mine ? 'mine' : ''} x=${lx} y=${ly} dy="0.35em">${f.code}</text>
        </g>`;
    })}
    <circle class="hub" cx=${c} cy=${c} r="47" />
    <text class="hub-big" x=${c} y=${c + 5}>${big}</text><text class="hub-small" x=${c} y=${c + 24}>${small}</text>
  </svg>`;
}

/** The building as it stands: front 2 BHKs on the left, back 1 BHKs on the right, parking level below. */
export function Building({ flats, render, onPick, picked, t = (x) => x }) {
  const floors = [...new Set(flats.map((f) => f.floor))].sort((a, b) => b - a);
  const name = (f) => t(f === 0 ? 'Parking' : `Floor ${f}`);
  const door = (f) => html`<button type="button" class=${`door ${f.status ?? ''} ${picked === f.id ? 'picked' : ''}`} aria-pressed=${picked === undefined ? undefined : String(picked === f.id)} onClick=${() => onPick(f)}>
    <span class="door-code">${f.code}</span>${render && html`<span class="door-note">${render(f)}</span>`}</button>`;
  return html`<div class="building">
    <div class="sides" aria-hidden="true"><span></span><span>${t('Front, 2 BHK')}</span><span>${t('Back, 1 BHK')}</span></div>
    ${floors.map((fl) => html`<div class=${`floor ${fl === 0 ? 'ground' : ''}`} key=${fl}><span class="floor-name">${name(fl)}</span>
      ${fl === 0 ? flats.filter((f) => f.floor === 0).map(door)
        : html`<div class="pair">${flats.filter((f) => f.floor === fl && f.side === 'front').map(door)}</div><div class="pair">${flats.filter((f) => f.floor === fl && f.side === 'back').map(door)}</div>`}
    </div>`)}
  </div>`;
}

/* ---------- panels that slide up ---------- */
export function Sheet({ title, onClose, children }) {
  const ref = useRef();
  useEffect(() => {
    const d = ref.current; d.showModal();
    const off = bus.on('back', (e) => { e.handled = true; onClose(); });
    return () => { off(); d.close(); };
  }, []);
  return html`<dialog class="sheet" ref=${ref} aria-label=${title} onCancel=${(e) => { e.preventDefault(); onClose(); }} onClick=${(e) => { if (e.target === ref.current) onClose(); }}>
    <div class="sheet-in"><header><h2>${title}</h2><button type="button" class="round" aria-label="Close" onClick=${onClose}><${Icon} n="close" /></button></header>${children}</div></dialog>`;
}

/** A form that shows the server's message next to the button and cannot be sent twice. */
export function Form({ onSubmit, button, tone = '', children, done }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr('');
    try { await onSubmit(Object.fromEntries(new FormData(e.currentTarget))); if (done) toast(done); }
    catch (x) { if (live.current) setErr(x.message); }
    if (live.current) setBusy(false);
  };
  return html`<form onSubmit=${submit} noValidate>${children}
    ${err && html`<p class="form-error" role="alert">${err}</p>`}
    <button class=${`btn ${tone}`} disabled=${busy}>${busy ? 'Please wait' : button}</button></form>`;
}
export const Field = ({ label, hint, children }) => html`<label class="field"><span>${label}</span>${children}${hint && html`<small>${hint}</small>`}</label>`;
export const Input = ({ label, hint, ...p }) => html`<${Field} label=${label} hint=${hint}><input autocomplete="off" ...${p} /><//>`;
export const Amount = ({ label = 'Amount', hint, ...p }) => html`<${Field} label=${label} hint=${hint}><span class="money-in"><b>₹</b><input inputmode="decimal" autocomplete="off" ...${p} /></span><//>`;
export const Select = ({ label, hint, options, ...p }) => html`<${Field} label=${label} hint=${hint}><select ...${p}>${options.map(([v, t]) => html`<option value=${v} selected=${String(p.value ?? '') === String(v)}>${t}</option>`)}</select><//>`;
export function Choice({ label, name, options, value, onChange }) {
  const [v, set] = useState(value);
  return html`<fieldset class="choice"><legend>${label}</legend>${options.map(([k, t]) => html`<label class=${v === k ? 'on' : ''}><input type="radio" name=${name} value=${k} checked=${v === k} onChange=${() => { set(k); onChange?.(k); }} />${t}</label>`)}</fieldset>`;
}
export function Photo({ label, onPhoto, capture }) {
  const [src, set] = useState(null);
  const pick = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const d = await shrinkPhoto(f); set(d); onPhoto(d); } catch (x) { toast(x.message, true); }
  };
  return html`<label class=${`photo ${src ? 'has' : ''}`}>${src ? html`<img src=${src} alt="" />` : html`<${Icon} n="camera" />`}<span>${src ? 'Change photo' : label}</span><input type="file" accept="image/*" capture=${capture} onChange=${pick} /></label>`;
}
export const paise = (v, label = 'the amount') => { const p = toPaise(v); if (Number.isNaN(p)) throw new Error(`Enter ${label} in rupees.`); return p; };

/** Asks for a reason before something is cancelled or turned down. */
export const Reason = ({ title, what, button, onClose, onDone }) => html`<${Sheet} title=${title} onClose=${onClose}><p class="lead">${what}</p>
  <${Form} button=${button} tone="deny" onSubmit=${async (f) => { if (!f.reason.trim()) throw new Error('Enter a reason.'); await onDone(f.reason); onClose(); }}>
    <${Input} label="Reason" name="reason" maxlength="200" hint="The people affected will see this." /><//><//>`;

/* ---------- page pieces ---------- */
export const Page = ({ title, back, action, children }) => html`<main class="page"><header class="bar">
    ${back && html`<button class="round" aria-label="Back" onClick=${() => (history.length > 1 ? history.back() : go(back))}><${Icon} n="back" /></button>`}<h1>${title}</h1>${action}</header>${children}</main>`;
export function Loading({ state }) {
  return state.error ? html`<div class="empty"><p>${state.error}</p><button class="btn quiet" onClick=${state.reload}>Try again</button></div>` : html`<div class="loading" role="status"><span>Loading</span></div>`;
}
export const Empty = ({ children }) => html`<div class="empty">${children}</div>`;
export const STATUS = { paid: 'Paid', due: 'Not paid yet', overdue: 'Overdue', checking: 'Being checked', none: 'Nothing due' };
export const Tag = ({ s, children }) => html`<span class=${`tag ${s}`}>${children ?? STATUS[s]}</span>`;
export const Amt = ({ v, sign }) => html`<span class="amt">${sign && v > 0 ? '+' : ''}${rs(v)}</span>`;

export function Toasts() {
  const [list, set] = useState([]);
  useEffect(() => bus.on('toast', (t) => { set((l) => [...l.slice(-2), t]); setTimeout(() => set((l) => l.filter((x) => x.id !== t.id)), t.bad ? 6000 : 3500); }), []);
  return html`<div class="toasts" role="status" aria-live="polite">${list.map((t) => html`<div key=${t.id} class=${t.bad ? 'bad' : ''}>${t.text}</div>`)}</div>`;
}
