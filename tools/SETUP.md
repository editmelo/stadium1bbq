# Hooking the Sheet up

Start to finish, about ten minutes. Nothing here needs a Vercel account from
Shon — that was only ever needed for the paid email route, which this replaces.

One Sheet does two jobs, and this sets up both at once:

**The leads.** Someone fills in the catering quote or contact form on the
site, a row appears in your Sheet, and Shon gets an email she can reply to
directly.

**This week's menu.** A tab called **This Week** lists everything the pop-up
sells with a Yes/No beside it. Shon sets something to No and the site stops
offering it and refuses to take payment for it, within a couple of minutes.
No one has to touch the website.

Until you're done, nothing breaks. The forms say plainly that they didn't
send and give the phone number, with the customer's answers still on screen,
and the pop-up menu shows everything — exactly as it does today.

---

## Who the email comes from

Apps Script sends as whichever Google account runs the script. While this
Sheet lives in an Edit Me Lo account, every notification Shon gets reads
**from lauren@editmelo.com**, and `mailed-by: editmelo.com`.

Three ways out, best first:

1. **Own the Sheet from Shon's Google account.** Then it is simply her
   address, with nothing to configure and nothing that breaks if Edit Me Lo
   stops being involved. This is the right answer and the only one that
   survives a handover.

   **Share → transfer ownership does not work here.** Both domains are on
   Google Workspace but they are different organisations, and Google only
   moves ownership within one. The way across is a copy, below.
2. **Verify the business address as an alias** on whichever account runs
   the script: Gmail → Settings → Accounts and Import → **Send mail as** →
   add `stadium1bbq@stadium1bbq.com` → confirm from the mail Google sends
   to that address. The script finds the alias on its own and sends under
   it. Note Shon has to be able to receive that confirmation mail.
3. **Leave it.** Mail still arrives; it just looks like it came from the
   agency.

`SEND_AS` at the top of the script decides which address is attempted.
If it is blank, or is not a verified alias on that account, mail goes out
from the account's own address and a line explaining why is written to the
execution log. Nothing silently fails.

> **Reply-To is a different thing and is already correct.** It is set to
> the *customer's* address so Shon can hit reply and reach the person who
> wrote in. If you test the form with your own email, the reply-to is your
> own email — that is the feature working, not a bug.

---

## Moving the Sheet into Shon's account

Google will not transfer ownership between two Workspace organisations, so
the Sheet gets copied into her account instead. Shon has to do steps 2–5
herself, or with you on a screen share while she is signed in.

1. **You:** share the Sheet with `stadium1bbq@stadium1bbq.com` as **Editor**.
2. **Shon:** open it and do **File → Make a copy**, into her own Drive.
   Keep the name. The script, the tabs and the data all come with it.
3. **Shon:** **Extensions → Apps Script** on the copy, to check the code
   came across.
4. **Shon:** **Deploy → New deployment → Web app**. Execute as **Me**,
   access **Anyone**. Deploy, and approve the permissions it asks for.
5. **Shon:** copy the `/exec` URL and send it to you.
6. **You:** put that URL in Vercel as `FORMS_ENDPOINT`, replacing the old
   one, and redeploy. `FORMS_SECRET` does not change — it copied across
   inside the script.
7. **Shon:** run **Stadium 1 BBQ → Set up the Orders tab and Done boxes**
   once on the copy.
8. **You:** check a form submission arrives, then **archive the old
   deployment** on your account so nothing can still write to the old
   Sheet. Two live endpoints is how rows end up split across two files.

Once that is done `SEND_AS` matches the account's own address and the mail
simply comes from her — no alias, nothing to verify.

> **Worth knowing:** a copy does not bring the revision history, and your
> name stays on the old file. If that matters, delete the original once the
> new one is proven.

---

## Decide this first

**Whose Google account owns the Sheet?**

| | Shon's account | Your account |
| --- | --- | --- |
| Who owns the leads | Shon | You, shared with Shon |
| Emails come from | Shon's own account | Your Google account |
| Who can set this week's menu | Shon, straight away | Shon, once you share it |
| Moving it later | — | Needs the script redeployed |

