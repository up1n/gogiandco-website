// Prices and delivery rules for the cart. The website's cart script shows the same numbers; the Worker is the one
// that counts (it works the total out again, so a changed page can't change the price). Change both together.
import ZIP_MILES from './zipmiles.js';

export const TIERS = [[1, 799], [2, 749], [6, 699], [8, 675], [10, 665], [20, 655]];
export const QUOTE_FROM = 30;          // 30 or more = written quote
export const REVIEW_FROM = 6;          // 6 or more: we check food-business use before taking payment
// One delivery fee per order, by estimated road miles from Columbus (Census ZIP centroids x 1.18, see zip-miles.js).
export const ZONES = [{ to: 100, fee: 25, name: 'within 100 miles of Columbus' }, { to: 650, fee: 250, name: 'over 100 miles, flat rate' }];
export const OHIO_ONLY = true;         // own-truck delivery outside Ohio waits on a sales tax check: custom quote for now

export const unitPrice = q => TIERS.reduce((p, t) => (q >= t[0] ? t[1] : p), TIERS[0][1]);

export function miles(zip) {
  const z = String(zip || '').replace(/\D/g, '').slice(0, 5);
  if (z.length < 5) return null;
  const s = ZIP_MILES[z.slice(0, 3)];
  if (!s) return Infinity;
  for (let i = 0; i < s.length; i += 5) if (s.substr(i, 2) === z.slice(3)) return +s.substr(i + 2, 3);
  return Infinity;
}
export function region(zip) {
  const raw = String(zip || '').trim();
  if (/^[A-Za-z]\d[A-Za-z]/.test(raw)) return 'canada';
  const d = raw.replace(/\D/g, '');
  if (d.length < 5) return null;
  const p = +d.slice(0, 3);
  if ((p >= 750 && p <= 753) || (p >= 760 && p <= 762)) return 'dallas';
  return null;
}
// Outside Ohio: freight estimate for ONE tandoor oven by state (same table as the cart). Shown as "about", never charged:
// the order waits for a confirmed delivery price. [first ZIP3, last ZIP3, $, state]
export const FREIGHT_EST = [[750,799,300,'Texas'],[885,885,300,'Texas'],[300,319,300,'Georgia'],[398,399,300,'Georgia'],[70,89,250,'New Jersey'],
  [100,149,300,'New York'],[600,629,225,'Illinois'],[201,201,250,'Virginia'],[220,246,250,'Virginia'],[480,499,225,'Michigan'],
  [460,479,225,'Indiana'],[270,289,250,'North Carolina'],[150,196,300,'Pennsylvania'],[320,339,275,'Florida'],[341,349,275,'Florida'],
  [850,865,400,'Arizona'],[889,898,350,'Nevada'],[980,994,400,'Washington']];
export function freightEst(zip) {
  const raw = String(zip || '').trim(), d = raw.replace(/\D/g, '');
  if (d.length < 5 || /^[A-Za-z]/.test(raw)) return null;
  const p = +d.slice(0, 3), f = FREIGHT_EST.find(x => p >= x[0] && p <= x[1]);
  return f ? { usd: f[2], state: f[3] } : null;
}
export const inOhio = zip => { const p = +String(zip || '').replace(/\D/g, '').slice(0, 3); return p >= 430 && p <= 459; };

const zoneLabel = (reg, est) => est ? `custom, freight est. about $${est.usd} to ${est.state}: confirm price` : (reg || 'custom');

// Everything the order needs: price per tandoor, goods, delivery fee (null = custom quote), total before tax.
export function quote(qty, zip, country = 'US') {
  const q = Math.max(1, Math.min(999, Math.floor(+qty) || 1));
  // Outside the US: always a custom quote (freight, duties and import rules checked first). Never turned away.
  const reg = country === 'OTHER' ? 'outside US and Canada: ask which country' : country === 'CA' ? 'canada' : region(zip), mi = reg ? null : miles(zip);
  let zone = null;
  if (!reg && mi !== null && mi !== Infinity && (!OHIO_ONLY || inOhio(zip))) zone = ZONES.findIndex(z => mi <= z.to);
  if (zone === -1) zone = null;
  const byQuote = q >= QUOTE_FROM;
  const unit = byQuote ? null : unitPrice(q);
  const goods = byQuote ? null : unit * q;
  const delivery = zone === null ? null : ZONES[zone].fee;
  return {
    qty: q, unit, goods, delivery, total: goods !== null && delivery !== null ? goods + delivery : null,
    zone: zone === null ? zoneLabel(reg, q === 1 && (!reg || reg === 'dallas') ? freightEst(zip) : null) : ZONES[zone].name, flat: zone !== null, byQuote, review: q >= REVIEW_FROM,
  };
}
