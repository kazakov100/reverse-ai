/**
 * reverse.ai reports: adds one row per report to the "Reports" tab of the "reverse.ai reports" sheet.
 * It only adds rows, never reads them, and only opens that one spreadsheet. A "Problem" (the app's "Report a
 * problem…" window) is also emailed to you, the script's owner, with Reply-To set to the friend's email if given.
 * Reports arrive from https://reverseai.vercel.app/api/report (see api/report.mjs), which checks them first.
 * (A standalone project: the sheet's own script editor fails when several Google accounts are signed in.)
 */

const SHEET_ID = '1KyCmbMZ6v84Gp0MuBZdYv-m0GM8PIR13me76yp_h6vI';

const COLUMNS = ['Date & time', 'Report', 'What happened', 'Typed', 'Typed on keyboard', 'Changed to', 'Result', 'Why',
  'App', 'Version', 'System', 'Settings', 'Note', 'Status', 'Details', 'Contact', 'Log'];
// the fields Vercel sends, in column order (after the date; "Status" is left for you)
const FIELDS = ['report', 'happened', 'typed', 'from', 'to', 'result', 'why', 'app', 'version', 'system', 'settings', 'note'];
// after "Status": only a Problem has them
const PROBLEM_FIELDS = ['details', 'contact', 'log'];
const DAILY_CAP = 300;
const DAILY_EMAILS = 50;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return reply('bad'); }
  const props = PropertiesService.getScriptProperties();
  const secret = props.getProperty('SECRET');
  if (!secret || !body || body.secret !== secret || typeof body.row !== 'object') return reply('no');

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  let email = false;
  try {
    const today = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd');
    const sameDay = props.getProperty('day') === today;
    const count = sameDay ? Number(props.getProperty('count')) : 0;
    if (count >= DAILY_CAP) return reply('full');
    const emails = sameDay ? Number(props.getProperty('emails') || 0) : 0;
    email = body.row.report === 'Problem' && emails < DAILY_EMAILS;
    props.setProperties({ day: today, count: String(count + 1), emails: String(emails + (email ? 1 : 0)) });
    addRow(body.row);
  } finally {
    lock.releaseLock();
  }
  if (email) {
    try { notify(body.row); } catch (err) { console.error('email not sent: ' + err); }   // the row is saved anyway
  }
  return reply('ok');
}

function addRow(row) {
  reports().appendRow([new Date()].concat(FIELDS.map(f => asText(row[f])), [''], PROBLEM_FIELDS.map(f => asText(row[f]))));
}

/** A leading ' keeps every value plain text: never a formula (=IMPORTXML could leak the sheet), a date or a number. */
function asText(value) {
  const s = String(value == null ? '' : value).slice(0, 5000);
  return s === '' ? '' : "'" + s;
}

/** Emails a Problem to you (the script's owner). Plain text only; Reply-To is the friend's email when it looks like one. */
function notify(row) {
  const text = v => String(v == null ? '' : v);
  const first = text(row.note || row.typed).split('\n')[0].slice(0, 70);
  const lines = [
    'What happened: ' + text(row.happened),
    row.typed ? 'Typed: ' + text(row.typed) + (row.result ? '  →  ' + text(row.result) : '') : null,
    row.contact ? 'Reply to: ' + text(row.contact) : 'No email given',
    '', text(row.note), '', '— Details —', text(row.details),
    row.log ? '\n— Diagnostic log (end) —\n' + text(row.log) : null,
    '', 'Sheet: ' + SpreadsheetApp.openById(SHEET_ID).getUrl(),
  ];
  const options = { name: 'reverse.ai reports' };
  if (EMAIL.test(text(row.contact))) options.replyTo = text(row.contact);
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'reverse.ai problem: ' + first, lines.filter(l => l !== null).join('\n'), options);
}

function reply(text) { return ContentService.createTextOutput(text); }

function reports() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let sheet = ss.getSheetByName('Reports');
  if (!sheet) { sheet = ss.getSheets()[0]; sheet.setName('Reports'); }
  return sheet;
}

/** Run once: headers, Israel time, and a random secret for Vercel. */
function setup() {
  SpreadsheetApp.openById(SHEET_ID).setSpreadsheetTimeZone('Asia/Jerusalem');
  const sheet = reports();
  sheet.getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  sheet.getRange('A:A').setNumberFormat('dd/mm/yyyy hh:mm');
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SECRET')) props.setProperty('SECRET', Utilities.getUuid() + Utilities.getUuid());
  // not printed, so it never sits in the execution logs: copy it from Project Settings → Script properties
  console.log('Done. The secret for Vercel (REPORT_SECRET) is under Project Settings → Script properties → SECRET.');
}

/** Run once after updating the script: asks for the email permission and sends you a sample Problem email. */
function testEmail() {
  notify({ report: 'Problem', happened: 'Something else', note: 'Test from the script editor\nSecond line',
    contact: '', details: 'reverse.ai 0.1.13\nSecure Input: off', log: '' });
  console.log('Sent a test email to ' + Session.getEffectiveUser().getEmail());
}

/** Adds a sample row, including a formula-looking one that must show as plain text. Delete the rows afterwards. */
function testRow() {
  addRow({ report: 'Wrong suggestion', happened: 'Suggested in the bubble', typed: 'test from the script editor',
    from: 'English', to: 'Hebrew', result: '=1+1', why: 'Word lists, less sure', app: 'Script editor',
    version: '0.1.4', system: 'test', settings: '', note: '' });
}
