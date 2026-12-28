// Website orders for gogiandco.com: the cart posts here, the order gets a number and is saved in D1 (private),
// paying orders go to Stripe Checkout, and each order is copied to HubSpot as a deal with a task for Upvan.
// Secrets (set in Cloudflare by the owner, never committed): STRIPE_KEY, STRIPE_WEBHOOK_SECRET, HUBSPOT_TOKEN, DASH_KEY, MAIL_KEY (mailer, /feed only),
// and for test orders STRIPE_TEST_KEY, STRIPE_TEST_WEBHOOK_SECRET (Stripe test mode: no real money).
// Test orders (cart opened with ?test=1) are numbered TEST-…, use Stripe test mode, skip HubSpot and are left out of /stats.
// Variables: SITE, PAY_LIVE ("true" only after Upvan switches payments on), PAY_OPENS_AT (ISO time),
// PAY_OUT_OF_OHIO ("true" lets freight buyers in FREIGHT_STATES pay by pay link before Ohio opens).
import { quote, unitPrice } from './pricing.js';

const HUBSPOT_OWNER = '107831619';
const STAGE = { ordered: 'decisionmakerboughtin', checkout: 'decisionmakerboughtin', review: 'appointmentscheduled', quote: 'appointmentscheduled', paid: 'contractsent' };
const LABEL = { waitlist: 'Saved, first batch sold: no payment taken', ordered: 'Order, unpaid (pay from 1 Jan)', checkout: 'Sent to Stripe checkout', review: 'Order of 6+ or food business, check before payment', quote: 'Needs custom delivery quote', paid: 'Paid', short: 'Paid too little or in the wrong currency: do not ship', refunded: 'Refunded in full' };
const EMAIL = /^[A-Za-z0-9._%+'-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,}$/;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT UNIQUE, created INTEGER NOT NULL,
    status TEXT NOT NULL, choice TEXT NOT NULL, qty INTEGER NOT NULL, unit INTEGER, goods INTEGER, delivery INTEGER, total INTEGER,
    zone TEXT, zip TEXT, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT, food_business TEXT, health_ok TEXT,
    stripe_session TEXT, paid_at INTEGER, paid_total INTEGER, ship_zip TEXT, ship_by INTEGER, shipped_at INTEGER, delay_notice_at INTEGER,
    delay_new_date INTEGER, delay_count INTEGER NOT NULL DEFAULT 0, delivered_at INTEGER, refunded_at INTEGER, refund_total INTEGER, payment_intent TEXT,
    terms_version TEXT, test INTEGER NOT NULL DEFAULT 0, hubspot_deal TEXT, note TEXT)`,
  'CREATE INDEX IF NOT EXISTS orders_created ON orders (created)',
  `CREATE TABLE IF NOT EXISTS notices (id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT NOT NULL, type TEXT NOT NULL, drafted_at INTEGER, sent_at INTEGER, buyer_reply TEXT)`,
  // Questions, price requests, wholesale requests and tandoor-finder answers from the website form (not orders).
  `CREATE TABLE IF NOT EXISTS requests (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT UNIQUE, created INTEGER NOT NULL, kind TEXT NOT NULL,
    product TEXT, qty INTEGER, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT, zip TEXT, country TEXT, business TEXT, what_they_do TEXT,
    where_used TEXT, health_ok TEXT, heard TEXT, optin INTEGER NOT NULL DEFAULT 0, message TEXT, test INTEGER NOT NULL DEFAULT 0,
    hubspot_contact TEXT, hubspot_deal TEXT, note TEXT)`,
  'CREATE INDEX IF NOT EXISTS requests_created ON requests (created)',
  // Which alert emails the mailer (Apps Script at order@gogiandco.com, orders/mailer.gs) has sent: kind new | paid | ask.
  'CREATE TABLE IF NOT EXISTS mailed (kind TEXT NOT NULL, ref TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (kind, ref))',
  // Lasting pay links: a random token per order; the open Stripe page is reused so only one can be paid at a time.
  'CREATE TABLE IF NOT EXISTS paylinks (number TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, session TEXT, url TEXT, made INTEGER)',
  // "Add one more": a buyer who just paid for one tandoor oven can add a second at the 2-oven price (one per paid order).
  'CREATE TABLE IF NOT EXISTS addons (parent TEXT PRIMARY KEY, number TEXT NOT NULL, made INTEGER NOT NULL)',
  // SELL_LIMIT claims: one row per open Stripe page. Taken in ONE conditional INSERT inside a batch (a transaction), so two buyers in the
  // same instant can't both get the last tandoor oven. A claim ends when its page expires (HOLD_MIN), when the order is paid (then it counts
  // as paid), refunded, when the buyer opens a newer page, or when the Stripe page could not be made.
  'CREATE TABLE IF NOT EXISTS claims (number TEXT PRIMARY KEY, email TEXT NOT NULL, qty INTEGER NOT NULL, test INTEGER NOT NULL, made INTEGER NOT NULL)',
  // Canada quotes: estimates shown to the buyer (US cents not used: whole dollars), and when the customs broker confirmed (never ship before).
  'CREATE TABLE IF NOT EXISTS intl (number TEXT PRIMARY KEY, duty INTEGER, tax INTEGER, tax_label TEXT, broker INTEGER, notice_at INTEGER, broker_ok INTEGER)',
  // Delivery address a freight buyer outside Ohio gave on the pay page. Stripe does not collect it, so it can't be changed there.
  'CREATE TABLE IF NOT EXISTS shipto (number TEXT PRIMARY KEY, name TEXT NOT NULL, line1 TEXT NOT NULL, line2 TEXT, city TEXT NOT NULL, state TEXT NOT NULL, zip TEXT NOT NULL, at INTEGER NOT NULL)',
  // Which ad link (utm_source / utm_medium / utm_campaign) the buyer arrived from, so paid orders and checkout starts can be counted per campaign.
  'CREATE TABLE IF NOT EXISTS adsrc (number TEXT PRIMARY KEY, src TEXT, med TEXT, camp TEXT)',
];
let ready;
const setUp = db => (ready ??= db.batch(SCHEMA.map(s => db.prepare(s))).catch(e => { ready = null; throw e; }));

const text = (v, n) => (typeof v === 'string' && v.trim() ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : null);
const json = (body, status, origin) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...(origin ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}) } });
const hasKey = (env, test) => !!(test ? env.STRIPE_TEST_KEY : env.STRIPE_KEY);
// Ohio buyers pay from PAY_OPENS_AT (the vendor's licence date). Test orders follow the same date, so the sandbox shows the real rule.
const ohioOpen = (env, test) => hasKey(env, test) && (test || env.PAY_LIVE === 'true') && Date.now() >= Date.parse(env.PAY_OPENS_AT || '2027-01-01T05:00:00Z');
// Buyers outside Ohio, delivered by freight carrier, may pay earlier: Ohio sales tax does not apply when the vendor must deliver
// outside Ohio (OAC 5703-9-39), so no Ohio licence is needed for these sales. Only these states for now (state-law checks, 27 Dec 2026).
// No sales tax is charged on them (no registration there at our size). [first ZIP3, last ZIP3]
const FREIGHT_STATES = { TX: ['Texas', [750, 799], [885, 885]], NY: ['New York', [5, 5], [100, 149]], NJ: ['New Jersey', [70, 89]], FL: ['Florida', [320, 339], [341, 349]],
  IL: ['Illinois', [600, 629]], GA: ['Georgia', [300, 319], [398, 399]], AZ: ['Arizona', [850, 865]], NV: ['Nevada', [889, 898]], MI: ['Michigan', [480, 499]], VA: ['Virginia', [201, 201], [220, 246]],
  // Added 27 Dec 2026 (state-law check: no tax registration needed below $100,000 a year in any of them). AK and HI wait for a written sea-freight price.
  PA: ['Pennsylvania', [150, 196]], NC: ['North Carolina', [270, 289]], IN: ['Indiana', [460, 479]], CO: ['Colorado', [800, 816]], TN: ['Tennessee', [370, 385]],
  WI: ['Wisconsin', [530, 549]], MO: ['Missouri', [630, 658]], KY: ['Kentucky', [400, 427]], SC: ['South Carolina', [290, 299]], AL: ['Alabama', [350, 369]],
  LA: ['Louisiana', [700, 714]], OK: ['Oklahoma', [730, 749]], UT: ['Utah', [840, 847]], OR: ['Oregon', [970, 979]], IA: ['Iowa', [500, 528]],
  AR: ['Arkansas', [716, 729]], NM: ['New Mexico', [870, 884]], NE: ['Nebraska', [680, 693]], ID: ['Idaho', [832, 838]], NH: ['New Hampshire', [30, 38]],
  RI: ['Rhode Island', [28, 29]], DE: ['Delaware', [197, 199]], MT: ['Montana', [590, 599]], ND: ['North Dakota', [580, 588]], SD: ['South Dakota', [570, 577]],
  WY: ['Wyoming', [820, 831]],
  // These limit or cancel "as is" on new consumer goods: terms.html says their implied warranties apply, and the pay page says so too.
  WA: ['Washington', [980, 994]], MA: ['Massachusetts', [10, 27], [55, 55]], MD: ['Maryland', [206, 219]], CT: ['Connecticut', [60, 69]], KS: ['Kansas', [660, 679]],
  ME: ['Maine', [39, 49]], VT: ['Vermont', [50, 54], [56, 59]], WV: ['West Virginia', [247, 268]], MS: ['Mississippi', [386, 397]], DC: ['the District of Columbia', [200, 200], [202, 205]] };
const IMPLIED = ['WA', 'MA', 'MD', 'CT', 'KS', 'ME', 'VT', 'WV', 'MS', 'DC'];
const zipState = zip => {
  const raw = String(zip || '').trim(), d = raw.replace(/\D/g, '');
  if (d.length !== 5 && d.length !== 9 || /[A-Za-z]/.test(raw)) return null;
  const p = +d.slice(0, 3);
  return Object.keys(FREIGHT_STATES).find(k => FREIGHT_STATES[k].slice(1).some(([a, b]) => p >= a && p <= b)) || null;
};
// Orders placed for Canada or another country never count, whatever their postal code looks like.
const stateOf = o => /^(outside|canada)/.test(String(o.zone || '')) ? null : zipState(o.zip);
// Canada (DRAFT, off until PAY_CANADA is "true"): the buyer imports it and pays duty, tax and broker at the border; we charge oven and
// freight only, in US dollars, never GST/HST. Quebec waits (its rules were not checked). Tax = on oven price plus 8% duty.
// [name, tax % on oven + duty (GST/HST, plus PST in BC, MB, SK: CBSA D2-3-6), code]. Quebec (G, H, J) is left out on purpose.
const PROVINCES = { T: ['Alberta', 5, 'AB'], K: ['Ontario', 13, 'ON'], L: ['Ontario', 13, 'ON'], M: ['Ontario', 13, 'ON'], N: ['Ontario', 13, 'ON'], P: ['Ontario', 13, 'ON'],
  B: ['Nova Scotia', 14, 'NS'], A: ['Newfoundland and Labrador', 15, 'NL'], C: ['Prince Edward Island', 15, 'PE'], E: ['New Brunswick', 15, 'NB'],
  R: ['Manitoba', 12, 'MB'], S: ['Saskatchewan', 11, 'SK'], V: ['British Columbia', 12, 'BC'], X: ['Northwest Territories', 5, 'NT'], Y: ['Yukon', 5, 'YT'] };
const NUNAVUT = ['Nunavut', 5, 'NU'];
const CA_DUTY = 8;
const postal = z => { const c = String(z || '').toUpperCase().replace(/\s/g, ''); return /^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(c) ? c.slice(0, 3) + ' ' + c.slice(3) : null; };
const provinceOf = o => { const pc = String(o.zone || '') === 'canada' && postal(o.zip); return !pc ? null : /^X0[ABC]/.test(pc) ? NUNAVUT : PROVINCES[pc[0]] || null; }; // G, H, J (Quebec) -> null
const SELLER = env => `Sold by Gogi & Co. LLC, ${env.MAILBOX_ADDRESS || '[mailbox address]'}, +1 972-370-4926, order@gogiandco.com.`;
const CA_SALE = 'Round stainless steel charcoal tandoor oven, 18 x 24 in, clay pot. Paid in full now by card. Delivered by freight carrier, estimated to ship within 90 days of payment*. Cancel within 24 hours of paying for a full refund. Later changes follow our pre-order terms and your province’s law. *This is an estimate. If we can’t ship by then, we will tell you and you can choose a full refund.';
const CA_NOTICE = `You are the importer. Your tandoor oven is made in India and ships from the United States. You import it for your own personal use, and you pay your country’s duty, taxes and customs broker fees. They are not included in what you pay us. *Duty, tax and broker amounts on this quote are estimates. Your customs authority and broker decide the final amounts, which can be higher. Before we ship, you must sign up a customs broker of your choice. We can suggest one. If you don’t do this within 30 days of our request, we may cancel the order and refund you as set out in our pre-order terms. If you refuse delivery, or don’t pay the duty or tax, we take back the oven where we can and refund what you paid, minus $200 per tandoor oven and the freight, storage, return and customs costs we had to pay. We will show you those costs in writing. Prices are in US dollars. Nothing here takes away rights that your local consumer law gives you.`;
const canPay = (env, o) => provinceOf(o) ? hasKey(env, !!o.test) && (!!o.test || (env.PAY_CANADA === 'true' && !!env.MAILBOX_ADDRESS)) : stateOf(o) ? hasKey(env, !!o.test) && (!!o.test || env.PAY_OUT_OF_OHIO === 'true') : ohioOpen(env, !!o.test);
const DAY = 864e5, SHIP_DAYS = 90, TERMS_VERSION = 'preorder-terms 26 Dec 2026';
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
// SELL LIMIT (launch plan, 27 Dec 2026): when the Worker variable SELL_LIMIT is set (e.g. "4"), real (non-test) payments stop once that many
// tandoor ovens are paid and not refunded, or held by an open Stripe page. Holds last HOLD_MIN minutes (the Stripe page expires then).
// Orders listed in SELL_EXCLUDE (comma separated, e.g. "GOGI-1001,GOGI-1002") don't count. Unset SELL_LIMIT = no limit (the old behaviour).
const HOLD_MIN = 60;
const limited = env => /^\d{1,4}$/.test(String(env.SELL_LIMIT || ''));
// Test orders ignore the limit, unless SELL_LIMIT_TEST is "true": then test orders count only test orders (a sandbox rehearsal on the live Worker).
const limitsTest = env => env.SELL_LIMIT_TEST === 'true';
// Paid (or short-paid, still to check) ovens, and ovens held by live claims. Orders in SELL_EXCLUDE don't count.
const excluded = env => JSON.stringify(String(env.SELL_EXCLUDE || '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 50));
const PAID_SQL = `SELECT coalesce(sum(qty), 0) FROM orders WHERE test = ?1 AND status IN ('paid', 'short') AND number NOT IN (SELECT value FROM json_each(?2))`;
const HELD_SQL = `SELECT coalesce(sum(c.qty), 0) FROM claims c WHERE c.test = ?1 AND c.made > ?3 AND c.number NOT IN (SELECT value FROM json_each(?2))
  AND NOT EXISTS (SELECT 1 FROM orders x WHERE x.number = c.number AND x.status IN ('paid', 'short', 'refunded'))`;
async function ovensTaken(env, test) {
  const r = await env.DB.prepare(`SELECT (${PAID_SQL}) AS paid, (${HELD_SQL}) AS held`).bind(test ? 1 : 0, excluded(env), Date.now() - (HOLD_MIN + 2) * 60e3).first();
  return { paid: r.paid, held: r.held, total: r.paid + r.held };
}
const limitOn = (env, test) => limited(env) && (!test || limitsTest(env));
// Claim ovens for a Stripe page: 'ok' (claimed, or no limit), 'sold' (paid ovens fill the limit) or 'busy' (others' open pages hold the rest).
// The buyer's (email's) older claims are released in the same transaction, so retries never pile up.
async function claim(env, number, email, qty, test) {
  if (!limitOn(env, test)) return 'ok';
  const t = test ? 1 : 0, ex = excluded(env), now = Date.now(), cap = +env.SELL_LIMIT;
  const [, ins] = await env.DB.batch([
    env.DB.prepare('DELETE FROM claims WHERE test = ? AND (lower(email) = lower(?) OR number = ?)').bind(t, String(email || ''), number),
    env.DB.prepare(`INSERT INTO claims (number, email, qty, test, made) SELECT ?4, ?5, ?6, ?1, ?7 WHERE (${PAID_SQL}) + (${HELD_SQL}) + ?6 <= ?8`)
      .bind(t, ex, now - (HOLD_MIN + 2) * 60e3, number, String(email || ''), qty, now, cap),
  ]);
  if (ins.meta.changes === 1) return 'ok';
  const paid = (await env.DB.prepare(PAID_SQL).bind(t, ex).first(`coalesce(sum(qty), 0)`)) || 0;
  return paid + qty > cap ? 'sold' : 'busy';
}
const release = (env, number) => env.DB.prepare('DELETE FROM claims WHERE number = ?').bind(number).run().catch(() => {});
// After a buyer's new claim, expire their older unpaid Stripe pages, so they can't pay twice past the limit.
async function dropOlderHolds(env, number, email, test) {
  const { results } = await env.DB.prepare(`SELECT o.number, o.stripe_session AS s, p.session AS ps FROM orders o LEFT JOIN paylinks p ON p.number = o.number
    WHERE o.status = 'checkout' AND o.test = ? AND lower(o.email) = lower(?) AND o.number <> ? AND max(o.created, coalesce(p.made, 0)) > ?`)
    .bind(test ? 1 : 0, String(email || ''), number, Date.now() - (HOLD_MIN + 2) * 60e3).all();
  for (const r of results) for (const id of new Set([r.s, r.ps].filter(Boolean))) await stripe(env, `checkout/sessions/${id}/expire`, {}, test).catch(() => {});
}
const SOLD = 'Our first batch of tandoor ovens is fully allocated, so we can\'t take payment right now. Your order is saved and nothing has been charged: we will email you as soon as the next batch can be paid for.';
const BUSY = 'Someone is checking out the last tandoor ovens of this batch right now. Nothing has been charged. Please try again in about an hour; if they don\'t complete, it will be yours to buy.';
const same = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
// The mailer has its own password (MAIL_KEY), so it can read only /feed, never /orders or /backup.
const mailKeyOk = (req, env) => { const k = req.headers.get('x-key') || ''; return !new URL(req.url).searchParams.has('key') && !!env.MAIL_KEY && env.MAIL_KEY.length >= 12 && same(k, env.MAIL_KEY); };
const keyOk = (req, env) => { const k = new URL(req.url).searchParams.get('key') || req.headers.get('x-key') || ''; return !!env.DASH_KEY && env.DASH_KEY.length >= 12 && same(k, env.DASH_KEY); };

async function stripeGet(env, path, test) {
  const r = await fetch('https://api.stripe.com/v1/' + path, { headers: { authorization: 'Bearer ' + (test ? env.STRIPE_TEST_KEY : env.STRIPE_KEY) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Stripe ' + path.split('/')[0] + ': ' + r.status + ' ' + ((d.error && d.error.message) || ''));
  return d;
}

async function stripe(env, path, form, test) {
  const r = await fetch('https://api.stripe.com/v1/' + path, { method: 'POST', headers: { authorization: 'Bearer ' + (test ? env.STRIPE_TEST_KEY : env.STRIPE_KEY), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });
  const d = await r.json();
  if (!r.ok) throw new Error('Stripe: ' + (r.status === 401 ? 'key refused, check the Stripe secret in Cloudflare' : d.error && d.error.message || r.status));
  return d;
}

function checkoutForm(env, o, ship) {
  const site = env.SITE;
  const f = {
    mode: 'payment', client_reference_id: o.number, 'metadata[order]': o.number, 'payment_intent_data[metadata][order]': o.number,
    customer_email: o.email, 'phone_number_collection[enabled]': 'true',
    'line_items[0][quantity]': String(o.qty), 'line_items[0][price_data][currency]': 'usd', 'line_items[0][price_data][unit_amount]': String(o.unit * 100),
    'line_items[0][price_data][tax_behavior]': 'exclusive', 'line_items[0][price_data][product_data][name]': (o.test ? 'TEST ORDER - ' : '') + 'Gogi & Co. Home Tandoor Oven' + (o.addon_of ? `, second oven for order ${o.addon_of}` : ''),
    'line_items[0][price_data][product_data][description]': 'Round stainless steel, 18 x 24 in, clay pot, insulated. Charcoal use. Ships within 90 days of payment.',
    'shipping_address_collection[allowed_countries][0]': 'US',
    'shipping_options[0][shipping_rate_data][type]': 'fixed_amount', 'shipping_options[0][shipping_rate_data][display_name]': 'Delivery ' + o.zone,
    'shipping_options[0][shipping_rate_data][fixed_amount][amount]': String(o.delivery * 100), 'shipping_options[0][shipping_rate_data][fixed_amount][currency]': 'usd',
    'shipping_options[0][shipping_rate_data][tax_behavior]': 'exclusive',
    'automatic_tax[enabled]': 'true', 'consent_collection[terms_of_service]': 'required',
    'custom_text[submit][message]': 'Cancel within 24 hours of paying for a full refund. After that, all sales final: cancel before it leaves India and we keep $200 per tandoor plus costs. Ships within 90 days* of payment, or full refund.',
    ...(limited(env) && (!o.test || limitsTest(env)) ? { expires_at: String(Math.floor(Date.now() / 1000) + HOLD_MIN * 60) } : {}),
    success_url: `${site}/?order=${o.number}${o.test ? '&test=1' : ''}&paid=1&cs={CHECKOUT_SESSION_ID}#join`, cancel_url: `${site}/?order=${o.number}${o.test ? '&test=1' : ''}#join`,
  };
  if (!ship) return f;
  // Freight outside Ohio: the address was checked on our pay page and Stripe gets it fixed (no address form at Stripe), delivery is its own line, no sales tax.
  for (const k of Object.keys(f)) if (k.startsWith('shipping_')) delete f[k];
  const where = `${ship.city}, ${ship.state} ${ship.zip}`;
  Object.assign(f, {
    'automatic_tax[enabled]': 'false', 'metadata[ship_state]': ship.state, 'payment_intent_data[metadata][ship_state]': ship.state,
    'line_items[0][price_data][product_data][description]': ship.country === 'CA'
      ? `Round stainless steel, 18 x 24 in, clay pot, insulated. Charcoal use. Estimated to ship within 90 days of payment*. Delivered by freight carrier to ${where}. You are the importer: duty, tax and broker fees are paid by you at the border, not included here.`
      : `Round stainless steel, 18 x 24 in, clay pot, insulated. Charcoal use. Ships within 90 days of payment. Delivered by freight carrier to ${where}.`,
    'payment_intent_data[shipping][name]': ship.name, 'payment_intent_data[shipping][address][line1]': ship.line1, 'payment_intent_data[shipping][address][city]': ship.city,
    'payment_intent_data[shipping][address][state]': ship.state, 'payment_intent_data[shipping][address][postal_code]': ship.zip, 'payment_intent_data[shipping][address][country]': ship.country || 'US',
  });
  if (ship.line2) f['payment_intent_data[shipping][address][line2]'] = ship.line2;
  if (ship.country === 'CA') f['custom_text[submit][message]'] = 'Cancel within 24 hours of paying for a full refund. After that, our pre-order terms and your province’s law apply. Estimated to ship within 90 days* of payment, or full refund.';
  if (o.delivery > 0) Object.assign(f, {
    'line_items[1][quantity]': '1', 'line_items[1][price_data][currency]': 'usd', 'line_items[1][price_data][unit_amount]': String(o.delivery * 100),
    'line_items[1][price_data][tax_behavior]': 'exclusive', 'line_items[1][price_data][product_data][name]': `Freight delivery to ${where}`,
  });
  return f;
}
const SHIPTO = 'SELECT * FROM shipto WHERE number = ?';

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
    ...(String(o.zone).startsWith('outside') ? {} : { sales_country: o.zone === 'canada' || /^[A-Za-z]\d[A-Za-z]/.test(o.zip || '') ? 'CA' : 'US' }) } }] });
  const contactId = c.results[0].id;
  const deal = await hubspot(env, '/crm/v3/objects/deals', 'POST', {
    properties: { dealname: `${o.number} · ${o.qty} × Home Tandoor Oven · ${LABEL[o.status]}`, pipeline: 'default', dealstage: STAGE[o.status],
      amount: o.total !== null ? String(o.total) : '', gogi_units: String(o.qty), gogi_delivery_zip: o.zip || '', hubspot_owner_id: HUBSPOT_OWNER,
      gogi_order_number: o.number, gogi_selling_entity: 'gogi_llc', ...(o.delivery !== null ? { gogi_delivery_method: 'local_delivery' } : {}) },
    associations: [{ to: { id: contactId }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 3 }] }],
  });
  await env.DB.prepare('UPDATE orders SET hubspot_deal = ? WHERE number = ?').bind(deal.id, o.number).run();
  await hubspot(env, '/crm/v3/objects/tasks', 'POST', {
    properties: { hs_timestamp: new Date().toISOString(), hs_task_subject: `New website order ${o.number}: ${o.name}, ${o.qty} tandoor${o.qty > 1 ? 's' : ''}`,
      hs_task_body: esc(summary(o)).replace(/\n/g, '<br>'), hs_task_status: 'NOT_STARTED', hs_task_priority: 'HIGH', hs_task_type: 'TODO', hubspot_owner_id: HUBSPOT_OWNER },
    associations: [{ to: { id: deal.id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 216 }] },
      { to: { id: contactId }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 204 }] }],
  });
}

