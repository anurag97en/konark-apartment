import { html, useState, useEffect, useData, post } from './lib.js';
import { Page, Loading, Empty, Sheet } from './ui.js';
import { tr } from './hindi.js';

const PAUSE_AFTER = 3 * 60 * 1000;   // saves mobile data if someone walks away

function Live({ cam, big, onOpen }) {
  const [src, setSrc] = useState(null), [err, setErr] = useState(''), [run, setRun] = useState(1), [taken, setTaken] = useState(0);
  useEffect(() => {
    if (!run) return;
    let on = true, after = 0, url;
    const began = Date.now();
    (async () => {
      while (on) {
        if (document.hidden) { await new Promise((ok) => setTimeout(ok, 800)); continue; }
        if (Date.now() - began > PAUSE_AFTER) { setRun(0); break; }
        try {
          const r = await fetch(`/api/cameras/${cam.key}/frame?after=${after}`);
          if (!on) break;
          if (!r.ok) throw new Error((await r.json()).error);
          after = Number(r.headers.get('X-Taken')); setTaken(after);
          const next = URL.createObjectURL(await r.blob());
          setSrc(next); if (url) { const old = url; setTimeout(() => URL.revokeObjectURL(old), 500); } url = next; setErr('');
          await new Promise((ok) => setTimeout(ok, big ? 300 : 2500));
        } catch (e) { if (on) { setErr(e instanceof TypeError ? 'No internet connection.' : e.message); await new Promise((ok) => setTimeout(ok, 5000)); } }
      }
    })();
    return () => { on = false; if (url) URL.revokeObjectURL(url); };
  }, [run, cam.key]);
  const time = taken ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(taken) : '';
  return html`<figure class=${`cam ${big ? 'big' : ''}`}><div class="cam-pic">${src && html`<img src=${src} alt=${`Live picture from ${cam.name}`} />`}
      ${!run ? html`<button class="btn sun" onClick=${() => setRun(run + 1)}>Keep watching</button>` : err ? html`<p>${err}</p>` : !src && html`<p>Opening the camera</p>`}</div>
    <figcaption><strong>${cam.name}</strong><span>${time}</span>${!big && html`<button class="btn small quiet" onClick=${onOpen}>Open</button>`}</figcaption></figure>`;
}

export function Cameras({ me }) {
  const s = useData('/cameras');
  const [one, setOne] = useState(null), [key, setKey] = useState(null);
  const d = s.data, admin = me.role === 'admin';
  if (!d) return html`<${Page} title=${tr('Cameras')}><${Loading} state=${s} /><//>`;
  const cam = d.cameras.find((c) => c.key === one);
  if (cam) return html`<${Page} title=${cam.name} action=${html`<button class="btn small quiet" onClick=${() => setOne(null)}>All cameras</button>`}><${Live} key=${cam.key} cam=${cam} big /><p class="fine">The picture refreshes about once a second. Recordings stay on the Hikvision recorder.</p><//>`;
  return html`<${Page} title=${tr('Cameras')} back=${me.role === 'guard' ? null : '/visitors'}>
    ${!d.connectedBefore || !d.cameras.length ? html`<${Empty}><h2>Cameras are not connected yet</h2><p>${admin ? 'Run the camera helper on a computer in the building that is always on. It links your Hikvision recorder to this app.' : 'Ask the secretary to connect them.'}</p><//>`
      : !d.online ? html`<${Empty}><h2>Cameras are offline</h2><p>Check that the helper computer in the building is on and has internet.</p><//>`
        : html`<div class="cams">${d.cameras.map((c) => html`<${Live} key=${c.key} cam=${c} onOpen=${() => setOne(c.key)} />`)}</div>`}
    ${admin && html`<button class="btn quiet" onClick=${async () => setKey('ask')}>${d.connectedBefore ? 'Make a new helper key' : 'Connect cameras'}</button>`}
    ${key && html`<${Sheet} title="Connect cameras" onClose=${() => setKey(null)}>${key === 'ask' ? html`<p>The helper needs a key to send pictures to this app.${d.connectedBefore ? ' A new key stops the old one from working.' : ''}</p><button class="btn" onClick=${async () => setKey((await post('/cameras/key')).key)}>Make the key</button>`
      : html`<p>Paste this into <strong>settings.json</strong> next to <strong>helperKey</strong>. It is shown only now.</p><p class="secret">${key}</p>
        <p>Set <strong>app</strong> to <strong>${location.origin}</strong>, add your recorder's address and a Hikvision user that can only watch live view, then start the helper.</p>`}<//>`}
  <//>`;
}
