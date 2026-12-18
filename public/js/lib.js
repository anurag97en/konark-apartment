import { html, useState, useEffect, useRef, useCallback } from '/vendor/preact.mjs';
export { html, useState, useEffect, useRef, useCallback };

/* ---------- talking to the server ---------- */
export class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
export async function api(method, path, body) {
  let r;
  try {
    r = await fetch(`/api${path}`, { method, headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  } catch { throw new ApiError(0, 'No internet connection. Check your network and try again.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && path !== '/login') bus.emit('signed-out');
    throw new ApiError(r.status, data.error ?? 'Something went wrong. Try again.');
  }
  return data;
}
export const get = (p) => api('GET', p);
export const post = (p, b) => api('POST', p, b);
export const patch = (p, b) => api('PATCH', p, b);

/* ---------- small event bus ---------- */
const subs = new Map();
export const bus = {
  on(ev, fn) { if (!subs.has(ev)) subs.set(ev, new Set()); subs.get(ev).add(fn); return () => subs.get(ev).delete(fn); },
  emit(ev, data) { for (const fn of [...(subs.get(ev) ?? [])]) fn(data); },
};

/** Loads a page's data and reloads it whenever something changes for anyone. */
export function useData(path) {
  const [s, set] = useState({ data: null, error: null });
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    try { const data = await get(path); if (n === seq.current) set({ data, error: null }); }
    catch (e) { if (n === seq.current) set((o) => ({ ...o, error: e.message })); }
  }, [path]);
  useEffect(() => {
    set((o) => ({ ...o, error: null }));
    load();
    let t;
    const off = bus.on('refresh', () => { clearTimeout(t); t = setTimeout(load, 120); });
    return () => { off(); clearTimeout(t); seq.current++; };
  }, [path]);
  return { ...s, reload: load };
}

/* ---------- moving between screens ---------- */
export const go = (to, replace) => {
  if (to === location.pathname + location.search) return;
  history[replace ? 'replaceState' : 'pushState']({}, '', to);
  bus.emit('route'); scrollTo(0, 0);
};
addEventListener('popstate', () => bus.emit('route'));
export function useRoute() {
  const [p, set] = useState(location.pathname);
  useEffect(() => bus.on('route', () => set(location.pathname)), []);
  return p;
}
export const Link = ({ to, children, ...rest }) => html`<a href=${to} onClick=${(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(to); }} ...${rest}>${children}</a>`;

/* ---------- words and numbers ---------- */
const M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (m, short) => { const n = M[Number(m.slice(5, 7)) - 1]; return short ? n.slice(0, 3) : `${n} ${m.slice(0, 4)}`; };
export const dayName = (d) => `${Number(d.slice(8, 10))} ${M[Number(d.slice(5, 7)) - 1].slice(0, 3)}`;
export const rs = (p) => `${p < 0 ? '−' : ''}₹${new Intl.NumberFormat('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(Math.abs(p) / 100)}`;
export const toPaise = (v) => { const n = Number(String(v).replace(/[₹,\s]/g, '')); return String(v).trim() && Number.isFinite(n) ? Math.round(n * 100) : NaN; };
export const toRupees = (p) => (p === null || p === undefined ? '' : String(p / 100));
const clock = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
export const todayIST = () => ymd.format(new Date());
export function when(iso) {
  const d = ymd.format(new Date(iso)), t = clock.format(new Date(iso));
  if (d === todayIST()) return t;
  if (d === ymd.format(new Date(Date.now() - 864e5))) return `Yesterday, ${t}`;
  return `${dayName(d)}, ${t}`;
}
export const addMonths = (m, n) => { const i = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + n; return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`; };
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const METHODS = { upi: 'UPI', cash: 'Cash', bank: 'Bank transfer' };
export const CATEGORIES = ['Electricity', 'Water', 'Cleaning', 'Security', 'Lift', 'Repairs', 'Garden', 'Festival', 'Other'];

/* ---------- phone features ---------- */
export const native = window.KonarkApp ?? null;   // set by the Android app
export async function share(text) {
  if (native) return native.share(text);
  if (navigator.share) { try { await navigator.share({ text }); } catch { /* closed */ } return; }
  open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}
export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast(text); }
}
export const printPage = () => (native ? native.print() : print());
export async function shrinkPhoto(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error('That photo could not be read.'); });
  const k = Math.min(1, 1100 / Math.max(img.width, img.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}
export const toast = (text, bad) => bus.emit('toast', { text, bad, id: Math.random() });
export const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
export const store = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

let ctx;
export function chime() {
  if (native) return;   // the Android app rings by itself
  try {
    ctx ??= new AudioContext(); ctx.resume();
    [0, 0.28, 0.9, 1.18].forEach((t, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = i % 2 ? 660 : 880; o.connect(g).connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.26);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.3);
    });
    navigator.vibrate?.([300, 120, 300]);
  } catch { /* sound is blocked until the first tap */ }
}

/* ---------- alerts on this phone ---------- */
export async function alertState() {
  if (native) return native.alertsOn() ? 'on' : 'off';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}
export async function alertsOn() {
  if (native) { native.startAlerts(); return; }
  if (await Notification.requestPermission() !== 'granted') throw new Error('Alerts are blocked. Allow notifications for this app in your phone settings.');
  const { key } = await get('/push/key');
  const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const sub = await (await navigator.serviceWorker.ready).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
  await post('/push/subscribe', sub.toJSON());
}
export async function alertsOff() {
  if (native) { native.stopAlerts(); return; }
  const sub = await (await navigator.serviceWorker?.ready)?.pushManager?.getSubscription();
  if (sub) { await post('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
}
