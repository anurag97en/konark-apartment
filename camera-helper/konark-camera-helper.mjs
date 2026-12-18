#!/usr/bin/env node
/*
 * Konark camera helper
 * Runs on an always-on computer inside the building. It reads pictures from the Hikvision
 * recorder over the building's own network and sends them to the app only while someone is watching.
 * The recorder password never leaves this computer, and no router port needs to be opened.
 *
 * Needs Node.js 20 or newer. Start it with:  node konark-camera-helper.mjs
 */
import { readFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';

const file = process.argv[2] ?? new URL('./settings.json', import.meta.url);
const cfg = JSON.parse(await readFile(file, 'utf8').catch(() => { console.error('settings.json was not found next to this program. Copy settings.example.json to settings.json and fill it in.'); process.exit(1); }));
const appUrl = String(cfg.app ?? '').replace(/\/+$/, '');
if (!/^https?:\/\//.test(appUrl) || !cfg.helperKey) { console.error('Fill in "app" and "helperKey" in settings.json.'); process.exit(1); }
const cams = (cfg.cameras ?? []).map((c, i) => ({
  key: `cam-${i + 1}`, name: c.name, channel: c.channel ?? 1,
  address: c.address ?? cfg.recorder?.address, user: c.user ?? cfg.recorder?.user, password: c.password ?? cfg.recorder?.password,
}));
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);

/* ---------- Hikvision sign-in (HTTP digest) ---------- */
const digests = new Map();
const hash = (alg, t) => createHash(alg).update(t).digest('hex');
function parseChallenge(h) {
  const out = {};
  for (const m of h.replace(/^Digest\s+/i, '').matchAll(/(\w+)=(?:"([^"]*)"|([^\s,]+))/g)) out[m[1].toLowerCase()] = m[2] ?? m[3];
  return out;
}
function answer(d, cam, method, uri) {
  const alg = /sha-?256/i.test(d.algorithm ?? '') ? 'sha256' : 'md5';
  const nc = String(++d.count).padStart(8, '0'), cnonce = randomBytes(8).toString('hex');
  const ha1 = hash(alg, `${cam.user}:${d.realm}:${cam.password}`), ha2 = hash(alg, `${method}:${uri}`);
  const qop = d.qop?.split(',').map((x) => x.trim()).includes('auth') ? 'auth' : null;
  const response = hash(alg, qop ? `${ha1}:${d.nonce}:${nc}:${cnonce}:${qop}:${ha2}` : `${ha1}:${d.nonce}:${ha2}`);
  return `Digest username="${cam.user}", realm="${d.realm}", nonce="${d.nonce}", uri="${uri}", response="${response}"`
    + (d.algorithm ? `, algorithm=${d.algorithm}` : '') + (d.opaque ? `, opaque="${d.opaque}"` : '') + (qop ? `, qop=${qop}, nc=${nc}, cnonce="${cnonce}"` : '');
}
async function hikGet(cam, uri) {
  const base = /^https?:\/\//.test(cam.address) ? cam.address.replace(/\/+$/, '') : `http://${cam.address}`;
  const call = (auth) => fetch(base + uri, { headers: auth ? { authorization: auth } : {}, signal: AbortSignal.timeout(8000) });
  let d = digests.get(base);
  let r = await call(d && answer(d, cam, 'GET', uri));
  if (r.status === 401) {
    const h = r.headers.get('www-authenticate') ?? '';
    await r.arrayBuffer();
    if (!/digest/i.test(h)) throw new Error('The recorder did not offer digest sign-in. Set Web Authentication to "digest" in its security settings.');
    d = { ...parseChallenge(h.slice(h.search(/digest/i))), count: 0 };
    digests.set(base, d);
    r = await call(answer(d, cam, 'GET', uri));
    if (r.status === 401) { digests.delete(base); const e = new Error('The recorder refused the user name or password in settings.json.'); e.login = true; throw e; }
  }
  return r;
}

/* Recorders and single cameras use slightly different addresses for a still picture; remember the one that works. */
const paths = (c) => [`/ISAPI/Streaming/channels/${c.channel}02/picture`, `/ISAPI/Streaming/channels/${c.channel}01/picture`,
  `/ISAPI/ContentMgmt/StreamingProxy/channels/${c.channel}01/picture`, `/ISAPI/Streaming/channels/${c.channel}/picture`];
async function picture(cam) {
  for (const p of cam.path ? [cam.path] : paths(cam)) {
    const r = await hikGet(cam, p);
    const b = Buffer.from(await r.arrayBuffer());
    if (r.ok && b[0] === 0xff && b[1] === 0xd8) { cam.path = p; return b; }
  }
  cam.path = null;
  throw new Error(`${cam.name} did not give a picture. Check its channel number and that it is online.`);
}

/* ---------- talking to the app ---------- */
const send = (path, type, body) => fetch(`${appUrl}/api/helper${path}`, { method: 'POST', headers: { authorization: `Bearer ${cfg.helperKey}`, 'content-type': type }, body, signal: AbortSignal.timeout(15000) });
let watching = new Set();
const busy = new Set();
async function run(cam) {
  if (busy.has(cam.key)) return;
  busy.add(cam.key);
  log('Showing', cam.name);
  while (watching.has(cam.key)) {
    const t = Date.now();
    let wait = 1000;
    try { await send(`/frame/${cam.key}`, 'image/jpeg', await picture(cam)); }
    catch (e) {
      const msg = e.name === 'TimeoutError' || e.cause ? `${cam.name} is not answering. Check the recorder and its network cable.` : e.message;
      log(msg);
      await send(`/problem/${cam.key}`, 'application/json', JSON.stringify({ message: msg })).catch(() => {});
      wait = e.login ? 60000 : 5000;   // recorders lock the account after repeated wrong passwords, so go slowly
    }
    await new Promise((ok) => setTimeout(ok, Math.max(200, wait - (Date.now() - t))));
  }
  busy.delete(cam.key);
  log('Stopped', cam.name);
}

async function connect() {
  const r = await fetch(`${appUrl}/api/helper/stream`, { headers: { authorization: `Bearer ${cfg.helperKey}` } });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `The app answered ${r.status}.`);
  await send('/hello', 'application/json', JSON.stringify({ cameras: cams.map(({ key, name }) => ({ key, name })) }));
  log(`Connected to ${appUrl} with ${cams.length} cameras. Waiting for someone to open one.`);
  let buf = '';
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    let t;
    const { value, done } = await Promise.race([reader.read(), new Promise((_, no) => { t = setTimeout(() => no(new Error('Connection went quiet.')), 60000); })]).finally(() => clearTimeout(t));
    if (done) return;
    buf += value;
    for (let i; (i = buf.indexOf('\n\n')) >= 0; buf = buf.slice(i + 2)) {
      const block = buf.slice(0, i);
      if (!block.includes('event: watch')) continue;
      watching = new Set(JSON.parse(/^data: (.*)$/m.exec(block)[1]).keys);
      for (const c of cams) if (watching.has(c.key)) run(c);
    }
  }
}

if (process.argv.includes('--test')) {
  for (const c of cams) await picture(c).then((b) => log(`${c.name}: OK (${Math.round(b.length / 1024)} KB)`), (e) => log(`${c.name}: ${e.message}`));
  process.exit(0);
}
for (let wait = 2; ; wait = Math.min(wait * 2, 60)) {
  try { await connect(); wait = 1; log('Disconnected. Reconnecting.'); } catch (e) { log(`${e.cause ? 'Could not reach the app. Check the internet connection.' : e.message} Trying again in ${wait} seconds.`); }
  watching = new Set();
  await new Promise((ok) => setTimeout(ok, wait * 1000));
}
