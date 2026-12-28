// Opens the live shop in a real browser and fills in the waiting-list form like a visitor would. The sign-up is caught before it leaves the
// browser, so nothing is ordered or stored. Run: node security/order-page.mjs [address]
import { chromium } from 'playwright-core';
const SITE = process.argv[2] || 'https://gogiandco.com/', ORDERS = 'https://gogi-orders.order-8a4.workers.dev';
let bad = 0;
const check = (what, ok, got = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : ' ' + got}`); if (!ok) bad++; };
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' });
try {
  for (const [name, viewport] of [['computer', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    const page = await browser.newPage({ viewport }), sent = [], errors = [];
    page.setDefaultTimeout(20000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route(ORDERS + '/**', route => {
      if (route.request().method() === 'POST') sent.push({ url: route.request().url(), body: route.request().postDataJSON() });
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify({ ref: 'ASK-0' }) });
    });
    await page.goto(SITE, { waitUntil: 'load' });
    // The site takes waiting-list sign-ups only (28 Dec 2026): no cart, no prices, no payments.
    const btn = (await page.locator('#w_btn').count()) ? '#w_btn' : '#paybtn', thanks = (await page.locator('#w_thanks').count()) ? '#w_thanks' : '#thanks';
    check(`${name}: no prices on the page`, !/\$\s?\d/.test(await page.textContent('body')));
    await page.fill('#w_name', 'Shop check'); await page.fill('#w_email', 'shop-check@example.com'); await page.fill('#w_zip', '43026');
    await page.click(btn);
    await page.waitForSelector(thanks, { state: 'visible' }).catch(() => {});
    check(`${name}: the thank-you message shows`, await page.locator(thanks).isVisible());
    const b = sent[0]?.body || {};
    check(`${name}: the sign-up would reach the order system`, sent.length === 1 && sent[0].url === ORDERS + '/ask' && b.form === 'waitlist' && b.email === 'shop-check@example.com' && b.test === false, JSON.stringify(sent));
    check(`${name}: no script errors`, !errors.length, errors.join(' | '));
    await page.close();
  }
} catch (e) { check('the test could finish', false, e.message); } finally { await browser.close(); }
console.log(bad ? `\n${bad} check(s) failed.` : '\nAll checks passed.');
process.exit(bad ? 1 : 0);
