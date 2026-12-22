/* ==========================================================================
   Stadium 1 BBQ — form receiver
   Paste this into Apps Script on the Google Sheet that should hold the leads.

   What it does, for every quote or contact form sent from the website:
     1. writes a row to the right tab of this Sheet
     2. emails Shon a readable summary, with Reply-To set to the customer
        so hitting reply goes to them and not into a void
     3. answers the website so it knows the submission actually landed

   It also keeps the "This Week" tab: one row per thing the pop-up sells
   with a Yes/No beside it. Set something to No and the website stops
   offering it and refuses to take payment for it, within a couple of
   minutes. Nothing else to do, and nothing to undo but Yes.

   Setup is in tools/SETUP.md, next to this file.
   ========================================================================== */

/* ---- Settings -------------------------------------------------------- */

/* Where the lead emails go. */
var NOTIFY = 'stadium1bbq@stadium1bbq.com';

/* Who they appear to come FROM.

   Apps Script sends as whichever Google account runs the script, so
   while this lives in an Edit Me Lo account every notification Shon
   gets reads "from lauren@editmelo.com". That is wrong on the face of
   it and it means the mail stops the day that account goes away.

   The real fix is to own this Sheet from Shon's Google account. Short
   of that, set this to an address the running account can "send mail
   as" — Gmail → Settings → Accounts → Send mail as, verified there —
   and it goes out under that name instead.

   Left blank, or set to something that is not a verified alias, mail
   still goes out from the account's own address. Nothing breaks; it
   just is not disguised. */
var SEND_AS = 'stadium1bbq@stadium1bbq.com';

/* Must match FORMS_SECRET in Vercel. Anyone who learns this web app's URL
   could otherwise write rows into the Sheet and send mail on this account's
   quota. Generate a long random string; never reuse a password. */
var SECRET = 'PASTE_THE_SAME_SECRET_YOU_PUT_IN_VERCEL';

/* Tab name and column order per form. Add a field here and to the website
   and it lands in the right column; order is what the Sheet uses. */
var FORMS = {
  quote: {
    tab: 'Catering Quotes',
    fields: ['name', 'phone', 'email', 'event_date', 'guests', 'event_type',
             'service_style', 'budget', 'location', 'menu_interest',
             'heard_from', 'message'],
    labels: {
      name: 'Name', phone: 'Phone', email: 'Email', event_date: 'Event date',
      guests: 'Guests', event_type: 'Event type', service_style: 'Service style',
      budget: 'Budget', location: 'Location', menu_interest: 'Menu interest',
      heard_from: 'Heard about us', message: 'Notes'
    }
  },
  contact: {
    tab: 'Contact',
    fields: ['name', 'phone', 'email', 'subject', 'message'],
    labels: {
      name: 'Name', phone: 'Phone', email: 'Email',
      subject: 'About', message: 'Message'
    }
  }
};

/* ---- Entry point ------------------------------------------------------ */

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) return reply(false, 'No data');

    var body = JSON.parse(e.postData.contents);

    if (!SECRET || SECRET.indexOf('PASTE_THE_SAME') === 0) {
      return reply(false, 'Script not configured');
    }
    if (body.secret !== SECRET) return reply(false, 'Not authorised');

    /* The website asking what is off the menu, not a customer submission. */
    if (body.action === 'availability') return availability(body.catalog);

    /* A paid order, relayed by the website after Square confirmed it. */
    if (body.action === 'order') return recordOrder(body.order);

    var spec = FORMS[body.form];
    if (!spec) return reply(false, 'Unknown form');

    var fields = body.fields || {};

    /* The website validates too, but this script is reachable on its own,
       so it re-checks rather than trusting what arrived. */
    if (!String(fields.name || '').trim())  return reply(false, 'Name is required');
    if (!String(fields.email || '').trim()) return reply(false, 'Email is required');

    writeRow(spec, fields);
    notify(body.form, spec, fields);

    return reply(true, 'Received');
  } catch (err) {
    /* Logged to the Apps Script execution log, where it can be read later;
       the caller gets a plain message. */
    console.error('doPost failed: ' + err);
    return reply(false, 'Could not record that submission');
  }
}

