/* The Google Apps Script, run here instead of in Google.

   This is the one piece of the system that nobody can step through once
   it is pasted: it lives in Shon's Sheet, and a mistake in it shows up as
   a switch that quietly does nothing. So the real tools/forms-apps-script.gs
   source is loaded against a fake Sheet and exercised.

   The fakes are deliberately literal — a grid of cells, an outbox — so a
   test failing here means the script is wrong, not that the fake is. */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'tools', 'forms-apps-script.gs');

let pass = 0, fail = 0;
const check = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + n +
    (ok ? '' : `\n         got ${JSON.stringify(got)}\n         want ${JSON.stringify(want)}`));
  ok ? pass++ : fail++;
};

/* ---- a Sheet, near enough --------------------------------------------- */

function makeSheet(name) {
  const grid = [];                       /* grid[row][col], 0-based */

  const cell = (r, c) => {
    while (grid.length <= r) grid.push([]);
    while (grid[r].length <= c) grid[r].push('');
    return grid[r];
  };

  const range = (row, col, numRows, numCols) => ({
    getValues() {
      const out = [];
      for (let r = 0; r < numRows; r++) {
        const line = [];
        for (let c = 0; c < numCols; c++) line.push(cell(row - 1 + r, col - 1 + c)[col - 1 + c]);
        out.push(line);
      }
      return out;
    },
    setValues(values) {
      values.forEach((line, r) => line.forEach((v, c) => {
        cell(row - 1 + r, col - 1 + c)[col - 1 + c] = v;
      }));
      return this;
    },
    /* Presentation. Recorded rather than ignored so the test can prove
       the Yes/No dropdown is actually applied to the right column. */
    setFontWeight() { return this; },
    setFontColor() { return this; },
    setNote(text) { sheet.notes[row + ',' + col] = text; return this; },
    setDataValidation(rule) {
      sheet.validation.push({ row, col, numRows, numCols, rule });
      return this;
    },
    /* Real checkboxes are data validation plus a FALSE default. The fake
       records where they were applied and seeds the cells, which is
       exactly what the Done column test needs to see. */
    insertCheckboxes() {
      sheet.checkboxes.push({ row, col, numRows, numCols });
      for (let r = 0; r < numRows; r++) {
        for (let c = 0; c < numCols; c++) {
          const rr = row - 1 + r, cc = col - 1 + c;
          if (cell(rr, cc)[cc] === '') cell(rr, cc)[cc] = false;
        }
      }
      return this;
    },
    setWrapStrategy() { return this; },
    setValue(v) { cell(row - 1, col - 1)[col - 1] = v; return this; },
    getValue() { return cell(row - 1, col - 1)[col - 1]; }
  });

  const sheet = {
    name,
    notes: {},
    validation: [],
    checkboxes: [],
    formatRules: [],
    frozen: 0,
    widths: {},
    appendRow(values) {
      const r = grid.length;
      values.forEach((v, c) => { cell(r, c)[c] = v; });
      return sheet;
    },
    getLastRow() { return grid.length; },
    getDataRange() {
      const cols = grid.reduce((m, r) => Math.max(m, r.length), 0);
      return range(1, 1, Math.max(grid.length, 1), Math.max(cols, 1));
    },
    getRange(row, col, numRows, numCols) {
      return range(row, col, numRows == null ? 1 : numRows, numCols == null ? 1 : numCols);
    },
    setFrozenRows(n) { sheet.frozen = n; return sheet; },
    setColumnWidth(c, w) { sheet.widths[c] = w; return sheet; },
    getLastColumn() { return grid.reduce((m, r) => Math.max(m, r.length), 0); },
    /* A real sheet is 1000 rows whether or not they hold anything. */
    getMaxRows() { return Math.max(grid.length, 1000); },
    /* Shifts every row one to the right, which is the whole point: the
       Contact tab already has data in it when the Done column arrives. */
    insertColumnBefore(c) {
      grid.forEach((r) => r.splice(c - 1, 0, ''));
      return sheet;
    },
    getConditionalFormatRules() { return sheet.formatRules.slice(); },
    setConditionalFormatRules(rules) { sheet.formatRules = rules.slice(); return sheet; },
    /* test-only view */
    rows: () => grid.map(r => r.slice())
  };
  return sheet;
}

