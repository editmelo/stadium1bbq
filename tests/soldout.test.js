/* Cancelling items for the week, against the real api handlers with the
   "This Week" tab stubbed.

   The rule being protected: the site must never take money for food Shon
   is not making. Hiding a card is the courtesy; refusing the payment is
   the part that matters, because a page opened this morning still has
   the old menu in it and nothing on the client can be trusted. */
const BASE = 'http://127.0.0.1:9222';
const SITE = 'http://localhost:8787';

(async () => {
  const list = await (await fetch(BASE + '/json/list')).json();
  const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  let id = 0; const w = new Map();
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data); if (m.id && w.has(m.id)) { w.get(m.id)(m); w.delete(m.id); }
  });
  const send = (m, p = {}) => new Promise(res => { const i = ++id; w.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const ev = async x => (await send('Runtime.evaluate', { expression: `(async()=>{${x}})()`, awaitPromise: true, returnByValue: true })).result?.result?.value;

  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });

  let pass = 0, fail = 0;
  const check = (n, g, want) => {
    const ok = JSON.stringify(g) === JSON.stringify(want);
    console.log((ok ? '  ok   ' : '  FAIL ') + n + (ok ? '' : `\n         got ${JSON.stringify(g)}\n         want ${JSON.stringify(want)}`));
    ok ? pass++ : fail++;
  };

  /* Sets the "This Week" tab, then loads the order page against it. */
  const setOff = async (keys, mode) =>
    fetch(SITE + '/__soldout?keys=' + encodeURIComponent((keys || []).join(',')) +
          (mode ? '&mode=' + mode : ''));

  const goto = async url => {
    await send('Page.navigate', { url });
    for (let i = 0; i < 60; i++) {
      if (await ev('return document.readyState') === 'complete') break;
      await new Promise(r => setTimeout(r, 200));
    }
    await new Promise(r => setTimeout(r, 700));   /* /api/menu, then render */
  };

  const pay = async cart => {
    const r = await fetch(SITE + '/api/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cart })
    });
    return { status: r.status, body: await r.json() };
  };

  const wings = { id: 'plate-wings', qty: 1, choices: { sides: ['mac', 'beans'] } };
  const bowl  = { id: 'bowl', qty: 1, choices: { meat: ['brisket'], sides: ['mac'] } };

  /* ---- nothing cancelled ------------------------------------------------ */
  console.log('\n--- with nothing cancelled, everything works as before ---');
  await setOff([]);
  await goto(SITE + '/find-us');
  check('every plate is on the menu',
    await ev(`return document.querySelectorAll('.order-card').length`), 6);
  check('none of them is marked off',
    await ev(`return document.querySelectorAll('.order-card.is-soldout').length`), 0);
  check('no "off the menu" banner when nothing is off',
    await ev(`return !!document.querySelector('.order-soldout')`), false);
  check('all five sides are offered',
    await ev(`return document.querySelector('[data-item=plate-wings] select').options.length`), 5);
  check('checkout goes through', (await pay([wings])).status, 200);

  /* ---- a plate cancelled ------------------------------------------------ */
  console.log('\n--- a plate cancelled for the week ---');
  await setOff(['item:plate-wings']);
  await goto(SITE + '/find-us');
  check('the card is still on the page, marked off',
    await ev(`return document.querySelectorAll('.order-card.is-soldout').length`), 1);
  check('and it says so in words',
    await ev(`return /Off the menu this week/.test(document.querySelector('.order-card.is-soldout').textContent)`), true);
  check('it cannot be added',
    await ev(`return !!document.querySelector('[data-item=plate-wings] [data-add]')`), false);
  check('the banner names it',
    await ev(`return document.querySelector('.order-soldout').textContent`),
    'Off the menu this week: 6 Wings.');
  check('the other five are untouched',
    await ev(`return document.querySelectorAll('.order-card:not(.is-soldout) [data-add]').length`), 5);

  /* The part that actually protects Shon: a cart posted straight at the
     API, as a page left open this morning would. */
  const refused = await pay([wings]);
  check('paying for it is refused', refused.status, 409);
  check('and the refusal names the item', refused.body.error,
    '6 Wings is off the menu this week. Please take that off your order and try again.');
  check('it reports what to remove', refused.body.unavailable, ['6 Wings']);
  check('an order without it still goes through', (await pay([bowl])).status, 200);

  /* ---- a side cancelled ------------------------------------------------- */
  console.log('\n--- a side cancelled for the week ---');
  await setOff(['side:mac']);
  await goto(SITE + '/find-us');
  check('the sold-out side is not in the dropdown',
    await ev(`return Array.from(document.querySelector('[data-item=plate-wings] select').options).map(o=>o.value)`),
    ['beans', 'corn', 'mashed', 'veg']);
  check('the plates themselves are all still orderable',
    await ev(`return document.querySelectorAll('.order-card.is-soldout').length`), 0);
  check('the banner names the side',
    await ev(`return document.querySelector('.order-soldout').textContent`),
    'Off the menu this week: Mac & Cheese.');
  const withMac = await pay([wings]);
  check('a cart still asking for it is refused', withMac.status, 409);
  check('and the refusal names the side', withMac.body.unavailable, ['Mac & Cheese']);
  check('the same plate with another side is fine',
    (await pay([{ id: 'plate-wings', qty: 1, choices: { sides: ['beans', 'corn'] } }])).status, 200);

  /* ---- a choice that cannot be made ------------------------------------- */
  console.log('\n--- every meat cancelled ---');
  await setOff(['meat:brisket', 'meat:pulled-pork', 'meat:pulled-chicken']);
  await goto(SITE + '/find-us');
  check('the three plates that need a meat come off too',
    await ev(`return Array.from(document.querySelectorAll('.order-card.is-soldout')).map(c=>c.dataset.item).sort()`),
    ['bowl', 'sliders-2-1', 'sliders-2-2']);
  check('the three that do not are still orderable',
    await ev(`return document.querySelectorAll('.order-card:not(.is-soldout) [data-add]').length`), 3);
  check('no select is ever rendered empty',
    await ev(`return Array.from(document.querySelectorAll('.order-card select')).every(s=>s.options.length>0)`), true);
  check('a bowl is refused at checkout', (await pay([bowl])).status, 409);

  /* ---- everything off --------------------------------------------------- */
  console.log('\n--- no pop-up at all this week ---');
  await setOff(['item:plate-tips', 'item:plate-wings', 'item:sliders-2-2',
                'item:bowl', 'item:brat', 'item:sliders-2-1']);
  await goto(SITE + '/find-us');
  check('an empty grid is not what gets shown',
    await ev(`return document.querySelectorAll('.order-card').length`), 0);
  check('it says plainly there is nothing on',
    await ev(`return /Nothing is on the pop-up menu this week/.test(document.querySelector('[data-order]').textContent)`), true);
  check('and still points at catering and the phone',
    await ev(`const t=document.querySelector('[data-order]'); return [!!t.querySelector('a[href*="catering"]'), !!t.querySelector('a[href^="tel:"]')]`),
    [true, true]);

  /* ---- Google having a bad day ------------------------------------------ */
  console.log('\n--- when the Sheet cannot be reached ---');
  await setOff([], 'down');
  await goto(SITE + '/find-us');
  check('ordering keeps working rather than closing the shop',
    await ev(`return document.querySelectorAll('.order-card [data-add]').length`), 6);
  check('and payment is not blocked', (await pay([wings])).status, 200);

  console.log('\n--- a Sheet that answers but refuses ---');
  await setOff([], 'refuse');
  await goto(SITE + '/find-us');
  check('treated the same way: the shop stays open',
    await ev(`return document.querySelectorAll('.order-card [data-add]').length`), 6);

  /* ---- what the Sheet is sent ------------------------------------------- */
  console.log('\n--- what the tab gets to build itself from ---');
  await setOff([]);
  await fetch(SITE + '/api/menu');
  const catalog = await (await fetch(SITE + '/__catalog_sent')).json();
  check('every orderable thing is sent, so the tab can seed itself',
    catalog.length, 14);
  check('keys are grouped so an item and a side cannot collide',
    catalog.filter(c => /^(item|meat|side):/.test(c.key)).length, 14);
  check('each row carries a name a person can read',
    catalog.every(c => c.name && c.group), true);

  /* Leave the stub as the rest of the suite expects to find it. */
  await setOff([]);

  console.log(`\nchecks ${pass + fail}, failures ${fail}\n`);
  ws.close();
  process.exit(fail ? 1 : 0);
})();
