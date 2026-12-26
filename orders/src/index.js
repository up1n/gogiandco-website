// Website orders for gogiandco.com: the cart posts here, the order gets a number and is saved in D1 (private),
// paying orders go to Stripe Checkout, and each order is copied to HubSpot as a deal with a task for Upvan.
// Secrets (set in Cloudflare by the owner, never committed): STRIPE_KEY, STRIPE_WEBHOOK_SECRET, HUBSPOT_TOKEN, DASH_KEY,
// and for test orders STRIPE_TEST_KEY, STRIPE_TEST_WEBHOOK_SECRET (Stripe test mode: no real money).
// Test orders (cart opened with ?test=1) are numbered TEST-…, use Stripe test mode, skip HubSpot and are left out of /stats.
// Variables: SITE, PAY_LIVE ("true" only after Upvan switches payments on), PAY_OPENS_AT (ISO time).
import { quote } from './pricing.js';

const HUBSPOT_OWNER = '107831619';
const STAGE = { ordered: 'decisionmakerboughtin', checkout: 'decisionmakerboughtin', review: 'appointmentscheduled', quote: 'appointmentscheduled', paid: 'contractsent' };
const LABEL = { ordered: 'Order, unpaid (pay from 1 Jan)', checkout: 'Sent to Stripe checkout', review: 'Order of 6+, check before payment', quote: 'Needs custom delivery quote', paid: 'Paid' };
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,}$/;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT UNIQUE, created INTEGER NOT NULL,
    status TEXT NOT NULL, choice TEXT NOT NULL, qty INTEGER NOT NULL, unit INTEGER, goods INTEGER, delivery INTEGER, total INTEGER,
    zone TEXT, zip TEXT, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT, food_business TEXT, health_ok TEXT,
    stripe_session TEXT, paid_at INTEGER, paid_total INTEGER, ship_zip TEXT, ship_by INTEGER, shipped_at INTEGER, delay_notice_at INTEGER,
    delay_new_date INTEGER, delay_count INTEGER NOT NULL DEFAULT 0, delivered_at INTEGER, refunded_at INTEGER, refund_total INTEGER, payment_intent TEXT,
    terms_version TEXT, test INTEGER NOT NULL DEFAULT 0, hubspot_deal TEXT, note TEXT)`,
  'CREATE INDEX IF NOT EXISTS orders_created ON orders (created)',
  `CREATE TABLE IF NOT EXISTS notices (id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT NOT NULL, type TEXT NOT NULL, drafted_at INTEGER, sent_at INTEGER, buyer_reply TEXT)`,
];
let ready;
const setUp = db => (ready ??= db.batch(SCHEMA.map(s => db.prepare(s))).catch(e => { ready = null; throw e; }));

const text = (v, n) => (typeof v === 'string' && v.trim() ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : null);
const json = (body, status, origin) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...(origin ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}) } });
const paymentsOpen = (env, test) => test ? !!env.STRIPE_TEST_KEY : env.PAY_LIVE === 'true' && Date.now() >= Date.parse(env.PAY_OPENS_AT || '2027-01-01T05:00:00Z') && !!env.STRIPE_KEY;
const DAY = 864e5, SHIP_DAYS = 90, TERMS_VERSION = 'preorder-terms 25 Dec 2026';
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const same = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
const keyOk = (req, env) => { const k = new URL(req.url).searchParams.get('key') || req.headers.get('x-key') || ''; return !!env.DASH_KEY && env.DASH_KEY.length >= 12 && same(k, env.DASH_KEY); };

async function stripe(env, path, form, test) {
  const r = await fetch('https://api.stripe.com/v1/' + path, { method: 'POST', headers: { authorization: 'Bearer ' + (test ? env.STRIPE_TEST_KEY : env.STRIPE_KEY), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });
  const d = await r.json();
  if (!r.ok) throw new Error('Stripe: ' + (r.status === 401 ? 'key refused, check the Stripe secret in Cloudflare' : d.error && d.error.message || r.status));
  return d;
}

function checkoutForm(env, o) {
  const site = env.SITE;
  return {
    mode: 'payment', client_reference_id: o.number, 'metadata[order]': o.number, 'payment_intent_data[metadata][order]': o.number,
    customer_email: o.email, 'phone_number_collection[enabled]': 'true',
    'line_items[0][quantity]': String(o.qty), 'line_items[0][price_data][currency]': 'usd', 'line_items[0][price_data][unit_amount]': String(o.unit * 100),
    'line_items[0][price_data][tax_behavior]': 'exclusive', 'line_items[0][price_data][product_data][name]': (o.test ? 'TEST ORDER - ' : '') + 'Gogi & Co. Home Tandoor (pre-order)',
    'line_items[0][price_data][product_data][description]': 'Round stainless steel, 18 x 24 in, clay pot, insulated. Charcoal use. Ships within 90 days of payment.',
    'shipping_address_collection[allowed_countries][0]': 'US',
    'shipping_options[0][shipping_rate_data][type]': 'fixed_amount', 'shipping_options[0][shipping_rate_data][display_name]': 'Delivery ' + o.zone,
    'shipping_options[0][shipping_rate_data][fixed_amount][amount]': String(o.delivery * 100), 'shipping_options[0][shipping_rate_data][fixed_amount][currency]': 'usd',
    'shipping_options[0][shipping_rate_data][tax_behavior]': 'exclusive',
    'automatic_tax[enabled]': 'true', 'consent_collection[terms_of_service]': 'required',
    'custom_text[submit][message]': 'All sales final. Cancel before it leaves India: we keep $200 per tandoor plus costs. Full refund if not shipped in 90 days.',
    success_url: `${site}/?order=${o.number}${o.test ? '&test=1' : ''}&paid=1#join`, cancel_url: `${site}/?order=${o.number}${o.test ? '&test=1' : ''}#join`,
  };
}