function makeWorld(options) {
  const sheets = [];
  const outbox = [];
  /* What Gmail reports this account may "send mail as". */
  const aliases = (options && options.aliases) || [];

  const book = {
    getSheetByName: (n) => sheets.filter(s => s.name === n)[0] || null,
    insertSheet(n, at) {
      const s = makeSheet(n);
      if (at == null) sheets.push(s); else sheets.splice(at, 0, s);
      return s;
    }
  };

  const sandbox = {
    console: { error() {}, log() {} },
    JSON,
    Date,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => book,
      newDataValidation: () => {
        const rule = {};
        const builder = {
          requireValueInList(list) { rule.list = list; return builder; },
          setAllowInvalid(v) { rule.allowInvalid = v; return builder; },
          setHelpText(t) { rule.help = t; return builder; },
          build: () => rule
        };
        return builder;
      },
      WrapStrategy: { CLIP: 'CLIP', WRAP: 'WRAP' },
      newConditionalFormatRule: () => {
        const rule = { getBooleanCondition: () => null };
        const builder = {
          whenFormulaSatisfied(f) {
            rule.formula = f;
            /* Real rules expose the formula back through this, which is
               how the script spots and replaces its own. */
            rule.getBooleanCondition = () => ({ getCriteriaValues: () => [f] });
            return builder;
          },
          setFontColor(c) { rule.fontColor = c; return builder; },
          setBackground(c) { rule.background = c; return builder; },
          setRanges(r) { rule.ranges = r; return builder; },
          build: () => rule
        };
        return builder;
      },
      getUi: () => { throw new Error('no UI in tests'); }
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({ text, setMimeType() { return this; } })
    },
    MailApp: { sendEmail: (to, subject, body, opts) =>
      outbox.push({ via: 'MailApp', to, subject, body, opts }) },
    Session: {
      getEffectiveUser: () => ({
        getEmail: () => (options && options.account) || 'lauren@editmelo.com'
      })
    },
    GmailApp: {
      /* Overridden per-world below; empty means no verified alias. */
      getAliases: () => aliases,
      sendEmail: (to, subject, body, opts) =>
        outbox.push({ via: 'GmailApp', to, subject, body, opts })
    }
  };

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(SRC, 'utf8'), sandbox, { filename: 'forms-apps-script.gs' });

  /* The real deployment has a secret set; the shipped file must not. */
  const shippedSecret = sandbox.SECRET;
  sandbox.SECRET = 'TEST_SECRET';

  const post = (body) => JSON.parse(
    sandbox.doPost({ postData: { contents: JSON.stringify(body) } }).text);

  if (options && options.sendAs !== undefined) sandbox.SEND_AS = options.sendAs;

  return { sandbox, book, sheets, outbox, post, shippedSecret, aliases,
           tab: (n) => book.getSheetByName(n) };
}

/* ---- the catalog the site sends ---------------------------------------- */

const { ITEMS, MEATS, SIDES } = require('../api/_catalog');
const CATALOG = [].concat(
  ITEMS.map(x => ({ key: 'item:' + x.id, name: x.name, group: 'Plates' })),
  MEATS.map(x => ({ key: 'meat:' + x.id, name: x.name, group: 'Meats' })),
  SIDES.map(x => ({ key: 'side:' + x.id, name: x.name, group: 'Sides' }))
);

const ask = (world, catalog) =>
  world.post({ secret: 'TEST_SECRET', action: 'availability', catalog: catalog || CATALOG });