Shon's is better long term. Moving the script between accounts later means
redeploying it, so it's worth a minute of thought now rather than a migration
in six months.

If getting into Shon's Google account is going to hold this up, use your own
and **share the Sheet with her as an Editor** — lead emails still go to her
inbox either way, and she can still set the weekly menu. The only difference
is the address those emails are sent *from*.

---

## 1. Make the Sheet

Go to [sheets.new](https://sheets.new) — that makes a new empty Sheet in one
step. Name it something obvious: `Stadium 1 BBQ — Website`.

You don't need to add any columns or tabs. The script builds them itself: the
lead tabs the first time each form is used, and the **This Week** tab the
first time the site asks what's on the menu.

## 2. Add the script

In the Sheet: **Extensions → Apps Script**.

Delete whatever is already in the editor, then paste in the entire contents
of **`forms-apps-script.gs`** (in this same folder).

## 3. Set the secret

Near the top of the script you'll see:

```js
var SECRET = 'PASTE_THE_SAME_SECRET_YOU_PUT_IN_VERCEL';
```

Generate a long random string and paste it in place of that placeholder. In
Terminal:

```
openssl rand -hex 32
```

Keep it on your clipboard or somewhere safe — you need the identical string
in step 5.

> **Put the secret in Apps Script and in Vercel only.** Never paste it into
> `forms-apps-script.gs` in the repo. That file is in version control, and a
> secret committed there is a secret published.

While you're in there, check the line above it:

```js
var NOTIFY = 'stadium1bbq@stadium1bbq.com';
```

That's where lead emails go. Change it if that isn't the right address.

Hit **Save** (the disk icon).

## 4. Deploy it as a web app

**Deploy → New deployment**.

Next to "Select type", click the gear and choose **Web app**. Then set:

- **Execute as:** `Me`
- **Who has access:** `Anyone`

Click **Deploy**.

Google will ask you to authorise it. It's asking for permission to write to
your Sheet and send email from your account — which is exactly what it does.
You may see an "unverified app" warning because you wrote the script
yourself; click through via **Advanced → Go to (project name)**.

Copy the deployment URL. **It must end in `/exec`.**

> If you see a `/dev` URL, that's the test one — it only works for people with
> edit access to the script and always runs unsaved code. You want `/exec`.

## 5. Tell the website about it

Vercel → the **`stadium1bbq`** project → **Settings → Environment Variables**.

Add both, to **Production**:

| Name | Value |
| --- | --- |
| `FORMS_ENDPOINT` | the `/exec` URL from step 4 |
| `FORMS_SECRET` | the same random string from step 3 |

## 6. Redeploy

Vercel → **Deployments** → the most recent one → **⋯ → Redeploy**.

Environment variables only reach a new build, so skipping this means nothing
changes and it looks broken.

## 7. Check it actually works

Go to the live site's **About** page and send yourself a message through the
contact form, using your own real email address.

Within a few seconds you should see:

- a **"Got it — thank you"** message on the page
- a new row in the **Contact** tab of your Sheet
- an email in whichever inbox `NOTIFY` points at

Hit reply on that email — it should address the customer, not the website.

Then do the same on **Catering** with the quote form, which writes to its own
**Catering Quotes** tab.

Last, open the order section on **Find Us** and then look at your Sheet. A
**This Week** tab will have appeared, with a row for every plate, meat and
side and `Yes` beside each one. That tab appearing is the proof the weekly
menu switch is working.

---

## Using the This Week tab

This is the part Shon uses. Hand her this bit.

Set the **Available this week** column to `No` for anything that's off, and
the website stops offering it within a couple of minutes. Set it back to
`Yes` when it's on again. That's the whole thing.

- Switch off a **side** and it disappears from the dropdowns, but the plates
  still sell with the other sides.
- Switch off a **plate** and its card stays on the page reading "Off the menu
  this week" — so a regular can see it's coming back, rather than wondering
  if it's gone for good.
- Switch off **every meat** and the plates that need one come off by
  themselves. Nothing has to be worked out by hand.
- Switch off **everything** and the order section says there's no pop-up this
  week and points people at catering and the phone.

Two things worth knowing:

**Column A is how the site finds each row.** Renaming an item in column C is
harmless. Editing column A quietly disconnects the switch from the thing it
switches, which is why it's greyed out.

**New items appear on their own.** If something is added to the pop-up menu
on the site, a row for it shows up here the next time the site asks, already
set to Yes. You don't have to keep the two lists in step.

To clear a whole week at once there's **Stadium 1 BBQ → Put everything back
on the menu** in the Sheet's own menu bar. (It appears after you reload the
Sheet once, following the deploy.)