async function hubspot(env, path, method, body) {
  const r = await fetch('https://api.hubapi.com' + path, { method, headers: { authorization: 'Bearer ' + env.HUBSPOT_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('HubSpot ' + path + ': ' + r.status + ' ' + (d.message || ''));
  return d;
}

// Copies the order to HubSpot: contact (by email), deal in "Tandoor leads", and a same-day task for Upvan.
async function toHubspot(env, o) {
  if (!env.HUBSPOT_TOKEN) return;
  const [first, ...rest] = o.name.split(' ');
  const c = await hubspot(env, '/crm/v3/objects/contacts/batch/upsert', 'POST', { inputs: [{ idProperty: 'email', id: o.email, properties: {
    email: o.email, firstname: first, lastname: rest.join(' '), phone: o.phone || '', zip: o.zip || '', gogi_lead_form: 'cart_preorder', gogi_lead_source: 'website_form', product_interest: 'home_round',
    sales_country: /^[A-Za-z]\d[A-Za-z]/.test(o.zip || '') ? 'CA' : 'US' } }] });
  const contactId = c.results[0].id;
  const deal = await hubspot(env, '/crm/v3/objects/deals', 'POST', {
    properties: { dealname: `${o.number} · ${o.qty} × Home Tandoor · ${LABEL[o.status]}`, pipeline: 'default', dealstage: STAGE[o.status],
      amount: o.total !== null ? String(o.total) : '', gogi_units: String(o.qty), gogi_delivery_zip: o.zip || '', hubspot_owner_id: HUBSPOT_OWNER,
      gogi_order_number: o.number, gogi_selling_entity: 'gogi_llc', ...(o.delivery !== null ? { gogi_delivery_method: 'local_delivery' } : {}) },
    associations: [{ to: { id: contactId }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 3 }] }],
  });
  await env.DB.prepare('UPDATE orders SET hubspot_deal = ? WHERE number = ?').bind(deal.id, o.number).run();
  await hubspot(env, '/crm/v3/objects/tasks', 'POST', {
    properties: { hs_timestamp: new Date().toISOString(), hs_task_subject: `New website order ${o.number}: ${o.name}, ${o.qty} tandoor${o.qty > 1 ? 's' : ''}`,
      hs_task_body: summary(o), hs_task_status: 'NOT_STARTED', hs_task_priority: 'HIGH', hs_task_type: 'TODO', hubspot_owner_id: HUBSPOT_OWNER },
    associations: [{ to: { id: deal.id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 216 }] },
      { to: { id: contactId }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 204 }] }],
  });
}

// Email alert to order@gogiandco.com: a private Google Form ("Gogi & Co. new website orders (alerts)", owner order@gogiandco.com)
// with "email me on each response" switched on. Orders never go to the pricing sheet.
// This address is public, so anyone could send a fake alert: check Stripe before shipping. The secret ALERT_FORM (a new form's address) replaces it.
const ALERT_FORM = 'https://docs.google.com/forms/d/e/1FAIpQLSeply34b01atuyFvJ8dF11faTPbDG7MHyv7YA_ZTS7LsF_zPA/formResponse';
const alertEmail = (env, body) => fetch(env.ALERT_FORM || ALERT_FORM, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ 'entry.1090606091': body.slice(0, 3000) }) });

