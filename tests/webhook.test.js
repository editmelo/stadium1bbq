/* /api/order-webhook — the path a paid order takes into the Sheet.

   This endpoint is reachable by anyone who guesses the URL, and what it
   does on success is write to Shon's Sheet and send mail on her Google
   quota. So the first thing tested, and the thing tested hardest, is
   that it refuses anything it cannot prove came from Square.

   No Chrome and no servers: the handler is called directly and fetch is
   replaced, so Square is never contacted. */

'use strict';

const crypto = require('crypto');
const path = require('path');

const SITE = path.join(__dirname, '..');
const HANDLER = path.join(SITE, 'api', 'order-webhook.js');

const KEY = 'test-signature-key';
const URL = 'https://www.stadium1bbq.com/api/order-webhook';

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name +
    (ok ? '' : `\n         got  ${JSON.stringify(got)}\n         want ${JSON.stringify(want)}`));
  ok ? pass++ : fail++;
};

function sign(body, key = KEY, url = URL) {
  return crypto.createHmac('sha256', key).update(url + body).digest('base64');
}

const paidEvent = (over = {}) => JSON.stringify({
  type: 'payment.updated',
  data: { object: { payment: Object.assign({
    id: 'pay_ABC123',
    status: 'COMPLETED',
    order_id: 'ord_999',
    amount_money: { amount: 5725, currency: 'USD' },
    buyer_email_address: 'dana@example.com'
  }, over) } }
});

const ORDER = {
  id: 'ord_999',
  note: 'Pickup: Wednesday, January 13, 2027',
  line_items: [
    { name: 'Rib Tips Plate (Mac & Cheese, Baked Beans)', quantity: '1',
      base_price_money: { amount: 2000, currency: 'USD' } },
    { name: '6 Wings (Greens, Corn)', quantity: '2',
      base_price_money: { amount: 2000, currency: 'USD' } }
  ],
  fulfillments: [{ pickup_details: { recipient: {
    display_name: 'Dana Fields', phone_number: '+13175550188',
    email_address: 'dana@example.com'
  } } }]
};

/* Each call gets a clean module, a clean fetch and a clean environment. */
async function call(opts = {}) {
  const body = opts.body == null ? paidEvent() : opts.body;
  const relayed = [];
  const squareCalls = [];

  const env = Object.assign({
    SQUARE_WEBHOOK_SIGNATURE_KEY: KEY,
    SQUARE_WEBHOOK_URL: URL,
    SQUARE_ACCESS_TOKEN: 'tok',
    SQUARE_ENV: 'production',
    FORMS_ENDPOINT: 'https://script.example/exec',
    FORMS_SECRET: 'shh'
  }, opts.env || {});

  const saved = {};
  for (const k of Object.keys(env)) { saved[k] = process.env[k]; }
  for (const k of ['SQUARE_WEBHOOK_SIGNATURE_KEY', 'SQUARE_WEBHOOK_URL',
                   'SQUARE_ACCESS_TOKEN', 'SQUARE_ENV', 'FORMS_ENDPOINT',
                   'FORMS_SECRET']) {
    if (env[k] === null) delete process.env[k]; else process.env[k] = env[k];
  }

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).indexOf('/v2/orders/') !== -1) {
      squareCalls.push(String(url));
      if (opts.orderFails) return { ok: false, status: 404, json: async () => ({ errors: [] }) };
      return { ok: true, status: 200, json: async () => ({ order: opts.order || ORDER }) };
    }
    relayed.push(JSON.parse(init.body));
    if (opts.scriptFails) {
      return { ok: true, status: 200, json: async () => ({ ok: false, message: 'nope' }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, message: 'Recorded' }) };
  };

  delete require.cache[require.resolve(HANDLER)];
  const handler = require(HANDLER);

  const res = { _status: 0, _body: null, _headers: {},
    setHeader(k, v) { this._headers[k] = v; return this; },
    status(c) { this._status = c; return this; },
    json(o) { this._body = o; return this; } };

  const headers = Object.assign({ host: 'www.stadium1bbq.com' }, opts.headers || {});
  if (!('x-square-hmacsha256-signature' in headers) && !opts.unsigned) {
    headers['x-square-hmacsha256-signature'] = sign(body, opts.key || KEY);
  }

  await handler({ method: opts.method || 'POST', url: '/api/order-webhook',
                  headers, body }, res);

  globalThis.fetch = realFetch;
  for (const k of Object.keys(saved)) {
    if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
  return { status: res._status, body: res._body, relayed, squareCalls };
}

