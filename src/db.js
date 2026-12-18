import { readFile } from 'node:fs/promises';
import pg from 'pg';

pg.types.setTypeParser(20, Number);      // bigint
pg.types.setTypeParser(1700, Number);    // numeric (sum of bigint)
pg.types.setTypeParser(1082, (v) => v);  // date stays 'YYYY-MM-DD'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Add a PostgreSQL database and point DATABASE_URL at it.');
  process.exit(1);
}

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
  max: 10,
});
pool.on('error', (e) => console.error('Database connection error:', e.message));

export const q = async (text, params, client = pool) => (await client.query(text, params)).rows;
export const one = async (text, params, client = pool) => (await client.query(text, params)).rows[0];

export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

/* The building: 3 floors with 4 flats each (2 front 2BHK, 2 back 1BHK) and 1 flat at parking level. */
const FLATS = [
  ...[1, 2, 3].flatMap((f) => [
    [`${f}01`, f, 'front', '2 BHK'], [`${f}02`, f, 'front', '2 BHK'],
    [`${f}03`, f, 'back', '1 BHK'], [`${f}04`, f, 'back', '1 BHK'],
  ]),
  ['P1', 0, 'parking', 'Parking level'],
];

export const DEFAULTS = {
  society_name: 'Konark Apartment',
  maintenance_amount: 100000,   // ₹1,000
  due_day: 10,
  reminder_every_days: 3,
  opening_balance: 0,
  start_month: null,
  upi_id: '',
  upi_name: '',
  place_name: 'Anurag Residency',                       // how the building is listed on Google Maps
  map_url: 'https://www.google.com/maps/search/?api=1&query=Anurag+Residency+Vaishali+Ghaziabad&query_place_id=ChIJP_G_vtn7DDkRQ_bp94uAcoc',
  owners_see_cameras: false,
  camera_list: [],
};

export async function migrate() {
  await pool.query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));
  for (const [k, v] of Object.entries(DEFAULTS)) {
    await q('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING', [k, JSON.stringify(v)]);
  }
  const { n } = await one('SELECT count(*)::int AS n FROM flats');
  if (n === 0) {
    for (const f of FLATS) await q('INSERT INTO flats (code, floor, side, type) VALUES ($1,$2,$3,$4)', f);
  }
}

export async function getSettings(client = pool) {
  const rows = await q('SELECT key, value FROM settings', [], client);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function setSetting(key, value, client = pool) {
  await q('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2',
    [key, JSON.stringify(value)], client);
}