const money = n => (n === null || n === undefined ? 'custom' : '$' + n.toLocaleString('en-US'));
const summary = o => [`${o.number} · ${LABEL[o.status]}`, `${o.qty} × Home Tandoor at ${money(o.unit)} = ${money(o.goods)}`,
  `Delivery ${o.zone}: ${money(o.delivery)} · Total before tax ${money(o.total)}`, `ZIP ${o.zip} · ${o.email} · ${o.phone || 'no phone'}`,
  o.food_business ? `Food business: ${o.food_business} · Health dept approval: ${o.health_ok || '-'}` : ''].filter(Boolean).join('\n');

// Stops a script from flooding us with fake orders (each one also makes an email and a HubSpot deal).
// Per sender: IP address in memory only, never stored. Overall: counted from the orders table.
const WINDOW = 10 * 60e3, PER_SENDER = 5, OVERALL = 40, senders = new Map();
async function tooMany(db, ip, now) {
  const recent = (senders.get(ip) || []).filter(t => t > now - WINDOW);
  if (ip && recent.length >= PER_SENDER) return true;
  const r = await db.prepare('SELECT COUNT(*) AS n FROM orders WHERE created > ?').bind(now - WINDOW).first();
  if (r.n >= OVERALL) return true;
  if (senders.size > 5000) senders.clear();
  if (ip) senders.set(ip, [...recent, now]);
  return false;
}