/* ---- the shipped file -------------------------------------------------- */

console.log('\n--- the file as committed ---');
{
  const w = makeWorld();
  check('ships with a placeholder, not a real secret',
    /^PASTE_THE_SAME/.test(w.shippedSecret), true);
  const src = fs.readFileSync(SRC, 'utf8');
  check('the tab name matches what the site asks for',
    /var WEEK_TAB = 'This Week'/.test(src), true);
}

/* ---- building the tab -------------------------------------------------- */

console.log('\n--- the first time the site asks ---');
{
  const w = makeWorld();
  const res = ask(w);

  check('it answers that nothing is off', res, { ok: true, off: [] });
  check('a "This Week" tab now exists', !!w.tab('This Week'), true);
  check('it is the first tab, where she will see it', w.sheets[0].name, 'This Week');

  const rows = w.tab('This Week').rows();
  check('header plus a row for every orderable thing', rows.length, 1 + 14);
  check('the header reads plainly', rows[0],
    ['Key', 'Group', 'Item', 'Available this week']);
  check('everything starts on the menu',
    rows.slice(1).every(r => r[3] === 'Yes'), true);
  check('plates come first, then meats, then sides',
    [rows[1][1], rows[7][1], rows[10][1]], ['Plates', 'Meats', 'Sides']);
  check('each row names the food, not just a key',
    rows[1].slice(0, 3), ['item:plate-tips', 'Plates', 'Rib Tips Plate']);

  check('the header row is frozen', w.tab('This Week').frozen, 1);
  check('the key column carries a leave-it-alone note',
    /Leave this column alone/.test(w.tab('This Week').notes['1,1'] || ''), true);

  const rule = w.tab('This Week').validation.slice(-1)[0];
  check('the Yes/No dropdown is on the Available column', rule.col, 4);
  check('and it allows nothing else',
    [rule.rule.list, rule.rule.allowInvalid], [['Yes', 'No'], false]);
}

/* ---- switching something off ------------------------------------------- */

console.log('\n--- switching something off ---');
{
  const w = makeWorld();
  ask(w);
  const sheet = w.tab('This Week');

  /* Row 3 is 6 Wings: header, Rib Tips Plate, then 6 Wings. */
  check('row 3 is the one we think it is', sheet.rows()[2][0], 'item:plate-wings');
  sheet.getRange(3, 4, 1, 1).setValues([['No']]);

  check('the site is told that item is off', ask(w), { ok: true, off: ['item:plate-wings'] });
  check('asking again does not add duplicate rows', sheet.rows().length, 15);
  check('and does not quietly switch it back on',
    ask(w).off, ['item:plate-wings']);

  sheet.getRange(3, 4, 1, 1).setValues([['Yes']]);
  check('switching it back on is all it takes', ask(w), { ok: true, off: [] });
}

console.log('\n--- what counts as "off" ---');
{
  for (const word of ['No', 'no', 'NO', 'off', 'Sold out', 'sold-out', 'unavailable']) {
    const w = makeWorld();
    ask(w);
    w.tab('This Week').getRange(3, 4, 1, 1).setValues([[word]]);
    check(`"${word}" takes it off the menu`, ask(w).off, ['item:plate-wings']);
  }
  for (const word of ['Yes', 'yes', 'y', '']) {
    const w = makeWorld();
    ask(w);
    w.tab('This Week').getRange(3, 4, 1, 1).setValues([[word]]);
    check(`"${word}" leaves it on the menu`, ask(w).off, []);
  }
}

console.log('\n--- a new item added to the site ---');
{
  const w = makeWorld();
  ask(w);
  w.tab('This Week').getRange(3, 4, 1, 1).setValues([['No']]);

  const grown = CATALOG.concat([{ key: 'item:nachos', name: 'Brisket Nachos', group: 'Plates' }]);
  const res = ask(w, grown);

  const rows = w.tab('This Week').rows();
  check('it gets a row without anyone adding one', rows.length, 1 + 15);
  check('on the menu from the start', rows[15], ['item:nachos', 'Plates', 'Brisket Nachos', 'Yes']);
  check('and what was already off stays off', res.off, ['item:plate-wings']);
}

