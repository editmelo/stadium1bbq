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