// Alert emails: the mailer (orders/mailer.gs) reads them from /feed, so nothing here sends email.
const money = n => (n === null || n === undefined ? 'custom' : '$' + n.toLocaleString('en-US'));
const summary = o => [`${o.number} · ${LABEL[o.status]}`, `${o.qty} × Home Tandoor Oven at ${money(o.unit)} = ${money(o.goods)}`,
  `Delivery ${o.zone}: ${money(o.delivery)} · Total before tax ${money(o.total)}`, `ZIP ${o.zip} · ${o.email} · ${o.phone || 'no phone'}`,
  o.food_business ? `Food business: ${o.food_business} · Health dept approval: ${o.health_ok || '-'}` : ''].filter(Boolean).join('\n');

// Stops a script from flooding us with fake orders (each one also makes an email and a HubSpot deal).
// Per sender: IP address in memory only, never stored. Overall: counted from the orders table.
const WINDOW = 10 * 60e3, PER_SENDER = 5, OVERALL = 40, senders = new Map();
// One home or office connection can hold a whole /64 of IPv6 addresses, so those count as one sender.
const sender = ip => { if (!ip.includes(':')) return ip; const [a, b] = ip.split('::'), h = a ? a.split(':') : [], t = b ? b.split(':') : [];
  return (b === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t]).slice(0, 4).map(x => parseInt(x, 16) || 0).join(':'); };