console.log('\n--- putting everything back on ---');
{
  const w = makeWorld();
  ask(w);
  const sheet = w.tab('This Week');
  sheet.getRange(3, 4, 1, 1).setValues([['No']]);
  sheet.getRange(5, 4, 1, 1).setValues([['No']]);
  check('two things are off', ask(w).off.length, 2);

  w.sandbox.allBackOn();
  check('one command clears the whole week', ask(w), { ok: true, off: [] });
  check('without disturbing the rows', sheet.rows().length, 15);
}

/* ---- the gate ---------------------------------------------------------- */

console.log('\n--- who is allowed to ask ---');
{
  const w = makeWorld();
  check('a wrong secret is refused',
    w.post({ secret: 'wrong', action: 'availability', catalog: CATALOG }),
    { ok: false, message: 'Not authorised' });
  check('and no tab is created for it', !!w.tab('This Week'), false);

  const unset = makeWorld();
  unset.sandbox.SECRET = 'PASTE_THE_SAME_SECRET_YOU_PUT_IN_VERCEL';
  check('an unconfigured script refuses everything',
    unset.post({ secret: 'anything', action: 'availability', catalog: CATALOG }),
    { ok: false, message: 'Script not configured' });

  const empty = makeWorld();
  check('an empty catalog is refused rather than read as "all off"',
    empty.post({ secret: 'TEST_SECRET', action: 'availability', catalog: [] }),
    { ok: false, message: 'No catalog sent' });
}

/* ---- Orders -------------------------------------------------------------

   Rows here are money already taken, so the two things that matter are
   that a repeat of the same Square event does not cook the order twice,
   and that the tick box is there to tick. */

console.log('\n--- a paid order lands on the Orders tab ---');
{
  const w = makeWorld();
  const order = {
    payment_id: 'pay_ABC123',
    pickup: 'Wednesday, January 13, 2027',
    customer: 'Dana Fields', phone: '317-555-0188', email: 'dana@example.com',
    items: 'Rib Tips Plate (ʼ$20.00ʼ) | 2× 6 Wings'.replace(/ʼ/g, ''),
    total: '$57.25'
  };
  const res = w.post({ secret: 'TEST_SECRET', action: 'order', order });

  check('it is recorded', res, { ok: true, message: 'Recorded' });
  check('the tab exists', !!w.tab('Orders'), true);
  check('with a header and one order', w.tab('Orders').rows().length, 2);
  check('Done is the first column',
    w.tab('Orders').rows()[0],
    ['Done', 'Received', 'Pickup', 'Customer', 'Phone', 'Email',
     'Items', 'Total', 'Square payment']);
  check('a fresh order is unticked', w.tab('Orders').rows()[1][0], false);
  check('the pickup date came through',
    w.tab('Orders').rows()[1][2], 'Wednesday, January 13, 2027');
  check('the food is listed',
    w.tab('Orders').rows()[1][6], 'Rib Tips Plate ($20.00) | 2× 6 Wings');
  check('the total is there', w.tab('Orders').rows()[1][7], '$57.25');
  check('and the payment id, which is what dedupes it',
    w.tab('Orders').rows()[1][8], 'pay_ABC123');
  check('the column carries tick boxes',
    w.tab('Orders').checkboxes.some(c => c.col === 1), true);
  check('and a ticked order greys out too',
    [w.tab('Orders').formatRules.length,
     w.tab('Orders').formatRules[0].formula,
     w.tab('Orders').formatRules[0].background],
    [1, '=$A2=TRUE', '#f3f3f3']);
  check('Shon gets an email about it', w.outbox.length, 1);
  check('the subject says what and when', w.outbox[0].subject,
    'Order paid — $57.25 — Wednesday, January 13, 2027');
  check('the body lists the food', /Rib Tips Plate/.test(w.outbox[0].body), true);
  check('reply goes to the customer', w.outbox[0].opts.replyTo, 'dana@example.com');

  /* Square retries anything it thinks failed, and can send the same
     event more than once by design. */
  const again = w.post({ secret: 'TEST_SECRET', action: 'order', order });
  check('the same payment a second time is ignored',
    again, { ok: true, message: 'Already recorded' });
  check('no second row', w.tab('Orders').rows().length, 2);
  check('and no second email', w.outbox.length, 1);

  const other = w.post({ secret: 'TEST_SECRET', action: 'order',
    order: Object.assign({}, order, { payment_id: 'pay_XYZ789' }) });
  check('a different payment does get its own row',
    other, { ok: true, message: 'Recorded' });
  check('now two orders', w.tab('Orders').rows().length, 3);
}