/* A GET is handy for checking the deployment is alive without sending a
   fake lead. It deliberately reveals nothing. */
function doGet() {
  return ContentService
    .createTextOutput(JSON.stringify({ ok: true, service: 'stadium1bbq-forms' }))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ---- This Week -------------------------------------------------------- */

var WEEK_TAB = 'This Week';
var WEEK_COLS = ['Key', 'Group', 'Item', 'Available this week'];

/* Spelt out so a typo cannot quietly put a cancelled item back on sale.
   The column is a Yes/No dropdown, so these are only a safety net for a
   row typed by hand before the validation was applied. */
var MEANS_NO = ['no', 'n', 'off', 'out', 'sold out', 'sold-out', 'none',
                'false', '0', 'unavailable', 'cancelled', 'canceled'];

/* Answers the website with the keys that are switched off, and keeps the
   tab in step with the catalog it was sent. Anything the site sells that
   has no row yet gets one, set to Yes — so a new item on the website
   appears here by itself and is on sale until somebody says otherwise. */
function availability(catalog) {
  if (!catalog || !catalog.length) return reply(false, 'No catalog sent');

  var sheet = weekSheet();
  var values = sheet.getDataRange().getValues();
  var known = {};
  for (var r = 1; r < values.length; r++) {
    known[String(values[r][0]).trim()] = String(values[r][3]).trim().toLowerCase();
  }

  /* Add rows for anything new, in one write rather than one per row. */
  var fresh = [];
  for (var i = 0; i < catalog.length; i++) {
    var entry = catalog[i];
    if (!(entry.key in known)) {
      fresh.push([entry.key, entry.group, entry.name, 'Yes']);
      known[entry.key] = 'yes';
    }
  }
  if (fresh.length) {
    sheet.getRange(sheet.getLastRow() + 1, 1, fresh.length, WEEK_COLS.length)
         .setValues(fresh);
    applyWeekFormatting(sheet);
  }

  var off = [];
  for (var key in known) {
    if (MEANS_NO.indexOf(known[key]) !== -1) off.push(key);
  }

  return ContentService
    .createTextOutput(JSON.stringify({ ok: true, off: off }))
    .setMimeType(ContentService.MimeType.JSON);
}

function weekSheet() {
  var book = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = book.getSheetByName(WEEK_TAB);
  if (sheet) return sheet;

  sheet = book.insertSheet(WEEK_TAB, 0);   /* first tab: it is the one she uses */
  sheet.appendRow(WEEK_COLS);
  applyWeekFormatting(sheet);
  return sheet;
}

function applyWeekFormatting(sheet) {
  var rows = Math.max(sheet.getLastRow() - 1, 1);

  sheet.getRange(1, 1, 1, WEEK_COLS.length).setFontWeight('bold');
  sheet.setFrozenRows(1);

  /* Column A is how the website matches a row. Renaming an item in
     column C is harmless; editing column A silently detaches the switch
     from the thing it switches, so it is greyed out and labelled. */
  sheet.getRange(1, 1).setNote('Used by the website to match each row. Leave this column alone.');
  sheet.getRange(2, 1, rows, 1).setFontColor('#9e9e9e');
  sheet.setColumnWidth(1, 130);
  sheet.setColumnWidth(3, 220);
  sheet.setColumnWidth(4, 160);

  /* A dropdown rather than free text, so "Yes" and "No" are the only
     things that can end up in the column that decides what gets sold. */
  sheet.getRange(2, 4, rows, 1).setDataValidation(
    SpreadsheetApp.newDataValidation()
      .requireValueInList(['Yes', 'No'], true)
      .setAllowInvalid(false)
      .setHelpText('Yes = on the menu. No = off the menu this week.')
      .build()
  );
}

/* Puts everything back on the menu. Run it from the Apps Script editor,
   or from the Stadium 1 BBQ menu that appears in the Sheet's menu bar. */
function allBackOn() {
  var sheet = weekSheet();
  var rows = sheet.getLastRow() - 1;
  if (rows < 1) return;
  var column = sheet.getRange(2, 4, rows, 1);
  column.setValues(column.getValues().map(function () { return ['Yes']; }));
}

/* Adds that as a menu item, so it does not need the script editor. */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Stadium 1 BBQ')
    .addItem('Put everything back on the menu', 'allBackOn')
    .addItem('Set up the Orders tab and Done boxes', 'setUpTabs')
    .addToUi();
}

