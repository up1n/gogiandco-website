// Gogi & Co. order mailer: one complete email per website order, payment and question, to order@gogiandco.com.
// Lives in Google Apps Script under order@gogiandco.com (project "Gogi & Co. order mailer"). Copy of the code is kept here.
//
// How it works: every minute it asks the order system (Cloudflare Worker gogi-orders) for anything not yet emailed,
// sends one email each (reply goes straight to the customer), labels it "Website orders" and marks it important,
// then tells the order system it's done. The alerts come from the order database itself, so nobody can fake one.
//
// Set up once (Upvan): Project Settings > Script Properties > add MAIL_KEY = the same value as MAIL_KEY in Cloudflare.
// Then run installTrigger once and click Allow. Nothing else to do. To stop: run removeTrigger.

var FEED = 'https://gogi-orders.order-8a4.workers.dev/feed';
var TO = 'order@gogiandco.com';
var LABEL = 'Website orders';

function checkNow() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return; // the previous run is still going
  try {
    var key = PropertiesService.getScriptProperties().getProperty('MAIL_KEY');
    if (!key) throw new Error('Add MAIL_KEY in Project Settings > Script Properties.');
    var r = UrlFetchApp.fetch(FEED, { headers: { 'x-key': key }, muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error('Order system answered ' + r.getResponseCode());
    var items = JSON.parse(r.getContentText()).items || [];
    var label = GmailApp.getUserLabelByName(LABEL) || GmailApp.createLabel(LABEL);
    items.forEach(function (it) {
      GmailApp.sendEmail(TO, it.subject, plain(it), { htmlBody: html(it), replyTo: it.reply_to || TO, name: 'Gogi & Co. website' });
      Utilities.sleep(1500);
      GmailApp.search('to:' + TO + ' subject:"' + it.ref + '" newer_than:1d', 0, 3).forEach(function (t) {
        t.addLabel(label); t.markImportant(); t.moveToInbox();
      });
      // Marked one at a time, so a failure part-way never sends the same email twice.
      UrlFetchApp.fetch(FEED, { method: 'post', contentType: 'application/json', headers: { 'x-key': key },
        payload: JSON.stringify({ done: [{ kind: it.kind, ref: it.ref }] }) });
    });
  } finally {
    lock.releaseLock();
  }
}

function plain(it) {
  return it.body + (it.hubspot ? '\n\nOpen in HubSpot: ' + it.hubspot : '') + '\n\nReply to this email to answer the customer directly.';
}

function html(it) {
  var esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  var lines = it.body.split('\n');
  var rows = lines.slice(1).map(function (l) {
    var i = l.indexOf(': ');
    return i > 0 && i < 40
      ? '<tr><td style="padding:4px 12px 4px 0;color:#555;white-space:nowrap;vertical-align:top">' + esc(l.slice(0, i)) + '</td><td style="padding:4px 0">' + esc(l.slice(i + 2)) + '</td></tr>'
      : '<tr><td colspan="2" style="padding:4px 0">' + esc(l) + '</td></tr>';
  }).join('');
  var button = it.hubspot ? '<p style="margin:18px 0"><a href="' + esc(it.hubspot) + '" style="background:#0E4D33;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Open in HubSpot</a></p>' : '';
  return '<div style="font:15px/1.45 Arial,sans-serif;color:#111;max-width:560px">'
    + '<p style="font-size:17px;font-weight:bold;margin:0 0 10px;color:#0E4D33">' + esc(lines[0]) + '</p>'
    + '<table style="border-collapse:collapse">' + rows + '</table>' + button
    + '<p style="color:#777;font-size:13px">Reply to this email to answer the customer directly.</p></div>';
}

function installTrigger() {
  removeTrigger();
  ScriptApp.newTrigger('checkNow').timeBased().everyMinutes(1).create();
  checkNow();
}

function removeTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'checkNow') ScriptApp.deleteTrigger(t); });
}