console.log('\n--- what the Orders tab refuses ---');
{
  const w = makeWorld();
  check('an order with no payment id is refused',
    w.post({ secret: 'TEST_SECRET', action: 'order', order: { total: '$20' } }),
    { ok: false, message: 'Order missing payment id' });
  check('and no tab was created', !!w.tab('Orders'), false);

  check('the wrong secret is refused',
    w.post({ secret: 'nope', action: 'order', order: { payment_id: 'p1' } }),
    { ok: false, message: 'Not authorised' });
  check('still no tab', !!w.tab('Orders'), false);
}

console.log('\n--- the Done box on a tab that already has rows in it ---');
{
  /* Shon's Contact tab was created before any of this existed. The
     column has to be inserted into live data without scrambling it, so
     this builds a tab in the old shape and then runs the inserter. */
  const w = makeWorld();
  const legacy = w.book.insertSheet('Contact');
  legacy.appendRow(['Received', 'Name', 'Phone', 'Email', 'About', 'Message']);
  legacy.appendRow(['2026-12-01', 'Early Bird', '317-555-0100',
                    'early@example.com', 'Catering', 'First one.']);
  legacy.appendRow(['2026-12-02', 'Second Caller', '317-555-0101',
                    'second@example.com', 'Markets', 'Second one.']);

  check('it starts with no Done column', legacy.rows()[0][0], 'Received');

  w.sandbox.setUpTabs();

  check('Done is inserted at the front',
    legacy.rows()[0],
    ['Done', 'Received', 'Name', 'Phone', 'Email', 'About', 'Message']);
  check('the old rows shifted whole, nothing scrambled',
    legacy.rows()[1].slice(1),
    ['2026-12-01', 'Early Bird', '317-555-0100', 'early@example.com',
     'Catering', 'First one.']);
  check('every existing row got a box, unticked',
    [legacy.rows()[1][0], legacy.rows()[2][0]], [false, false]);
  check('the boxes went in column one',
    legacy.checkboxes.some(c => c.col === 1), true);

  /* Ticking a box has to be visible at a glance, or the column is just
     decoration. The whole row goes grey. */
  check('a rule greys the whole row when the box is ticked',
    legacy.formatRules.length, 1);
  check('triggered by the tick box in column A',
    legacy.formatRules[0].formula, '=$A2=TRUE');
  check('greying the text and the background',
    [legacy.formatRules[0].fontColor, legacy.formatRules[0].background],
    ['#9e9e9e', '#f3f3f3']);

  /* The Orders tab is otherwise made by the first paid order, so until
     one arrives it looks like the setup silently failed. */
  check('it also creates the Orders tab, before any order exists',
    !!w.tab('Orders'), true);
  check('with its headers and nothing else',
    w.tab('Orders').rows(), [['Done', 'Received', 'Pickup', 'Customer',
      'Phone', 'Email', 'Items', 'Total', 'Square payment']]);
  check('and no stray checkbox row under them',
    w.tab('Orders').rows().length, 1);

  /* Lauren will click the menu item more than once. It must be dull. */
  const header = legacy.rows()[0].slice();
  const first = legacy.rows()[1].slice();
  w.sandbox.setUpTabs();
  w.sandbox.setUpTabs();
  check('running it again changes the header not at all', legacy.rows()[0], header);
  check('and does not shift the data again', legacy.rows()[1], first);
  check('no second Done column',
    legacy.rows()[0].filter(h => h === 'Done').length, 1);
  /* Three runs must not leave three identical greying rules behind. */
  check('and no stack of duplicate greying rules',
    legacy.formatRules.length, 1);

  /* A tick survives the next submission arriving. */
  legacy.getRange(2, 1, 1, 1).setValues([[true]]);
  w.post({ secret: 'TEST_SECRET', form: 'contact', fields: {
    name: 'Third Caller', email: 'third@example.com', message: 'Third one.' } });
  check('the ticked row is still ticked', legacy.rows()[1][0], true);
  check('the new row landed below it, unticked', legacy.rows()[3][0], false);
  check('and in the right columns',
    legacy.rows()[3][2], 'Third Caller');
}

