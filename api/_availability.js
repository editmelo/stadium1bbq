/* ==========================================================================
   What is off the menu this week.

   Shon keeps a "This Week" tab in the same Google Sheet the forms go to,
   one row per orderable thing with a Yes/No beside it. This asks that
   Sheet which ones are off, so she can cancel an item from her phone on a
   Sunday night without anyone touching the site.

   The Sheet is only the on/off switch. The catalog itself still lives in
   _catalog.js, and is sent along on every call so the script can add a
   row for anything new — add an item to the code and it appears in the
   Sheet by itself, switched on.

   Used by /api/menu, so the cart never offers a cancelled item, and again
   by /api/checkout, which is the one that matters: hiding a button does
   nothing to a page somebody left open this morning.

   Environment: the same FORMS_ENDPOINT and FORMS_SECRET the forms use.
   With those unset there is no Sheet to ask and everything is available,
   which is exactly how the site behaved before this existed.
   ========================================================================== */

'use strict';

const { SIDES, MEATS, ITEMS } = require('./_catalog');

const CACHE_MS = 60 * 1000;    /* how long a good answer is reused */
const TIMEOUT_MS = 3500;       /* Apps Script is not fast, but it is not this slow */

/* Keys are prefixed by group so an item and a side can never collide,
   and so a row in the Sheet says plainly what kind of thing it is. */
function catalogRows() {
  return [].concat(
    ITEMS.map(x => ({ key: 'item:' + x.id, name: x.name, group: 'Plates' })),
    MEATS.map(x => ({ key: 'meat:' + x.id, name: x.name, group: 'Meats' })),
    SIDES.map(x => ({ key: 'side:' + x.id, name: x.name, group: 'Sides' }))
  );
}

/* The last answer the Sheet gave, kept so a Google hiccup does not
   silently put every cancelled item back on sale. A warm instance holds
   this for minutes, which covers a blip; a cold one starts with nothing
   and lets everything through, the same as having no Sheet at all. */
let cache = null;   /* { at: epochMs, off: string[] } */

function result(off, source) {
  const set = new Set(off);
  return {
    off,
    source,
    /* `kind` is 'item' | 'meat' | 'side', `id` the catalog id. */
    isOff: (kind, id) => set.has(kind + ':' + id)
  };
}

async function offThisWeek() {
  const endpoint = process.env.FORMS_ENDPOINT;
  const secret = process.env.FORMS_SECRET;

  /* No Sheet configured: nothing is cancelled. Ordering must keep working
     while the Google side is still being set up. */
  if (!endpoint || !secret) return result([], 'not-configured');

  if (cache && Date.now() - cache.at < CACHE_MS) return result(cache.off, 'cache');

  let data;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({
        secret, action: 'availability', catalog: catalogRows()
      })
    });
    data = await response.json();
    if (!response.ok || !data || data.ok !== true || !Array.isArray(data.off)) {
      throw new Error('refused: ' + JSON.stringify(data && data.message));
    }
  } catch (err) {
    /* Keep serving the last good answer rather than assuming everything is
       on. Only say so once a minute's worth of calls, not per request. */
    console.error('availability unavailable:', String(err));
    if (cache) return result(cache.off, 'stale');
    return result([], 'unreachable');
  }

  cache = { at: Date.now(), off: data.off.map(String) };
  return result(cache.off, 'sheet');
}

/* An item is also off when its choices cannot be made: a bowl needs a
   meat, so with every meat cancelled there is no bowl to sell, whatever
   the Sheet says about the bowl itself. */
function itemUnavailable(item, off) {
  if (off.isOff('item', item.id)) return true;
  return item.choices.some(choice => {
    const list = choice.kind === 'side' ? SIDES : MEATS;
    return !list.some(option => !off.isOff(choice.kind, option.id));
  });
}

/* Everything in this cart that is off the menu, by name, ready to show
   someone. Named rather than counted, because "Brisket is off the menu
   this week" tells a customer what to change and "that order could not
   be placed" tells them to give up. Checked right before payment: a page
   opened this morning still has the old menu in it. */
function cartBlockedBy(cart, off) {
  const blocked = [];
  const seen = new Set();
  const add = (name) => { if (!seen.has(name)) { seen.add(name); blocked.push(name); } };

  for (const line of Array.isArray(cart) ? cart : []) {
    const item = ITEMS.find(x => x.id === String(line && line.id));
    if (!item) continue;                       /* priceOrder rejects these */
    if (itemUnavailable(item, off)) add(item.name);

    for (const choice of item.choices) {
      const list = choice.kind === 'side' ? SIDES : MEATS;
      const picked = (line.choices && line.choices[choice.key]) || [];
      for (const id of Array.isArray(picked) ? picked : []) {
        const option = list.find(x => x.id === String(id));
        if (option && off.isOff(choice.kind, option.id)) add(option.name);
      }
    }
  }
  return blocked;
}

module.exports = { offThisWeek, itemUnavailable, cartBlockedBy, catalogRows };