async function placeOrder(req, env, ctx) {
  const origin = req.headers.get('origin');
  if (origin !== env.SITE) return json({ error: 'origin' }, 403);
  const raw = await req.text();
  if (raw.length > 4000) return json({ error: 'too long' }, 413, origin);
  let m; try { m = JSON.parse(raw); } catch { return json({ error: 'bad request' }, 400, origin); }
  if (!m || typeof m !== 'object') return json({ error: 'bad request' }, 400, origin);
  if (m.website) return json({ number: 'GOGI-0', status: 'ordered' }, 200, origin);
  const test = m.test === true && !!env.STRIPE_TEST_KEY; // honeypot: bots fill the hidden field
  const name = text(m.name, 100), email = text(m.email, 254), phone = text(m.phone, 30), zip = text(m.zip, 10);
  const choice = 'order'; // full payment only, no reservations (Upvan, 25 Dec)
  if (!name || !email || !EMAIL.test(email) || !zip) return json({ error: 'Please fill in your name, email and ZIP code.' }, 400, origin);
  if (m.agree !== true) return json({ error: 'Please tick the box to agree to the pre-order terms.' }, 400, origin);

  const q = quote(m.qty, zip);
  const food = q.review ? (m.food_business === 'yes' ? 'yes' : m.food_business === 'no' ? 'no' : null) : null;
  const health = food === 'yes' ? ({ yes: 'yes', not_yet: 'not yet', not_needed: 'not needed' }[m.health_ok] || null) : null;
  let status;
  if (q.byQuote || !q.flat) status = 'quote';
  else if (q.review) status = 'review';
  else status = paymentsOpen(env, test) ? 'checkout' : 'ordered';

  const db = env.DB; await setUp(db);
  const now = Date.now();
  if (await tooMany(db, req.headers.get('cf-connecting-ip') || '', now)) return json({ error: 'We are getting a lot of orders right now. Please email order@gogiandco.com and we will take it from there.' }, 429, origin);
  const row = await db.prepare(`INSERT INTO orders (created, status, choice, qty, unit, goods, delivery, total, zone, zip, name, email, phone, food_business, health_ok, test, terms_version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(now, status, choice, q.qty, q.unit, q.goods, q.delivery, q.total, q.zone, zip, name, email, phone, food, health, test ? 1 : 0, TERMS_VERSION).first();
  // Real orders count GOGI-1001, GOGI-1002, … over real orders only; test orders are TEST-<row id>.
  const number = test ? 'TEST-' + row.id : 'GOGI-' + (1000 + (await db.prepare('SELECT COUNT(*) AS n FROM orders WHERE test = 0 AND id <= ?').bind(row.id).first()).n);
  await db.prepare('UPDATE orders SET number = ? WHERE id = ?').bind(number, row.id).run();
  const o = { number, status, qty: q.qty, unit: q.unit, goods: q.goods, delivery: q.delivery, total: q.total, zone: q.zone, zip, name, email, phone, food_business: food, health_ok: health, test };

  let url = null;
  if (status === 'checkout') {
    try {
      const s = await stripe(env, 'checkout/sessions', checkoutForm(env, o), test);
      url = s.url;
      await db.prepare('UPDATE orders SET stripe_session = ? WHERE number = ?').bind(s.id, number).run();
    } catch (e) {
      // Payment page could not be made: keep the order, we send an invoice instead.
      o.status = status = 'ordered';
      await db.prepare("UPDATE orders SET status = 'ordered', note = ? WHERE number = ?").bind(String(e.message).slice(0, 300), number).run();
    }
  }
  ctx.waitUntil(alertEmail(env, `${test ? 'TEST ORDER (not real)' : 'NEW WEBSITE ORDER'}\n${name}\n${summary(o)}`).catch(() => {}));
  if (!test) ctx.waitUntil(toHubspot(env, o).catch(e => db.prepare('UPDATE orders SET note = trim(coalesce(note, \'\') || \' \' || ?) WHERE number = ?').bind(String(e.message).slice(0, 300), number).run()));
  return json({ number, status, total: q.total, checkout_url: url }, 200, origin);
}

// Stripe tells us an order was paid. Signature check: https://docs.stripe.com/webhooks#verify-manually
async function stripeEvent(req, env, ctx) {
  const sig = req.headers.get('stripe-signature') || '', body = await req.text();
  const parts = Object.fromEntries(sig.split(',').map(p => p.split('=')).filter(p => p.length === 2 && p[0] === 't'));
  const v1 = sig.split(',').filter(p => p.startsWith('v1=')).map(p => p.slice(3));
  const t = +parts.t;
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return new Response('bad signature', { status: 400 });
  let ok = false;
  for (const secret of [env.STRIPE_WEBHOOK_SECRET, env.STRIPE_TEST_WEBHOOK_SECRET].filter(Boolean)) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`)));
    if (v1.some(s => same(s, mac))) ok = true;
  }
  if (!ok) return new Response('bad signature', { status: 400 });
  const ev = JSON.parse(body);
  if (ev.type === 'checkout.session.completed' && ev.data.object.payment_status === 'paid') {
    const s = ev.data.object, number = s.client_reference_id || (s.metadata && s.metadata.order);
    const ship = (s.collected_information && s.collected_information.shipping_details) || s.shipping_details || {};
    const shipZip = ship.address && ship.address.postal_code || null;
    await setUp(env.DB);
    const o = await env.DB.prepare('SELECT * FROM orders WHERE number = ?').bind(number).first();
    if (o && !o.paid_at) { // Stripe can send the same event twice: the first one sets the 90-day date
      const zipNote = shipZip && shipZip.slice(0, 5) !== String(o.zip).slice(0, 5) ? `Delivery ZIP at checkout ${shipZip} differs from cart ZIP ${o.zip}: check the delivery fee.` : null;
      const paidAt = Date.now();
      await env.DB.prepare("UPDATE orders SET status = 'paid', paid_at = ?, ship_by = ?, paid_total = ?, ship_zip = ?, payment_intent = ?, note = trim(coalesce(note, '') || ' ' || coalesce(?, '')) WHERE number = ?")
        .bind(paidAt, paidAt + SHIP_DAYS * DAY, s.amount_total, shipZip, s.payment_intent || null, zipNote, number).run();
      ctx.waitUntil(alertEmail(env, `${o.test ? 'TEST PAYMENT (not real)' : 'PAID'}: ${number}\n${o.name} · ${o.email}\nPaid ${money(s.amount_total / 100)} incl. tax · ship by ${new Date(paidAt + SHIP_DAYS * DAY).toISOString().slice(0, 10)}${zipNote ? '\n' + zipNote : ''}`).catch(() => {}));
      if (!o.test) ctx.waitUntil(unshippedAlert(env, o.qty).catch(() => {}));
      if (!o.test && env.HUBSPOT_TOKEN && o.hubspot_deal) ctx.waitUntil(hubspot(env, '/crm/v3/objects/deals/' + o.hubspot_deal, 'PATCH', { properties: {
        dealstage: STAGE.paid, dealname: `${number} · ${o.qty} × Home Tandoor · Paid`, amount: String(s.amount_total / 100) } }).catch(() => {}));
    }
  }
  if (ev.type === 'charge.refunded') {
    const c = ev.data.object;
    await setUp(env.DB);
    if (c.payment_intent) await env.DB.prepare('UPDATE orders SET refunded_at = ?, refund_total = ? WHERE payment_intent = ?').bind(Date.now(), c.amount_refunded, c.payment_intent).run();
  }
  return new Response('ok');
}

