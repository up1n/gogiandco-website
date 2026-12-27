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
    var props = PropertiesService.getScriptProperties();
    var key = props.getProperty('MAIL_KEY');
    if (!key) throw new Error('Add MAIL_KEY in Project Settings > Script Properties.');
    var r = UrlFetchApp.fetch(FEED, { headers: { 'x-key': key }, muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error('Order system answered ' + r.getResponseCode());
    var items = JSON.parse(r.getContentText()).items || [];
    var sent = JSON.parse(props.getProperty('SENT') || '{}'); // kind:ref -> time sent, so nothing is ever sent twice
    var label = null;
    items.forEach(function (it) {
      var id = it.kind + ':' + it.ref;
      if (!sent[id]) {
        try {
          if (it.kind === 'buyer') { // the customer's own copy (Canada: quote, sale terms, importer notice); a copy comes to us too
            GmailApp.sendEmail(it.to || TO, it.subject, it.body, { htmlBody: html(it), replyTo: TO, name: 'Gogi & Co.', bcc: it.to ? TO : '' });
          } else GmailApp.sendEmail(TO, it.subject, plain(it), { htmlBody: html(it), replyTo: it.reply_to || TO, name: 'Gogi & Co. website' });
        } catch (e) { // e.g. Gmail refuses the customer's address as reply-to: send it anyway, without it
          var subj = it.kind === 'buyer' ? 'BUYER COPY NOT SENT, forward this to the customer: ' + (it.to || 'no address') + ' | ' + it.subject : it.subject;
          try { GmailApp.sendEmail(TO, subj, plain(it), { htmlBody: html(it), name: 'Gogi & Co. website' }); }
          catch (e2) { console.error('Could not send ' + id + ': ' + e2); return; } // try again next minute; the others still go
        }
        sent[id] = Date.now();
        sent = trim(sent);
        try { props.setProperty('SENT', JSON.stringify(sent)); } catch (e) { console.error('Could not save the sent list: ' + e); } // the mark below still stops repeats
      }
      try {
        UrlFetchApp.fetch(FEED, { method: 'post', contentType: 'application/json', headers: { 'x-key': key },
          payload: JSON.stringify({ done: [{ kind: it.kind, ref: it.ref }] }) });
      } catch (e) { console.error('Could not mark ' + id + ' done: ' + e); } // already recorded above, so no repeat email
      try {
        label = label || GmailApp.getUserLabelByName(LABEL) || GmailApp.createLabel(LABEL);
        Utilities.sleep(1500);
        GmailApp.search('to:' + TO + ' subject:"' + it.ref + '" newer_than:1d', 0, 3).forEach(function (t) {
          t.addLabel(label); t.markImportant(); t.moveToInbox();
        });
      } catch (e) { console.error('Could not label ' + id + ': ' + e); }
    });
  } finally {
    lock.releaseLock();
  }
}

// Keeps the newest 150 sent refs, within 14 days (a Script Property holds at most 9 KB; the feed offers items up to 7 days old).
function trim(sent) {
  var cut = Date.now() - 14 * 864e5;
  var keys = Object.keys(sent).filter(function (k) { return sent[k] > cut; }).sort(function (a, b) { return sent[b] - sent[a]; }).slice(0, 150);
  var out = {}; keys.forEach(function (k) { out[k] = sent[k]; });
  return out;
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
  if (it.kind === 'buyer') return '<div style="font:15px/1.45 Arial,sans-serif;color:#111;max-width:560px">' + lines.map(function (l, i) { return '<p style="margin:0 0 8px' + (i ? '' : ';font-weight:bold;color:#0E4D33') + '">' + esc(l) + '</p>'; }).join('') + '</div>';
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
