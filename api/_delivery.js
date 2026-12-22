/* ==========================================================================
   Friday office lunch delivery.

   Same plates as the market, bought the same way, but delivered to a
   company on a Friday instead of collected at a tent. Shon's terms, as
   she gave them: companies only, five orders minimum, and orders close
   at noon Eastern on the Thursday.

   TWO VALUES ARE MISSING and the service stays switched off until both
   are set in Vercel — DELIVERY_AREA and DELIVERY_FEE_CENTS. Until then
   /api/menu reports delivery as unavailable and /api/checkout refuses
   it, which is the safe way round: taking money for a drive Shon has not
   agreed to make is worse than not offering it yet.

   They are environment variables rather than constants here so that
   turning the service on, or changing what it costs, does not need a
   code change — the same way the Square credentials work.
   ========================================================================== */

'use strict';

const { easternInstant, isoOf, shortDate, longDate, weekdayOf } = require('./_markets');

/* ---- Shon's terms ------------------------------------------------------ */

/* Five orders, not five dollars. Below this it is not a delivery run. */
const MIN_ORDERS = 5;

/* Noon Eastern on the Thursday, for the Friday. */
const CUTOFF_HOUR = 12;

/* ---- THE TWO THAT STILL NEED ANSWERS ----------------------------------- */

/* DELIVERY_AREA — how far Shon will drive, in words a customer can check
   themselves against. Not a radius the code enforces; geofencing a BBQ
   run is more machinery than it is worth. It is stated plainly on the
   page and Shon can refund the rare one that is out of range.
   For example: "Marion and Hendricks counties". */
const AREA = String(process.env.DELIVERY_AREA || '').trim();

/* DELIVERY_FEE_CENTS — what delivery costs, in cents. "0" is a real
   answer and means free; unset means nobody has said yet, which is not
   the same thing, so the two cannot be allowed to look alike. */
const FEE_CENTS = feeFromEnv(process.env.DELIVERY_FEE_CENTS);

function feeFromEnv(raw) {
  if (raw == null || String(raw).trim() === '') return null;
  const text = String(raw).trim();
  /* Digits only, deliberately. "15.00" is a plausible thing to type when
     you mean fifteen dollars, and Number() would turn it into fifteen
     cents without complaint — a delivery given away for a nickel. A
     decimal point here is always a mistake, so it is refused rather than
     interpreted, and the service stays off until someone fixes it. */
  if (!/^\d+$/.test(text)) {
    console.error('DELIVERY_FEE_CENTS must be whole cents, digits only ' +
                  '(1500 for $15.00). Got:', text);
    return null;
  }
  return Number(text);
}

/* ------------------------------------------------------------------------ */

function configured() {
  return AREA !== '' && FEE_CENTS !== null;
}

/* Fridays nobody is in the office. Today is 22 December and the next
   Friday is Christmas Day, so this is not hypothetical: without it the
   first thing the service would offer is a Christmas delivery.

   Fixed-date holidays only. Anything else — a week Shon is away, a
   closure — goes in DELIVERY_SKIP_DATES as comma-separated YYYY-MM-DD,
   so it needs no code change. */
const FIXED_HOLIDAYS = [
  '01-01',   /* New Year's Day */
  '07-04',   /* Independence Day */
  '12-24',   /* Christmas Eve */
  '12-25',   /* Christmas Day */
  '12-31'    /* New Year's Eve */
];

const SKIP_DATES = String(process.env.DELIVERY_SKIP_DATES || '')
  .split(',').map(s => s.trim()).filter(Boolean);

function skipped(iso) {
  return FIXED_HOLIDAYS.indexOf(iso.slice(5)) !== -1 ||
         SKIP_DATES.indexOf(iso) !== -1;
}

/* The next Friday still open for orders. Weekly and year-round, unlike
   the markets, which run to a published season. */
function nextDelivery(now) {
  const at = (now instanceof Date ? now : new Date(now || Date.now())).getTime();
  const today = isoOf(new Date(at));
  const [y, mo, d] = today.split('-').map(Number);

  /* Two months of lookahead. Three weeks was not enough: skip a couple
     of Fridays around a holiday and it ran off the end and reported no
     date at all, which reads as the service being broken. */
  for (let i = 0; i < 60; i++) {
    const day = new Date(Date.UTC(y, mo - 1, d + i));
    const iso = day.toISOString().slice(0, 10);
    if (weekdayOf(iso) !== 'Friday') continue;
    if (skipped(iso)) continue;
    if (at < cutoffFor(iso).getTime()) return describe(iso);
  }
  return null;
}

/* Noon Eastern the day before, same rule as the markets. */
function cutoffFor(iso) {
  const [y, mo, d] = iso.split('-').map(Number);
  const before = new Date(Date.UTC(y, mo - 1, d - 1));
  return easternInstant(before.getUTCFullYear(), before.getUTCMonth() + 1,
                        before.getUTCDate(), CUTOFF_HOUR);
}

function describe(iso) {
  return {
    date: iso,
    label: shortDate(iso),
    longLabel: longDate(iso),
    cutoff: cutoffFor(iso).toISOString(),
    cutoffLabel: shortDate(isoOf(cutoffFor(iso))) + ' at 12:00 PM ET'
  };
}

/* Everything the page needs to offer delivery, or the reason it cannot. */
function deliveryWindow(now) {
  if (!configured()) return { available: false, reason: 'not-configured' };
  const next = nextDelivery(now);
  if (!next) return { available: false, reason: 'no-date' };
  return {
    available: true,
    minOrders: MIN_ORDERS,
    feeCents: FEE_CENTS,
    area: AREA,
    delivery: next
  };
}

/* Why this cart cannot be delivered, in a sentence, or '' if it can.
   Counted in plates: five bowls for one office is five orders. */
function deliveryBlockedBy(cart, now) {
  const window = deliveryWindow(now);
  if (!window.available) {
    return 'Friday delivery is not available to book online yet. ' +
           'Call (317) 332-1327 and Shon will sort you out.';
  }
  const count = (cart || []).reduce((n, line) => n + (Number(line.qty) || 0), 0);
  if (count < MIN_ORDERS) {
    return 'Friday delivery starts at ' + MIN_ORDERS + ' orders. ' +
           'You have ' + count + ' — add ' + (MIN_ORDERS - count) + ' more, ' +
           'or switch to pickup at the market.';
  }
  return '';
}

module.exports = {
  MIN_ORDERS, CUTOFF_HOUR, AREA, FEE_CENTS, FIXED_HOLIDAYS, skipped,
  configured, nextDelivery, cutoffFor, describe,
  deliveryWindow, deliveryBlockedBy
};
