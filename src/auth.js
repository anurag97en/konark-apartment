import { randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { q, one, getSettings, setSetting } from './db.js';

const scrypt = promisify(scryptCb);
const sha = (t) => createHash('sha256').update(t).digest('hex');
const DAYS = 180;
export const COOKIE = 'konark_session';

export class Refused extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function hashPin(pin) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(pin, salt, 32)).toString('hex')}`;
}
export async function pinMatches(pin, stored) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(Buffer.from(hash, 'hex'), await scrypt(pin, Buffer.from(salt, 'hex'), 32));
}
export const newPin = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
export const weakPin = (p) => /^(\d)\1+$/.test(p) || '01234567890'.includes(p) || '09876543210'.includes(p);

export function cleanPhone(v) {
  let d = String(v ?? '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

/* ---------- slowing down PIN guessing ---------- */
const tries = new Map();
export function limit(key, max, minutes) {
  const t = Date.now();
  const e = tries.get(key);
  if (!e || e.until < t) return { hit: () => tries.set(key, { n: 1, until: t + minutes * 60000 }) };
  if (e.n >= max) throw new Refused(429, `Too many wrong attempts. Try again in ${Math.ceil((e.until - t) / 60000)} minutes.`);
  return { hit: () => { e.n++; } };
}
export const forgive = (key) => tries.delete(key);
setInterval(() => { for (const [k, e] of tries) if (e.until < Date.now()) tries.delete(k); }, 600000).unref();

/* ---------- sessions ---------- */
const cookie = (value, maxAge) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;

export async function startSession(res, userId) {
  const token = randomBytes(32).toString('base64url');
  await q(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2, now() + make_interval(days => $3))`, [sha(token), userId, DAYS]);
  res.setHeader('Set-Cookie', cookie(token, DAYS * 86400));
}
const tokenOf = (req) => /(?:^|;\s*)konark_session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
export async function endSession(req, res) {
  const t = tokenOf(req);
  if (t) await q('DELETE FROM sessions WHERE token_hash=$1', [sha(t)]);
  res.setHeader('Set-Cookie', cookie('', 0));
}
export async function userFor(req) {
  const t = tokenOf(req);
  if (!t) return null;
  return await one(`SELECT u.id, u.name, u.phone, u.role, u.flat_id, u.must_change_pin, f.code AS flat_code
    FROM sessions s JOIN users u ON u.id=s.user_id LEFT JOIN flats f ON f.id=u.flat_id
    WHERE s.token_hash=$1 AND s.expires_at > now() AND u.active`, [sha(t)]) ?? null;
}
export const endAllSessions = (userId, exceptReq) => {
  const keep = exceptReq ? sha(tokenOf(exceptReq) ?? '') : '';
  return q('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2', [userId, keep]);
};

/* ---------- first-time setup ---------- */
export const needsSetup = async () => !(await one(`SELECT 1 FROM users LIMIT 1`));
export async function setupCode() {
  if (process.env.SETUP_CODE) return process.env.SETUP_CODE;
  let { setup_code: c } = await getSettings();
  if (!c) { c = randomBytes(5).toString('hex').toUpperCase(); await setSetting('setup_code', c); }
  return c;
}
export const sameText = (a, b) => timingSafeEqual(Buffer.from(sha(String(a))), Buffer.from(sha(String(b))));