// Test entries have their own overall limit, so nobody can use test mode to shut out real buyers.
async function tooMany(db, ip, now, table, test) {
  const who = table + test + sender(ip), recent = (senders.get(who) || []).filter(t => t > now - WINDOW);
  if (ip && recent.length >= PER_SENDER) return true;
  const r = await db.prepare(`SELECT COUNT(*) AS n FROM ${table === 'requests' ? 'requests' : 'orders'} WHERE created > ? AND test = ?`).bind(now - WINDOW, test).first();
  if (r.n >= OVERALL) return true;
  if (senders.size > 5000) senders.clear();
  if (ip) senders.set(who, [...recent, now]);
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

  const q = quote(m.qty, zip, m.country === 'CA' || m.country === 'OTHER' ? m.country : 'US');
  const food = m.food_business === 'yes' ? 'yes' : m.food_business === 'no' ? 'no' : null;
  const health = food === 'yes' ? ({ yes: 'yes', not_yet: 'not yet', not_needed: 'not needed' }[m.health_ok] || null) : null;
  let status;
  if (q.byQuote || !q.flat) status = 'quote';
  else if (q.review || food === 'yes') status = 'review'; // food businesses: approvals are checked before payment
  else status = ohioOpen(env, test) ? 'checkout' : 'ordered';

  const db = env.DB; await setUp(db);
  const now = Date.now();
  if (await tooMany(db, req.headers.get('cf-connecting-ip') || '', now, 'orders', test ? 1 : 0)) return json({ error: 'We are getting a lot of orders right now. Please email order@gogiandco.com and we will take it from there.' }, 429, origin);
  const tmp = 'pending-' + crypto.randomUUID();
  const fit = status === 'checkout' ? await claim(env, tmp, email, q.qty, test) : 'ok';
  if (fit === 'busy') return json({ error: BUSY }, 409, origin);
  if (fit === 'sold') status = 'waitlist';
  const row = await db.prepare(`INSERT INTO orders (created, status, choice, qty, unit, goods, delivery, total, zone, zip, name, email, phone, food_business, health_ok, test, terms_version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(now, status, choice, q.qty, q.unit, q.goods, q.delivery, q.total, q.zone, zip, name, email, phone, food, health, test ? 1 : 0, TERMS_VERSION).first();
  const number = await numberOrder(db, row.id, test);
  if (status === 'checkout' && limitOn(env, test)) await db.prepare('UPDATE claims SET number = ? WHERE number = ?').bind(number, tmp).run();
  const o = { number, status, qty: q.qty, unit: q.unit, goods: q.goods, delivery: q.delivery, total: q.total, zone: q.zone, zip, name, email, phone, food_business: food, health_ok: health, test };

  const camp = m.utm && typeof m.utm === 'object' ? [text(m.utm.src, 60), text(m.utm.med, 60), text(m.utm.camp, 100)] : [null, null, null];
  if (camp.some(Boolean)) await db.prepare('INSERT OR IGNORE INTO adsrc (number, src, med, camp) VALUES (?, ?, ?, ?)').bind(number, ...camp).run();
  let url = null;
  if (status === 'waitlist') await db.prepare("UPDATE orders SET note = 'First batch fully allocated (SELL_LIMIT): saved, nothing charged.' WHERE number = ?").bind(number).run();
  if (status === 'checkout') {
    try {
      const s = await stripe(env, 'checkout/sessions', checkoutForm(env, o), test);
      url = s.url;
      await db.prepare('UPDATE orders SET stripe_session = ? WHERE number = ?').bind(s.id, number).run();
      if (limitOn(env, test)) ctx.waitUntil(dropOlderHolds(env, number, email, test).catch(() => {}));
    } catch (e) {
      // Payment page could not be made: keep the order, we send an invoice instead.
      await release(env, number);
      o.status = status = 'ordered';
      await db.prepare("UPDATE orders SET status = 'ordered', note = ? WHERE number = ?").bind(String(e.message).slice(0, 300), number).run();
    }
  }
  if (!test) ctx.waitUntil(toHubspot(env, o).catch(e => db.prepare('UPDATE orders SET note = trim(coalesce(note, \'\') || \' \' || ?) WHERE number = ?').bind(String(e.message).slice(0, 300), number).run()));
  return json({ number, status, total: q.total, checkout_url: url }, 200, origin);
}

// Real orders are plain numbers 808, 809, … (Upvan, 26 Dec 2026: start from an auspicious 800-something number, no "GOGI" in front),
// counted over real orders placed after the switch (row id NUMBERS_FROM_ID on); older ones kept their GOGI-10xx numbers. Test orders are TEST-<row id>.
const FIRST_NUMBER = 808, NUMBERS_FROM_ID = 21;
async function numberOrder(db, id, test) {
  let number = test ? 'TEST-' + id : String(FIRST_NUMBER - 1 + (await db.prepare('SELECT COUNT(*) AS n FROM orders WHERE test = 0 AND id >= ? AND id <= ?').bind(NUMBERS_FROM_ID, id).first()).n);
  // never two orders with one number (e.g. if an old GOGI-10xx is ever reached): fall back to a number from the row id
  const taken = await db.prepare('SELECT 1 FROM orders WHERE number = ? AND id != ?').bind(number, id).first();
  if (taken) number = '9' + String(id).padStart(5, '0');
  await db.prepare('UPDATE orders SET number = ? WHERE id = ?').bind(number, id).run();
  return number;
}

// "Add one more" (thank-you page after paying for ONE tandoor oven): the second one costs what makes both $749 each
// (TIERS price for 2), delivered with the first, so no second delivery fee. Proof = the paid Stripe checkout session for that order.
// POST /addon {"number":"808","cs":"cs_live_…"} -> {"checkout_url":…}
async function addOne(req, env, ctx) {
  const origin = req.headers.get('origin');
  if (origin !== env.SITE) return json({ error: 'origin' }, 403);
  const raw = await req.text();
  if (raw.length > 1000) return json({ error: 'too long' }, 413, origin);
  let m; try { m = JSON.parse(raw); } catch { m = null; }
  if (!m || typeof m !== 'object') m = {};
  const parent = typeof m.number === 'string' && /^(GOGI-|TEST-)?\d{1,6}$/.test(m.number) ? m.number : null;
  const cs = typeof m.cs === 'string' && /^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(m.cs) ? m.cs : null;
  const no = msg => json({ error: msg || 'This offer is not available for this order. Please email order@gogiandco.com and we will help.' }, 400, origin);
  if (!parent || !cs) return no();
  const db = env.DB; await setUp(db);
  const o = await db.prepare('SELECT * FROM orders WHERE number = ?').bind(parent).first();
  if (!o || o.qty !== 1 || !o.paid_at || o.status !== 'paid' || o.delivery === null || o.total === null) return no();
  const test = !!o.test;
  // Freight orders (outside Ohio, Canada): a second oven is a second crate with its own freight price, so no instant offer; the buyer emails for a 2-oven quote.
  if (!canPay(env, o) || provinceOf(o) || stateOf(o)) return no();
  const ship = null;
  const FULL = 'The first batch is fully allocated, so a second tandoor oven can\'t be added right now.';
  if (limitOn(env, test)) { const t = await ovensTaken(env, test); if (t.total + 1 > +env.SELL_LIMIT) return no(FULL); }
  let s;
  try { s = await stripeGet(env, 'checkout/sessions/' + cs, test); } catch (e) { return no(); }
  if (s.client_reference_id !== parent || s.payment_status !== 'paid' || (s.payment_intent && o.payment_intent && s.payment_intent !== o.payment_intent)) return no();
  const unit = unitPrice(2) * 2 - unitPrice(1);
  if (m.check === true) return json({ ok: true, price: unit, each: unitPrice(2) }, 200, origin); // the thank-you page asks before showing the offer
  const done = await db.prepare('SELECT a.number, x.paid_at, x.stripe_session FROM addons a JOIN orders x ON x.number = a.number WHERE a.parent = ?').bind(parent).first();
  if (done && done.paid_at) return no('You have already added a second tandoor oven to this order. Thank you!');
  let number, add;
  if (done) {
    number = done.number;
    if (done.stripe_session) await stripe(env, `checkout/sessions/${done.stripe_session}/expire`, {}, test).catch(() => {});
  } else {
    const now = Date.now();
    if (await tooMany(db, req.headers.get('cf-connecting-ip') || '', now, 'orders', test ? 1 : 0)) return no('Please try again in a few minutes, or email order@gogiandco.com.');
    const row = await db.prepare(`INSERT INTO orders (created, status, choice, qty, unit, goods, delivery, total, zone, zip, name, email, phone, food_business, health_ok, test, terms_version, note)
      VALUES (?, 'checkout', ?, 1, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(now, o.choice, unit, unit, unit, `together with ${parent}`, o.zip, o.name, o.email, o.phone,
      o.food_business, o.health_ok, o.test, TERMS_VERSION, `Second tandoor oven added to ${parent} (2-oven price, delivered together).`).first();
    number = await numberOrder(db, row.id, test);
    await db.prepare('INSERT OR IGNORE INTO addons (parent, number, made) VALUES (?, ?, ?)').bind(parent, number, now).run();
    if (ship) await db.prepare('INSERT OR REPLACE INTO shipto (number, name, line1, line2, city, state, zip, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(number, ship.name, ship.line1, ship.line2, ship.city, ship.state, ship.zip, now).run();
    add = { number, status: 'checkout', qty: 1, unit, goods: unit, delivery: 0, total: unit, zone: `together with ${parent}`, zip: o.zip, name: o.name, email: o.email, phone: o.phone,
      food_business: o.food_business, health_ok: o.health_ok, test };
    if (!test) ctx.waitUntil(toHubspot(env, add).catch(() => {}));
  }
  const x = add || await db.prepare('SELECT * FROM orders WHERE number = ?').bind(number).first();
  if ((await claim(env, number, o.email, 1, test)) !== 'ok') return no(FULL);
  try {
    const sess = await stripe(env, 'checkout/sessions', checkoutForm(env, { ...x, test, addon_of: parent }, ship), test);
    await db.prepare('UPDATE orders SET stripe_session = ? WHERE number = ?').bind(sess.id, number).run();
    return json({ number, checkout_url: sess.url }, 200, origin);
  } catch (e) {
    await release(env, number);
    return no('We could not open the payment page just now. Please email order@gogiandco.com and we will send you a payment link.');
  }
}

// Stripe tells us an order was paid. Signature check: https://docs.stripe.com/webhooks#verify-manually
async function stripeEvent(req, env, ctx) {
  const sig = req.headers.get('stripe-signature') || '', body = await req.text();
  const parts = Object.fromEntries(sig.split(',').map(p => p.split('=')).filter(p => p.length === 2 && p[0] === 't'));
  const v1 = sig.split(',').filter(p => p.startsWith('v1=')).map(p => p.slice(3));
  const t = +parts.t;
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return new Response('bad signature', { status: 400 });
  // Which secret signed it decides which orders it may touch: the test secret only test orders, the live secret only real ones.
  let mode = null;
  for (const [secret, m] of [[env.STRIPE_WEBHOOK_SECRET, 0], [env.STRIPE_TEST_WEBHOOK_SECRET, 1]]) {
    if (!secret || mode !== null) continue;
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`)));
    if (v1.some(s => same(s, mac))) mode = m;
  }
  if (mode === null) return new Response('bad signature', { status: 400 });
  const ev = JSON.parse(body);
  if ((ev.type === 'checkout.session.completed' || ev.type === 'checkout.session.async_payment_succeeded') && ev.data.object.payment_status === 'paid') {
    const s = ev.data.object, number = s.client_reference_id || (s.metadata && s.metadata.order);
    const ship = (s.collected_information && s.collected_information.shipping_details) || s.shipping_details || {};
    const shipZip = ship.address && ship.address.postal_code || null;
    await setUp(env.DB);
    const o = number ? await env.DB.prepare('SELECT * FROM orders WHERE number = ? AND test = ?').bind(String(number), mode).first() : null;
    // Money with no order to match (old payment link, wrong number, test/live mix-up): never lose it, email it via /feed.
    // A second payment on an order that is already paid or refunded is also money to sort out by hand.
    const again = o && (o.paid_at || o.status === 'refunded') && s.payment_intent && s.payment_intent !== o.payment_intent;
    if (!o || again) {
      const d = s.customer_details || {};
      const ref = `${mode ? 'TEST-' : ''}PAY-${String(s.id || Date.now()).slice(-12)}`;
      const what = again ? `Order ${number} was already ${o.status === 'refunded' ? 'refunded' : 'paid'} (${o.payment_intent || '?'}): this is an EXTRA payment.` : `Order number given: ${number ? String(number).slice(0, 40) : 'none'}.`;
      await env.DB.prepare(`INSERT OR IGNORE INTO requests (ref, created, kind, name, email, phone, zip, message, test) VALUES (?, ?, 'stray', ?, ?, ?, ?, ?, ?)`)
        .bind(ref, Date.now(), text(d.name, 100) || 'Stripe customer', text(d.email, 254) || 'no email', text(d.phone, 30) || null, shipZip,
          `Stripe payment ${s.currency === 'usd' ? money((s.amount_total || 0) / 100) : `${s.amount_total} ${String(s.currency || '').toUpperCase()}`}, checkout ${s.id || '?'}, payment ${s.payment_intent || '?'}. ${what} Nothing was marked paid. Find the buyer's order or refund in Stripe.`,
          mode).run();
      return new Response('ok');
    }
    // Paying less than the order total (or not in dollars) never marks it paid. More is normal: tax is added at checkout.
    // A custom-quote order has no total, so it always waits for a person to check the amount.
    const short = o && (s.currency !== 'usd' || o.total === null || o.total === undefined || !(s.amount_total >= Math.round(o.total * 100)));
    const usd = s.currency === 'usd';
    const got = usd ? money((s.amount_total || 0) / 100) : `${s.amount_total} ${String(s.currency || 'no currency').toUpperCase()}`;
    if (o && !o.paid_at && short && o.status !== 'short') {
      // paid_total only for dollars, so the email never shows foreign money as dollars
      await env.DB.prepare("UPDATE orders SET status = 'short', paid_total = ?, payment_intent = ?, note = trim(coalesce(note, '') || ' ' || ?) WHERE number = ? AND status != 'short'")
        .bind(usd ? (s.amount_total || 0) : null, s.payment_intent || null, `Stripe payment ${got} vs order total ${money(o.total)}: NOT marked paid, do not ship until checked.`, number).run();
    } else if (o && !o.paid_at && short && s.payment_intent && s.payment_intent !== o.payment_intent) {
      // a second part-payment: not added up automatically, so leave a note to check Stripe
      await env.DB.prepare("UPDATE orders SET note = trim(coalesce(note, '') || ' ' || ?) WHERE number = ? AND instr(coalesce(note, ''), ?) = 0")
        .bind(`Another payment ${got} (${s.payment_intent}): check Stripe and mark paid by hand if the total is covered.`, number, s.payment_intent).run();
    } else if (o && !o.paid_at && !short && await wrongPlace(env, o, s, ship, mode)) {
      // Delivery address check failed (Ohio before its date, or not the address checked on our pay page): never marked paid, refund it.
      await env.DB.prepare("UPDATE orders SET status = 'short', paid_total = NULL, payment_intent = ?, note = trim(coalesce(note, '') || ' ' || ?) WHERE number = ? AND paid_at IS NULL")
        .bind(s.payment_intent || null, `Stripe payment ${got} came with a delivery address we can't accept yet (${(ship.address && ship.address.state) || (s.metadata && s.metadata.ship_state) || 'none'}): NOT marked paid, do not ship, refund in full.`, number).run();
    } else if (o && !o.paid_at && !short) { // Stripe can send the same event twice: the first one sets the 90-day date
      const fullNote = o.status === 'short' ? 'Later paid in full: the earlier short-payment warning no longer applies.' : null;
      const zipNote = shipZip && shipZip.slice(0, 5) !== String(o.zip).slice(0, 5) ? `Delivery ZIP at checkout ${shipZip} differs from cart ZIP ${o.zip}: check the delivery fee.` : null;
      const paidAt = Date.now();
      await env.DB.prepare("UPDATE orders SET status = 'paid', paid_at = ?, ship_by = ?, paid_total = ?, ship_zip = ?, payment_intent = ?, note = trim(coalesce(note, '') || ' ' || coalesce(?, '')) WHERE number = ?")
        .bind(paidAt, paidAt + SHIP_DAYS * DAY, s.amount_total, shipZip, s.payment_intent || null, [fullNote, zipNote].filter(Boolean).join(' ') || null, number).run();
      if (!o.test) ctx.waitUntil(unshippedAlert(env, o.qty).catch(() => {}));
      if (!o.test && env.HUBSPOT_TOKEN && o.hubspot_deal) ctx.waitUntil(hubspot(env, '/crm/v3/objects/deals/' + o.hubspot_deal, 'PATCH', { properties: {
        dealstage: STAGE.paid, dealname: `${number} · ${o.qty} × Home Tandoor Oven · Paid`, amount: String(s.amount_total / 100) } }).catch(() => {}));
    }
  }
  if (ev.type === 'charge.refunded') {
    const c = ev.data.object;
    await setUp(env.DB);
    // A full refund takes the order out of 'paid' (sales, duties, unshipped count); a part refund leaves it paid.
    if (c.payment_intent) await env.DB.prepare("UPDATE orders SET refunded_at = ?, refund_total = ?, status = CASE WHEN status = 'paid' AND ? >= coalesce(paid_total, 0) AND coalesce(paid_total, 0) > 0 THEN 'refunded' ELSE status END WHERE payment_intent = ? AND test = ?")
      .bind(Date.now(), c.amount_refunded, c.amount_refunded, c.payment_intent, mode).run();
  }
  return new Response('ok');
}

