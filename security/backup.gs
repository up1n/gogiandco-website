/**
 * Weekly backup of the order database to a private Google Drive folder. Free.
 * Lives in Google Apps Script under order@gogiandco.com, not on the website.
 *
 * Set-up, once: script.google.com > New project > paste this. Project Settings > Script Properties >
 * add ORDERS_KEY (the DASH_KEY password of the gogi-orders Worker). Run installBackup and press Allow.
 * It keeps the newest 12 copies and emails order@gogiandco.com only when a backup fails.
 */
const URL_ = 'https://gogi-orders.order-8a4.workers.dev/backup';
const FOLDER = 'Gogi backups (private)', KEEP = 12;

function installBackup() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'backupNow').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('backupNow').timeBased().everyWeeks(1).onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(3).create();
  backupNow();
}

function backupNow() {
  try {
    const key = PropertiesService.getScriptProperties().getProperty('ORDERS_KEY');
    if (!key) throw new Error('ORDERS_KEY is missing');
    const r = UrlFetchApp.fetch(URL_, { headers: { 'x-key': key }, muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error('order system answered ' + r.getResponseCode());
    const data = JSON.parse(r.getContentText());
    if (!Array.isArray(data.orders) || !Array.isArray(data.notices)) throw new Error('the answer was not a backup');
    const found = DriveApp.getFoldersByName(FOLDER);
    const folder = found.hasNext() ? found.next() : DriveApp.createFolder(FOLDER);
    const name = 'gogi-orders-' + Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd-HHmm') + '.json';
    folder.createFile(name, r.getContentText(), 'application/json');
    const files = [], it = folder.getFiles();
    while (it.hasNext()) { const f = it.next(); if (/^gogi-orders-.*\.json$/.test(f.getName())) files.push(f); }
    files.sort((a, b) => (a.getName() < b.getName() ? 1 : -1)).slice(KEEP).forEach(f => f.setTrashed(true));
    console.log('Saved ' + name + ': ' + data.orders.length + ' orders, ' + data.notices.length + ' notices');
  } catch (e) {
    MailApp.sendEmail('order@gogiandco.com', 'Order backup FAILED', 'The weekly order backup did not work: ' + e.message);
    throw e;
  }
}
