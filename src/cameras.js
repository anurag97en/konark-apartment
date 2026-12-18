import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { getSettings, setSetting } from './db.js';
import { changed } from './notify.js';
import { Refused, limit } from './auth.js';

/*
 * Live pictures from the building's cameras.
 * A small helper inside the building connects out to this server. It sends pictures only while
 * someone has a camera open. Pictures are held in memory for a moment and never saved.
 */
const live = new Map();     // camera key -> { jpg, at, wanted, problem, waiters }
let helper = null;          // the helper's open connection
let sent = '';
const WATCH_MS = 12000;

const sha = (t) => createHash('sha256').update(t).digest();
const cam = (key) => { if (!live.has(key)) live.set(key, { jpg: null, at: 0, wanted: 0, problem: null, waiters: new Set() }); return live.get(key); };
const tellHelper = () => {
  const keys = [...live].filter(([, c]) => Date.now() - c.wanted < WATCH_MS).map(([k]) => k).sort();
  if (helper && keys.join() !== sent) { sent = keys.join(); helper.write(`event: watch\ndata: ${JSON.stringify({ keys })}\n\n`); }
};
setInterval(() => {
  tellHelper();
  for (const c of live.values()) if (c.jpg && Date.now() - c.at > 60000) c.jpg = null;
}, 3000).unref();

/* ---------- the helper's side: it signs in with its own key, not a person's account ---------- */
export const helperRoutes = express.Router();
helperRoutes.use(async (req, res, next) => {
  const tries = limit(`helper:${req.ip}`, 20, 15);
  const key = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
  const { camera_key_hash: hash } = await getSettings();
  if (!hash || !timingSafeEqual(sha(key), Buffer.from(hash, 'hex'))) { tries.hit(); throw new Refused(401, 'The camera helper key is not right. Make a new one in the app.'); }
  next();
});
helperRoutes.get('/stream', (req, res) => {
  helper?.end();
  helper = res; sent = '';
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  res.flushHeaders(); res.write(': connected\n\n');
  const beat = setInterval(() => res.write(': keep-alive\n\n'), 20000);
  res.on('close', () => { clearInterval(beat); if (helper === res) { helper = null; changed('cameras'); } });
  tellHelper(); changed('cameras');
});
helperRoutes.post('/hello', express.json({ limit: '20kb' }), async (req, res) => {
  const list = (Array.isArray(req.body?.cameras) ? req.body.cameras : []).slice(0, 32)
    .map((c) => ({ key: String(c.key ?? '').slice(0, 40), name: String(c.name ?? '').trim().slice(0, 40) }))
    .filter((c) => /^[\w-]+$/.test(c.key) && c.name);
  await setSetting('camera_list', list);
  changed('cameras');
  res.json({ cameras: list.length });
});
helperRoutes.post('/frame/:key', express.raw({ type: 'image/jpeg', limit: '2mb' }), (req, res) => {
  const b = req.body;
  if (!Buffer.isBuffer(b) || b[0] !== 0xff || b[1] !== 0xd8) throw new Refused(400, 'Not a JPEG picture.');
  const c = cam(req.params.key);
  Object.assign(c, { jpg: b, at: Date.now(), problem: null });
  for (const w of c.waiters) w(); c.waiters.clear();
  res.status(204).end();
});
helperRoutes.post('/problem/:key', express.json({ limit: '5kb' }), (req, res) => {
  const c = cam(req.params.key);
  c.problem = String(req.body?.message ?? 'This camera is not answering.').slice(0, 160);
  for (const w of c.waiters) w(); c.waiters.clear();
  res.status(204).end();
});

/* ---------- the app's side ---------- */
export function cameraRoutes(app, { admin, everyone }) {
  const viewer = async (req, res, next) => {
    if (req.user.role === 'owner' && !(await getSettings()).owners_see_cameras) throw new Refused(403, 'The secretary has not opened the cameras to owners.');
    next();
  };
  app.get('/api/cameras', everyone, viewer, async (req, res) => {
    const s = await getSettings();
    res.json({ online: !!helper, connectedBefore: !!s.camera_key_hash, cameras: s.camera_list ?? [] });
  });
  app.get('/api/cameras/:key/frame', everyone, viewer, async (req, res) => {
    const s = await getSettings();
    if (!(s.camera_list ?? []).some((c) => c.key === req.params.key)) throw new Refused(404, 'That camera was not found.');
    if (!helper) throw new Refused(503, 'The cameras are offline. Check that the helper computer in the building is on.');
    const c = cam(req.params.key);
    const after = Number(req.query.after) || 0;
    c.wanted = Date.now(); c.problem = null; tellHelper();
    if (!c.jpg || c.at <= after) {
      await new Promise((ok) => {
        const done = () => { clearTimeout(t); c.waiters.delete(done); ok(); };
        const t = setTimeout(done, 10000);
        c.waiters.add(done); res.on('close', done);
      });
    }
    if (c.problem) throw new Refused(502, c.problem);
    if (!c.jpg || c.at <= after) throw new Refused(504, 'No picture from this camera yet.');
    res.set({ 'Content-Type': 'image/jpeg', 'X-Taken': String(c.at) }).send(c.jpg);
  });
  app.post('/api/cameras/key', admin, async (req, res) => {
    const key = `cam_${randomBytes(24).toString('base64url')}`;
    await setSetting('camera_key_hash', sha(key).toString('hex'));
    helper?.end();
    res.json({ key });
  });
}
