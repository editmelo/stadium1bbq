/* ==========================================================================
   POST /api/order-webhook

   Square calls this the moment a payment completes. It verifies the call
   really came from Square, reads the order back, and hands it to the Apps
   Script, which writes a row on the Orders tab and emails Shon.

   Why this exists: Square's own "payment received" email goes to the
   account's primary address and to full access team members, and there is
   no setting that redirects it. This one goes wherever NOTIFY in the Apps
   Script says, lists the actual food, and leaves a row that can be ticked
   off when the order is handed over.

   Only paid orders land here. A cart somebody abandoned on Square's page
   never fires an event, so the tab stays a list of real work.

   Environment (Vercel):
     SQUARE_WEBHOOK_SIGNATURE_KEY   from the webhook's page in Square
     SQUARE_WEBHOOK_URL             optional; the exact subscription URL,
                                    if it is not this request's own URL
     SQUARE_ACCESS_TOKEN            already set, reused to read the order
     FORMS_ENDPOINT / FORMS_SECRET  already set, the Apps Script
   ========================================================================== */

'use strict';

const crypto = require('crypto');

const SQUARE_VERSION = '2026-09-16';
const HOSTS = {
  sandbox: 'https://connect.squareupsandbox.com',
  production: 'https://connect.squareup.com'
};

/* Vercel would otherwise hand us a parsed object, and the signature is
   over the exact bytes Square sent. Re-serialising will not reproduce
   them, so the body is read raw. */
module.exports.config = { api: { bodyParser: false } };

function rawBody(req) {
  if (typeof req.body === 'string') return Promise.resolve(req.body);
  if (Buffer.isBuffer(req.body)) return Promise.resolve(req.body.toString('utf8'));
  return new Promise((resolve, reject) => {
    let data = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

/* Square signs the notification URL followed by the body, with the
   subscription's signature key, and sends it base64. Compared in constant
   time: a comparison that stops at the first wrong byte leaks how much of
   a guess was right. */
function signatureValid(signature, url, body, key) {
  if (!signature) return false;
  const expected = crypto.createHmac('sha256', key).update(url + body).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function notificationUrl(req) {
  if (process.env.SQUARE_WEBHOOK_URL) return process.env.SQUARE_WEBHOOK_URL;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = req.headers['x-forwarded-proto'] || 'https';
  return proto + '://' + host + (req.url || '/api/order-webhook').split('?')[0];
}

function money(cents, currency) {
  const n = Number(cents || 0) / 100;
  return (currency && currency !== 'USD' ? currency + ' ' : '$') + n.toFixed(2);
}

/* The order as Square holds it, which is the only place the line items
   live — the payment event carries money, not food. */
async function fetchOrder(orderId, token, env) {
  const response = await fetch(HOSTS[env] + '/v2/orders/' + encodeURIComponent(orderId), {
    headers: {
      'Authorization': 'Bearer ' + token,
      'Square-Version': SQUARE_VERSION
    }
  });
  const data = await response.json();
  if (!response.ok || !data || !data.order) {
    throw new Error('order read failed: ' + response.status +
                    ' ' + JSON.stringify(data && data.errors));
  }
  return data.order;
}

/* Square puts the buyer's details in different places depending on how
   the order was taken, so each is tried in turn rather than assumed. */
function recipientOf(order, payment) {
  const pickup = (order.fulfillments || [])
    .map(f => f.pickup_details && f.pickup_details.recipient)
    .filter(Boolean)[0] || {};
  return {
    name: pickup.display_name || '',
    phone: pickup.phone_number || '',
    email: pickup.email_address || (payment && payment.buyer_email_address) || ''
  };
}

function describeItems(order) {
  return (order.line_items || []).map((li) => {
    const qty = String(li.quantity || '1');
    const each = li.base_price_money ? money(li.base_price_money.amount,
                                             li.base_price_money.currency) : '';
    return (qty === '1' ? '' : qty + '× ') + (li.name || 'item') +
           (each ? ' (' + each + ')' : '');
  }).join(' | ');
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST' });
  }

  const key = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
  const token = process.env.SQUARE_ACCESS_TOKEN;
  const env = process.env.SQUARE_ENV === 'production' ? 'production' : 'sandbox';
  const endpoint = process.env.FORMS_ENDPOINT;
  const secret = process.env.FORMS_SECRET;

  if (!key || !token || !endpoint || !secret) {
    console.error('order-webhook not configured');
    return res.status(503).json({ error: 'Not configured' });
  }

  let body;
  try {
    body = await rawBody(req);
  } catch {
    return res.status(400).json({ error: 'Could not read body' });
  }

  if (!signatureValid(req.headers['x-square-hmacsha256-signature'],
                      notificationUrl(req), body, key)) {
    /* Anyone can find this URL. Without this check they could write rows
       into Shon's Sheet and send mail on her quota. */
    console.error('order-webhook rejected a call with a bad signature');
    return res.status(401).json({ error: 'Bad signature' });
  }

  let event;
  try { event = JSON.parse(body); } catch { return res.status(400).json({ error: 'Bad JSON' }); }

  const payment = event && event.data && event.data.object && event.data.object.payment;

  /* Square retries anything that is not a 2xx, so every event it may send
     is answered politely — only a completed payment does any work. */
  if (!payment || payment.status !== 'COMPLETED' || !payment.order_id) {
    return res.status(200).json({ ok: true, ignored: event && event.type });
  }

  let order;
  try {
    order = await fetchOrder(payment.order_id, token, env);
  } catch (err) {
    console.error(String(err));
    /* A 500 asks Square to try again, which is what we want: the payment
       is real and the row is still owed. */
    return res.status(500).json({ error: 'Could not read the order' });
  }

  const who = recipientOf(order, payment);
  const record = {
    payment_id: payment.id,
    pickup: (order.note || '').replace(/^Pickup:\s*/i, ''),
    customer: who.name,
    phone: who.phone,
    email: who.email,
    items: describeItems(order),
    total: money(payment.amount_money && payment.amount_money.amount,
                 payment.amount_money && payment.amount_money.currency)
  };

  let result;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'follow',
      signal: AbortSignal.timeout(9000),
      body: JSON.stringify({ secret, action: 'order', order: record })
    });
    result = await response.json();
    if (!response.ok || !result || result.ok !== true) {
      throw new Error('script refused: ' + JSON.stringify(result && result.message));
    }
  } catch (err) {
    console.error('order not recorded:', String(err));
    return res.status(500).json({ error: 'Could not record the order' });
  }

  /* Deliberately no customer data in the log. */
  console.log('order recorded:', payment.id, result.message || '');
  return res.status(200).json({ ok: true });
};