console.log('\n--- the setup builds every tab, before anyone fills a form in ---');
{
  /* Catering Quotes did not exist until the first real enquiry, which
     from the Sheet is indistinguishable from the form being broken. */
  const w = makeWorld();
  check('nothing exists to start with',
    [!!w.tab('Catering Quotes'), !!w.tab('Contact'), !!w.tab('Orders')],
    [false, false, false]);

  w.sandbox.setUpTabs();

  check('all three are built', 
    [!!w.tab('Catering Quotes'), !!w.tab('Contact'), !!w.tab('Orders')],
    [true, true, true]);
  check('the quote tab has every field the form collects',
    w.tab('Catering Quotes').rows()[0],
    ['Done', 'Received', 'Name', 'Phone', 'Email', 'Event date', 'Guests',
     'Event type', 'Service style', 'Budget', 'Location', 'Menu interest',
     'Heard about us', 'Notes']);
  check('and nothing but the header', w.tab('Catering Quotes').rows().length, 1);
  check('with the greying rule already on it',
    w.tab('Catering Quotes').formatRules[0].formula, '=$A2=TRUE');

  /* An empty tab must not swallow the first real submission. */
  w.post({ secret: 'TEST_SECRET', form: 'quote', fields: {
    name: 'Ada Reyes', phone: '317-555-0123', email: 'ada@example.com',
    guests: '60', message: 'Office party.' } });
  check('the first real enquiry lands under the header',
    w.tab('Catering Quotes').rows().length, 2);
  check('in the right columns',
    w.tab('Catering Quotes').rows()[1].slice(2, 5),
    ['Ada Reyes', '317-555-0123', 'ada@example.com']);
  check('unticked, ready to work through',
    w.tab('Catering Quotes').rows()[1][0], false);
  check('and the header was not duplicated',
    w.tab('Catering Quotes').rows()[0][2], 'Name');
}

console.log('\n--- a tab that already had a tick box but no greying ---');
{
  /* Exactly Shon's Contact tab: the Done column shipped before the
     greying did, so the column is there and the rule is not. */
  const w = makeWorld();
  const tab = w.book.insertSheet('Contact');
  tab.appendRow(['Done', 'Received', 'Name', 'Phone', 'Email', 'About', 'Message']);
  tab.appendRow([true, '2026-12-20', 'Handled Already', '317-555-0199',
                 'done@example.com', 'Catering', 'Sorted.']);

  check('it has the box but no rule yet', tab.formatRules.length, 0);
  /* This is Shon's Catering Quotes tab exactly: created by a version
     that made the column and not the rule. Running the setup must
     retrofit it rather than requiring the tab be rebuilt. */
  w.sandbox.setUpTabs();
  check('the setup adds the greying without touching the column',
    [tab.formatRules.length, tab.rows()[0][0]], [1, 'Done']);
  check('the already-ticked row keeps its tick', tab.rows()[1][0], true);
  check('and no column was inserted on top of the existing one',
    tab.rows()[0].filter(h => h === 'Done').length, 1);
}