// Ohio addresses can't pay before Ohio opens; a freight order must carry the state saved on our pay page, unchanged.
async function wrongPlace(env, o, s, ship, mode) {
  const st = ship.address && ship.address.state ? String(ship.address.state).toUpperCase() : null;
  if (st === 'OH' && !ohioOpen(env, !!mode)) return true;
  if (provinceOf(o)) { const sv = await env.DB.prepare(SHIPTO).bind(o.number).first(); return !sv || (s.metadata && s.metadata.ship_state) !== sv.state; }
  if (!stateOf(o)) return false;
  const saved = await env.DB.prepare(SHIPTO).bind(o.number).first();
  const meta = s.metadata && s.metadata.ship_state;
  return !saved || saved.state !== stateOf(o) || meta !== saved.state || (st !== null && st !== saved.state);
}

// Owner updates after payment, for the 90-day rules: shipped, delivered, promised_by, delay notice (with the new date), refund,
// and a notices log (notice: "week8" | "delay" | …, drafted, sent, buyer_reply), and paid by hand (paid + paid_total). POST /update?key=…
// body {"number":"GOGI-1001","shipped":"2027-02-10"} or {"number":…,"delay_notice":"2027-03-01","new_date":"2027-04-15"} or {"number":…,"refunded":"2027-03-02","refund_total":82400}
const dayMs = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(v + 'T12:00:00Z') : null);
// Pay links for orders placed before payments opened. The link never expires; a click shows a Pay button (email
// scanners only open links), and Pay reuses the order's open Stripe page or replaces it, so only one can be paid.
const NOSTORE = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' };
const payPage = (msg, status = 200, form = '') => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gogi & Co. payment</title><body style="font:18px/1.5 system-ui,sans-serif;max-width:34em;margin:3em auto;padding:0 1em"><h1>Gogi & Co.</h1><p>${msg}</p>${form}<p>Questions? Email <a href="mailto:order@gogiandco.com">order@gogiandco.com</a>.</p>`, { status, headers: NOSTORE });
const newToken = () => hex(crypto.getRandomValues(new Uint8Array(18)));

async function payLink(req, url, env) {
  let number = url.searchParams.get('o'), t = url.searchParams.get('t'), form = null;
  if (req.method === 'POST') { const f = form = await req.formData().catch(() => null); number = f && f.get('o'); t = f && f.get('t'); }
  number = String(number || '').slice(0, 20); t = String(t || '').slice(0, 64);
  await setUp(env.DB);
  const link = /^(GOGI-|TEST-)?\d{1,7}$/.test(number) && t.length === 36 ? await env.DB.prepare('SELECT * FROM paylinks WHERE number = ?').bind(number).first() : null;
  if (!link || !same(t, link.token)) return payPage('This payment link is not valid. Please email us and we will send a new one.', 404);
  const o = await env.DB.prepare('SELECT * FROM orders WHERE number = ?').bind(number).first();
  if (!o) return payPage('We could not find this order. Please email us.', 404);
  if (o.status === 'refunded') return payPage(`Order ${number} was refunded. Please email us if you would like to order again.`);
  if (o.paid_at || o.status === 'paid') return payPage(`Order ${number} is already paid. Thank you!`);
  if (o.total === null || o.total === undefined || !['ordered', 'checkout'].includes(o.status)) return payPage(`Order ${number} needs a quick check from us before payment. We will email you.`);
  const state = stateOf(o), prov = provinceOf(o);
  if (!canPay(env, o)) return payPage(state ? `Payment for order ${number} isn't open yet. We'll email you as soon as it is, and this same link will work then.` : `Payment for order ${number} opens on 1 January 2027. Please use this same link then.`);
  if (prov) return canadaPay(form, env, o, link, prov);
  if (state) return freightPay(form, env, o, link, state);
  if (req.method !== 'POST') return payPage(`Order ${number}: ${o.qty} × Gogi & Co. Home Tandoor Oven, ${money(o.total)} plus any sales tax. Press the button to pay securely with Stripe.`, 200,
    `<form method="post" action="/pay"><input type="hidden" name="o" value="${number}"><input type="hidden" name="t" value="${link.token}"><button style="${BTN}">Pay now</button></form>`);
  // Reuse the open Stripe page for 23 hours (Stripe pages last 24); otherwise close the old ones and make one new page.
  if (link.url && link.made > Date.now() - (limitOn(env, !!o.test) ? 0 : 23 * 3600e3)) return Response.redirect(link.url, 303);
  return openCheckout(env, o, link, null);
}

const BTN = 'font:inherit;padding:.6em 1.4em;background:#0E4D33;color:#fff;border:0;border-radius:6px;cursor:pointer';
const attr = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
async function openCheckout(env, o, link, ship) {
  const number = o.number;
  const fit = await claim(env, number, o.email, o.qty || 1, !!o.test);
  if (fit !== 'ok') return payPage(fit === 'sold' ? SOLD : BUSY + ' This same link will work then.');
  try {
    for (const old of new Set([link.session, o.stripe_session].filter(Boolean))) await stripe(env, `checkout/sessions/${old}/expire`, {}, !!o.test).catch(() => {});
    const s = await stripe(env, 'checkout/sessions', checkoutForm(env, o, ship), !!o.test);
    await env.DB.batch([
      env.DB.prepare('UPDATE paylinks SET session = ?, url = ?, made = ? WHERE number = ?').bind(s.id, s.url, Date.now(), number),
      env.DB.prepare("UPDATE orders SET stripe_session = ?, status = 'checkout' WHERE number = ? AND paid_at IS NULL AND status IN ('ordered', 'checkout')").bind(s.id, number),
    ]);
    if (limitOn(env, !!o.test)) await dropOlderHolds(env, number, o.email, !!o.test).catch(() => {});
    return Response.redirect(s.url, 303);
  } catch (e) {
    await env.DB.prepare("UPDATE orders SET note = trim(coalesce(note, '') || ' ' || ?) WHERE number = ? AND instr(coalesce(note, ''), 'Pay link failed') = 0").bind(('Pay link failed: ' + e.message).slice(0, 300), number).run();
    await release(env, number);
    return payPage('The payment page could not open just now. Please try again in a few minutes, or email us and we will send an invoice.', 502);
  }
}

// Freight buyers outside Ohio give the full delivery address here, before Stripe. It must be in the state of the order's ZIP
// (one of FREIGHT_STATES, never Ohio) and keep that ZIP. Stripe gets it fixed, so it can't be changed at checkout.
async function freightPay(f, env, o, link, state) {
  const number = o.number, zip5 = String(o.zip).replace(/\D/g, '').slice(0, 5);
  const saved = await env.DB.prepare(SHIPTO).bind(number).first();
  const v = k => (f ? text(f.get(k), k === 'city' ? 60 : 100) : saved ? saved[k] : null);
  const a = { name: v('name') || (f ? null : o.name), line1: v('line1'), line2: v('line2'), city: v('city'), state: f ? String(f.get('state') || '').toUpperCase() : state, zip: zip5 };
  const form = err => payPage(`${err ? `<strong style="color:#a00">${err}</strong><br>` : ''}Order ${number}: ${o.qty} × Gogi & Co. Home Tandoor Oven, ${money(o.total)} including freight delivery. No sales tax is charged. A freight carrier delivers it to the address below, in ${FREIGHT_STATES[state][0]}. We can't deliver this order to Ohio or collect it in Ohio.${IMPLIED.includes(state) ? ' Your state’s implied warranty rights apply.' : ''}`, err ? 400 : 200,
    `<form method="post" action="/pay" style="display:grid;gap:.5em;max-width:24em"><input type="hidden" name="o" value="${number}"><input type="hidden" name="t" value="${link.token}"><input type="hidden" name="addr" value="1">
    <label>Name<br><input name="name" required maxlength="100" value="${attr(a.name)}" style="width:100%;font:inherit"></label>
    <label>Street address<br><input name="line1" required maxlength="100" value="${attr(a.line1)}" style="width:100%;font:inherit"></label>
    <label>Apartment, suite (optional)<br><input name="line2" maxlength="100" value="${attr(a.line2)}" style="width:100%;font:inherit"></label>
    <label>City<br><input name="city" required maxlength="60" value="${attr(a.city)}" style="width:100%;font:inherit"></label>
    <label>State<br><select name="state" style="font:inherit"><option value="${state}">${FREIGHT_STATES[state][0]}</option></select></label>
    <label>ZIP code<br><input value="${zip5}" readonly style="font:inherit;background:#eee"></label>
    <small>The ZIP code is the one on your order, so the freight price stays right. To change it, email us.</small>
    <button style="${BTN}">Pay now</button></form>`);
  if (!f || !f.get('addr')) return form();
  if (!a.name || !a.line1 || !a.city) return form('Please fill in your name, street address and city.');
  if (a.state !== state || zipState(a.zip) !== state) return form(`This order can only be delivered in ${FREIGHT_STATES[state][0]}. Please email us if that is not right.`);
  const unchanged = saved && ['name', 'line1', 'line2', 'city', 'state', 'zip'].every(k => (saved[k] || null) === (a[k] || null));
  if (!unchanged) await env.DB.prepare('INSERT OR REPLACE INTO shipto (number, name, line1, line2, city, state, zip, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(number, a.name, a.line1, a.line2, a.city, a.state, a.zip, Date.now()).run();
  if (unchanged && link.url && link.made > Date.now() - (limitOn(env, !!o.test) ? 0 : 23 * 3600e3)) return Response.redirect(link.url, 303);
  return openCheckout(env, o, link, a);
}

