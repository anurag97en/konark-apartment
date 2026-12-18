import * as webpush from 'web-push';
import { q, one, getSettings, setSetting } from './db.js';

/* Live connections: user id -> set of open streams (web pages and the Android app). */
const streams = new Map();

export function openStream(userId, res) {
  if (!streams.has(userId)) streams.set(userId, new Set());
  streams.get(userId).add(res);
  const beat = setInterval(() => res.write(': keep-alive\n\n'), 25000);
  res.on('close', () => {
    clearInterval(beat);
    streams.get(userId)?.delete(res);
    if (!streams.get(userId)?.size) streams.delete(userId);
  });
}

export function closeStreams(userId) {
  for (const res of streams.get(userId) ?? []) res.end();
}

export function emit(userIds, event, data, id) {
  const msg = `${id ? `id: ${id}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const uid of new Set(userIds)) for (const res of streams.get(uid) ?? []) res.write(msg);
}

/** Tells every open screen that something changed, so it can reload. */
export function changed(topic) {
  for (const uid of streams.keys()) emit([uid], 'changed', { topic });
}

let vapidReady = false;
export async function initPush() {
  const s = await getSettings();
  let keys = s.vapid_keys;
  if (!keys) { keys = webpush.generateVAPIDKeys(); await setSetting('vapid_keys', keys); }
  webpush.setVapidDetails(process.env.PUBLIC_URL?.startsWith('https://') ? process.env.PUBLIC_URL : 'https://example.com', keys.publicKey, keys.privateKey);
  vapidReady = true;
  return keys.publicKey;
}

async function pushTo(userId, payload) {
  if (!vapidReady || process.env.NODE_ENV === 'test') return;
  for (const s of await q('SELECT * FROM push_subscriptions WHERE user_id=$1', [userId])) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(payload),
        { TTL: payload.type === 'visitor' ? 600 : 86400, urgency: 'high' });
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await q('DELETE FROM push_subscriptions WHERE endpoint=$1', [s.endpoint]);
      else console.error('Push failed:', e.statusCode ?? e.message);
    }
  }
}

/** Saves the alert, shows it live, and pushes it to phones. */
export async function notify(userIds, { type, title, body, link = '/', data = {} }) {
  for (const uid of new Set(userIds)) {
    const n = await one(
      `INSERT INTO notifications (user_id, type, title, body, link, data) VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id, type, title, body, link, data, created_at`,
      [uid, type, title, body, link, JSON.stringify(data)]);
    emit([uid], 'notification', n, n.id);
    pushTo(uid, n).catch((e) => console.error('Push failed:', e.message));
  }
}

const ids = (rows) => rows.map((r) => r.id);
export const flatUsers = async (flatId) => ids(await q('SELECT id FROM users WHERE active AND flat_id=$1', [flatId]));
export const admins = async () => ids(await q(`SELECT id FROM users WHERE active AND role='admin'`));
export const guards = async () => ids(await q(`SELECT id FROM users WHERE active AND role='guard'`));
export const residents = async () => ids(await q(`SELECT id FROM users WHERE active AND role IN ('admin','owner')`));