(async () => {

console.log('\n--- it refuses anything it cannot prove came from Square ---');
{
  const r = await call({ unsigned: true });
  check('no signature is rejected', r.status, 401);
  check('and nothing was written', r.relayed.length, 0);
  check('and Square was never called', r.squareCalls.length, 0);
}
{
  const r = await call({ headers: { 'x-square-hmacsha256-signature': 'not-even-close' } });
  check('a wrong signature is rejected', r.status, 401);
  check('still nothing written', r.relayed.length, 0);
}
{
  const r = await call({ key: 'someone-elses-key' });
  check('a signature from the wrong key is rejected', r.status, 401);
}
{
  /* Signed correctly, then the body swapped underneath it. */
  const good = paidEvent();
  const r = await call({ body: paidEvent({ amount_money: { amount: 1, currency: 'USD' } }),
                         headers: { 'x-square-hmacsha256-signature': sign(good) } });
  check('a tampered body is rejected', r.status, 401);
  check('nothing written', r.relayed.length, 0);
}
{
  const r = await call({ env: { SQUARE_WEBHOOK_SIGNATURE_KEY: null } });
  check('with no key configured it does no work at all', r.status, 503);
  check('rather than accepting everything', r.relayed.length, 0);
}
{
  const r = await call({ method: 'GET' });
  check('GET is refused', r.status, 405);
}

console.log('\n--- only a completed payment does anything ---');
{
  const r = await call({ body: JSON.stringify({ type: 'payment.updated',
    data: { object: { payment: { id: 'p', status: 'PENDING', order_id: 'o' } } } }) });
  check('a pending payment is acknowledged', r.status, 200);
  check('but not recorded', r.relayed.length, 0);
}
{
  const r = await call({ body: JSON.stringify({ type: 'order.updated', data: { object: {} } }) });
  check('an event with no payment is acknowledged', r.status, 200);
  check('and says what it ignored', r.body.ignored, 'order.updated');
  check('nothing recorded', r.relayed.length, 0);
}
{
  /* Square sends a test event when the subscription is first saved. */
  const r = await call({ body: JSON.stringify({ type: 'test', data: {} }) });
  check('the setup test event does not 500', r.status, 200);
}

console.log('\n--- a real paid order ---');
{
  const r = await call();
  check('it is accepted', r.status, 200);
  check('the order was read from Square', r.squareCalls.length, 1);
  check('from the production host, by id',
    r.squareCalls[0], 'https://connect.squareup.com/v2/orders/ord_999');
  check('one record was relayed', r.relayed.length, 1);

  const sent = r.relayed[0];
  check('with the shared secret', sent.secret, 'shh');
  check('as an order', sent.action, 'order');
  check('keyed on the payment id', sent.order.payment_id, 'pay_ABC123');
  check('the pickup date, with the label stripped',
    sent.order.pickup, 'Wednesday, January 13, 2027');
  check('the customer', sent.order.customer, 'Dana Fields');
  check('the phone', sent.order.phone, '+13175550188');
  check('the email', sent.order.email, 'dana@example.com');
  check('the total in dollars, not cents', sent.order.total, '$57.25');
  check('and the food, quantities and all',
    sent.order.items,
    'Rib Tips Plate (Mac & Cheese, Baked Beans) ($20.00) | 2× 6 Wings (Greens, Corn) ($20.00)');
}
{
  /* The sides live in the line item name, which is the fix Lauren found
     on a real checkout. If that ever regresses, the Sheet row would say
     "Build Your Own Bowl" and Shon would not know what to cook. */
  const r = await call({ order: Object.assign({}, ORDER, {
    line_items: [{ name: 'Build Your Own Bowl (Brisket · Mac & Cheese)',
                   quantity: '1', base_price_money: { amount: 1500, currency: 'USD' } }] }) });
  check('the choices reach the Sheet in the name',
    r.relayed[0].order.items, 'Build Your Own Bowl (Brisket · Mac & Cheese) ($15.00)');
}
{
  const r = await call({ order: Object.assign({}, ORDER, { fulfillments: [] }) });
  check('with no pickup recipient it still records the order', r.status, 200);
  check('falling back to the email on the payment',
    r.relayed[0].order.email, 'dana@example.com');
  check('and says plainly that the name is missing',
    r.relayed[0].order.customer, '');
}
{
  const r = await call({ order: Object.assign({}, ORDER, { note: '' }) });
  check('an order with no note still goes through', r.status, 200);
  check('with an empty pickup rather than a wrong one',
    r.relayed[0].order.pickup, '');
}

console.log('\n--- when something downstream breaks ---');
{
  const r = await call({ orderFails: true });
  check('an unreadable order returns 500, so Square retries', r.status, 500);
  check('and nothing half-written went to the Sheet', r.relayed.length, 0);
}
{
  const r = await call({ scriptFails: true });
  check('a refusal from the Apps Script returns 500', r.status, 500);
}

console.log('\n--- the sandbox host, when that is what is configured ---');
{
  const r = await call({ env: { SQUARE_ENV: 'sandbox' } });
  check('reads the order from the sandbox host',
    r.squareCalls[0], 'https://connect.squareupsandbox.com/v2/orders/ord_999');
}

console.log(`\nchecks ${pass + fail}, failures ${fail}`);
process.exit(fail ? 1 : 0);
})();
