/* ==========================================================================
   Pop-up ordering — build the order here, pay on Square's page.

   The menu comes from /api/menu so what is on screen is what the server
   will charge. The cart holds ids and choices only; prices shown are for
   the customer's benefit and are worked out again server-side before
   Square is asked for anything.

   With JavaScript off, or if the menu cannot be fetched, the page keeps
   its printed price table and the direct Square link. Nothing here is
   the only way to find out what a plate costs.
   ========================================================================== */

(function () {
  'use strict';

  var root = document.querySelector('[data-order]');
  if (!root) return;

  var menu = null;
  var cart = [];
  /* 'pickup' at the market, or 'delivery' to a company on a Friday. The
     plates and prices are identical; what differs is the date, the
     cut-off, the minimum, and whether Square asks for an address. */
  var mode = 'pickup';
  var busy = false;

  function money(cents) {
    return '$' + (cents / 100).toFixed(2);
  }
  function esc(t) {
    return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                    .replace(/"/g, '&quot;');
  }
  function nameOf(kind, id) {
    var list = kind === 'side' ? menu.sides : menu.meats;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i].name;
    return id;
  }
  function itemOf(id) {
    for (var i = 0; i < menu.items.length; i++) if (menu.items[i].id === id) return menu.items[i];
    return null;
  }

  /* ---- markup ---------------------------------------------------------- */

  /* Anything Shon has switched off for the week simply is not offered.
     A greyed-out option someone can still click is a smaller lie than a
     missing one, but it is still a lie — this cannot be ordered. */
  function optionsFor(kind) {
    var list = kind === 'side' ? menu.sides : menu.meats;
    return list.filter(available).map(function (o) {
      return '<option value="' + esc(o.id) + '">' + esc(o.name) + '</option>';
    }).join('');
  }

  function available(x) {
    return x.available !== false;
  }

  /* Named so a regular can see their usual is off this week rather than
     wondering whether they have misremembered the menu. */
  function soldOutNote() {
    var gone = [].concat(menu.items, menu.meats, menu.sides)
      .filter(function (x) { return !available(x); })
      .map(function (x) { return x.name; });
    if (!gone.length) return '';
    return '<p class="order-soldout">Off the menu this week: ' +
      esc(gone.join(', ')) + '.</p>';
  }

  function cardFor(item) {
    if (!available(item)) return soldOutCard(item);

    /* One select per pick, so two of the same side is just two selects
       set the same way — which is a real order people place. */
    var fields = item.choices.map(function (ch) {
      var label = ch.kind === 'side' ? 'Side' : 'Meat';
      var out = '';
      for (var i = 0; i < ch.pick; i++) {
        var id = 'ch-' + item.id + '-' + ch.key + '-' + i;
        out += '<p class="order-card__field">' +
          '<label for="' + id + '">' + label + (ch.pick > 1 ? ' ' + (i + 1) : '') + '</label>' +
          '<select id="' + id + '" data-choice="' + esc(ch.key) + '" data-kind="' + ch.kind + '">' +
          optionsFor(ch.kind) + '</select></p>';
      }
      return out;
    }).join('');

    return '<article class="order-card" data-item="' + esc(item.id) + '">' +
      '<div class="order-card__head">' +
        '<h3>' + esc(item.name) + '</h3>' +
        '<span class="order-card__price">' + money(item.price) + '</span>' +
      '</div>' +
      (item.blurb ? '<p class="order-card__blurb">' + esc(item.blurb) + '</p>' : '') +
      fields +
      '<button type="button" class="btn btn--ghost order-card__add" data-add>Add to order</button>' +
    '</article>';
  }

  /* Kept on the page rather than removed. Someone who came for wings
     should find out that wings are off, not quietly fail to find them
     and assume the menu changed for good. */
  function soldOutCard(item) {
    return '<article class="order-card is-soldout" data-item="' + esc(item.id) + '" data-soldout>' +
      '<div class="order-card__head">' +
        '<h3>' + esc(item.name) + '</h3>' +
        '<span class="order-card__price">' + money(item.price) + '</span>' +
      '</div>' +
      '<p class="order-card__blurb">Off the menu this week. Back soon.</p>' +
    '</article>';
  }

  /* The Order Online buttons point at Square in the markup, so they work on
     a page with no JavaScript and on a site with no Square credentials set.
     Once ordering is actually live they belong to the cart below instead —
     done here rather than by hand, so there is no switch left to forget. */
  function claimOrderButtons() {
    Array.prototype.forEach.call(
      document.querySelectorAll('[data-order-cta]'), function (a) {
        a.setAttribute('href', '#order');
        a.removeAttribute('target');
        a.removeAttribute('rel');
      });
  }

  /* "Pick it up at the market" means nothing without a date on it, and the
     cut-off is the thing most likely to catch somebody out, so both are
     said above the menu rather than buried in the small print. */
  /* Only drawn when delivery is actually bookable. One service with no
     choice to make should not look like a choice. */
  function modeTabs() {
    if (!menu.delivery) return '';
    var tab = function (key, label) {
      return '<button type="button" class="order-mode__tab" data-mode="' + key + '"' +
        ' aria-pressed="' + (mode === key ? 'true' : 'false') + '">' + label + '</button>';
    };
    return '<div class="order-mode" role="group" aria-label="How you want your food">' +
      tab('pickup', 'Pick up at the market') +
      tab('delivery', 'Friday office delivery') +
      '</div>';
  }

  /* Deliberately says nothing about how many are in the cart. This is
     drawn by render(), but adding a plate only calls paint(), so a
     count here goes stale the moment someone uses it. The pay button
     carries the countdown instead, and it repaints. */
  function deliveryNote() {
    var d = menu.delivery;
    var left = Date.parse(d.delivery.cutoff) - Date.now();
    var soon = isFinite(left) && left > 0 && left <= 36 * 3600 * 1000;

    return '<p class="order-cutoff' + (soon ? ' is-soon' : '') + '">' +
      'Delivered to your workplace on <strong>' + esc(d.delivery.label) +
      '</strong>. Orders close <strong>' + esc(d.delivery.cutoffLabel) + '</strong>.' +
      '<br>Companies only, <strong>' + d.minOrders + ' orders minimum</strong>' +
      (d.feeCents > 0 ? ', ' + money(d.feeCents) + ' delivery' : ', delivery included') +
      '. We cover ' + esc(d.area) + '.</p>';
  }

  function marketNote() {
    if (mode === 'delivery' && menu.delivery) return deliveryNote();
    if (menu.marketClosed) {
      return '<p class="order-cutoff is-closed">' +
        '<strong>Ordering is closed.</strong> The published market dates have run out. ' +
        'Call <a href="tel:+13173321327">(317) 332-1327</a> and Shon will sort you out.</p>';
    }
    if (!menu.market) return '';
    var m = menu.market;
    /* Worked out here rather than served, because /api/menu is cached
       for a minute and "closes soon" should not be a minute stale. */
    var left = Date.parse(m.cutoff) - Date.now();
    var soon = isFinite(left) && left > 0 && left <= 36 * 3600 * 1000;
    return '<p class="order-cutoff' + (soon ? ' is-soon' : '') + '">' +
      'You are ordering for <strong>' + esc(m.label) + '</strong>' +
      (m.note ? ' (' + esc(m.note) + ')' : '') + ', pickup at the market. ' +
      'Ordering for it closes <strong>' + esc(m.cutoffLabel) + '</strong>.</p>';
  }

  /* "Pickup only" under a delivery order is the kind of small wrong
     thing that makes someone doubt the whole page. */
  function legalLine() {
    return mode === 'delivery'
      ? 'Delivered to your workplace &middot; you pay on Square&rsquo;s secure page'
      : 'Pickup only &middot; you pay on Square&rsquo;s secure page';
  }

  function render() {
    claimOrderButtons();

    /* The published market season can run out while Friday delivery
       carries on, so fall to whichever is actually available rather
       than showing a dead tab. */
    if (mode === 'pickup' && menu.marketClosed && menu.delivery) mode = 'delivery';
    if (mode === 'delivery' && !menu.delivery) mode = 'pickup';

    /* No dates left to cook for. Drawing a menu and a pay button over
       that would be a lie the server would then have to refuse. */
    if (menu.marketClosed && mode === 'pickup' && !menu.delivery) {
      root.innerHTML = '<div class="notice">' +
        '<strong>Online ordering is closed for now.</strong> ' +
        'The published market dates have run out. Catering is still open &mdash; ' +
        '<a href="/catering#quote">ask for a quote</a> ' +
        'or call <a href="tel:+13173321327">(317) 332-1327</a>.</div>';
      return;
    }

    /* Everything off means there is no pop-up this week. An empty grid
       beside a cart would read as a broken page. */
    if (!menu.items.some(available)) {
      root.innerHTML = '<div class="notice">' +
        '<strong>Nothing is on the pop-up menu this week.</strong> ' +
        'Catering is still open &mdash; ' +
        '<a href="/catering#quote">ask for a quote</a> ' +
        'or call <a href="tel:+13173321327">(317) 332-1327</a>.</div>';
      return;
    }

    root.innerHTML =
      '<div class="builder">' +
        '<div class="panel">' + modeTabs() + marketNote() + soldOutNote() +
          '<div class="order-grid">' +
          menu.items.map(cardFor).join('') +
        '</div></div>' +
        '<div class="ticket order-cart is-empty">' +
          '<div class="ticket__top">' +
            '<p class="ticket__title">Your order</p>' +
            '<div class="ticket__range" data-total aria-live="polite">$0.00</div>' +
            '<p class="ticket__per" data-count>Nothing added yet</p>' +
            /* Only reachable on phones, where the list is collapsed to keep
               the bar out of the way. CSS hides it on wide screens. */
            '<button type="button" class="cart-toggle" data-toggle ' +
              'aria-expanded="false" aria-controls="cart-lines">Show</button>' +
          '</div>' +
          '<div class="ticket__body" id="cart-lines">' +
            '<ul class="pans" data-lines></ul>' +
            '<p class="ticket__empty" data-empty>Pick something on the left to get started.</p>' +
          '</div>' +
          '<div class="ticket__foot">' +
            '<button type="button" class="btn btn--fire" data-pay disabled>Go to payment</button>' +
            '<p class="ticket__sent" data-status role="status" aria-live="polite"></p>' +
            '<p class="ticket__legal">' + legalLine() + '</p>' +
          '</div>' +
        '</div>' +
      '</div>';
    paint();
  }

  function paint() {
    var lines = root.querySelector('[data-lines]');
    var empty = root.querySelector('[data-empty]');
    var pay = root.querySelector('[data-pay]');
    var count = cart.reduce(function (n, l) { return n + l.qty; }, 0);
    var total = cart.reduce(function (n, l) { return n + itemOf(l.id).price * l.qty; }, 0);

    /* Shown in the total rather than sprung on them at Square. */
    var delivering = mode === 'delivery' && menu.delivery;
    if (delivering) total += menu.delivery.feeCents;
    var tooFew = delivering && count < menu.delivery.minOrders;

    root.querySelector('[data-total]').textContent = money(total);
    root.querySelector('[data-count]').textContent =
      count ? count + (count === 1 ? ' item' : ' items') : 'Nothing added yet';
    empty.hidden = cart.length > 0;
    /* The server refuses a short delivery order anyway. Disabling the
       button here means they find out before they have committed to
       anything, not after. */
    pay.disabled = cart.length === 0 || busy || tooFew;
    pay.textContent = tooFew
      ? (menu.delivery.minOrders - count) + ' more to deliver'
      : 'Go to payment';

    /* An empty cart has nothing to say, so on phones the bar gets out of
       the way entirely rather than sitting over the menu saying $0.00. */
    var panel = root.querySelector('.order-cart');
    panel.classList.toggle('is-empty', cart.length === 0);
    if (!cart.length) {
      panel.classList.remove('is-open');
      root.querySelector('[data-toggle]').setAttribute('aria-expanded', 'false');
    }

    lines.innerHTML = cart.map(function (line, i) {
      var item = itemOf(line.id);
      var bits = [];
      Object.keys(line.choices).forEach(function (key) {
        var ch = item.choices.filter(function (c) { return c.key === key; })[0];
        bits.push(line.choices[key].map(function (id) { return nameOf(ch.kind, id); }).join(', '));
      });
      /* The X sits on the name row so it reads as belonging to the whole
         line, and the choices row is only drawn when there are choices —
         an empty one left a stray gap under plates that have none. */
      return '<li class="pan">' +
        '<span class="pan__name">' + (line.qty > 1 ? line.qty + '&times; ' : '') + esc(item.name) + '</span>' +
        '<span class="pan__price">' + money(item.price * line.qty) + '</span>' +
        '<button type="button" class="order-remove" data-remove="' + i + '" ' +
          'title="Remove from order" ' +
          'aria-label="Remove ' + esc(item.name) + ' from your order">' +
          '<span aria-hidden="true">&times;</span></button>' +
        (bits.length
          ? '<span class="pan__vis"><span class="pan__qty">' +
              esc(bits.join(' · ')) + '</span></span>'
          : '') +
      '</li>';
    }).join('');

    if (delivering && menu.delivery.feeCents > 0 && cart.length) {
      lines.innerHTML += '<li class="pan pan--fee">' +
        '<span class="pan__name">Delivery</span>' +
        '<span class="pan__price">' + money(menu.delivery.feeCents) + '</span>' +
      '</li>';
    }
  }

  function say(text, bad) {
    var el = root.querySelector('[data-status]');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('is-bad', !!bad);
  }

  /* ---- interaction ------------------------------------------------------ */

  root.addEventListener('click', function (e) {
    var add = e.target.closest('[data-add]');
    if (add) {
      var card = add.closest('[data-item]');
      var item = itemOf(card.getAttribute('data-item'));
      var choices = {};
      Array.prototype.forEach.call(card.querySelectorAll('select[data-choice]'), function (sel) {
        var key = sel.getAttribute('data-choice');
        (choices[key] = choices[key] || []).push(sel.value);
      });

      /* Same item with the same choices stacks rather than repeating. */
      var key = item.id + JSON.stringify(choices);
      var existing = cart.filter(function (l) { return l.key === key; })[0];
      if (existing && existing.qty < menu.maxQty) existing.qty += 1;
      else if (!existing) cart.push({ key: key, id: item.id, qty: 1, choices: choices });
      else { say('That is as many of those as one order can hold.', true); return; }

      say('');
      paint();
      return;
    }

    var tab = e.target.closest('[data-mode]');
    if (tab) {
      var want = tab.getAttribute('data-mode');
      if (want !== mode) {
        mode = want;
        /* The cart carries over — it is the same food either way, and
           making people rebuild it to compare would be rude. */
        say('');
        render();
      }
      return;
    }

    var toggle = e.target.closest('[data-toggle]');
    if (toggle) {
      var panel = root.querySelector('.order-cart');
      var open = !panel.classList.contains('is-open');
      panel.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? 'Hide' : 'Show';
      return;
    }

    var remove = e.target.closest('[data-remove]');
    if (remove) {
      var gone = cart.splice(Number(remove.getAttribute('data-remove')), 1)[0];
      /* Said out loud so the change is announced to a screen reader, which
         would otherwise just lose a row with no explanation. */
      say(gone ? 'Took ' + itemOf(gone.id).name + ' off your order.' : '');
      paint();
      return;
    }

    if (e.target.closest('[data-pay]')) checkout();
  });

  function checkout() {
    if (busy || !cart.length) return;
    busy = true;
    paint();
    say('Setting up your payment…');

    fetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        /* Which market this page thinks it is buying for. If the cut-off
           passed while it sat open, the server says so rather than
           quietly selling next fortnight's food as this week's. */
        mode: mode,
        market: menu.market ? menu.market.date : '',
        cart: cart.map(function (l) { return { id: l.id, qty: l.qty, choices: l.choices }; })
      })
    }).then(function (r) {
      return r.json().then(function (d) { return { ok: r.ok, status: r.status, data: d }; });
    }).then(function (res) {
      if (res.ok && res.data && res.data.url) {
        say('Taking you to payment…');
        window.location.href = res.data.url;   /* Square's hosted page */
        return;
      }
      busy = false;
      paint();
      var message = (res.data && res.data.error) ||
        'That did not go through. Please try again.';
      say(message, true);

      /* Something went off the menu while this page was open. The message
         already names it; this brings the page itself up to date so the
         same order cannot simply be sent again. */
      if (res.status === 409) refresh(message);
    }).catch(function () {
      busy = false;
      paint();
      say('Could not reach the server. Please try again.', true);
    });
  }

  /* ---- start ------------------------------------------------------------ */

  /* Can this line still be made? Both the plate and everything chosen on
     it have to be on the menu. */
  function orderable(line) {
    var item = itemOf(line.id);
    if (!item || !available(item)) return false;
    return item.choices.every(function (ch) {
      var list = ch.kind === 'side' ? menu.sides : menu.meats;
      return (line.choices[ch.key] || []).every(function (id) {
        var option = list.filter(function (o) { return o.id === id; })[0];
        return option && available(option);
      });
    });
  }

  /* Re-reads the menu and drops anything in the cart that is no longer on
     it. The query string is there to get past the CDN's copy, which is
     what the page was handed in the first place. */
  function refresh(message) {
    fetch('/api/menu?t=' + Date.now())
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !data.items || !data.items.length || !data.ordering) return;
        menu = data;
        /* The cart survives a market moving on — the food is the same,
           it is the pickup date that changed, and the notice now says so. */
        cart = cart.filter(orderable);
        render();
        /* render() repaints the status line away, so it goes back up. */
        if (message) say(message, true);
      })
      .catch(function () { /* page stays as it is; the message still stands */ });
  }

  function fallback() {
    /* The printed table and the Square link are still on the page, so this
       says what happened rather than pretending to be the menu. Drawing a
       cart that cannot take a payment would be worse than drawing nothing. */
    root.innerHTML = '<div class="notice">' +
      '<strong>Ordering here isn&rsquo;t switched on yet.</strong> ' +
      'The prices above are current &mdash; order through ' +
      '<a href="https://cash.app/$stadium1bbq" target="_blank" rel="noopener">Square</a> ' +
      'or call <a href="tel:+13173321327">(317) 332-1327</a>.</div>';
  }

  fetch('/api/menu')
    .then(function (r) { if (!r.ok) throw new Error('menu'); return r.json(); })
    .then(function (data) {
      if (!data || !data.items || !data.items.length) throw new Error('menu');
      /* The server tells us whether checkout can complete. No credentials,
         no cart — the Square link above still takes the order. */
      if (!data.ordering) { fallback(); return; }
      menu = data;
      render();
    })
    .catch(fallback);
})();