---

## Switching on the Orders tab

Separate job from the Sheet above, and it needs one more thing from Shon.
Do the Sheet first — the Orders tab writes into the same script.

Square's own "payment received" email **cannot** be pointed at an address of
your choosing. It goes to the account's primary address and to full-access
team members, and there is no setting that changes that. This is the way
round it: Square tells the website a payment cleared, and the website writes
the row and sends the email.

**What you need from Shon** (owner-only, same as the access token was):

1. In **developer.squareup.com**, open the application, then **Webhooks →
   Subscriptions → Add subscription**.
2. Name it `Website orders`. URL:
   `https://www.stadium1bbq.com/api/order-webhook`
3. API version: leave it on the newest.
4. Events: tick **`payment.updated`** only. Nothing else is needed, and
   every extra event is more traffic for no benefit.
5. Save, then open the subscription and copy the **Signature key**.

**Then in Vercel** (Settings → Environment Variables), add:

| Key | Value | Type |
| --- | --- | --- |
| `SQUARE_WEBHOOK_SIGNATURE_KEY` | the signature key you just copied | Secret |

Redeploy. That's it — `SQUARE_ACCESS_TOKEN`, `FORMS_ENDPOINT` and
`FORMS_SECRET` are already set and get reused.

**Checking it worked.** Place a real order for a cheap item, pay it, then
refund it in Square. Within a few seconds there should be a row on the
**Orders** tab and an email at the address in `NOTIFY`. If nothing arrives,
Vercel's function logs for `/api/order-webhook` will say which step failed —
a `401` there means the signature key is wrong or the subscription URL
doesn't match what Square is calling.

> **Why `payment.updated` and not `order.created`?** An order exists the
> moment someone clicks through to Square, before any money moves. Only a
> completed payment means food needs cooking, so that's the only thing that
> writes a row. Carts people abandon never show up.

---

## Using the Orders tab

This part is Shon's too.

Every paid website order lands here as a row. **Tick the box in column A**
once it's been handed over — the row greys out so what's left is what still
needs doing.

- **Pickup** says which market the order is for. Ordering for a market
  closes at noon the day before, so nothing lands here that can't be cooked.
- **Items** lists the plates with their sides, exactly as the customer chose
  them.
- **Square payment** is the id, for matching against Square if a customer
  queries something. Nothing needs to be done with it.

Only paid orders appear. There is no "pending" to chase.

**A ticked row goes grey** — text and background both — so what is left
unticked is what still needs doing. Nothing is hidden or deleted; it can
all still be read back.

The same tick box is on the **Contact** and **Catering Quotes** tabs.

If the Orders tab or the tick boxes aren't there yet, run **Stadium 1 BBQ →
Set up the Orders tab and Done boxes** once from the Sheet's menu bar. Safe
to run more than once.

> **Tabs only exist once something makes them.** Running that menu item
> builds all three — **Catering Quotes**, **Contact** and **Orders** —
> empty, with their headers. Before that, a tab nobody has written to is
> simply absent, which looks exactly like the form being broken but is not.

---

## Ordering cut-off times

Internal note — not advertised on the site.

| For | Orders close |
| --- | --- |
| Wednesday market | **Tuesday 12:00 PM ET** |
| Friday lunch delivery | **Thursday 12:00 PM ET** |

