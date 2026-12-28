/**
 * Shop alarm: every 15 minutes it checks that the website's waiting-list form, the order system, the order emails, the HubSpot copy and
 * the weekly backup work, and emails order@gogiandco.com when something breaks and again when it is fixed.
 * Lives next to backup.gs in the Google Apps Script project "Gogi & Co. order backup". It needs no password.
 * Set-up, once: add this file to that project and run installWatch. To stop: run removeWatch.
 */
const SHOP = 'https://gogiandco.com/', HEALTH = 'https://gogi-orders.order-8a4.workers.dev/health';
const RUNS = 'https://api.github.com/repos/up1n/gogiandco-website/actions/workflows/shop-watch.yml/runs?branch=main&status=completed&per_page=1';
const ALARM_TO = 'order@gogiandco.com';

function installWatch() {
  removeWatch();
  ScriptApp.newTrigger('watchShop').timeBased().everyMinutes(15).create();
  watchShop();
}
function removeWatch() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'watchShop').forEach(t => ScriptApp.deleteTrigger(t));
}

function watchShop() {
  const problems = findProblems_();
  const store = PropertiesService.getScriptProperties();
  const was = JSON.parse(store.getProperty('WATCH') || '{}'), now = Date.now(), text = problems.join('\n');
  // Wait for a second bad check before the first email, so a short hiccup stays quiet. Then once a day until it is fixed.
  const bad = problems.length ? (was.bad || 0) + 1 : 0, next = { bad, text, mailed: was.mailed || 0, said: was.said || '' };
  if (bad >= 2 && (text !== was.said || now - next.mailed > 864e5)) {
    MailApp.sendEmail(ALARM_TO, 'SHOP ALARM: ' + problems[0], 'Something in the shop needs a look:\n\n- ' + problems.join('\n- ')
      + '\n\nTell Claude "shop alarm" and paste this email. Orders are saved in the order system even when an email is late.');
    next.mailed = now; next.said = text;
  } else if (!bad && was.said) {
    MailApp.sendEmail(ALARM_TO, 'Shop alarm over: everything works again', 'Fixed:\n\n' + was.said);
    next.mailed = 0; next.said = '';
  }
  store.setProperty('WATCH', JSON.stringify(next));
  console.log(problems.length ? text : 'All fine');
}

function findProblems_() {
  const out = [], get = url => UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  try {
    const r = get(SHOP), html = r.getContentText();
    if (r.getResponseCode() !== 200) out.push('the website answers ' + r.getResponseCode());
    // Since 28 Dec 2026 the site is one coming-soon page with a waiting-list form (no cart, no payments).
    else if (!['id="w_email"', 'gogi-orders.order-8a4.workers.dev/ask'].every(s => html.indexOf(s) >= 0)) out.push('the waiting-list form is missing from the website');
  } catch (e) { out.push('the website does not answer'); }
  try {
    const r = get(HEALTH); let d = null;
    try { d = JSON.parse(r.getContentText()); } catch (e) { /* not our answer */ }
    if (!d || !Array.isArray(d.problems)) out.push('the order system does not answer (' + r.getResponseCode() + ')');
    else out.push(...d.problems.map(String));
  } catch (e) { out.push('the order system does not answer'); }
  // The full order-page test in a real browser runs on GitHub; read its last result. If GitHub is busy, skip it this time.
  try {
    const r = get(RUNS), run = r.getResponseCode() === 200 && (JSON.parse(r.getContentText()).workflow_runs || [])[0];
    if (run && run.conclusion !== 'success') out.push('the order page test failed: ' + run.html_url);
    else if (run && Date.now() - new Date(run.created_at) > 36 * 36e5) out.push('the order page test has not run for 36 hours');
  } catch (e) { console.log('GitHub skipped: ' + e.message); }
  return out;
}