// Canada pay page: the quote with estimates, the full address in the province of the postal code, and the importer notice ticked.
async function canadaPay(f, env, o, link, prov) {
  const number = o.number, pc = postal(o.zip);
  const est = await env.DB.prepare('SELECT * FROM intl WHERE number = ?').bind(number).first();
  if (!est) return payPage(`Order ${attr(number)} needs a quick check from us before payment. We will email you.`);
  const saved = await env.DB.prepare(SHIPTO).bind(number).first();
  const v = k => (f ? text(f.get(k), k === 'city' ? 60 : 100) : saved ? saved[k] : null);
  const a = { name: v('name') || (f ? null : o.name), line1: v('line1'), line2: v('line2'), city: v('city'), state: prov[2], zip: pc, country: 'CA' };
  const lines = [`Tandoor oven × ${o.qty}: ${money(o.goods)}`, `Freight to your door: ${money(o.delivery)}`, `<strong>You pay us now: ${money(o.total)} (US dollars)</strong>`,
    `Estimated duty and tax, paid by you at the border*: ${est.duty !== null && est.tax !== null ? money(est.duty + est.tax) + ` (duty ${CA_DUTY}% ${money(est.duty)}, ${attr(est.tax_label)} ${money(est.tax)})` : `duty about ${money(est.duty)}, tax confirmed in your quote`}`,
    `Estimated broker fee, paid by you to the broker*: ${money(est.broker)}`,
    `Estimated total: ${money(o.total + (est.duty || 0) + (est.tax || 0) + (est.broker || 0))}${est.tax === null ? ' plus tax' : ''}`].join('<br>');
  const form = err => payPage(`${err ? `<strong style="color:#a00">${err}</strong><br>` : ''}Order ${attr(number)}, delivered by freight carrier to ${prov[0]}, Canada.<br>${lines}`, err ? 400 : 200,
    `<form method="post" action="/pay" style="display:grid;gap:.5em;max-width:26em"><input type="hidden" name="o" value="${attr(number)}"><input type="hidden" name="t" value="${link.token}"><input type="hidden" name="addr" value="1">
    <label>Name<br><input name="name" required maxlength="100" value="${attr(a.name)}" style="width:100%;font:inherit"></label>
    <label>Street address<br><input name="line1" required maxlength="100" value="${attr(a.line1)}" style="width:100%;font:inherit"></label>
    <label>Apartment, suite (optional)<br><input name="line2" maxlength="100" value="${attr(a.line2)}" style="width:100%;font:inherit"></label>
    <label>City<br><input name="city" required maxlength="60" value="${attr(a.city)}" style="width:100%;font:inherit"></label>
    <label>Province<br><input value="${prov[0]}" readonly style="font:inherit;background:#eee"></label>
    <label>Postal code<br><input value="${pc}" readonly style="font:inherit;background:#eee"></label>
    <small>The postal code is the one on your quote, so the prices stay right. To change it, email us.</small>
    <p style="font-size:15px;border:1px solid #ccc;padding:.6em">${CA_NOTICE}</p>
    <label><input type="checkbox" name="notice" value="yes" required> I have read this notice and I am the importer.</label>
    <p style="font-size:15px">${attr(SELLER(env))} ${CA_SALE} <a href="${env.SITE}/preorder-terms.html" target="_blank">Pre-order terms</a>. You can correct anything above before you pay, or <a href="${env.SITE}/">leave this page</a> without paying.</p>
    <button style="${BTN}">Pay ${money(o.total)} now</button></form>`);
  if (!f || !f.get('addr')) return form();
  if (!a.name || !a.line1 || !a.city) return form('Please fill in your name, street address and city.');
  if (f.get('notice') !== 'yes') return form('Please tick the box to accept the importer notice.');
  const unchanged = saved && ['name', 'line1', 'line2', 'city', 'state', 'zip'].every(k => (saved[k] || null) === (a[k] || null));
  if (!unchanged) await env.DB.prepare('INSERT OR REPLACE INTO shipto (number, name, line1, line2, city, state, zip, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(number, a.name, a.line1, a.line2, a.city, a.state, a.zip, Date.now()).run();
  await env.DB.prepare('UPDATE intl SET notice_at = ? WHERE number = ?').bind(Date.now(), number).run();
  if (unchanged && link.url && link.made > Date.now() - (limitOn(env, !!o.test) ? 0 : 23 * 3600e3)) return Response.redirect(link.url, 303);
  return openCheckout(env, o, link, a);
}

// Owner: confirm the freight price on a custom-quote order in one of FREIGHT_STATES, which turns it into a payable order
// and gives its pay link. GET /confirm?o=808 shows a form; the dashboard key is typed into it (never in the address), test orders (TEST-…) need none.
async function confirmCanada(env, url, o, prov, key, usd, box) {
  const number = o.number, duty = Math.round(o.goods * CA_DUTY / 100), tax = prov[1] === null ? null : Math.round((o.goods + duty) * prov[1] / 100);
  const about = `Order ${attr(number)}${o.test ? ' (TEST)' : ''}: ${attr(o.name)}, ${o.qty} × tandoor oven ${money(o.goods)}, postal code ${attr(o.zip)} (${prov[0]}, Canada). Buyer pays at the border: duty ${CA_DUTY}% ${money(duty)}, ${prov[1] === null ? 'tax to be checked' : `tax ${prov[1]}% ${money(tax)}`}.`;
  const fields = `<input type="hidden" name="key" value="${attr(key)}"><label>Freight to the door, whole US dollars<br><input name="delivery" inputmode="numeric" pattern="[0-9]{1,4}" required style="font:inherit"></label><br><label>Broker fee estimate, whole US dollars<br><input name="broker" inputmode="numeric" pattern="[0-9]{1,4}" required style="font:inherit"></label><br>`;
  const [d, b] = Array.isArray(usd) ? usd : [usd, null];
  if (d === null || d === '') return payPage(about, 200, box(fields, 'Confirm quote'));
  if (!/^\d{1,4}$/.test(String(d).trim()) || !/^\d{1,4}$/.test(String(b).trim()) || +d < 1) return payPage(`<strong style="color:#a00">Type both prices as whole dollars, digits only.</strong><br>${about}`, 400, box(fields, 'Confirm quote'));
  const r = await env.DB.prepare("UPDATE orders SET delivery = ?, total = goods + ?, status = 'ordered', note = trim(coalesce(note, '') || ' ' || ?) WHERE number = ? AND status = 'quote'")
    .bind(+d, +d, `Canada quote confirmed: freight ${money(+d)}, broker est. ${money(+b)}. Buyer is the importer. DON'T SHIP until the broker confirms.`, number).run();
  if (!r.meta.changes) return payPage(`Order ${attr(number)} was already confirmed. Nothing was changed.`, 409);
  await env.DB.batch([
    env.DB.prepare('INSERT OR REPLACE INTO intl (number, duty, tax, tax_label, broker) VALUES (?, ?, ?, ?, ?)').bind(number, duty, tax, prov[1] === null ? null : `${prov[0]} tax ${prov[1]}%`, +b),
    env.DB.prepare('INSERT OR IGNORE INTO paylinks (number, token) VALUES (?, ?)').bind(number, newToken()),
  ]);
  const t = (await env.DB.prepare('SELECT token FROM paylinks WHERE number = ?').bind(number).first()).token;
  const link = `${url.origin}/pay?o=${number}&t=${t}`;
  return payPage(`Order ${attr(number)} confirmed: ${money(o.goods + +d)} to pay us (oven and freight). Send this pay link to ${attr(o.email)}:<br><a href="${link}">${link}</a>`);
}

async function confirmFreight(req, url, env) {
  if (url.searchParams.has('key')) return payPage('Please open this page without the key in the address, and type the key into the box instead.', 400);
  let number = url.searchParams.get('o'), key = '', usd = null, broker = null;
  if (req.method === 'POST') { const f = await req.formData().catch(() => null); number = f && f.get('o'); key = String(f && f.get('key') || ''); usd = f && f.get('delivery'); broker = f && f.get('broker'); }
  number = String(number || '').slice(0, 20);
  const box = (inner, label) => `<form method="post" action="/confirm"><input type="hidden" name="o" value="${attr(number)}">${inner}<button style="${BTN}">${label}</button></form>`;
  const keyIn = '<label>Dashboard key<br><input name="key" type="password" autocomplete="off" required style="font:inherit"></label><br>';
  // Step 1: the key only. Nothing about any order (test orders included) shows before it.
  if (req.method !== 'POST') return payPage(`Order ${attr(number)}: type the dashboard key to see the order.`, 200, box(keyIn, 'Show order'));
  if (!(!!env.DASH_KEY && env.DASH_KEY.length >= 12 && same(key.slice(0, 200), env.DASH_KEY))) return payPage('Wrong key. Go back and try again.', 401);
  await setUp(env.DB);
  const o = /^(GOGI-|TEST-)?\d{1,7}$/.test(number) ? await env.DB.prepare('SELECT * FROM orders WHERE number = ?').bind(number).first() : null;
  if (!o) return payPage('No such order.', 404);
  const state = stateOf(o), prov = provinceOf(o);
  if (prov && o.status === 'quote' && o.unit !== null && o.qty < 6 && o.food_business !== 'yes') return confirmCanada(env, url, o, prov, key, usd === null ? null : [usd, broker], box);
  if (!state || o.status !== 'quote' || o.unit === null || o.goods === null || o.qty >= 6 || o.food_business === 'yes')
    return payPage(`Order ${attr(number)} can't be confirmed here: it must be an unconfirmed custom-quote order of 1 to 5 tandoor ovens, not for a food business, placed for the US with a ZIP in ${Object.values(FREIGHT_STATES).map(x => x[0]).join(', ')}. Status now: ${attr(o.status)}${o.total !== null ? `, total ${money(o.total)}` : ''}.`, 400);
  // Step 2: the order is shown first, then the price is asked for.
  const about = `Order ${attr(number)}${o.test ? ' (TEST)' : ''}: ${attr(o.name)}, ${o.qty} × tandoor oven ${money(o.goods)}, ZIP ${attr(o.zip)} (${FREIGHT_STATES[state][0]}). ${attr(o.zone || '')}`;
  const priceIn = `<input type="hidden" name="key" value="${attr(key)}"><label>Confirmed freight price in whole dollars<br><input name="delivery" inputmode="numeric" pattern="[0-9]{1,4}" required style="font:inherit"></label> `;
  if (usd === null || usd === '') return payPage(about, 200, box(priceIn, 'Confirm price'));
  if (!/^\d{1,4}$/.test(String(usd).trim()) || +usd < 1) return payPage(`<strong style="color:#a00">Type the price as whole dollars, digits only (for example 300).</strong><br>${about}`, 400, box(priceIn, 'Confirm price'));
  const d = +String(usd).trim();
  const r = await env.DB.prepare("UPDATE orders SET delivery = ?, total = goods + ?, zone = ?, status = 'ordered', note = trim(coalesce(note, '') || ' ' || ?) WHERE number = ? AND status = 'quote'")
    .bind(d, d, `freight carrier to ${FREIGHT_STATES[state][0]}, confirmed`, `Freight price confirmed: ${money(d)}.`, number).run();
  const now = await env.DB.prepare('SELECT total, delivery FROM orders WHERE number = ?').bind(number).first();
  if (!r.meta.changes) return payPage(`Order ${attr(number)} was already confirmed: total ${money(now.total)} including ${money(now.delivery)} freight. Nothing was changed.`, 409);
  await env.DB.prepare('INSERT OR IGNORE INTO paylinks (number, token) VALUES (?, ?)').bind(number, newToken()).run();
  const t = (await env.DB.prepare('SELECT token FROM paylinks WHERE number = ?').bind(number).first()).token;
  const link = `${url.origin}/pay?o=${number}&t=${t}`;
  return payPage(`Order ${attr(number)} confirmed: ${money(now.total)} including ${money(now.delivery)} freight. Send this pay link to ${attr(o.email)}:<br><a href="${link}">${link}</a>`);
}

// Owner list: every unpaid order with a price, and its lasting pay link (for the 1 January emails). Makes tokens as needed.
async function payLinks(env, origin) {
  await setUp(env.DB);
  const r = await env.DB.prepare("SELECT number, name, email, qty, total, test FROM orders WHERE paid_at IS NULL AND status IN ('ordered', 'checkout') AND total IS NOT NULL ORDER BY id").all();
  if (r.results.length) await env.DB.batch(r.results.map(o => env.DB.prepare('INSERT OR IGNORE INTO paylinks (number, token) VALUES (?, ?)').bind(o.number, newToken())));
  const tok = new Map((await env.DB.prepare('SELECT number, token FROM paylinks').all()).results.map(x => [x.number, x.token]));
  return json(r.results.map(o => ({ ...o, pay_link: `${origin}/pay?o=${o.number}&t=${tok.get(o.number)}` })), 200);
}

async function updateOrder(req, env) {
  let m; try { m = await req.json(); } catch { return json({ error: 'bad request' }, 400); }
  if (!m || typeof m !== 'object') return json({ error: 'bad request' }, 400);
  await setUp(env.DB);
  // Money that arrived outside website checkout (Stripe invoice, second part-payment): {"number":…,"paid":"2027-01-05","paid_total":82400}
  // Starts the 90 days from that date. Refused if the order is already paid or the amount is missing.
  if (m.paid !== undefined) {
    if (typeof m.number !== 'string' || !dayMs(m.paid) || !Number.isInteger(m.paid_total) || m.paid_total <= 0) return json({ error: 'paid needs number, paid (YYYY-MM-DD) and paid_total in cents' }, 400);
    const at = dayMs(m.paid);
    // the 90-day clock starts here, so a mistyped year is refused: not in the future (1 day slack), not over 60 days old
    if (at > Date.now() + DAY || at < Date.now() - 60 * DAY) return json({ error: 'paid date must be within the last 60 days' }, 400);
    const o = await env.DB.prepare('SELECT * FROM orders WHERE number = ?').bind(m.number).first();
    if (!o) return json({ error: 'no such order' }, 404);
    if (o.paid_at) return json({ error: 'already paid' }, 409);
    const r = await env.DB.prepare("UPDATE orders SET status = 'paid', paid_at = ?, ship_by = ?, paid_total = ?, note = trim(coalesce(note, '') || ' ' || ?) WHERE number = ? AND paid_at IS NULL")
      .bind(at, at + SHIP_DAYS * DAY, m.paid_total, `Marked paid by hand: ${money(m.paid_total / 100)} received ${m.paid}.`, m.number).run();
    if (!o.test && env.HUBSPOT_TOKEN && o.hubspot_deal) await hubspot(env, '/crm/v3/objects/deals/' + o.hubspot_deal, 'PATCH', { properties: {
      dealstage: STAGE.paid, dealname: `${m.number} · ${o.qty} × Home Tandoor Oven · Paid`, amount: String(m.paid_total / 100) } }).catch(() => {});
    return json({ updated: r.meta.changes, ship_by: new Date(at + SHIP_DAYS * DAY).toISOString().slice(0, 10) }, 200);
  }
  const sets = [], vals = [];
  if (dayMs(m.shipped)) { sets.push('shipped_at = ?'); vals.push(dayMs(m.shipped)); }
  if (dayMs(m.delay_notice)) { sets.push('delay_notice_at = ?'); vals.push(dayMs(m.delay_notice)); }
  if (dayMs(m.new_date)) { sets.push('delay_new_date = ?', 'delay_count = delay_count + 1'); vals.push(dayMs(m.new_date)); }
  if (dayMs(m.delivered)) { sets.push('delivered_at = ?'); vals.push(dayMs(m.delivered)); }
  if (dayMs(m.broker_ok) && typeof m.number === 'string') { // Canada: the customs broker confirmed, so it may ship
    const r = await env.DB.prepare('UPDATE intl SET broker_ok = ? WHERE number = ?').bind(dayMs(m.broker_ok), m.number).run();
    if (!sets.length) return json({ updated: r.meta.changes }, 200);
  }
  if (dayMs(m.promised_by)) { sets.push('ship_by = ?'); vals.push(dayMs(m.promised_by)); }
  if (typeof m.notice === 'string' && typeof m.number === 'string') {
    await env.DB.prepare('INSERT INTO notices (number, type, drafted_at, sent_at, buyer_reply) VALUES (?, ?, ?, ?, ?)')
      .bind(m.number, m.notice.slice(0, 40), dayMs(m.drafted) || Date.now(), dayMs(m.sent), text(m.buyer_reply, 500)).run();
    if (!sets.length) return json({ updated: 1 }, 200);
  }
  if (dayMs(m.refunded)) {
    const rt = Number.isInteger(m.refund_total) ? m.refund_total : null;
    sets.push('refunded_at = ?', 'refund_total = ?', "status = CASE WHEN status = 'paid' AND ? IS NOT NULL AND ? >= coalesce(paid_total, 0) AND coalesce(paid_total, 0) > 0 THEN 'refunded' ELSE status END");
    vals.push(dayMs(m.refunded), rt, rt, rt);
  }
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
  const { results: ads } = await env.DB.prepare(`SELECT coalesce(a.camp, '(no ad link)') AS utm_campaign, COUNT(*) AS orders, SUM(o.status IN ('checkout', 'paid', 'refunded', 'short')) AS checkout_starts,
    SUM(o.status = 'paid') AS paid_orders, SUM(CASE WHEN o.status = 'paid' THEN o.qty ELSE 0 END) AS paid_ovens FROM orders o LEFT JOIN adsrc a ON a.number = o.number
    WHERE o.test = 0 AND o.number NOT IN (SELECT value FROM json_each(?)) GROUP BY 1 ORDER BY 1`).bind(JSON.stringify(String(env.SELL_EXCLUDE || '').split(',').map(x => x.trim()).filter(Boolean))).all();
  return json({ untouched_total_cents: await untouched(env), sell_limit: limited(env) ? +env.SELL_LIMIT : null, ovens_taken: await ovensTaken(env, false), by_campaign: ads, note: 'Day in US Eastern standard time. status: ordered (unpaid), checkout (sent to Stripe, not paid yet), review (6+ or food business), quote, paid, short (payment too small or not in dollars: NOT a sale until checked), refunded (refunded in full: NOT a sale).', rows: results }, 200);
}

async function list(env) {
  await setUp(env.DB);
  const d = c => `date(${c} / 1000, 'unixepoch') AS ${c.replace('_at', '')}`;
  const { results } = await env.DB.prepare(`SELECT number, test, datetime(created / 1000, 'unixepoch') AS created_utc, status, qty, unit, delivery, total, zone, zip, name, email, phone,
    food_business, health_ok, paid_total, ship_zip, ${d('paid_at')}, ${d('ship_by')}, ${d('shipped_at')}, ${d('delay_notice_at')}, ${d('delay_new_date')}, delay_count, ${d('delivered_at')}, ${d('refunded_at')}, refund_total, terms_version, note
    , (SELECT camp FROM adsrc WHERE adsrc.number = orders.number) AS utm_campaign FROM orders ORDER BY id DESC LIMIT 500`).all();
  return new Response(JSON.stringify(results, null, 1), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}

// Everything in the database, for the weekly backup (security/backup.gs). GET /backup with the password in the x-key header only.
async function backup(env) {
  await setUp(env.DB);
  const [orders, notices, requests, mailed] = await env.DB.batch(['orders', 'notices', 'requests', 'mailed'].map(t => env.DB.prepare(`SELECT * FROM ${t} ORDER BY ${t === 'mailed' ? 'at' : 'id'}`)));
  await env.DB.prepare("INSERT OR REPLACE INTO mailed (kind, ref, at) VALUES ('backup', 'last', ?)").bind(Date.now()).run(); // /health reads this
  return new Response(JSON.stringify({ made: new Date().toISOString(), orders: orders.results, notices: notices.results, requests: requests.results, mailed: mailed.results }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}

// Is the shop working? Public, because it says only which part is stuck: no counts, names or order numbers.
// security/watch.gs (Google, every 15 minutes) and .github/workflows/shop-watch.yml read it. 200 = fine, 503 = look at "problems".
const MIN = 60e3;
let lastHealth = { at: 0 };
async function health(env) {
  const now = Date.now();
  if (now - lastHealth.at > MIN) { // at most one look at the database a minute, however often it is asked
    const problems = [];
    try {
      await setUp(env.DB);
      const late = [now - 7 * DAY, now - 15 * MIN];
      const one = (sql, ...v) => env.DB.prepare(`SELECT EXISTS (${sql}) AS yes`).bind(...v);
      const r = await env.DB.batch([
        one("SELECT 1 FROM orders WHERE created > ? AND created < ? AND number NOT IN (SELECT ref FROM mailed WHERE kind = 'new')", ...late),
        one("SELECT 1 FROM requests WHERE created > ? AND created < ? AND ref NOT IN (SELECT ref FROM mailed WHERE kind = 'ask')", ...late),
        one("SELECT 1 FROM orders WHERE paid_at > ? AND paid_at < ? AND number NOT IN (SELECT ref FROM mailed WHERE kind = 'paid')", ...late),
        one('SELECT 1 FROM orders WHERE created > ? AND created < ? AND test = 0 AND hubspot_deal IS NULL', ...late),
        one("SELECT 1 FROM requests WHERE created > ? AND created < ? AND test = 0 AND kind != 'stray' AND hubspot_contact IS NULL", ...late), // stray payments are emailed only
        env.DB.prepare("SELECT at FROM mailed WHERE kind = 'backup' AND ref = 'last'"),
      ]);
      const yes = i => r[i].results[0].yes === 1;
      if (yes(0) || yes(1) || yes(2)) problems.push('an order or question email is late');
      if (yes(3) || yes(4)) problems.push('an order or question is missing from HubSpot');
      const b = r[5].results[0];
      if (b && b.at < now - 8 * DAY) problems.push('the weekly backup is late');
    } catch { problems.push('the order database does not answer'); }
    lastHealth = { at: now, problems };
  }
  const { problems } = lastHealth;
  return json({ ok: !problems.length, problems }, problems.length ? 503 : 200);
}


// ---- Website form: questions, price requests, wholesale (6+) and tandoor-finder answers ----
// POST /ask from gogiandco.com. Saved in D1 (table requests), copied to HubSpot straight away (contact, a deal unless it is
// only a question, and a same-day task with every detail), and emailed to order@gogiandco.com by the mailer.
// Test requests (page opened with ?test=1) are TEST-ASK-…, skip HubSpot and are left out of counts.
const PRODUCT = { 'Home round tandoor': 'home_round', 'Commercial square tandoor': 'commercial_square', 'Copper tandoor': 'copper', 'Clay pot / liner': 'clay_liner' };
const KIND = { question: 'Question', quote: 'Price request', wholesale: 'Wholesale request (6+)', finder: 'Tandoor finder', stray: 'PAYMENT WITH NO MATCHING ORDER, check Stripe' };
const pick = (map, v) => (typeof v === 'string' && Object.hasOwn(map, v) ? map[v] : undefined);
const esc = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const band = q => (q >= 30 ? '30_plus' : q >= 20 ? '20_29' : q >= 10 ? '10_19' : q >= 8 ? '8_9' : q >= 6 ? '6_7' : '');
const COOK = { 'Outdoors on charcoal': 'outdoors_charcoal', 'Indoors': 'indoors', 'I’m reselling them': 'reselling', "I'm reselling them": 'reselling' };
const HEALTH = { 'Yes': 'yes', 'Not yet': 'not_yet', 'Doesn’t apply to me': 'not_applicable', "Doesn't apply to me": 'not_applicable' };
const COUNTRY = { 'United States': 'US', 'Canada': 'CA', 'Mexico': 'MX' };

const askLines = r => [`${r.ref} · ${KIND[r.kind]}${r.test ? ' · TEST (not real)' : ''}`, r.created ? `Sent: ${et(r.created)}` : '',
  `Name: ${r.name}`, `Email: ${r.email}`, `Phone: ${r.phone || 'not given'}`, `ZIP or postal code: ${r.zip || 'not given'}${r.country ? ' · ' + r.country : ''}`,
  r.product ? `About: ${r.product}` : '', r.qty ? `How many: ${r.qty}` : '', r.business ? `Business: ${r.business}` : '',
  r.what_they_do ? `What they do: ${r.what_they_do}` : '', r.where_used ? `Where used: ${r.where_used}` : '', r.health_ok ? `Health department approval: ${r.health_ok}` : '',
  r.heard ? `Found us through: ${r.heard}` : '', r.kind === 'finder' ? `News and offers by email: ${r.optin ? 'YES (they ticked the box)' : 'no'}` : '',
  r.message ? `Message: ${r.message}` : ''].filter(Boolean).join('\n');

async function askToHubspot(env, r) {
  if (!env.HUBSPOT_TOKEN) return;
  const [first, ...rest] = r.name.split(' ');
  const props = { email: r.email, firstname: first, lastname: rest.join(' '), gogi_lead_source: 'website_form',
    gogi_lead_form: r.kind === 'wholesale' ? 'wholesale_form' : r.kind === 'finder' ? 'tandoor_finder' : 'pricing_form' };
  if (r.phone) props.phone = r.phone;
  if (r.zip) props.zip = r.zip;
  if (pick(COUNTRY, r.country)) props.sales_country = pick(COUNTRY, r.country);
  if (pick(PRODUCT, r.product)) props.product_interest = pick(PRODUCT, r.product);
  if (r.kind === 'wholesale') {
    if (band(r.qty)) props.gogi_quantity_band = band(r.qty);
    if (pick(COOK, r.where_used)) props.gogi_cook_location = pick(COOK, r.where_used);
    if (pick(HEALTH, r.health_ok)) props.gogi_health_approval = pick(HEALTH, r.health_ok);
  }
  if (r.kind === 'finder') { props.gogi_finder_answers = (r.message || '').slice(0, 1000); if (r.optin) { props.gogi_email_optin = 'yes'; props.gogi_email_optin_date = new Date().toISOString().slice(0, 10); } }
  const c = await hubspot(env, '/crm/v3/objects/contacts/batch/upsert', 'POST', { inputs: [{ idProperty: 'email', id: r.email, properties: props }] });
  const contactId = c.results[0].id, assoc = [];
  await env.DB.prepare('UPDATE requests SET hubspot_contact = ? WHERE ref = ?').bind(contactId, r.ref).run();
  // Questions and wholesale buyers who would cook indoors get a contact and a task, no deal (indoors = certified-model interest list).
  if (r.kind !== 'question' && !(r.kind === 'wholesale' && pick(COOK, r.where_used) === 'indoors')) {
    const what = r.kind === 'wholesale' ? `Wholesale ${r.qty}+ × ${r.product || 'tandoor'}` : r.kind === 'finder' ? 'Tandoor finder' : `${r.qty || 1} × ${r.product || 'tandoor'}`;
    const deal = await hubspot(env, '/crm/v3/objects/deals', 'POST', {
      properties: { dealname: `${r.ref} · ${what} · ${r.name}`, pipeline: 'default', dealstage: 'appointmentscheduled', hubspot_owner_id: HUBSPOT_OWNER,
        gogi_order_number: r.ref, gogi_selling_entity: 'gogi_llc', ...(r.qty ? { gogi_units: String(r.qty) } : {}), ...(r.zip ? { gogi_delivery_zip: r.zip } : {}) },
      associations: [{ to: { id: contactId }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 3 }] }],
    });
    await env.DB.prepare('UPDATE requests SET hubspot_deal = ? WHERE ref = ?').bind(deal.id, r.ref).run();
    assoc.push({ to: { id: deal.id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 216 }] });
  }
  assoc.push({ to: { id: contactId }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 204 }] });
  await hubspot(env, '/crm/v3/objects/tasks', 'POST', {
    properties: { hs_timestamp: new Date().toISOString(), hs_task_subject: `Reply: ${KIND[r.kind]} from ${r.name} (${r.ref})`, hs_task_body: esc(askLines(r)).replace(/\n/g, '<br>'),
      hs_task_status: 'NOT_STARTED', hs_task_priority: 'HIGH', hs_task_type: 'EMAIL', hubspot_owner_id: HUBSPOT_OWNER },
    associations: assoc,
  });
}