The **market** cut-off is enforced by the site: after noon the day before,
the order page rolls to the next published market date and the server
refuses anything still pointed at the old one. The date list lives in
`api/_markets.js` and must match the table on `/find-us` — a test fails if
they drift.

**Friday delivery is built but switched off.** It needs two values nobody
has given yet. Set both in Vercel and it appears on the order page by
itself; leave either unset and customers never see it.

| Key | Value | Type |
| --- | --- | --- |
| `DELIVERY_AREA` | how far Shon will drive, in plain words — e.g. `Marion and Hendricks counties` | Config |
| `DELIVERY_FEE_CENTS` | what delivery costs, **in whole cents**: `1500` is $15.00, `0` is free | Config |

> **`1500`, not `15.00`.** A decimal point is refused outright and the
> service stays off, rather than being read as fifteen cents and giving
> deliveries away. Check the function logs if it will not switch on.

Optionally, `DELIVERY_SKIP_DATES` takes comma-separated `YYYY-MM-DD` dates
for Fridays Shon is not running — a week away, a closure. New Year's Day,
Independence Day, Christmas Eve, Christmas Day and New Year's Eve are
already skipped in code and do not need listing.

What Shon has confirmed (22 Dec 2026), and what the site enforces:

- **Companies only.** Said on the page; not something code can check.
- **Minimum five orders**, counted in plates. The pay button stays disabled
  below five and the server refuses it too.
- Orders close **Thursday 12:00 PM ET** for the Friday, same rule as the
  markets, and it rolls to the next Friday after that.
- Same pop-up plates and prices as the market. Delivery is charged as its
  own line so the customer sees it.
- Square asks for a delivery address on checkout, which it does not do for
  pickup orders. The address arrives with the order in Square.

---

## If something goes wrong

**The page says "not connected yet."** The environment variables aren't
reaching the build. Check both names are spelled exactly as above, that
they're set for Production, and that you redeployed after adding them.

**The page says "that didn't send."** The site reached Google but Google
refused. Nearly always the secret: it must be byte-identical in Apps Script
and in Vercel, with no stray spaces or quotes.

**Nothing arrives but the page says it sent.** Check the Sheet first — if the
row is there, the write worked and it's the email step. Look at **Executions**
in the Apps Script editor for the error.

**Emails stop after a while.** Apps Script allows 100 emails a day from a
personal Gmail account, 1,500 from Google Workspace. Rows keep being written
either way, so no lead is lost.

**The This Week tab never appeared.** It's created the first time the site
asks, which happens when someone opens the order section on Find Us. Open it
yourself, wait a few seconds, then reload the Sheet.

**Something is switched to No but the site still offers it.** Give it two
minutes — the answer is held briefly in two places so the Sheet isn't asked
on every single page view. If it's still wrong after that, check column A of
that row hasn't been edited.

**Everything suddenly shows as available.** That's the deliberate behaviour
when Google can't be reached at all: the site keeps selling rather than
shutting the shop over an outage it can't diagnose. It holds the last known
answer first and only falls back to "everything on" when it has nothing. If
you see this, the Sheet or the deployment is unreachable — check the
**Executions** list in the Apps Script editor.

---

## What's already handled

You don't need to do anything about these.

- **Spam.** A hidden field bots fill in and people never see, plus a limit of
  three submissions a minute per address. Junk is dropped before it reaches
  the Sheet or the inbox.
- **Honesty.** A failed send always says so and gives the phone number. The
  site never claims a message was sent when it wasn't.
- **Reply-To.** Set to the customer, so replying goes to them.
- **Subject lines.** `Catering quote — Maria Tran, 120 guests, Jun 14`, so
  Shon can triage from her phone.
- **Privacy.** The server logs whether a submission was delivered and nothing
  about who sent it.

## If you want to change the form fields

Three places, all of which must agree:

1. the HTML in `catering/index.html` or `about/index.html`
2. `FORMS` in `api/contact.js`
3. `FORMS` in `tools/forms-apps-script.gs`

Then redeploy the script: **Deploy → Manage deployments → edit (pencil) → New
version**. That keeps the same URL, so nothing in Vercel needs changing.

Easier to just ask me.
