/* The ordering cut-off. Pure logic and one file-contents check, so this
   needs neither Chrome nor the stand-in servers.

   The thing most worth guarding is drift: the dates customers read on
   /find-us and the dates the server enforces are two copies of the same
   list, and a market added to one and not the other means either taking
   money for a market that is not happening, or refusing money for one
   that is. The last test here compares them. */

'use strict';

const fs = require('fs');
const path = require('path');

const SITE = path.join(__dirname, '..');
const m = require(path.join(SITE, 'api', '_markets.js'));

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name +
    (ok ? '' : `\n         got  ${JSON.stringify(got)}\n         want ${JSON.stringify(want)}`));
  ok ? pass++ : fail++;
};

console.log('\n--- the cut-off is noon Eastern the day before ---');

check('a Wednesday market closes on the Tuesday',
  m.describe({ date: '2027-01-13' }).cutoffLabel, 'Tuesday, January 12 at 12:00 PM ET');
check('and that is noon Eastern in UTC, in winter',
  m.cutoffFor('2027-01-13').toISOString(), '2027-01-12T17:00:00.000Z');
check('summer time shifts it by an hour, on its own',
  m.cutoffFor('2027-04-21').toISOString(), '2027-04-20T16:00:00.000Z');
check('either side of the March change',
  [m.cutoffFor('2027-03-03').toISOString(), m.cutoffFor('2027-03-24').toISOString()],
  ['2027-03-02T17:00:00.000Z', '2027-03-23T16:00:00.000Z']);

/* December 15 2026 is a Tuesday market, not a Wednesday one. Deriving the
   cut-off from the date rather than listing "Tuesday" is what makes this
   come out right without anyone remembering to special-case it. */
check('the special Tuesday market closes on the Monday',
  m.describe({ date: '2026-12-15' }).cutoffLabel, 'Monday, December 14 at 12:00 PM ET');
check('and it is still labelled as a Tuesday',
  m.weekdayOf('2026-12-15'), 'Tuesday');

console.log('\n--- which market you are buying for ---');

const jan = m.cutoffFor('2027-01-13').getTime();
check('a second before the cut-off, still that market',
  m.nextMarket(jan - 1000).date, '2027-01-13');
check('a second after, it has rolled to the next one',
  m.nextMarket(jan + 1000).date, '2027-02-10');
check('the roll is to the next published date, not the next fortnight',
  m.nextMarket(m.cutoffFor('2027-02-10').getTime() + 1000).date, '2027-02-17');
check('the window is open mid-season',
  m.orderingWindow(new Date('2027-01-05')).open, true);
check('and names the market it is open for',
  m.orderingWindow(new Date('2027-01-05')).market.label, 'Wednesday, January 13');

console.log('\n--- when the published season runs out ---');

const after = new Date('2027-05-01');
check('there is no next market', m.nextMarket(after), null);
check('the window says so plainly',
  m.orderingWindow(after), { open: false, reason: 'season-over', market: null });

console.log('\n--- the list and the printed table agree ---');

/* Parsed out of the page rather than hand-copied here, so this test
   fails when the page changes and not when this file goes stale. */
const html = fs.readFileSync(path.join(SITE, 'find-us', 'index.html'), 'utf8');
const section = html.slice(html.indexOf('Winter market dates'));
const table = section.slice(0, section.indexOf('</table>'));

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
                'August', 'September', 'October', 'November', 'December'];
const printed = [...table.matchAll(/<td>([A-Z][a-z]+ \d{1,2}, \d{4})<\/td>/g)].map((hit) => {
  const [mon, day, year] = hit[1].replace(',', '').split(' ');
  return year + '-' + String(MONTHS.indexOf(mon) + 1).padStart(2, '0') +
         '-' + String(Number(day)).padStart(2, '0');
});

check('the page lists some dates', printed.length > 0, true);
check('every date on /find-us is one the server knows',
  printed.filter(d => !m.DATES.some(x => x.date === d)), []);
check('every date the server knows is on /find-us',
  m.DATES.map(x => x.date).filter(d => !printed.includes(d)), []);
check('and they are in the same order',
  printed, m.DATES.map(x => x.date));

/* The note on the special market is the one bit of prose in the list, so
   it is checked too — a Tuesday market with no explanation reads as a
   typo and gets "corrected". */
check('the Tuesday market is still explained on the page',
  /Special Tuesday market/.test(table), true);

/* ---- the gate, not just the arithmetic -------------------------------- */

/* Showing a cut-off and enforcing one are different things. A page left
   open across noon on the Tuesday still has the old market in it, and
   the only place that can be settled is the server. */

async function checkoutWith(market) {
  const saved = {};
  const vars = { SQUARE_ACCESS_TOKEN: 'tok', SQUARE_LOCATION_ID: 'loc',
                 SQUARE_ENV: 'sandbox', SITE_ORIGIN: 'https://example.test' };
  for (const k of Object.keys(vars)) { saved[k] = process.env[k]; process.env[k] = vars[k]; }

  const realFetch = globalThis.fetch;
  let squareWasCalled = false;
  let sentNote = '';
  globalThis.fetch = async (url, init) => {
    squareWasCalled = true;
    try { sentNote = JSON.parse(init.body).order.note || ''; } catch {}
    return { ok: true, status: 200,
             json: async () => ({ payment_link: { url: 'https://square.link/u/x',
                                                  order_id: 'ord_1' } }) };
  };

  for (const f of ['_availability', 'menu', 'checkout', '_markets']) {
    delete require.cache[require.resolve(path.join(SITE, 'api', f + '.js'))];
  }
  const handler = require(path.join(SITE, 'api', 'checkout.js'));

  const res = { _status: 0, _body: null, setHeader() { return this; },
    status(c) { this._status = c; return this; },
    json(o) { this._body = o; return this; } };

  await handler({ method: 'POST', headers: {}, body: {
    market,
    cart: [{ id: 'bowl', qty: 1, choices: { meat: ['brisket'], sides: ['mac'] } }]
  } }, res);

  globalThis.fetch = realFetch;
  for (const k of Object.keys(saved)) {
    if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
  return { status: res._status, body: res._body, squareWasCalled, sentNote };
}

(async () => {
  console.log('\n--- the server enforces it, not just the page ---');

  const open = m.orderingWindow(Date.now());

  const current = await checkoutWith(open.market.date);
  check('an order for the open market goes through', current.status, 200);
  check('and tells the page which market it bought',
    current.body.market, open.market.date);
  check('the pickup date rides along to Shon\'s ticket',
    current.sentNote, 'Pickup: ' + open.market.longLabel);

  /* A page that sat open across the cut-off. */
  const stale = await checkoutWith('2026-10-28');
  check('a page still on last month\'s market is refused', stale.status, 409);
  check('Square was never asked for money', stale.squareWasCalled, false);
  check('and the message names the market it would now be',
    stale.body.error,
    'Ordering for that market has closed. Your order would now be for ' +
    open.market.label + ' — have a look and try again.');
  check('with the new date, so the page can right itself',
    stale.body.market, open.market.date);

  /* An older page that predates all of this and sends no market at all
     should still be able to buy food. */
  const silent = await checkoutWith(undefined);
  check('a page that names no market is not punished for it', silent.status, 200);

  console.log(`\nchecks ${pass + fail}, failures ${fail}`);
  process.exit(fail ? 1 : 0);
})();