async function placeAsk(req, env, ctx) {
  const origin = req.headers.get('origin');
  if (origin !== env.SITE) return json({ error: 'origin' }, 403);
  const raw = await req.text();
  if (raw.length > 6000) return json({ error: 'too long' }, 413, origin);
  let m; try { m = JSON.parse(raw); } catch { return json({ error: 'bad request' }, 400, origin); }
  if (!m || typeof m !== 'object') return json({ error: 'bad request' }, 400, origin);
  if (m.website) return json({ ref: 'ASK-0' }, 200, origin); // honeypot
  const name = text(m.name, 100), email = text(m.email, 254);
  if (!name || !email || !EMAIL.test(email)) return json({ error: 'Please give your name and a valid email.' }, 400, origin);
  const message = text(m.message, 3000), product = text(m.product, 60);
  const kind = ['question', 'quote', 'wholesale', 'finder'].includes(m.form) ? m.form : /^TANDOOR FINDER/.test(message || '') ? 'finder' : /^WHOLESALE/.test(message || '') ? 'wholesale' : product === 'Just a question' ? 'question' : 'quote';
  const qty = Number.isInteger(+m.qty) && +m.qty > 0 && +m.qty < 100000 && kind !== 'question' ? +m.qty : null;
  const test = m.test === true ? 1 : 0;
  const db = env.DB; await setUp(db);
  const now = Date.now();
  if (await tooMany(db, req.headers.get('cf-connecting-ip') || '', now, 'requests', test)) return json({ error: 'We are getting a lot of messages right now. Please email order@gogiandco.com.' }, 429, origin);
  const r = { created: now, kind, product: kind === 'question' ? null : product, qty, name, email, phone: text(m.phone, 30), zip: text(m.zip, 10), country: text(m.country, 40),
    business: text(m.business, 120), what_they_do: kind === 'wholesale' ? text(m.what_they_do, 60) : null, where_used: kind === 'wholesale' ? text(m.where_used, 60) : null,
    health_ok: kind === 'wholesale' ? text(m.health_ok, 60) : null, heard: text(m.heard, 60), optin: m.optin === true ? 1 : 0, message, test };
  if (r.business === 'QUESTION (website)') r.business = null;
  const row = await db.prepare(`INSERT INTO requests (created, kind, product, qty, name, email, phone, zip, country, business, what_they_do, where_used, health_ok, heard, optin, message, test)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(r.created, r.kind, r.product, r.qty, r.name, r.email, r.phone, r.zip, r.country, r.business,
    r.what_they_do, r.where_used, r.health_ok, r.heard, r.optin, r.message, r.test).first();
  r.ref = test ? `TEST-ASK-${row.id}` : `ASK-${1000 + row.id}`;
  await db.prepare('UPDATE requests SET ref = ? WHERE id = ?').bind(r.ref, row.id).run();
  if (!test) ctx.waitUntil(askToHubspot(env, r).catch(e => db.prepare("UPDATE requests SET note = trim(coalesce(note, '') || ' ' || ?) WHERE ref = ?").bind(String(e.message).slice(0, 300), r.ref).run()));
  return json({ ref: r.ref }, 200, origin);
}

// ---- One complete email per order, payment and request ----
// The mailer (Apps Script in order@gogiandco.com, orders/mailer.gs) asks every minute: GET /feed (password in x-key),
// sends one email per item, then POST /feed with {"done":[{"kind":"new","ref":"GOGI-1001"},…]}. Nothing is public:
// the alerts come from the database itself, so nobody can fake one.
const HS = 'https://app-na2.hubspot.com/contacts/248437447/record';
const et = ms => new Date(ms).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }) + ' ET';
async function feed(env) {
  await setUp(env.DB);
  const since = Date.now() - 7 * DAY, settled = Date.now() - 30e3; // 30 s: lets the HubSpot copy finish, so its link is in the email
  const { results: neworders } = await env.DB.prepare(`SELECT * FROM orders WHERE created > ? AND created < ? AND number NOT IN (SELECT ref FROM mailed WHERE kind = 'new') ORDER BY id LIMIT 20`).bind(since, settled).all();
  const { results: paid } = await env.DB.prepare(`SELECT orders.*, shipto.line1 AS to1, shipto.line2 AS to2, shipto.city AS tocity, shipto.state AS tostate FROM orders LEFT JOIN shipto ON shipto.number = orders.number WHERE paid_at > ? AND orders.number NOT IN (SELECT ref FROM mailed WHERE kind = 'paid') ORDER BY paid_at LIMIT 20`).bind(since).all();
  const { results: buyers } = await env.DB.prepare(`SELECT orders.*, shipto.line1 AS to1, shipto.line2 AS to2, shipto.city AS tocity, shipto.state AS tostate, intl.duty, intl.tax, intl.tax_label, intl.broker FROM orders JOIN intl ON intl.number = orders.number LEFT JOIN shipto ON shipto.number = orders.number WHERE paid_at > ? AND status = 'paid' AND orders.number NOT IN (SELECT ref FROM mailed WHERE kind = 'buyer') ORDER BY paid_at LIMIT 20`).bind(since).all();
  const { results: shorts } = await env.DB.prepare(`SELECT * FROM orders WHERE status = 'short' AND number NOT IN (SELECT ref FROM mailed WHERE kind = 'short') ORDER BY id LIMIT 20`).all();
  const { results: asks } = await env.DB.prepare(`SELECT * FROM requests WHERE created > ? AND created < ? AND ref IS NOT NULL AND ref NOT IN (SELECT ref FROM mailed WHERE kind = 'ask') ORDER BY id LIMIT 20`).bind(since, settled).all();
  const t = o => (o.test ? 'TEST (not real): ' : '');
  const deal = id => (id ? `${HS}/0-3/${id}` : null);
  const items = [
    ...neworders.map(o => ({ kind: 'new', ref: o.number, reply_to: o.email, hubspot: deal(o.hubspot_deal),
      subject: `${t(o)}New order ${o.number}: ${o.name}, ${o.qty} tandoor${o.qty > 1 ? 's' : ''}, ${money(o.total)}`,
      body: [summary(o), `Name: ${o.name}`, `Placed: ${et(o.created)}`, o.note ? `Note: ${o.note}` : ''].filter(Boolean).join('\n') })),
    ...paid.map(o => ({ kind: 'paid', ref: o.number, reply_to: o.email, hubspot: deal(o.hubspot_deal),
      subject: `${t(o)}PAID ${o.number}: ${o.name}, ${money(o.paid_total / 100)}`,
      body: [`${o.number} · PAID ${money(o.paid_total / 100)} incl. tax and delivery`, `Name: ${o.name}`, `Email: ${o.email}`, `Phone: ${o.phone || 'not given'}`,
        `${o.qty} × Home Tandoor Oven · delivery ZIP ${o.ship_zip || o.zip}`, o.to1 ? `Deliver by FREIGHT CARRIER only to: ${o.to1}${o.to2 ? ', ' + o.to2 : ''}, ${o.tocity}, ${o.tostate} ${o.zip}. No sales tax charged (outside Ohio). Never hand over in Ohio.` : '', provinceOf(o) ? 'CANADA: buyer is the importer. HOLD: DON\'T SHIP until the customs broker confirms. The buyer gets their copy of the quote and importer notice by email automatically.' : '', `Ship by: ${new Date(o.ship_by).toISOString().slice(0, 10)} (90 days, or full refund)`, o.note ? `Note: ${o.note}` : ''].filter(Boolean).join('\n') })),
    // Canada: the buyer's own copy of the quote, the sale terms and the importer notice, sent on payment (test orders go to us instead).
    ...buyers.filter(provinceOf).map(o => ({ kind: 'buyer', ref: o.number, to: o.test ? null : o.email, reply_to: 'order@gogiandco.com',
      subject: `${t(o)}Your Gogi & Co. order ${o.number}: paid ${money(o.paid_total / 100)}, your importer notice`,
      body: [`Order ${o.number} · paid ${money(o.paid_total / 100)} (US dollars)`, `Tandoor oven × ${o.qty}: ${money(o.goods)}`, `Freight to your door: ${money(o.delivery)}`,
        `Estimated duty and tax, paid by you at the border*: ${money((o.duty || 0) + (o.tax || 0))} (duty ${CA_DUTY}% ${money(o.duty || 0)}, ${o.tax_label || 'tax'} ${money(o.tax || 0)})`,
        `Estimated broker fee, paid by you to the broker*: ${money(o.broker || 0)}`, o.to1 ? `Delivery address: ${o.to1}${o.to2 ? ', ' + o.to2 : ''}, ${o.tocity}, ${o.tostate} ${o.zip}` : '',
        SELLER(env), CA_SALE, `Pre-order terms: ${env.SITE}/preorder-terms.html`, `Importer notice: ${CA_NOTICE}`].filter(Boolean).join('\n') })),
    ...shorts.map(o => ({ kind: 'short', ref: o.number, reply_to: o.email, hubspot: deal(o.hubspot_deal),
      subject: o.paid_total === null || o.total === null ? `${t(o)}CHECK PAYMENT ${o.number}: ${o.name}, DON'T SHIP yet` : `${t(o)}PAID TOO LITTLE ${o.number}: got ${money(o.paid_total / 100)} of ${money(o.total)}, DON'T SHIP`,
      body: [`${o.number} · ${LABEL.short}`, `Stripe paid: ${o.paid_total === null ? 'not in US dollars, see note' : money(o.paid_total / 100)} · order total before tax: ${money(o.total)}`, `Name: ${o.name}`, `Email: ${o.email}`,
        `Phone: ${o.phone || 'not given'}`, `${o.qty} × Home Tandoor Oven · ZIP ${o.zip}`, 'Check the payment in Stripe, then refund it, or collect the rest and mark the order paid by hand once it arrives.', o.note ? `Note: ${o.note}` : ''].filter(Boolean).join('\n') })),
    ...asks.map(r => ({ kind: 'ask', ref: r.ref, reply_to: r.email, hubspot: r.hubspot_deal ? deal(r.hubspot_deal) : r.hubspot_contact ? `${HS}/0-1/${r.hubspot_contact}` : null,
      subject: `${t(r)}${KIND[r.kind]} from ${r.name}${r.qty ? `, ${r.qty} × ${r.product || 'tandoor'}` : ''} (${r.ref})`,
      body: askLines(r) + (r.note ? `\nNote: ${r.note}` : '') })),
  ];
  return json({ items }, 200);
}
async function feedDone(req, env) {
  let m; try { m = await req.json(); } catch { return json({ error: 'bad request' }, 400); }
  const done = Array.isArray(m && m.done) ? m.done.filter(d => d && ['new', 'paid', 'buyer', 'short', 'ask'].includes(d.kind) && typeof d.ref === 'string').slice(0, 100) : [];
  await setUp(env.DB);
  if (done.length) await env.DB.batch(done.map(d => env.DB.prepare('INSERT OR IGNORE INTO mailed (kind, ref, at) VALUES (?, ?, ?)').bind(d.kind, d.ref.slice(0, 40), Date.now())));
  return json({ marked: done.length }, 200);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': env.SITE, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } });
    if (req.method === 'POST' && url.pathname === '/order') return placeOrder(req, env, ctx);
    if (req.method === 'POST' && url.pathname === '/addon') return addOne(req, env, ctx);
    if (req.method === 'POST' && url.pathname === '/stripe') return stripeEvent(req, env, ctx);
    if (req.method === 'POST' && url.pathname === '/ask') return placeAsk(req, env, ctx);
    if (req.method === 'GET' && url.pathname === '/health') return health(env);
    if (req.method === 'GET' && url.pathname === '/feed') return mailKeyOk(req, env) ? feed(env) : new Response('locked', { status: 401 });
    if (req.method === 'POST' && url.pathname === '/feed') return mailKeyOk(req, env) ? feedDone(req, env) : new Response('locked', { status: 401 });
    if (req.method === 'GET' && url.pathname === '/stats') return keyOk(req, env) ? stats(env) : new Response('locked', { status: 401 });
    if (req.method === 'GET' && url.pathname === '/duties') return keyOk(req, env) ? duties(env) : new Response('locked', { status: 401 });
    if (req.method === 'POST' && url.pathname === '/update') return keyOk(req, env) ? updateOrder(req, env) : new Response('locked', { status: 401 });
    if ((req.method === 'GET' || req.method === 'POST') && url.pathname === '/pay') return payLink(req, url, env);
    if ((req.method === 'GET' || req.method === 'POST') && url.pathname === '/confirm') return confirmFreight(req, url, env);
    if (req.method === 'GET' && url.pathname === '/paylinks') return keyOk(req, env) ? payLinks(env, url.origin) : new Response('locked', { status: 401 });
    if (req.method === 'GET' && url.pathname === '/orders') return keyOk(req, env) ? list(env) : new Response('locked', { status: 401 });
    if (req.method === 'GET' && url.pathname === '/backup') return keyOk(req, env) && !url.searchParams.has('key') ? backup(env) : new Response('locked', { status: 401 });
    return new Response('Gogi & Co. orders', { status: 404 });
  },
};