console.log('\n--- who the notification comes from ---');
{
  /* Apps Script sends as whichever account runs it, so while this Sheet
     lives in an Edit Me Lo account every enquiry Shon gets reads "from
     lauren@editmelo.com". A verified alias is the way round it. */
  const bare = makeWorld({ aliases: [] });
  bare.post({ secret: 'TEST_SECRET', form: 'contact', fields: {
    name: 'Ada', email: 'ada@example.com', message: 'Hello.' } });
  check('with no verified alias it still sends', bare.outbox.length, 1);
  check('falling back to MailApp', bare.outbox[0].via, 'MailApp');
  check('and claims no from address it cannot back up',
    bare.outbox[0].opts.from, undefined);

  const aliased = makeWorld({ aliases: ['stadium1bbq@stadium1bbq.com'] });
  aliased.post({ secret: 'TEST_SECRET', form: 'contact', fields: {
    name: 'Ada', email: 'ada@example.com', message: 'Hello.' } });
  check('with the alias verified it goes out through Gmail',
    aliased.outbox[0].via, 'GmailApp');
  check('from the business address, not the agency',
    aliased.outbox[0].opts.from, 'stadium1bbq@stadium1bbq.com');

  /* Reply-To is the CUSTOMER, always — that is the point of it, so
     Shon can hit reply and reach the person who wrote in. */
  check('reply still goes to the customer, not to either of those',
    aliased.outbox[0].opts.replyTo, 'ada@example.com');

  const wrong = makeWorld({ aliases: ['someone.else@example.com'] });
  wrong.post({ secret: 'TEST_SECRET', form: 'contact', fields: {
    name: 'Ada', email: 'ada@example.com', message: 'Hello.' } });
  check('an alias that does not match SEND_AS is not used',
    [wrong.outbox[0].via, wrong.outbox[0].opts.from], ['MailApp', undefined]);

  const cased = makeWorld({ aliases: ['Stadium1BBQ@Stadium1BBQ.com'] });
  cased.post({ secret: 'TEST_SECRET', form: 'contact', fields: {
    name: 'Ada', email: 'ada@example.com', message: 'Hello.' } });
  check('matching the alias ignores capitals',
    cased.outbox[0].via, 'GmailApp');

  /* GmailApp needs a broader authorisation than MailApp. If it has not
     been granted, a lead that never arrives is worse than one from the
     wrong address. */
  const refused = makeWorld({ aliases: [] });
  refused.sandbox.GmailApp.getAliases = () => { throw new Error('not authorised'); };
  refused.post({ secret: 'TEST_SECRET', form: 'contact', fields: {
    name: 'Ada', email: 'ada@example.com', message: 'Hello.' } });
  check('if Gmail refuses, the lead still gets through',
    [refused.outbox.length, refused.outbox[0].via], [1, 'MailApp']);

  /* After the Sheet moves into Shon's account, SEND_AS is that account's
     own address. It is not an alias of itself, so hunting for one would
     log a warning about a problem that has just been solved. */
  const moved = makeWorld({ aliases: [], account: 'stadium1bbq@stadium1bbq.com' });
  moved.post({ secret: 'TEST_SECRET', form: 'contact', fields: {
    name: 'Ada', email: 'ada@example.com', message: 'Hello.' } });
  check('owned by the business, it just sends as itself',
    moved.outbox[0].via, 'MailApp');
  check('claiming no from it does not need',
    moved.outbox[0].opts.from, undefined);

  const off = makeWorld({ aliases: ['stadium1bbq@stadium1bbq.com'], sendAs: '' });
  off.post({ secret: 'TEST_SECRET', form: 'contact', fields: {
    name: 'Ada', email: 'ada@example.com', message: 'Hello.' } });
  check('SEND_AS blank means send as the account, alias or not',
    off.outbox[0].via, 'MailApp');

  /* Paid orders go out the same way; it is one send path, not two. */
  const orders = makeWorld({ aliases: ['stadium1bbq@stadium1bbq.com'] });
  orders.post({ secret: 'TEST_SECRET', action: 'order', order: {
    payment_id: 'p1', total: '$20.00', email: 'dana@example.com',
    items: '6 Wings', pickup: 'Wednesday' } });
  check('an order email uses the same alias',
    [orders.outbox[0].via, orders.outbox[0].opts.from],
    ['GmailApp', 'stadium1bbq@stadium1bbq.com']);
}