/* ---- Orders ------------------------------------------------------------

   Written when Square tells the website a payment went through, so every
   row here is money already taken — not a cart somebody abandoned.

   Column A is the tick box. Square is the record of what was paid; this
   tab is the record of what still has to be cooked and handed over. */

var ORDERS_TAB = 'Orders';
var ORDER_COLS = ['Done', 'Received', 'Pickup', 'Customer', 'Phone', 'Email',
                  'Items', 'Total', 'Square payment'];

/* Square can send the same event more than once, and will retry one it
   thinks failed. Keyed on the payment id so a repeat is ignored rather
   than cooked twice. */
function recordOrder(order) {
  if (!order || !order.payment_id) return reply(false, 'Order missing payment id');

  var sheet = ordersSheet();
  var id = String(order.payment_id);

  var rows = sheet.getLastRow() - 1;
  if (rows > 0) {
    var seen = sheet.getRange(2, ORDER_COLS.length, rows, 1).getValues();
    for (var i = 0; i < seen.length; i++) {
      if (String(seen[i][0]) === id) return reply(true, 'Already recorded');
    }
  }

  sheet.appendRow([
    false,
    new Date(),
    String(order.pickup || ''),
    String(order.customer || ''),
    String(order.phone || ''),
    String(order.email || ''),
    String(order.items || ''),
    String(order.total || ''),
    id
  ]);
  applyOrderFormatting(sheet);
  notifyOrder(order);
  return reply(true, 'Recorded');
}

function ordersSheet() {
  var book = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = book.getSheetByName(ORDERS_TAB);
  if (sheet) { ensureDoneColumn(sheet); return sheet; }

  sheet = book.insertSheet(ORDERS_TAB, 1);   /* right after This Week */
  sheet.appendRow(ORDER_COLS);
  applyOrderFormatting(sheet);
  return sheet;
}

function applyOrderFormatting(sheet) {
  /* insertCheckboxes writes FALSE into the cells it touches, so running
     it over an empty tab leaves a row that is blank but no longer empty,
     and the first real order then lands underneath it. Only ever applied
     to rows that already hold an order. */
  var rows = sheet.getLastRow() - 1;
  sheet.getRange(1, 1, 1, ORDER_COLS.length).setFontWeight('bold');
  sheet.setFrozenRows(1);
  if (rows > 0) sheet.getRange(2, 1, rows, 1).insertCheckboxes();
  sheet.setColumnWidth(1, 60);
  sheet.setColumnWidth(2, 150);
  sheet.setColumnWidth(3, 170);
  sheet.setColumnWidth(7, 320);   /* Items: the long one */
  sheet.setColumnWidth(9, 230);

  var span = Math.max(rows, 1);
  sheet.getRange(2, 1, span, ORDER_COLS.length)
       .setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  applyDoneGreying(sheet);
}

/* ---- ticked rows go grey ----------------------------------------------

   Greyed, not hidden or deleted: "accounted for" is not "gone", and
   Shon still needs to be able to look back at what was handled.

   The rule covers the whole grid rather than the rows that exist today,
   so it keeps working as rows are added without being re-applied. */

var DONE_GREY = '#9e9e9e';
var DONE_FILL = '#f3f3f3';

function applyDoneGreying(sheet) {
  var columns = Math.max(sheet.getLastColumn(), 1);
  var rows = Math.max(sheet.getMaxRows() - 1, 1);

  /* Ours is replaced rather than added to, or every run of the setup
     menu would stack another identical rule on top of the last. */
  var kept = sheet.getConditionalFormatRules().filter(function (rule) {
    var condition = rule.getBooleanCondition();
    var values = condition ? condition.getCriteriaValues() : [];
    return String(values[0] || '').indexOf('$A2=TRUE') === -1;
  });

  kept.push(SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=$A2=TRUE')
    .setFontColor(DONE_GREY)
    .setBackground(DONE_FILL)
    .setRanges([sheet.getRange(2, 1, rows, columns)])
    .build());

  sheet.setConditionalFormatRules(kept);
}