// Owner updates after payment, for the 90-day rules: shipped, delivered, promised_by, delay notice (with the new date), refund,
// and a notices log (notice: "week8" | "delay" | …, drafted, sent, buyer_reply). POST /update?key=…
// body {"number":"GOGI-1001","shipped":"2027-02-10"} or {"number":…,"delay_notice":"2027-03-01","new_date":"2027-04-15"} or {"number":…,"refunded":"2027-03-02","refund_total":82400}
const dayMs = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(v + 'T12:00:00Z') : null);
async function updateOrder(req, env) {
  let m; try { m = await req.json(); } catch { return json({ error: 'bad request' }, 400); }
  await setUp(env.DB);
  const sets = [], vals = [];
  if (dayMs(m.shipped)) { sets.push('shipped_at = ?'); vals.push(dayMs(m.shipped)); }
  if (dayMs(m.delay_notice)) { sets.push('delay_notice_at = ?'); vals.push(dayMs(m.delay_notice)); }
  if (dayMs(m.new_date)) { sets.push('delay_new_date = ?', 'delay_count = delay_count + 1'); vals.push(dayMs(m.new_date)); }
  if (dayMs(m.delivered)) { sets.push('delivered_at = ?'); vals.push(dayMs(m.delivered)); }
  if (dayMs(m.promised_by)) { sets.push('ship_by = ?'); vals.push(dayMs(m.promised_by)); }
  if (typeof m.notice === 'string' && typeof m.number === 'string') {
    await env.DB.prepare('INSERT INTO notices (number, type, drafted_at, sent_at, buyer_reply) VALUES (?, ?, ?, ?, ?)')
      .bind(m.number, m.notice.slice(0, 40), dayMs(m.drafted) || Date.now(), dayMs(m.sent), text(m.buyer_reply, 500)).run();
    if (!sets.length) return json({ updated: 1 }, 200);
  }
  if (dayMs(m.refunded)) { sets.push('refunded_at = ?', 'refund_total = ?'); vals.push(dayMs(m.refunded), Number.isInteger(m.refund_total) ? m.refund_total : null); }
  if (!sets.length || typeof m.number !== 'string') return json({ error: 'nothing to update' }, 400);
  const r = await env.DB.prepare(`UPDATE orders SET ${sets.join(', ')} WHERE number = ?`).bind(...vals, m.number).run();
  return json({ updated: r.meta.changes }, 200);
}

// Every 10 paid tandoors not yet shipped: a task for Upvan, so the 90 days stays realistic. Never stops anyone buying.
const ALERT_EVERY = 10;
async function unshippedAlert(env, justPaid) {
  const r = await env.DB.prepare("SELECT coalesce(SUM(qty), 0) AS n FROM orders WHERE status = 'paid' AND shipped_at IS NULL").first();
  const now = r.n, before = now - justPaid;
  if (Math.floor(now / ALERT_EVERY) <= Math.floor(before / ALERT_EVERY) || !env.HUBSPOT_TOKEN) return;
  await hubspot(env, '/crm/v3/objects/tasks', 'POST', { properties: { hs_timestamp: new Date().toISOString(), hs_task_priority: 'HIGH', hs_task_type: 'TODO',
    hs_task_status: 'NOT_STARTED', hubspot_owner_id: HUBSPOT_OWNER, hs_task_subject: `${now} paid tandoors not shipped yet: check the order with Mukesh covers them`,
    hs_task_body: 'Website orders paid and not marked shipped. Each must ship within 90 days of payment or be refunded.' } });
}

