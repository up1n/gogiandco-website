// Visitor counter for gogiandco.com: takes visits from /visits.js, stores them in D1, shows the dashboard.
// Privacy rules this file keeps (privacy.html > Visitor statistics describes them, so change both together):
//  - the IP address is used in memory only, never stored
//  - "visitor" is a hash with a random salt that is deleted after the day ends, so nobody can be followed across days
//  - Quebec, EU, UK, Iceland, Liechtenstein, Norway and Switzerland: country only, no city and no visitor hash
//  - visit records are deleted after KEEP_DAYS
import PAGE from './dashboard.html';

const KEEP_DAYS = 1095;
const LIVE_MS = 75e3; // the page reports every 30 seconds
const COUNTRY_ONLY = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO CH GB'.split(' '));
const EVENTS = new Set(['cart_open', 'cart_start', 'order', 'quiz', 'quote', 'wholesale', 'chat']);
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|whatsapp|monitor|curl|wget|python/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS views (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, day TEXT NOT NULL, hour INTEGER NOT NULL,
    seen INTEGER NOT NULL, seconds INTEGER NOT NULL DEFAULT 0, visitor TEXT, path TEXT NOT NULL, referrer TEXT, source TEXT,
    medium TEXT, campaign TEXT, device TEXT, country TEXT, region TEXT, city TEXT, lat REAL, lon REAL) WITHOUT ROWID`,
  'CREATE INDEX IF NOT EXISTS views_day ON views (day)',
  'CREATE TABLE IF NOT EXISTS events (view_id TEXT NOT NULL, name TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (view_id, name)) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS salts (day TEXT PRIMARY KEY, salt TEXT NOT NULL) WITHOUT ROWID',
];
let ready;
const setUp = db => (ready ??= db.batch(SCHEMA.map(s => db.prepare(s))).catch(e => { ready = null; throw e; }));

const clock = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
function localTime(ts) {
  const p = Object.fromEntries(clock.formatToParts(ts).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour };
}
const dayBefore = (day, n) => new Date(Date.parse(day) - n * 864e5).toISOString().slice(0, 10);
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const text = (v, n) => (typeof v === 'string' && v.trim() ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n) : null);

async function visitorHash(db, day, ip, ua) {
  let row = await db.prepare('SELECT salt FROM salts WHERE day = ?').bind(day).first();
  if (!row) {
    await db.prepare('INSERT OR IGNORE INTO salts VALUES (?, ?)').bind(day, hex(crypto.getRandomValues(new Uint8Array(32)))).run();
    row = await db.prepare('SELECT salt FROM salts WHERE day = ?').bind(day).first();
  }
  return (await sha(`${row.salt}|${ip}|${ua}`)).slice(0, 16);
}

// Flood limit, so junk visits can't use up the free daily database writes the order system shares.
// Real pages send about 2 messages a minute. The sender's address is in memory only, never stored.
const WINDOW = 10 * 60e3, PER_SENDER = 300, NEW_VIEWS = 60, VIEWS_A_DAY = 15000, senders = new Map();
let today = { day: '', views: 0 };
const sender = ip => { if (!ip.includes(':')) return ip; const [a, b] = ip.split('::'), h = a ? a.split(':') : [], t = b ? b.split(':') : [];
  return (b === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t]).slice(0, 4).map(x => parseInt(x, 16) || 0).join(':'); };
function flooding(ip, isView, now) {
  if (senders.size > 5000) senders.clear();
  const who = sender(ip); let s = senders.get(who);
  if (!s || s.from < now - WINDOW) senders.set(who, s = { from: now, all: 0, views: 0 });
  if (isView) s.views++;
  return ++s.all > PER_SENDER || s.views > NEW_VIEWS;
}

async function collect(req, env) {
  const done = new Response(null, { status: 204 });
  const ua = req.headers.get('user-agent') || '';
  if (req.headers.get('origin') !== env.SITE || !ua || BOT.test(ua)) return done;
  if (req.headers.get('sec-gpc') === '1' || req.headers.get('dnt') === '1') return done;
  const raw = await req.text();
  if (raw.length > 2000) return done;
  let m; try { m = JSON.parse(raw); } catch { return done; }
  if (!m || typeof m !== 'object' || !UUID.test(m.id)) return done;
  const db = env.DB, now = Date.now();
  if (flooding(req.headers.get('cf-connecting-ip') || '', m.t === 'view', now)) return done;
  await setUp(db);

  if (m.t === 'view') {
    const { day, hour } = localTime(now), cf = req.cf || {};
    if (today.day !== day) today = { day, views: (await db.prepare('SELECT COUNT(*) AS n FROM views WHERE day = ?').bind(day).first()).n };
    if (++today.views > VIEWS_A_DAY) return done;
    const country = text(cf.country, 2);
    const coarse = !country || COUNTRY_ONLY.has(country) || (country === 'CA' && (!cf.regionCode || cf.regionCode === 'QC'));
    const visitor = coarse ? null : await visitorHash(db, day, req.headers.get('cf-connecting-ip') || '', ua);
    const round = v => (coarse || v == null || !isFinite(+v) ? null : Math.round(+v * 10) / 10);
    const device = /ipad|tablet/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua)) ? 'Tablet' : /mobi|iphone/i.test(ua) ? 'Phone' : 'Computer';
    await db.prepare('INSERT OR IGNORE INTO views (id, ts, day, hour, seen, visitor, path, referrer, source, medium, campaign, device, country, region, city, lat, lon) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(m.id, now, day, hour, now, visitor, (text(m.path, 120) || '/').split(/[?#]/)[0], text(m.ref, 80), text(m.src, 60), text(m.med, 60), text(m.camp, 80), device,
        country, coarse ? null : text(cf.region, 60), coarse ? null : text(cf.city, 80), round(cf.latitude), round(cf.longitude)).run();
  } else if (m.t === 'beat') {
    const s = Math.max(0, Math.min(7200, Math.round(+m.s) || 0));
    // A page that was closed or hidden stops counting as "online now" straight away.
    await db.prepare('UPDATE views SET seen = ?, seconds = MAX(seconds, ?) WHERE id = ? AND ts > ?').bind(m.end ? now - LIVE_MS : now, s, m.id, now - 864e5).run();
  } else if (m.t === 'event' && EVENTS.has(m.name)) {
    await db.prepare('INSERT OR IGNORE INTO events SELECT id, ?, ? FROM views WHERE id = ? AND ts > ?').bind(m.name, now, m.id, now - 864e5).run();
  }
  return done;
}

// ---- dashboard ----
const session = key => sha('gogi-visits-session|' + key);
async function signedIn(req, env) {
  const c = /(?:^|;\s*)__Host-gv=([0-9a-f]{64})/.exec(req.headers.get('cookie') || '');
  return !!c && c[1] === await session(env.DASH_KEY);
}
const PERSON = "COUNT(DISTINCT day || visitor)";
const json = data => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

async function live(db) {
  const now = Date.now();
  const { results } = await db.prepare(`SELECT v.ts, v.path, v.referrer, v.source, v.device, v.country, v.region, v.city, v.lat, v.lon, v.visitor,
      (SELECT group_concat(name) FROM events e WHERE e.view_id = v.id) AS events
    FROM views v WHERE v.day >= ? AND v.seen > ? ORDER BY v.ts DESC LIMIT 200`).bind(dayBefore(localTime(now).day, 1), now - LIVE_MS).all();
  const people = new Set(), out = [];
  for (const { visitor, ...r } of results) { // one line per person, their newest page
    if (visitor && people.has(visitor)) continue;
    if (visitor) people.add(visitor);
    out.push(r);
  }
  return { now, visitors: out };
}

async function report(db, days) {
  const today = localTime(Date.now()).day;
  const from = days ? dayBefore(today, days - 1) : '0000';
  const q = (sql) => db.prepare(sql).bind(from);
  const has = n => `SUM(EXISTS (SELECT 1 FROM events e WHERE e.view_id = views.id AND e.name = '${n}'))`;
  const r = await db.batch([
    q(`SELECT ${PERSON} AS people, COUNT(*) AS views, AVG(NULLIF(seconds, 0)) AS seconds, MIN(day) AS first FROM views WHERE day >= ?`),
    q(`SELECT day, ${PERSON} AS people, COUNT(*) AS views FROM views WHERE day >= ? GROUP BY day ORDER BY day`),
    q(`SELECT country, region, city, AVG(lat) AS lat, AVG(lon) AS lon, ${PERSON} AS people, COUNT(*) AS views, ${has('cart_open')} AS carts, ${has('order')} AS orders
       FROM views WHERE day >= ? GROUP BY country, region, city ORDER BY views DESC LIMIT 1000`),
    q(`SELECT source, referrer, ${PERSON} AS people, COUNT(*) AS views FROM views WHERE day >= ? GROUP BY source, referrer ORDER BY views DESC LIMIT 200`),
    q(`SELECT path, ${PERSON} AS people, COUNT(*) AS views FROM views WHERE day >= ? GROUP BY path ORDER BY views DESC LIMIT 100`),
    q(`SELECT e.name, COUNT(*) AS n FROM views v JOIN events e ON e.view_id = v.id WHERE v.day >= ? GROUP BY e.name`),
    q(`SELECT hour, COUNT(*) AS views FROM views WHERE day >= ? GROUP BY hour`),
    q(`SELECT device, COUNT(*) AS views FROM views WHERE day >= ? GROUP BY device ORDER BY views DESC`),
  ]);
  const [total, daily, places, sources, pages, events, hours, devices] = r.map(x => x.results);
  return { today, from: days ? from : (total[0].first || today), total: total[0], daily, places, sources, pages, events, hours, devices };
}

const COLS = ['id', 'day', 'hour', 'ts', 'seconds', 'visitor', 'path', 'referrer', 'source', 'medium', 'campaign', 'device', 'country', 'region', 'city', 'lat', 'lon', 'events'];
function cell(v) {
  let s = v == null ? '' : String(v);
  if (typeof v === 'string' && /^[=+\-@\t]/.test(s)) s = "'" + s; // a spreadsheet must not run it as a formula
  return /[",\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
}
function csv(db) {
  const enc = new TextEncoder(); let last = '';
  return new Response(new ReadableStream({
    start(c) { c.enqueue(enc.encode('\ufeff' + COLS.join(',') + '\n')); },
    async pull(c) {
      const { results } = await db.prepare(`SELECT *, (SELECT group_concat(name, ' ') FROM events e WHERE e.view_id = views.id) AS events FROM views WHERE id > ? ORDER BY id LIMIT 2000`).bind(last).all();
      if (!results.length) return c.close();
      last = results.at(-1).id;
      c.enqueue(enc.encode(results.map(r => COLS.map(k => cell(k === 'ts' ? new Date(r.ts).toISOString() : r[k])).join(',')).join('\n') + '\n'));
    },
  }), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="gogi-website-visits-${localTime(Date.now()).day}.csv"`, 'cache-control': 'no-store' } });
}

