/* ==========================================================================
   Market dates and the ordering cut-off.

   Shon cooks to a count. An order that lands after she has shopped and
   prepped is an order she cannot fill, so ordering for a given market
   closes at noon Eastern the day before it.

   One list, used three ways: the order page says which market you are
   buying for, /api/checkout refuses anything past the cut-off, and a test
   checks this list still matches the table printed on /find-us. Keep them
   in step by editing DATES here and the table there together.
   ========================================================================== */

'use strict';

/* Published by the market organisers. Dates only — the time of day is the
   same for all of them (4:00–6:30 PM) and is not part of this decision. */
const DATES = [
  { date: '2026-10-28' },
  { date: '2026-11-11' },
  { date: '2026-11-18' },
  { date: '2026-12-15', note: 'Special Tuesday market' },
  { date: '2027-01-13' },
  { date: '2027-02-10' },
  { date: '2027-02-17' },
  { date: '2027-03-03' },
  { date: '2027-03-24' },
  { date: '2027-04-07' },
  { date: '2027-04-21' }
];

/* Noon, Eastern. Stated once so the copy and the gate cannot disagree. */
const CUTOFF_HOUR = 12;
const ZONE = 'America/New_York';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday',
              'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
                'August', 'September', 'October', 'November', 'December'];

/* How far Eastern is from UTC at a given instant: -300 in winter, -240 in
   summer. Asking Intl rather than hardcoding means the cut-off does not
   drift by an hour each March, and nothing here has to know the rules. */
function zoneOffsetMinutes(instant) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(instant)) parts[p.type] = p.value;

  const asUTC = Date.UTC(+parts.year, +parts.month - 1, +parts.day,
                         +parts.hour % 24, +parts.minute, +parts.second);
  return (asUTC - instant.getTime()) / 60000;
}

/* The UTC instant of a wall-clock time in Eastern. Guesses at standard
   time, then corrects using the offset actually in force then. Noon is
   never inside the hour DST skips or repeats, so one pass settles it. */
function easternInstant(y, m, d, hour) {
  const naive = Date.UTC(y, m - 1, d, hour, 0, 0);
  const guess = new Date(naive + 5 * 3600000);
  return new Date(naive - zoneOffsetMinutes(guess) * 60000);
}

function parts(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
}

/* Weekday of a plain date, with no timezone involved: the date is the
   date, wherever the server happens to be running. */
function weekdayOf(iso) {
  const { y, m, d } = parts(iso);
  return DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

function longDate(iso) {
  const { y, m, d } = parts(iso);
  return weekdayOf(iso) + ', ' + MONTHS[m - 1] + ' ' + d + ', ' + y;
}

function shortDate(iso) {
  const { y, m, d } = parts(iso);
  return weekdayOf(iso) + ', ' + MONTHS[m - 1] + ' ' + d;
}

/* Noon Eastern the day before the market. Derived rather than listed so a
   market moved to a Tuesday closes on the Monday without anyone
   remembering to say so — which is exactly what December 15 needs. */
function cutoffFor(iso) {
  const { y, m, d } = parts(iso);
  const dayBefore = new Date(Date.UTC(y, m - 1, d - 1));
  return easternInstant(dayBefore.getUTCFullYear(),
                        dayBefore.getUTCMonth() + 1,
                        dayBefore.getUTCDate(), CUTOFF_HOUR);
}

function describe(entry) {
  const cutoff = cutoffFor(entry.date);
  return {
    date: entry.date,
    note: entry.note || '',
    weekday: weekdayOf(entry.date),
    label: shortDate(entry.date),
    longLabel: longDate(entry.date),
    cutoff: cutoff.toISOString(),
    cutoffLabel: shortDate(isoOf(cutoff)) + ' at 12:00 PM ET'
  };
}

/* The Eastern calendar date an instant falls on. */
function isoOf(instant) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(instant)) parts[p.type] = p.value;
  return parts.year + '-' + parts.month + '-' + parts.day;
}

/* The market people can still order for: the first one whose cut-off has
   not passed. Null once the season's published dates run out, which is a
   real state — the organisers publish a season at a time. */
function nextMarket(now) {
  const at = (now instanceof Date ? now : new Date(now || Date.now())).getTime();
  for (const entry of DATES) {
    if (at < cutoffFor(entry.date).getTime()) return describe(entry);
  }
  return null;
}

/* Everything the order page needs to say where this food is going. */
function orderingWindow(now) {
  const at = (now instanceof Date ? now : new Date(now || Date.now())).getTime();
  const market = nextMarket(at);
  if (!market) return { open: false, reason: 'season-over', market: null };
  return {
    open: true,
    market,
    closesInMs: new Date(market.cutoff).getTime() - at
  };
}

module.exports = {
  DATES, CUTOFF_HOUR, ZONE,
  nextMarket, orderingWindow, cutoffFor, describe,
  longDate, shortDate, weekdayOf, easternInstant, isoOf
};