/* Shon asked for the same tick box on the enquiry tabs. Those tabs already
   exist with data in them, so this inserts the column rather than
   rebuilding the tab, and does nothing if it is already there. */
function ensureDoneColumn(sheet) {
  if (!sheet || sheet.getLastColumn() === 0) return;

  if (String(sheet.getRange(1, 1).getValue()).trim() !== 'Done') {
    sheet.insertColumnBefore(1);
    sheet.getRange(1, 1).setValue('Done').setFontWeight('bold');
    sheet.setColumnWidth(1, 60);
    var rows = sheet.getLastRow() - 1;
    if (rows > 0) sheet.getRange(2, 1, rows, 1).insertCheckboxes();
    sheet.setFrozenRows(1);
  }

  /* Applied every time, not only when the column is new: the tabs that
     already had a tick box predate the greying and would never get it
     otherwise. */
  applyDoneGreying(sheet);
}

/* Run from the Sheet's own menu. Safe to run as often as you like.

   This also creates the Orders tab if it is not there yet. Tabs are
   otherwise made by the first thing that writes to them, which for
   Orders means the first paid order — so without this the tab is
   invisible until money moves, and it looks like nothing worked. */
function setUpTabs() {
  Object.keys(FORMS).forEach(function (key) { formSheet(FORMS[key]); });
  ordersSheet();
}

/* ---- Sheet ------------------------------------------------------------ */

/* The tab for a form, made if it is not there yet.

   Tabs used to appear only when somebody filled the form in, which
   meant Catering Quotes did not exist at all until the first real
   enquiry — indistinguishable, from the Sheet, from the form being
   broken. The setup menu now builds them empty so they can be seen
   and checked before anyone relies on them. */
function formSheet(spec) {
  var book = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = book.getSheetByName(spec.tab);
  if (sheet) { ensureDoneColumn(sheet); return sheet; }

  sheet = book.insertSheet(spec.tab);
  var header = ['Done', 'Received'].concat(spec.fields.map(function (f) {
    return spec.labels[f] || f;
  }));
  sheet.appendRow(header);
  sheet.getRange(1, 1, 1, header.length).setFontWeight('bold');
  sheet.setColumnWidth(1, 60);
  sheet.setColumnWidth(2, 150);
  sheet.setFrozenRows(1);

  /* Free text needs room; the rest are a line each. */
  spec.fields.forEach(function (f, i) {
    if (f === 'message' || f === 'menu_interest' || f === 'location') {
      sheet.setColumnWidth(i + 3, 300);
    }
  });

  applyDoneGreying(sheet);
  return sheet;
}

function writeRow(spec, fields) {
  var sheet = formSheet(spec);
  var row = [false, new Date()].concat(spec.fields.map(function (f) {
    return String(fields[f] == null ? '' : fields[f]);
  }));
  sheet.appendRow(row);
  sheet.getRange(sheet.getLastRow(), 1).insertCheckboxes();
}

/* ---- Email ------------------------------------------------------------ */

var EMAIL_RE = /^[^@\s]+@[^@\s.]+\.[^@\s]+$/;
var aliasCache = null;

/* The verified alias matching SEND_AS, or '' if there is not one. Read
   once per run: it is a quota call and it cannot change mid-execution. */
