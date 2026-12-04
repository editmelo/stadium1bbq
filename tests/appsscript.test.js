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
    }
  });

  const sheet = {
    name,
    notes: {},
    validation: [],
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
    /* test-only view */
    rows: () => grid.map(r => r.slice())
  };
  return sheet;
}

function makeWorld() {
  const sheets = [];
  const outbox = [];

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
      getUi: () => { throw new Error('no UI in tests'); }
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({ text, setMimeType() { return this; } })
    },
    MailApp: { sendEmail: (to, subject, body, opts) => outbox.push({ to, subject, body, opts }) }
  };

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(SRC, 'utf8'), sandbox, { filename: 'forms-apps-script.gs' });

  /* The real deployment has a secret set; the shipped file must not. */
  const shippedSecret = sandbox.SECRET;
  sandbox.SECRET = 'TEST_SECRET';

  const post = (body) => JSON.parse(
    sandbox.doPost({ postData: { contents: JSON.stringify(body) } }).text);

  return { sandbox, book, sheets, outbox, post, shippedSecret,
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
  check('the lead is in the row', w.tab('Catering Quotes').rows()[1].slice(1, 4),
    ['Maria Tran', '317-555-0142', 'maria@example.com']);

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
