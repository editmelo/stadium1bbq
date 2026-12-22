/* Friday office lunch delivery: Shon's terms, and the gate that holds
   them. Pure logic plus the checkout handler — no Chrome, no servers.

   The terms, as she gave them: companies only, five orders minimum,
   orders close noon Eastern on the Thursday. Two things she has not
   settled — how far she will drive and what it costs — so the service
   stays off until both are set, and the first group here is about
   making sure "off" really means off. */

'use strict';

const path = require('path');
const SITE = path.join(__dirname, '..');

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name +
    (ok ? '' : `\n         got  ${JSON.stringify(got)}\n         want ${JSON.stringify(want)}`));
  ok ? pass++ : fail++;
};

const KEYS = ['DELIVERY_AREA', 'DELIVERY_FEE_CENTS', 'DELIVERY_SKIP_DATES'];

function load(env) {
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, env || {});
  for (const f of ['_markets', '_delivery']) {
    delete require.cache[require.resolve(path.join(SITE, 'api', f + '.js'))];
  }
  return require(path.join(SITE, 'api', '_delivery.js'));
}

const LIVE = { DELIVERY_AREA: 'Marion and Hendricks counties',
               DELIVERY_FEE_CENTS: '1500' };

console.log('\n--- off until Shon has answered both questions ---');
{
  check('nothing set at all', load({}).deliveryWindow(Date.now()),
    { available: false, reason: 'not-configured' });
  check('an area but no fee is still off',
    load({ DELIVERY_AREA: 'Marion County' }).deliveryWindow(Date.now()).available, false);
  check('a fee but no area is still off',
    load({ DELIVERY_FEE_CENTS: '1500' }).deliveryWindow(Date.now()).available, false);
  check('whitespace is not an area',
    load({ DELIVERY_AREA: '   ', DELIVERY_FEE_CENTS: '1500' })
      .deliveryWindow(Date.now()).available, false);
  check('both set turns it on',
    load(LIVE).deliveryWindow(Date.now()).available, true);
}

console.log('\n--- free delivery and a fee typed as dollars ---');
{
  /* Zero is a real answer. Unset is not the same answer, and the two
     must not collapse into each other. */
  check('a fee of zero means free, not unset',
    load({ DELIVERY_AREA: 'Marion County', DELIVERY_FEE_CENTS: '0' })
      .deliveryWindow(Date.now()).feeCents, 0);

  /* "15.00" meaning fifteen dollars would otherwise become 15 cents. */
  for (const bad of ['15.00', '15.5', '$1500', '-500', 'free', '1 500']) {
    check('"' + bad + '" is refused rather than guessed at',
      load({ DELIVERY_AREA: 'Marion County', DELIVERY_FEE_CENTS: bad })
        .deliveryWindow(Date.now()).available, false);
  }
  check('a plain 1500 is accepted',
    load({ DELIVERY_AREA: 'Marion County', DELIVERY_FEE_CENTS: '1500' })
      .deliveryWindow(Date.now()).feeCents, 1500);
}

console.log('\n--- which Friday, and when it closes ---');
{
  const d = load(LIVE);
  const at = new Date('2027-01-04T12:00:00Z');       /* a Monday */
  const next = d.deliveryWindow(at).delivery;
  check('from a Monday, it is that same week', next.date, '2027-01-08');
  check('closing noon Eastern on the Thursday',
    next.cutoff, '2027-01-07T17:00:00.000Z');
  check('said in words', next.cutoffLabel, 'Thursday, January 7 at 12:00 PM ET');

  const cut = new Date(next.cutoff).getTime();
  check('a second before the cut-off, still that Friday',
    d.deliveryWindow(cut - 1000).delivery.date, '2027-01-08');
  check('a second after, it is the following Friday',
    d.deliveryWindow(cut + 1000).delivery.date, '2027-01-15');
  check('and asking on the Friday itself gets the next one',
    d.deliveryWindow(new Date('2027-01-08T15:00:00Z')).delivery.date, '2027-01-15');
}

console.log('\n--- Fridays nobody is in the office ---');
{
  const d = load(LIVE);
  /* Today is 22 December 2026 and the next Friday is Christmas Day. */
  check('Christmas Day is not offered',
    d.deliveryWindow(new Date('2026-12-22T12:00:00Z')).delivery.date, '2027-01-08');
  check('nor New Year\'s Day', d.skipped('2027-01-01'), true);
  check('nor the Fourth of July', d.skipped('2027-07-04'), true);
  check('an ordinary Friday is fine', d.skipped('2027-01-08'), false);

  const away = load(Object.assign({}, LIVE,
    { DELIVERY_SKIP_DATES: '2027-01-08, 2027-01-15' }));
  check('weeks Shon is away can be blocked without a code change',
    away.deliveryWindow(new Date('2027-01-04T12:00:00Z')).delivery.date, '2027-01-22');
}