const HEAD = {
  'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'same-origin',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};
const login = (msg, status = 200) => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Gogi &amp; Co. visitors</title>
<style>body{background:#0c0a07;color:#f8f3e3;font:16px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0}form{display:grid;gap:12px;width:min(320px,86vw)}h1{font-size:20px;margin:0}input,button{font:inherit;padding:11px;border-radius:6px;border:1px solid #6b5a30;background:#1d170d;color:inherit}button{background:#e8bd5f;color:#1d1503;font-weight:600;cursor:pointer}p{margin:0}</style>
<form method="post" action="/login"><h1>Gogi &amp; Co. website visitors</h1><label for="k">Password</label><input id="k" name="key" type="password" autocomplete="current-password" required autofocus><button>Open dashboard</button><p role="alert">${msg}</p></form></html>`, { status, headers: HEAD });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/v') return req.method === 'POST' ? collect(req, env) : new Response(null, { status: 405 });
    if (!env.DASH_KEY || env.DASH_KEY.length < 12) return login('Set a DASH_KEY secret of at least 12 characters in Cloudflare first.', 503);
    if (url.pathname === '/login' && req.method === 'POST') {
      const given = String((await req.formData()).get('key') || '');
      if (await session(given) !== await session(env.DASH_KEY)) {
        await new Promise(r => setTimeout(r, 1000));
        return login('That password is not right.', 401);
      }
      return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': `__Host-gv=${await session(env.DASH_KEY)}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=7776000` } });
    }
    if (!await signedIn(req, env)) return url.pathname === '/' ? login('') : new Response('Sign in first', { status: 401 });
    if (url.pathname === '/') return new Response(PAGE, { headers: HEAD });
    await setUp(env.DB);
    if (url.pathname === '/api/live') return json(await live(env.DB));
    if (url.pathname === '/api/report') return json(await report(env.DB, Math.max(0, Math.min(3650, parseInt(url.searchParams.get('days'), 10) || 0))));
    if (url.pathname === '/export.csv') return csv(env.DB);
    return new Response('Not found', { status: 404 });
  },
  async scheduled(_event, env) {
    await setUp(env.DB);
    const today = localTime(Date.now()).day, old = dayBefore(today, KEEP_DAYS);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM salts WHERE day < ?').bind(today),
      env.DB.prepare('DELETE FROM events WHERE view_id IN (SELECT id FROM views WHERE day < ?)').bind(old),
      env.DB.prepare('DELETE FROM views WHERE day < ?').bind(old),
    ]);
  },
};