function sendingAlias() {
  if (aliasCache !== null) return aliasCache;
  aliasCache = '';
  if (!SEND_AS) return aliasCache;

  /* Once this Sheet lives in Shon's own account, SEND_AS is simply that
     account's address. It is not an *alias* of itself, so looking for
     one would fail and log a warning about a problem that no longer
     exists. MailApp already sends from the account's own address, which
     is the right answer, so stop here quietly. */
  try {
    var self = Session.getEffectiveUser().getEmail();
    if (self && String(self).toLowerCase() === String(SEND_AS).toLowerCase()) {
      return aliasCache;
    }
  } catch (err) {
    /* Not fatal: fall through and try the alias lookup instead. */
  }

  try {
    var aliases = GmailApp.getAliases();
    for (var i = 0; i < aliases.length; i++) {
      if (String(aliases[i]).toLowerCase() === String(SEND_AS).toLowerCase()) {
        aliasCache = aliases[i];
        break;
      }
    }
    if (!aliasCache) {
      console.error('SEND_AS is not a verified alias on this account: ' + SEND_AS +
                    '. Sending from the account address instead.');
    }
  } catch (err) {
    /* GmailApp needs a broader authorisation than MailApp. If it has
       not been granted, fall back rather than lose the notification —
       a lead that never arrives is worse than one from the wrong
       address. */
    console.error('could not read Gmail aliases: ' + err);
  }
  return aliasCache;
}

/* Every notification goes through here, so the from address and the
   reply address are decided in one place rather than per message. */
function sendNotification(subject, body, replyTo) {
  var options = { name: 'Stadium 1 BBQ website' };

  /* So Shon can just hit reply and reach the customer. Only set when
     it looks like an address, because a malformed Reply-To makes Gmail
     reject the whole send. */
  if (EMAIL_RE.test(String(replyTo || '').trim())) {
    options.replyTo = String(replyTo).trim();
  }

  var from = sendingAlias();
  if (from) {
    options.from = from;
    GmailApp.sendEmail(NOTIFY, subject, body, options);
  } else {
    MailApp.sendEmail(NOTIFY, subject, body, options);
  }
}

function notify(formKey, spec, fields) {
  var subject = formKey === 'quote'
    ? subjectForQuote(fields)
    : 'Website message — ' + clean(fields.name) +
      (fields.subject ? ' — ' + clean(fields.subject) : '');

  var lines = spec.fields.map(function (f) {
    var v = String(fields[f] == null ? '' : fields[f]).trim();
    if (!v) return null;
    return pad(spec.labels[f] || f) + v;
  }).filter(function (x) { return x; });

  var body =
    (formKey === 'quote' ? 'New catering quote request.' : 'New message from the website.') +
    '\n\n' + lines.join('\n') +
    '\n\nReply to this email and it goes straight to ' + clean(fields.name) + '.\n';

  sendNotification(subject, body, fields.email);
}

/* Square's own "payment received" email cannot be pointed at an address
   of our choosing — it goes to the account's primary address and to full
   access team members, and that is the whole of it. This one can go
   wherever NOTIFY says, and unlike Square's it lists the food. */
function notifyOrder(order) {
  var subject = 'Order paid — ' + clean(order.total || '') +
                (order.pickup ? ' — ' + clean(order.pickup) : '');

  var lines = [
    pad('Pickup')   + String(order.pickup || 'not set'),
    pad('Customer') + String(order.customer || 'not given'),
    pad('Phone')    + String(order.phone || 'not given'),
    pad('Email')    + String(order.email || 'not given'),
    pad('Total')    + String(order.total || '')
  ];

  var body =
    'A website order has been paid for.\n\n' +
    lines.join('\n') + '\n\n' +
    'Food\n' + String(order.items || '').split(' | ').join('\n') + '\n\n' +
    'It is on the Orders tab of the Sheet. Tick Done once it is handed over.\n';

  sendNotification(subject, body, order.email);
}

/* Shon reads these on her phone between jobs, so the subject carries the
   things that decide whether to pull over: who, how many, when. */
function subjectForQuote(fields) {
  var bits = ['Catering quote — ' + clean(fields.name)];
  if (String(fields.guests || '').trim())     bits.push(clean(fields.guests) + ' guests');
  if (String(fields.event_date || '').trim()) bits.push(clean(fields.event_date));
  return bits.join(', ');
}

/* ---- Helpers ---------------------------------------------------------- */

function clean(v) {
  /* Newlines in a subject line are how header injection starts. */
  return String(v == null ? '' : v).replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
}

function pad(label) {
  var s = label + ':';
  while (s.length < 16) s += ' ';
  return s;
}

function reply(ok, message) {
  return ContentService
    .createTextOutput(JSON.stringify({ ok: ok, message: message }))
    .setMimeType(ContentService.MimeType.JSON);
}
