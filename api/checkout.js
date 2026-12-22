/* ==========================================================================
   POST /api/checkout

   Takes a cart of item ids, quantities and choices, prices it against
   _catalog.js, and asks Square for a payment link carrying those exact
   line items. Returns the link; the browser sends the customer there.

   The browser never sends prices and is never believed about them. It
   sends ids; this file looks up the money. A cart that claims a $20
   plate costs a penny is priced at $20 regardless.

   Environment (set these in Vercel, never in the repo):
     SQUARE_ACCESS_TOKEN   production or sandbox access token
     SQUARE_LOCATION_ID    the location the order belongs to
     SQUARE_ENV            "sandbox" or "production" (default: sandbox)
     SITE_ORIGIN           optional, e.g. https://www.stadium1bbq.com
   ========================================================================== */

'use strict';

const { priceOrder } = require('./_catalog');
const { offThisWeek, cartBlockedBy } = require('./_availability');
const { orderingWindow } = require('./_markets');
const { deliveryWindow, deliveryBlockedBy } = require('./_delivery');

const SQUARE_VERSION = '2026-09-16';
const HOSTS = {
  sandbox: 'https://connect.squareupsandbox.com',
  production: 'https://connect.squareup.com'
};

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body) {
    try { return JSON.parse(req.body); } catch { throw new Error('Malformed request'); }
  }
  return {};
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST' });
  }

  const token = process.env.SQUARE_ACCESS_TOKEN;
  const locationId = process.env.SQUARE_LOCATION_ID;
  const env = process.env.SQUARE_ENV === 'production' ? 'production' : 'sandbox';

  /* Said plainly so the page can show something honest rather than a
     generic failure while the credentials are still outstanding. */
  if (!token || !locationId) {
    return res.status(503).json({
      error: 'Online ordering is not switched on yet.',
      detail: 'SQUARE_ACCESS_TOKEN and SQUARE_LOCATION_ID are not set on the server.'
    });
  }

  let cart, lineItems, total, claimedMarket, mode;
  try {
    const body = readBody(req);
    cart = body.cart;
    claimedMarket = body.market ? String(body.market) : '';
    /* Anything that is not explicitly delivery is pickup, so an old page
       that knows nothing about delivery keeps working unchanged. */
    mode = body.mode === 'delivery' ? 'delivery' : 'pickup';
    const priced = priceOrder(cart);
    lineItems = priced.lineItems;
    total = priced.total;
  } catch (err) {
    /* Anything priceOrder rejects is the cart's fault, not Square's. */
    return res.status(400).json({ error: err.message || 'That order could not be read.' });
  }

  /* The last gate before money moves. /api/menu already keeps cancelled
     items out of the cart, but that only governs a page loaded since the
     change: someone who opened the menu this morning still has the full
     list on screen. Taking payment for food Shon is not making costs her
     a refund and the customer a wasted trip, so it is checked again here
     where it cannot be skipped. */
  const blocked = cartBlockedBy(cart, await offThisWeek());
  if (blocked.length) {
    return res.status(409).json({
      error: (blocked.length === 1 ? blocked[0] + ' is' : blocked.join(', ') + ' are') +
             ' off the menu this week. Please take that off your order and try again.',
      unavailable: blocked
    });
  }

  /* Shon shops and preps to a count, so ordering for a market closes at
     noon the day before it. Two different things are checked here.

     First, whether there is a market left to cook for at all. The
     organisers publish one season at a time, and when it runs out the
     honest answer is to stop taking money and point at the phone.

     Second, whether the page the customer is looking at still agrees
     with us about which market this is. Someone who opened the page at
     eleven and paid at one would otherwise buy food for a market that
     closed in between — the same stale-page problem as a sold-out item,
     and the same answer: decide it here, where it cannot be skipped. */
  /* Delivery is its own service with its own terms: companies, five
     orders minimum, closing noon on the Thursday. None of the market
     logic below applies to it. */
  if (mode === 'delivery') {
    const blocked = deliveryBlockedBy(cart, Date.now());
    if (blocked) return res.status(409).json({ error: blocked, mode: 'delivery' });
  }

  const window = orderingWindow(Date.now());
  if (mode === 'pickup' && !window.open) {
    return res.status(409).json({
      error: 'Online ordering is closed — the published market dates have run out. ' +
             'Call (317) 332-1327 and Shon will sort you out.',
      marketClosed: true
    });
  }
  if (mode === 'pickup' && claimedMarket && claimedMarket !== window.market.date) {
    return res.status(409).json({
      error: 'Ordering for that market has closed. Your order would now be for ' +
             window.market.label + ' — have a look and try again.',
      market: window.market.date
    });
  }

  const origin = process.env.SITE_ORIGIN ||
    (req.headers && req.headers.origin) || 'https://www.stadium1bbq.com';

  /* Delivery costs what it costs, and it is charged as its own line so
     the customer sees it rather than finding it folded into the food. */
  const delivery = mode === 'delivery' ? deliveryWindow(Date.now()) : null;
  const items = lineItems.slice();
  if (delivery && delivery.feeCents > 0) {
    items.push({
      name: 'Delivery',
      quantity: '1',
      base_price_money: { amount: delivery.feeCents, currency: 'USD' }
    });
    total += delivery.feeCents;
  }

  const note = mode === 'delivery'
    ? 'DELIVERY: ' + delivery.delivery.longLabel + ' — ' + delivery.area
    : 'Pickup: ' + window.market.longLabel;

  const payload = {
    idempotency_key: (globalThis.crypto && crypto.randomUUID)
      ? crypto.randomUUID()
      : String(Date.now()) + Math.random().toString(36).slice(2),
    /* The note rides along to Shon's kitchen ticket and comes back to us
       on the webhook, so the Sheet row knows where the food is going. */
    order: {
      location_id: locationId,
      line_items: items,
      note: note
    },
    checkout_options: {
      redirect_url: origin.replace(/\/+$/, '') + '/order-confirmed',
      /* The one real difference at Square's end: a delivery needs
         somewhere to be delivered to. */
      ask_for_shipping_address: mode === 'delivery',
      allow_tipping: true
    }
  };

  let response, data;
  try {
    response = await fetch(HOSTS[env] + '/v2/online-checkout/payment-links', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + token,
        'Content-Type': 'application/json',
        'Square-Version': SQUARE_VERSION
      },
      body: JSON.stringify(payload)
    });
    data = await response.json();
  } catch {
    return res.status(502).json({ error: 'Could not reach Square. Please try again.' });
  }

  if (!response.ok || !data || !data.payment_link || !data.payment_link.url) {
    /* Square's own wording is useful to us but not to a hungry customer,
       so it goes to the log and a plain sentence goes to the page. */
    console.error('Square rejected the payment link:', response.status,
                  JSON.stringify(data && data.errors));
    return res.status(502).json({ error: 'Square could not start this order. Please try again.' });
  }

  return res.status(200).json({
    url: data.payment_link.url,
    orderId: data.payment_link.order_id,
    mode,
    market: mode === 'pickup' ? window.market.date : '',
    delivery: delivery ? delivery.delivery.date : '',
    total
  });
};
