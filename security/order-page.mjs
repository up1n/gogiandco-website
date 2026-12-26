// Opens the live shop in a real browser and fills in the cart like a buyer would. The order is caught before it leaves the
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
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify({ number: 'GOGI-0', status: 'ordered' }) });
    });
    await page.goto(SITE + '#join', { waitUntil: 'load' });
    await page.fill('#c_qty', '2'); await page.fill('#c_zip', '43026');
    const total = await page.textContent('#c_total');
    check(`${name}: the cart shows a total for 2 in Hilliard`, /^\$[\d,]{4,}$/.test(total), total);
    await page.fill('#c_name', 'Shop check'); await page.fill('#c_email', 'shop-check@example.com');
    if (await page.locator('#c_phone').isVisible()) await page.fill('#c_phone', '6145550100');
    await page.selectOption('#c_fb', 'no'); await page.check('#c_agree'); await page.click('#paybtn');
    await page.waitForSelector('#thanks', { state: 'visible' }).catch(() => {});
    check(`${name}: the thank-you message shows`, await page.locator('#thanks').isVisible());
    const b = sent[0]?.body || {};
    check(`${name}: the order would reach the order system`, sent.length === 1 && sent[0].url === ORDERS + '/order' && b.qty === 2 && b.zip === '43026' && b.agree === true && b.test === false, JSON.stringify(sent));
    check(`${name}: no script errors`, !errors.length, errors.join(' | '));
    await page.close();
  }
} catch (e) { check('the test could finish', false, e.message); } finally { await browser.close(); }
console.log(bad ? `\n${bad} check(s) failed.` : '\nAll checks passed.');
process.exit(bad ? 1 : 0);