/* ---- the forms, still working ------------------------------------------ */

console.log('\n--- the forms the tab was added alongside ---');
{
  const w = makeWorld();
  const res = w.post({ secret: 'TEST_SECRET', form: 'quote', fields: {
    name: 'Maria Tran', phone: '317-555-0142', email: 'maria@example.com',
    guests: '120', event_date: 'Jun 14', message: 'Graduation party.'
  }});

  check('a quote is still received', res, { ok: true, message: 'Received' });
  check('it lands in its own tab', !!w.tab('Catering Quotes'), true);
  check('one header row and one lead', w.tab('Catering Quotes').rows().length, 2);
  check('the lead is in the row', w.tab('Catering Quotes').rows()[1].slice(2, 5),
    ['Maria Tran', '317-555-0142', 'maria@example.com']);
  check('a new tab leads with Done, then Received',
    w.tab('Catering Quotes').rows()[0].slice(0, 2), ['Done', 'Received']);
  check('and the lead arrives unticked',
    w.tab('Catering Quotes').rows()[1][0], false);
  /* A tab born from a submission shipped once with the tick box but no
     greying rule, so ticking it did nothing visible. Tabs made this way
     and tabs made by the setup menu must come out the same. */
  check('a tab created by a submission is greyed too',
    [w.tab('Catering Quotes').formatRules.length,
     w.tab('Catering Quotes').formatRules[0].formula,
     w.tab('Catering Quotes').formatRules[0].fontColor,
     w.tab('Catering Quotes').formatRules[0].background],
    [1, '=$A2=TRUE', '#9e9e9e', '#f3f3f3']);

  check('one email went out', w.outbox.length, 1);
  check('the subject triages from a phone', w.outbox[0].subject,
    'Catering quote — Maria Tran, 120 guests, Jun 14');
  check('reply goes to the customer', w.outbox[0].opts.replyTo, 'maria@example.com');

  /* Availability must not have disturbed the forms, nor the reverse. */
  ask(w);
  check('the week tab and the lead tabs coexist',
    w.sheets.map(s => s.name).sort(), ['Catering Quotes', 'This Week']);
  check('leads are untouched by it', w.tab('Catering Quotes').rows().length, 2);

  const bad = w.post({ secret: 'TEST_SECRET', form: 'contact',
    fields: { name: '', email: 'x@y.co', message: 'hi' } });
  check('a nameless submission is still refused', bad.ok, false);
}

console.log('\n--- header injection ---');
{
  const w = makeWorld();
  w.post({ secret: 'TEST_SECRET', form: 'quote', fields: {
    name: 'Eve\r\nBcc: someone@example.com', phone: '1', email: 'eve@example.com'
  }});
  check('newlines never reach the subject line',
    /[\r\n]/.test(w.outbox[0].subject), false);
}

console.log(`\nchecks ${pass + fail}, failures ${fail}\n`);
process.exit(fail ? 1 : 0);
