import { render } from '/vendor/preact.mjs';
import { html, useState, useEffect, useRoute, go, bus, get, toast, chime, native } from './lib.js';
import { Icon, Toasts } from './ui.js';
import { Login, Setup, NewPin } from './start.js';
import { Home } from './home.js';
import { Accounts } from './accounts.js';
import { GuardGate, History, Visitors, AskSheet } from './gate.js';
import { Flats, Flat } from './flats.js';
import { Cameras } from './cameras.js';
import { More, Alerts, Settings } from './more.js';
import { tr } from './hindi.js';

const TABS = {
  owner: [['/', 'home', 'Home'], ['/accounts', 'book', 'Accounts'], ['/visitors', 'gate', 'Visitors'], ['/more', 'more', 'More']],
  admin: [['/', 'home', 'Home'], ['/accounts', 'book', 'Accounts'], ['/visitors', 'gate', 'Gate'], ['/flats', 'flats', 'Flats'], ['/more', 'more', 'More']],
  guard: [['/', 'gate', 'Gate'], ['/cameras', 'camera', 'Cameras'], ['/history', 'clock', 'History'], ['/more', 'more', 'More']],
};

function screen(path, me, state) {
  const p = path.split('/');
  if (p[1] === 'more') return p[2] === 'settings' && me.role === 'admin' ? html`<${Settings} />` : html`<${More} me=${me} society=${state.society} camerasOpen=${state.camerasOpen} />`;
  if (p[1] === 'alerts') return html`<${Alerts} me=${me} />`;
  if (p[1] === 'cameras' && state.camerasOpen) return html`<${Cameras} me=${me} />`;
  if (me.role === 'guard') return p[1] === 'history' ? html`<${History} />` : html`<${GuardGate} />`;
  if (p[1] === 'accounts') return html`<${Accounts} me=${me} society=${state.society} />`;
  if (p[1] === 'visitors') return html`<${Visitors} me=${me} camerasOpen=${state.camerasOpen} />`;
  if (me.role === 'admin' && p[1] === 'flats') return p[2] ? html`<${Flat} key=${p[2]} id=${p[2]} society=${state.society} />` : html`<${Flats} society=${state.society} />`;
  return html`<${Home} me=${me} society=${state.society} />`;
}

function App() {
  const [state, setState] = useState(null);
  const [down, setDown] = useState('');
  const path = useRoute();
  const load = () => get('/state').then((s) => { setState(s); setDown(''); document.title = s.society; }, (e) => setDown(e.message));
  useEffect(() => { load(); const a = bus.on('signed-out', load), b = bus.on('signed-in', load); return () => { a(); b(); }; }, []);

  const me = state?.user;
  const ready = me && !me.must_change_pin;
  useEffect(() => {
    if (!ready) return;
    const es = new EventSource('/api/stream');
    es.addEventListener('notification', (e) => {
      const n = JSON.parse(e.data);
      if (n.type === 'visitor' || n.type === 'decision') chime();
      if (n.type !== 'visitor') toast(`${n.title}. ${n.body}`);
      bus.emit('refresh');
    });
    for (const ev of ['changed', 'visitor']) es.addEventListener(ev, () => bus.emit('refresh'));
    let opened = false;
    es.onopen = () => { if (opened) bus.emit('refresh'); opened = true; };
    const wake = () => { if (!document.hidden) bus.emit('refresh'); };
    document.addEventListener('visibilitychange', wake);
    native?.signedIn?.();
    return () => { es.close(); document.removeEventListener('visibilitychange', wake); };
  }, [ready, me?.id]);

  if (!state) return down ? html`<div class="splash"><p>${down}</p><button class="btn sun" onClick=${load}>Try again</button></div>` : html`<div class="splash" role="status"><span class="sr">Opening</span></div>`;
  if (state.setup) return html`<${Setup} state=${state} /><${Toasts} />`;
  if (!me) return html`<${Login} society=${state.society} apk=${state.apk} /><${Toasts} />`;
  if (me.must_change_pin) return html`<${NewPin} first /><${Toasts} />`;
  const here = `/${path.split('/')[1]}`;
  const t = me.role === 'guard' ? tr : (x) => x;
  return html`
    ${screen(path, me, state)}
    ${me.role !== 'guard' && me.flat_id && html`<${AskSheet} />`}
    <nav class="tabs" aria-label="Main">${TABS[me.role].map(([to, icon, label]) => html`<a href=${to} key=${to} aria-current=${here === to ? 'page' : undefined}
      onClick=${(e) => { e.preventDefault(); go(to); }}><${Icon} n=${icon} /><span>${t(label)}</span></a>`)}</nav>
    <${Toasts} />`;
}

// The Android back button closes an open panel first, then goes back a screen.
window.konarkBack = () => { const e = { handled: false }; bus.emit('back', e); return e.handled; };
if ('serviceWorker' in navigator && !native) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.open) { go(e.data.open); bus.emit('refresh'); } });
}
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.installApp = e; bus.emit('can-install'); });
render(html`<${App} />`, document.getElementById('app'));