// Paid orders not yet delivered, with the dates the rules need (FTC 16 CFR 435: ship by promised date or notify;
// Ohio OAC 109:4-3-09: week-8 notice). For the pre-order thread's daily check. GET /duties?key=…
async function duties(env) {
  await setUp(env.DB);
  const { results } = await env.DB.prepare(`SELECT number, test, name, email, phone, qty, paid_total, date(paid_at / 1000, 'unixepoch') AS paid,
    date(ship_by / 1000, 'unixepoch') AS promised_by, date((paid_at + 56 * 86400000) / 1000, 'unixepoch') AS week8_due, date((paid_at + 49 * 86400000) / 1000, 'unixepoch') AS week8_draft_at,
    date((coalesce(delay_new_date, ship_by) - 7 * 86400000) / 1000, 'unixepoch') AS delay_notice_due, date(delay_new_date / 1000, 'unixepoch') AS delay_new_date,
    delay_count, date(shipped_at / 1000, 'unixepoch') AS shipped, date(refunded_at / 1000, 'unixepoch') AS refunded, refund_total, terms_version
    FROM orders WHERE status = 'paid' AND delivered_at IS NULL ORDER BY paid_at`).all();
  const { results: notices } = await env.DB.prepare(`SELECT number, type, date(drafted_at / 1000, 'unixepoch') AS drafted, date(sent_at / 1000, 'unixepoch') AS sent, buyer_reply
    FROM notices WHERE number IN (SELECT number FROM orders WHERE status = 'paid' AND delivered_at IS NULL) ORDER BY id`).all();
  return json({ untouched_total_cents: await untouched(env), orders: results, notices }, 200);
}
// Money paid for orders not yet delivered, minus refunds: keep it untouched until delivery (cents, tax and delivery included).
async function untouched(env) {
  const r = await env.DB.prepare("SELECT coalesce(SUM(paid_total - coalesce(refund_total, 0)), 0) AS c FROM orders WHERE status = 'paid' AND delivered_at IS NULL AND test = 0").first();
  return r.c;
}

// Counts for the dashboard: no names, emails or phone numbers.
async function stats(env) {
  await setUp(env.DB);
  const { results } = await env.DB.prepare(`SELECT date(created / 1000, 'unixepoch', '-5 hours') AS day, status, COUNT(*) AS orders, SUM(qty) AS units, SUM(coalesce(paid_total, 0)) / 100 AS paid_dollars
    FROM orders WHERE test = 0 GROUP BY day, status ORDER BY day`).all();
  return json({ untouched_total_cents: await untouched(env), note: 'Day in US Eastern standard time. status: ordered (unpaid), checkout (sent to Stripe, not paid yet), review (6+), quote, paid.', rows: results }, 200);
}

async function list(env) {
  await setUp(env.DB);
  const d = c => `date(${c} / 1000, 'unixepoch') AS ${c.replace('_at', '')}`;
  const { results } = await env.DB.prepare(`SELECT number, test, datetime(created / 1000, 'unixepoch') AS created_utc, status, qty, unit, delivery, total, zone, zip, name, email, phone,
    food_business, health_ok, paid_total, ship_zip, ${d('paid_at')}, ${d('ship_by')}, ${d('shipped_at')}, ${d('delay_notice_at')}, ${d('delay_new_date')}, delay_count, ${d('delivered_at')}, ${d('refunded_at')}, refund_total, terms_version, note
    FROM orders ORDER BY id DESC LIMIT 500`).all();
  return new Response(JSON.stringify(results, null, 1), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}

// Everything in the database, for the weekly backup (security/backup.gs). GET /backup with the password in the x-key header only.
async function backup(env) {
  await setUp(env.DB);
  const [orders, notices] = await env.DB.batch([env.DB.prepare('SELECT * FROM orders ORDER BY id'), env.DB.prepare('SELECT * FROM notices ORDER BY id')]);
  return new Response(JSON.stringify({ made: new Date().toISOString(), orders: orders.results, notices: notices.results }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': env.SITE, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } });
    if (req.method === 'POST' && url.pathname === '/order') return placeOrder(req, env, ctx);
    if (req.method === 'POST' && url.pathname === '/stripe') return stripeEvent(req, env, ctx);
    if (req.method === 'GET' && url.pathname === '/stats') return keyOk(req, env) ? stats(env) : new Response('locked', { status: 401 });
    if (req.method === 'GET' && url.pathname === '/duties') return keyOk(req, env) ? duties(env) : new Response('locked', { status: 401 });
    if (req.method === 'POST' && url.pathname === '/update') return keyOk(req, env) ? updateOrder(req, env) : new Response('locked', { status: 401 });
    if (req.method === 'GET' && url.pathname === '/orders') return keyOk(req, env) ? list(env) : new Response('locked', { status: 401 });
    if (req.method === 'GET' && url.pathname === '/backup') return keyOk(req, env) && !url.searchParams.has('key') ? backup(env) : new Response('locked', { status: 401 });
    return new Response('Gogi & Co. orders', { status: 404 });
  },
};