console.log('\n--- five orders minimum ---');
{
  const d = load(LIVE);
  const now = Date.now();
  const plates = (n) => [{ id: 'bowl', qty: n, choices: {} }];

  check('four is not a delivery run',
    d.deliveryBlockedBy(plates(4), now),
    'Friday delivery starts at 5 orders. You have 4 — add 1 more, ' +
    'or switch to pickup at the market.');
  check('five is', d.deliveryBlockedBy(plates(5), now), '');
  check('and so is six', d.deliveryBlockedBy(plates(6), now), '');
  check('five counted across different plates',
    d.deliveryBlockedBy([{ id: 'bowl', qty: 2, choices: {} },
                         { id: 'plate-tips', qty: 3, choices: {} }], now), '');
  check('an empty cart is short by five',
    /add 5 more/.test(d.deliveryBlockedBy([], now)), true);

  const off = load({});
  check('with the service off, it says so rather than counting',
    /not available to book online yet/.test(off.deliveryBlockedBy(plates(9), now)), true);
}

/* ---- the handler, where the money is ---------------------------------- */

async function checkout(body, env) {
  const saved = {};
  const vars = Object.assign({ SQUARE_ACCESS_TOKEN: 'tok', SQUARE_LOCATION_ID: 'loc',
                               SQUARE_ENV: 'sandbox', SITE_ORIGIN: 'https://example.test' },
                             env || {});
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  for (const k of Object.keys(vars)) { saved[k] = process.env[k]; process.env[k] = vars[k]; }

  const realFetch = globalThis.fetch;
  let sent = null, called = false;
  globalThis.fetch = async (url, init) => {
    called = true; sent = JSON.parse(init.body);
    return { ok: true, status: 200,
             json: async () => ({ payment_link: { url: 'https://square.link/u/x',
                                                  order_id: 'o' } }) };
  };
  for (const f of ['_markets', '_delivery', '_availability', 'checkout']) {
    delete require.cache[require.resolve(path.join(SITE, 'api', f + '.js'))];
  }
  const handler = require(path.join(SITE, 'api', 'checkout.js'));
  const res = { _s: 0, _b: null, setHeader() { return this; },
    status(c) { this._s = c; return this; }, json(o) { this._b = o; return this; } };
  await handler({ method: 'POST', headers: {}, body }, res);

  globalThis.fetch = realFetch;
  for (const k of Object.keys(saved)) {
    if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
  return { status: res._s, body: res._b, sent, called };
}

const bowl = (n) => [{ id: 'bowl', qty: n, choices: { meat: ['brisket'], sides: ['mac'] } }];

(async () => {

console.log('\n--- the server holds the terms, not just the page ---');
{
  const short = await checkout({ mode: 'delivery', cart: bowl(3) }, LIVE);
  check('a short order is refused', short.status, 409);
  check('Square was never asked for money', short.called, false);
  check('and it says how many more', /add 2 more/.test(short.body.error), true);

  const ok = await checkout({ mode: 'delivery', cart: bowl(5) }, LIVE);
  check('five goes through', ok.status, 200);
  check('the food is five plates at $15',
    ok.sent.order.line_items[0].base_price_money.amount * 5, 7500);
  check('delivery is its own line, not folded in',
    ok.sent.order.line_items[1],
    { name: 'Delivery', quantity: '1',
      base_price_money: { amount: 1500, currency: 'USD' } });
  check('the total includes it', ok.body.total, 9000);
  check('Square asks for somewhere to deliver to',
    ok.sent.checkout_options.ask_for_shipping_address, true);
  check('and the ticket says where it is going',
    ok.sent.order.note,
    'DELIVERY: Friday, January 8, 2027 — Marion and Hendricks counties');
}

console.log('\n--- free delivery adds no line at all ---');
{
  const free = await checkout({ mode: 'delivery', cart: bowl(5) },
    { DELIVERY_AREA: 'Marion County', DELIVERY_FEE_CENTS: '0' });
  check('it goes through', free.status, 200);
  check('with no $0.00 line to puzzle over', free.sent.order.line_items.length, 1);
  check('and the food price unchanged', free.body.total, 7500);
}

console.log('\n--- with the service off ---');
{
  const off = await checkout({ mode: 'delivery', cart: bowl(9) }, {});
  check('a delivery order is refused however big', off.status, 409);
  check('no money was taken', off.called, false);
  check('and it points at the phone',
    /332-1327/.test(off.body.error), true);
}

console.log('\n--- pickup is untouched by any of this ---');
{
  const one = await checkout({ cart: bowl(1) }, LIVE);
  check('one plate, no mode given, still works', one.status, 200);
  check('no delivery line', one.sent.order.line_items.length, 1);
  check('no address asked for',
    one.sent.checkout_options.ask_for_shipping_address, false);
  check('and the note is a pickup note',
    /^Pickup: /.test(one.sent.order.note), true);
  check('the reply says which mode it was', one.body.mode, 'pickup');

  const explicit = await checkout({ mode: 'pickup', cart: bowl(1) }, LIVE);
  check('saying pickup outright is the same', explicit.status, 200);

  /* Anything unrecognised is pickup, so a mangled or hostile mode
     cannot turn a $15 plate into a delivery run. */
  const junk = await checkout({ mode: 'DELIVERY ', cart: bowl(1) }, LIVE);
  check('an unrecognised mode falls back to pickup', junk.body.mode, 'pickup');
}

console.log(`\nchecks ${pass + fail}, failures ${fail}`);
process.exit(fail ? 1 : 0);
})();
