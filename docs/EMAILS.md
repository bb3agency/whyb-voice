# Emails: every message the platform sends

**Live (D-933, applied with the WHYB Voice name, D-1127; the look of the site, D-1312).** Part 1
lists every email, Part 2 the senders, Part 3 the words, and how one is built is below. The code is the source of truth for the exact sentences: each
composer is named in Part 1, and `tests/email_wording_test.py`,
`tests/owner_messages_guard_test.py` and `tests/auth_email_html_test.py` render them.

Placeholders: `{Product}` = `apps/api/core/brand.PRODUCT` (WHYB Voice); `{domain}` =
`apps/api/core/console_links.DOMAIN`; `{entity}` = `brand.LEGAL_ENTITY_NAME` ·
`brand.REGISTERED_ADDRESS` (mirrors of `apps/web/src/lib/legal/placeholders.ts`, held equal
by `tests/brand_tokens_test.py`); `{app}` = `https://app.{domain}`; `{business}` = the
client's business name; `{agent}` = the agent's name. A name or domain written into an email
module as a literal is refused by `tests/email_brand_guard_test.py`.

### How an email looks (D-1312)

`apps/api/core/email_layout.py` draws the parts and `product_email` puts them in one order: the
logo, a strip, a word on how things stand (`tag`), the heading, the one thing it is about (an
amount, a person or up to three numbers), at most three short lines, a code, what a caller said, the
facts, one button, a last word. Under the card: the account's dashboard, Help (an email to
`support@{domain}`), the settings where the mail can be switched off, why it came, and who sent it.

- **The strip** (`LOOKS`) says what kind of email it is before a word is read. Good and ordinary news
  stands on the light its page has on the site (`apps/web/src/lib/places.ts`): sign-in on the sea,
  money on green, leads on festival, campaigns on rose, reports on evening, agents on garden. What
  stopped, is about to, or waits for the reader stands on one quiet colour, and so does mail to our
  own team. `product_email` refuses an email that names no look, and nothing is said by the strip
  alone.
- **The pictures** are drawn by `apps/web/scripts/email-pictures.mjs` into
  `apps/web/public/brand/email/`, from `LOOKS`, the site's lights and icons, and the logo's own vector
  drawing. Run it after changing any of them; `tests/email_looks_test.py` holds the files to the list.
- **The logo** is never cut out of a picture and has no rim (founder, 28 Dec 2026). Gmail shows no
  SVG, so it is a PNG drawn from the vector on nothing. UNVERIFIED on a real phone: that the
  one-colour gradient behind it keeps its ground light where Gmail darkens the mail (reported by
  others, not documented by Google).
- **Colours** are the site's (`apps/web/src/app/look.css`), mirrored in `core/brand.py` and held equal
  by `tests/brand_tokens_test.py`. The letters are the reader's own system font: Gmail loads none.
- **The full link** is printed only under a button that is the only way in (invitation, reset, set-up).

---

## 1. Inventory

Sender purposes (Part 2): **SEC** security · **NOT** notifications · **BIL** billing ·
**ALR** alerts · **OPS** operator. Every email carries the Reply-To `notifications_reply_to`
(`support@whybvoice.com`) and has a plain-text part saying what the HTML says.

Every email a person receives is built by `apps/workers/email_render.product_email`. Four do
not use it, and why: O1 and O2 are alarms, which have parts of their own in the same frame
(`core/alert_email.py`, D-790); O4 is sent by the host's scripts, not the app; O5 is a plain-text letter to another
company's support desk.

### Sign-in and account security (`apps/workers/auth_email.py`, words in `apps/workers/email_render.render`)

| # | Email | Trigger | Recipient | Purpose |
|---|---|---|---|---|
| A1 | Sign-in code | password accepted on a realm that asks for a second factor (admin always, D-170) | the person signing in | SEC |
| A2 | Confirm-it's-you code | a signed-in person makes a sensitive change (step-up) | that person | SEC |
| A3 | Email verification code | an address is added or changed on an account | the new address | SEC |
| A4 | Sign-up code | self-serve sign-up (`authn/registration.py`) | the address signing up | SEC |
| A5 | Already have an account | sign-up attempted with an address that has an account | that address | SEC |
| A6 | Password reset | "Forgot password" | the account's address | SEC |
| A7 | Invitation | an owner, or our team, invites somebody | the invitee | NOT |
| A8 | Administrator set-up | the first administrator (`scripts/bootstrap_admin.py`) or an operator added in the console | that administrator | SEC |
| A9 | Account address changed | an operator, or an owner (D-1232), changes a client's billing (notice) address (`workers/account_closure.py`) | the PREVIOUS address | SEC |
| A10 | Billing address code | an owner asks to change the account's billing address (`workers/billing_address_code.py`, D-1232) | the NEW address | SEC |
| A11 | Password changed | a password is reset by link, or changed while signed in (`authn/service.tell_account_changed`) | the login's own address, both realms | SEC |
| A13 | New address code | a person asks to move their own login to another address (`authn/email_change.py`) | the NEW address | SEC |
| A14 | Email change asked | the same, once for each new address | the login's address until then | SEC |
| A15 | Email changed | the code was entered: the login has the new address, other devices are signed out, Google and old reset links no longer work | the address it had | SEC |
| A16 | Address already has an account | somebody asks to move their login to an address that has one | that address | SEC |
| A12 | Google sign-in added | a Google account is linked to a login that existed before (`authn/google._link`) | the login's own address | SEC |

### Account and product (`NOT`)

| # | Email | Trigger | Recipient | Code |
|---|---|---|---|---|
| N1 | Account closed | an account is closed (owner or operator) | billing address + active owners | `workers/account_closure.py` |
| N2 | Account reopened | a closed account is restored before erasure | billing address + active owners | `workers/account_closure.py` |
| N1b | Account suspended | an operator suspends an account (Account state) | billing address + active owners | `workers/account_closure.py` |
| N1c | Suspension lifted | an operator makes a suspended account active | billing address + active owners | `workers/account_closure.py` |
| N1d | Agreements changed | a material revision of an agreement the client accepted, or of a page nobody accepts, is released; one email a week at most, 30 days before it binds (D-1230, D-1361) | billing address + active owners | `workers/terms_notice.py` |
| N3 | Trial started | a free trial begins | billing address | `workers/trial_notices.py` |
| N4 | Trial ending | about a day before the trial ends | billing address | `workers/trial_notices.py` |
| N5 | Free test minutes used | the minutes of a client that has not paid run out before the end date | billing address | `workers/trial_notices.py` |
| N6 | Maintenance planned / changed / started / finished | an operator schedules, amends, opens or closes a window | billing address + active owners | `workers/maintenance.py` |
| N7 | Line notice (healer) | an agent's line is struggling, down, back, its script or voice was changed, or a platform outage (D-701) | billing address + active owners | `workers/healer.py`, `healer/notices.py` |
| N8 | Number held / about to be released / released | a number goes on hold, its release is near, or it is released | billing address + active owners | `workers/number_holds.py` |
| N9 | Weekly knowledge digest | weekly, per agent with enough calls | billing address | `workers/kb_aggregation.py`, `kb/insights.render_digest` |
| N10 | Business verification approved / rejected | an operator decides a KYC review (D-932) | billing address + active owners | `workers/kyc_notices.py` |
| N11 | Daily summary (D-944) | once a day at 20:58 IST (or 08:02 IST for the day before, D-1048), only for an account whose owner turned it on, and not on a day with nothing in it | billing address + active owners | `workers/owner_digest.py`, `notifications/daily_summary.py` |
| N12 | Campaign archived / deleted by our team | an operator archives a client's campaign or deletes a draft one (F-10) | billing address + active owners | `workers/campaign_archive_notice.py` |
| N16 | Event destination paused | a client's server kept refusing the events we sent, so we stopped sending to it (D-1049) | billing address + active owners | `workers/webhooks_breaker.py` |
| N20 | API key about to stop | a working API key used in the last 30 days lapses within 14 days, and again within 3 | billing address + active owners | `workers/api_key_expiry.py` |
| N17 | Next step for a new number | an operator presses for the client's turn: start, one more certificate, confirm, choose who answers, move callers (D-1117) | billing address + active owners | `workers/new_numbers.py` |
| N23 | The answer to a client's number approval (D-1421) | the phone company approves, suspends or lets lapse a client's papers, where no step of its own (N17) tells it; once for each change | billing address + active owners, and by WhatsApp | `workers/papers_news.py` |
| N18 | Complaint about a call | the phone company forwards a complaint against the client's number | billing address + active owners | `workers/carrier_complaints.py` |

### Billing (`BIL`)

| # | Email | Trigger | Recipient | Code |
|---|---|---|---|---|
| B1 | Platform fee due / reminder / outgoing paused | monthly fee issued; reminder; grace ends unpaid | billing address | `workers/billing.py` |
| B2 | Low credit / credit run out | wallet crosses the low or empty level | billing address | `workers/wallet_alerts.py` |
| B3 | Credit lapsing | a credit lot nears its lapse date | billing address | `workers/credit_expiry.py` |
| B4 | Auto-recharge started / done / failed / switched off | the auto-recharge flow | billing address | `workers/razorpay_jobs.py` |
| B4b | Payment received | a payment by card or UPI is credited, or our staff record a bank transfer (D-1300) | billing address | `workers/razorpay_jobs.py` |
| B9 | Statement ready | a closed month's statement is issued (`workers/invoices.py`, D-1300); one email however many months were caught up on | billing address | `workers/razorpay_jobs.py` |
| B5 | Mandate approved / ended | the card or UPI mandate is confirmed or ends | billing address | `workers/razorpay_jobs.py` |
| B6 | Complimentary credit / made a paid account | a super admin grants credit or converts a trial | billing address | `workers/comp_notices.py` |
| B7 | Calling rates changing | the rate card changes for this client | billing address | `workers/rate_card_notice.py` |
| B4e | Payment corrected (D-1375) | one of us corrects a bank transfer we recorded, down or up; once for each correction | billing address | `workers/razorpay_jobs.py` |
| B8 | Dispute decided (won / lost / closed) | the first won, lost or closed outcome of a payment dispute (D-932) | billing address + active owners | `workers/razorpay_jobs.py` |
| B10 | Offer for a committed amount / commitment ended (D-1326) | an operator makes an offer, or ends a commitment | the account's alert address | `workers/commitments.py` |

### Call, lead and team alerts (`ALR`)

| # | Email | Trigger | Recipient | Code |
|---|---|---|---|---|
| L1 | Hot lead | a call makes its lead hot or matches the agent's rule (2-minute SLO, D-967) | billing address, unless it is also a team address told about the call | `workers/notifications.py` |
| L2 | Caller needs your team | the same calls as L1, to the team half of the hot-lead list | every verified team address | `workers/team_alerts.py` |
| L3 | Caller-alert address code | a team contact address is added (SEC sender: it is a code) | that address | `workers/team_alerts.py` |
| L4 | Nobody answered an urgent caller (D-1380) | an urgent caller was put through and nobody picked up, or the talk ended within seconds | billing address + active owners; the verified team addresses get L2 | `workers/handoff_messages.py` |
| N21 | Everyone called once (D-1315) | a running campaign has nobody left uncalled and goes on trying the rest, once for each run, unless the owner switched its email off in Alerts; held by quiet hours and folded by the daily limit. A campaign that ends at the same moment sends N13 instead | billing address + active owners | `workers/campaign_round.notify_campaign_first_round` |
| N22 | People given to you to call (D-1413) | somebody shares a campaign's people with a member, or gives them one person; once for each time, with how many and a link, and nothing of the people | that member, unless they gave them to themselves | `workers/people_given.tell_people_given` |
| N13 | Campaign finished (D-1048) | a campaign completes, unless the owner switched its email off in Alerts; held by quiet hours and folded by the daily limit | billing address + active owners | `workers/notifications.notify_campaign_finished` |
| N19 | Planned campaign not started (D-1217) | a planned start is refused at its time (once per planned start, not on each retry), and once more if we give it up; not for a repeat with nobody new to call, nor when the owner switched it off in Alerts; held by quiet hours and folded by the daily limit | billing address + active owners | `workers/notifications.notify_campaign_not_started` |
| N14 | Alerts that waited (D-1048) | quiet hours end, or the day ends after the daily limit was reached, with alerts held | billing address + active owners | `workers/notifications.release_held_alerts` |
| N15 | Sample alert (D-1048) | a person presses Send me a sample email in Alerts | that person's own address | `workers/notifications.send_alert_sample` |

### Operator (`OPS`, to our own team, and O5 to a vendor)

| # | Email | Trigger | Recipient | Code |
|---|---|---|---|---|
| O1 | Alarm: [whyb/{env}/{service}] Action needed / Still open: {headline} ({code}) | an `alert()` classed as needing action (D-790) | `alerts_email` | `core/alerting.py`, `core/alert_email.py` |
| O2 | Alarm over: [whyb/{env}/{service}] Quiet: {headline} ({code}), or Cleared: when the condition itself reported that it works again | an episode stays quiet for an hour, or reports recovery | `alerts_email` | `workers/alerts.py` |
| O3 | Complimentary grant made | a super admin grants credit, or a partner reward is paid | every super admin | `workers/comp_notices.py` |
| O7 | A service is running out, has run out or is fine again | `ops/service_changes` owes it | every admin with email on | `workers/service_warnings.py` |
| O4 | Backup alarms | the host's backup checks fail | `/etc/whyb/alerts.env` | `scripts/backup/`, not the app transport |
| O5 | Erasure request to a voice platform: Data deletion request: {n} calls / agents | an erasure reaches calls or agents an engine we removed may hold (Bolna, D-1408), which deletes only on a written request; at most once per task, its own ids only | Bolna's support address (`processor_erasure.MANUAL_ERASURE_ADDRESSES`) | `workers/engine_erasure_requests.py` |
| O9 | A client asks us for anything else (D-1225) | a client presses an "Ask us" and says yes | every super admin and admin | `workers/client_requests.py` |
| O8 | Call mistakes the healer could not settle (D-1224) | an item opens on Call mistakes, or a script's opening causes one; one email for all that are new that hour | every super admin and admin | `workers/mistake_notices.py` |
| O10 | A client signed up (D-1301) | a person opens a business on the sign-up page; at most 20 in an India day | every super admin and admin | `workers/team_news.py` |
| O11 | A payment dispute ended: won, lost or closed (D-1301) | the outcome the client is told of in B8 | every super admin and admin | `workers/team_news.py` |
| O12 | A client paid, for credit or a monthly fee (D-1308) | a payment online is credited, once for each; not a bank transfer one of us recorded | every super admin and admin, and by WhatsApp (credit only) to those who switched it on under Warn me | `workers/team_news.py` |
| O13 | A client accepted or refused an offer (D-1326) | the client answers in Billing | every super admin and admin | `workers/commitments.py` |
| O14 | A client's papers need us (D-1421) | the phone company turns down, suspends or lets lapse a client's papers, or would not take them; once for each filing | every super admin and admin, and by WhatsApp | `workers/team_news.py` |
| O6 | A client asks for more calls at once | a client asks from its Numbers page | every super admin and admin | `workers/call_line_requests.py` |

### Not sent

Welcome and onboarding, agent published, number bought, refunds, Pip job finished, WhatsApp
connection events, account erasure completed, sign-in from a new device. A new one is built
with `product_email`, names its purpose, and is added here and to
`tests/email_senders_test.py`.

---

## 2. Senders

`whyb_shared.config.EmailPurpose` and `email_sender()` pick the address; every
`get_transport(purpose)` call names its purpose and `tests/email_senders_test.py` holds each
module to the table above.

**One mailbox, `support@whybvoice.com`, for every sender and every reply (founder, 12 Dec
2026).** It is the default of `notifications_from`, the other four settings stay unset, and an
unset purpose sends from `notifications_from`. What tells the mails apart in an inbox is the
display name.

| Purpose | Setting (ops console, live) | Value | Sent as |
|---|---|---|---|
| SEC | `sender_security` | unset | WHYB Voice <support@whybvoice.com> |
| NOT | `notifications_from` | `support@whybvoice.com` (default) | WHYB Voice <support@whybvoice.com> |
| BIL | `sender_billing` | unset | WHYB Voice Billing <support@whybvoice.com> |
| ALR | `sender_alerts` | unset | WHYB Voice Alerts <support@whybvoice.com> |
| OPS | `sender_operator` | unset | WHYB Voice Ops <support@whybvoice.com> |

- **Display names** are `core/transport.SENDER_NAMES`, built from `brand.PRODUCT` and sent by
  both the Resend and the SMTP transport. They are not typed into a setting; an address
  configured with a name of its own keeps the address and is sent under ours.
- **A purpose can still be given its own address** from the ops console, without a deploy.
- **DNS:** none beyond the domain itself. Resend: "Once a domain is verified in your Resend
  account, you can send from any email address at that domain"
  (resend.com/docs/knowledge-base/how-do-I-create-an-email-address-or-sender-in-resend, read
  29 Oct 2026). The domain is verified once (SPF, DKIM, DMARC).

---

## 3. Wording

Rules: subject says what happened, specific and short; first line says what happened, second
what to do; one button; no exclamation marks; no vendor names (D-679); never another
product's wording. Every legally required and security sentence is kept. Amounts are in
`display_inr` form and times name IST.

**Frame** (`email_render.product_email`): logo, heading, up to 3 lines, then whichever of these
the email has: a code, facts, a longer detail (a call's summary, a week's counts), a button, a
tinted note. Footer: the reason line, `{entity}`, and for mail a person can switch off a link to
Notification settings (`{app}/c/{slug}/settings/alerts`).

Footer reason lines:
- SEC: "You got this because someone used this email address on {Product}."
- NOT, and B8: "You got this because you own {business} on {Product} or handle its billing."
  Both halves, because these go to the owners and to the billing address.
- BIL: "You got this because you are the billing contact for {business} on {Product}."
- L1, L2: "You got this because this address receives alerts for {business}." L1 adds the
  settings link; L2 does not, because a team address may have no sign-in.
- N11, N13, N14, N15, N19, N21, A7, A8, A9 and L3 say their own reason.
- O3, O6, O9: "You got this because you are an administrator of {Product}."

### Security

| # | Subject | Heading | Lines | Button | Note |
|---|---|---|---|---|---|
| A1 | Your {Product} sign-in code | Your sign-in code | Enter this code to finish signing in. | (code; expires in 10 minutes, works once) | It is sent only after the password was entered correctly, so someone may know it. Do not share the code; change the password. |
| A2 | Confirm it's you | Confirm it's you | Enter this code to confirm the change you asked for. | (code) | It is sent only from a signed-in session, so someone may be using the account. Do not share the code; change the password. |
| A3 | Confirm your email address | Confirm your email address | Enter this code in {Product} to confirm this address is yours. | (code) | You can ignore this email. Nothing changes without the code. |
| A4 | Your {Product} sign-up code | Finish creating your account | Enter this code to finish creating your {Product} account. | (code) | You can ignore this email. No account is created without the code. |
| A5 | You already have a {Product} account | You already have an account | Someone tried to sign up with this address. Nothing new was created. Sign in as usual, or choose a new password. | Choose a new password | Works once, expires in one hour. Your account and password have not changed. |
| A6 | Reset your {Product} password | Reset your password | Choose a new password with the button below. | Choose a new password | Works once, expires in one hour. If you didn't ask, your password has not changed. |
| A11 | Your {Product} password was changed | Your password was changed | The password for your {Product} account was changed. Every other device was signed out. If this was you, there is nothing to do. | Choose a new password (the page that asks for a link; the email carries no key) | If this wasn't you, choose a new password straight away and reply to this email. |
| A12 | Google sign-in was added to your {Product} account | Google can now sign you in | Someone opened your {Product} account with the Google account for this email address. That Google account can sign in to it from now on. If this was you, there is nothing to do. | (none) | If this wasn't you, change the password of that Google account first, then reply to this email. |
| A8 | Set up your {Product} administrator account | Set up your administrator account | You have an administrator account on {Product}. Set a password to finish. | Set your password | Works once, expires in one hour; if it expires, ask for another. |
| A9 | Your {Product} notice address changed | Your notice address changed | Account notices for {business} now go to a different address, so this is the last one sent here. | (none: the reader may no longer have access) | Reply or telephone us straight away; we will change it back and check who asked. Neither address is named. |
| L3 | Your code for caller alerts | Confirm this address | Someone at {business} added this address. Enter this code in Settings, Alerts. | (code; expires in 30 minutes) | You can ignore this email. Nothing is sent here without the code. |
| A13 | Confirm your new email address | Confirm your new email address | Enter this code in {Product} to sign in with this address from now on. | (code; expires in 10 minutes, once) | Didn't ask for this? You can ignore this email. Nothing changes without the code. |
| A14 | Someone asked to change the email of your {Product} account | Your sign-in email is about to change | Someone who knows your {Product} password asked to move your login from this address to another one. If this was you, there is nothing to do. | Choose a new password (the page that asks for a link; the email carries no key) | If this wasn't you, choose a new password now. That signs everybody out, and your email stays as it is. |
| A15 | The email of your {Product} account was changed | Your sign-in email was changed | Your {Product} account now uses another email address. This one no longer signs in to it, and every other device was signed out. If this was you, there is nothing to do. | (none) | If this wasn't you, reply to this email straight away. |
| A16 | You already have a {Product} account | You already have an account | Someone asked to use this address for another login. Nothing was changed, because this address has an account already. If this was you, sign in with this address, or use a different one. | (none) | If this wasn't you, you can ignore this email. |
| A10 | Your code for the billing address | Confirm this billing address | An owner of {business} asked to use this address for its invoices, receipts and account emails. Enter this code in Settings. | (code; expires in 30 minutes) | You can ignore this email. Nothing changes without the code. |

### Account and product

| # | Subject | Heading | Says | Button |
|---|---|---|---|---|
| A7 | {inviter} invited you to {business} on {Product} | Join {business} | Who invited them; set a password to start. Works once, for 72 hours. An invitation from our own team names the business alone. Both names are cut to 60 characters. | Accept the invitation |
| N1 | Your {Product} account is closed | Your account is closed | What has stopped; the erasure date and how to reopen or get a copy before it, or that no erasure is scheduled; the unused credit that is lost and not paid back, where there is any (D-1375); the operator's reason; what happens to rented numbers. | (none: nobody can sign in, so a reply is the way back) |
| N2 | Your {Product} account is open again | Your account is open again | The team can sign in, agents can be published and answer again, the erasure is cancelled; what came back paused and where to start it again; what the closing ended for good. | Open your dashboard |
| N1b | Outgoing calls are stopped on your {Product} account | We have stopped your outgoing calls | What stopped, that incoming calls are still answered, the operator's reason, reply to put it right. | Open your dashboard |
| N1c | Your {Product} account can call out again | Your outgoing calls are back on | The suspension is lifted; running campaigns carry on by themselves. When something else still stops outgoing calls, the subject is "We lifted the suspension on your {Product} account" and it says what. | Open your dashboard |
| N3 | Your free trial has started | Your trial has started | How long it runs and until when; what is free; what happens after. An account that has not paid is told its trial is test calls only, and how to go live. | Add credit, or Open your dashboard for an invoiced account |
| N4 | Your free trial ends in about a day | Your trial ends soon | The end time; what happens to calls then. | as N3 |
| N5 | Your free test minutes are used | Your test minutes are used | The minutes used, that the trial has ended, how calls carry on. | as N3 |
| N6a | Planned maintenance on {date} | Planned maintenance | From when to when, why, that callers are still answered, that campaigns resume where they stopped, that nothing is deleted. | See live status (`https://status.{domain}`) |
| N6b | Planned maintenance has changed: {date} | Planned maintenance has changed | as N6a, with the new times | See live status |
| N6c | Maintenance has started | Maintenance has started | as N6a, until about when | See live status |
| N6d | Maintenance is finished | Everything is back | The dashboard is available again and campaigns resumed. | Open your dashboard |
| N7 | (the headline from `healer/notices`) | same | What happened · What we did · What you need to do (D-701) | See what happened |
| N8a | Calls to your number have stopped | same | Why; the day each number is given up, named by its agent; that it cannot come back; how to keep it. | Add credit (none on a closed account: reply to reopen) |
| N8b | Your number will be released on {date} | Your number will be released | as N8a, marked as a reminder | as N8a |
| N8c | We released your phone number | Your number was released | Why, which, that it cannot come back, no more rent. | Open phone numbers (none on a closed account) |
| N9 | What your callers asked last week | What your callers asked | `render_digest`'s text unchanged: counts only, checked by `assert_text_carries_no_call_content` before it is framed. | Add answers |
| N10 | Your business is verified · We could not verify your business | same | Approved; or the reviewer's reason and to send it again. | See what is next · Fix and send again |
| N11 | Since yesterday evening: {n} calls answered, {n} new leads (Today: the first time, Yesterday: in the morning). It names what it covers; a later call is in the next one | Your day on the phones | Three numbers: answered, missed, new leads. How many reached the goal; call-backs waiting. Facts: spent today, cost per lead, up to three people at the goal stage with their whole number (D-1364). | Open your dashboard |
| N12 | We archived your campaign “{campaign}” · We deleted your draft campaign “{campaign}” | without the name | What happened, what was kept, why. | Open campaigns |
| N21 | Everyone on your campaign has been called once | Everyone has been called once | Its name, and how many are called again, up to how many calls each. Three numbers: called, answered, call-backs. Facts: calls made, new leads, to call again, asked not to be called. | See the results |
| N13 | Your campaign finished | same | Its name; three numbers: called, new leads, reached the goal (or call-backs, where it has none). | See the results |
| N19 | Your planned campaign has not started · Your planned campaign did not start | same | Which campaign and when it was due; what to do, and until when we keep trying. | Open the campaign |
| N14 | While you were away: {n} alerts · {n} more alerts that waited | Alerts that waited | Each one, up to ten, then how many more. | Open your dashboard |
| N15 | Sample alert from your AI agent | This is a sample | No call happened and nobody is waiting. | Open your alert settings |
| N16 | We paused sending to {destination} | same | Since when, that nothing is lost, how to resume. The destination is named by host only. | Open Integrations |
| N20 | Your API key “{key}” stops on {day} | “{key}” stops working on {day} | What stops that day, that Renew keeps the same key, that an unused one can be left. | Open API keys |
| N17 | Your business needs a new phone number · One more paper for your phone number · Your new phone number is here · Choose who answers your new number · Your new number is answering | same | The one thing to do now, and our team's note when there is one. | Start · Send it · Confirm it · Choose who answers · Move your callers |
| N18 | Someone complained about a call from your number | Someone complained about a call | Which number and day, that we stopped calls to them, the proof we need and by when. The complainant's number is not in the mail. | See it |

### Billing

| # | Subject | Heading | Says | Button |
|---|---|---|---|---|
| B1a | Your platform fee for {month} is due | Platform fee due | The amount large, pay by, separate from calling credit, incoming calls keep being answered. | Pay now |
| B1b | Reminder: platform fee due {date} | Platform fee still unpaid | Outgoing calls pause then unless it is paid. | Pay now |
| B1c | Outgoing calls paused: platform fee unpaid | Outgoing calls are paused | They resume as soon as it is paid; incoming calls continue. | Pay now |
| B2a | Your calling credit is low: {balance} left | Your credit is running low | What is left, as a tag; about how many minutes on each voice quality; what stops at zero. | Add credit |
| B2b | Your calling credit has run out | Your credit has run out | Tag: Calls stopped. Agents neither answer nor call; what callers hear; calls start again with credit. | Add credit |
| B3 | Some of your credit lapses on {date} | Some of your credit lapses soon | The amount large, date, not refunded, oldest credit is used first. No amount in the subject (lock screens). | See your credit |
| B4a | Topping up your balance: {amount} | Top-up in progress | Why, the bank's notice before money is taken, one to two days, how to stop it. | Open billing |
| B4b | Payment received: {amount} | Payment received | The amount large, "Added"; the balance now and when it was paid, or for a bank transfer when we recorded it and the day it was paid if we know it; what comes next, if anything. On a closed account: the money arrived, reply to have it returned, and no button. | See the receipt |
| B9 | Your statement for {month} is ready | same | What it lists; it can be printed or saved as a PDF. | Open the statement |
| B4c | Your automatic top-up didn't go through | Your top-up did not go through | The balance has not changed; add credit or check the payment method. | Add credit |
| B4d | Auto top-up is off | same | The reason, and how to turn it on again. | Open billing |
| B4e | Payment corrected: {was} to {now} | We corrected a payment | The right amount large, with what it was; the balance; the day it was paid or recorded; what comes next, if anything. | See your credit |
| B5a | Automatic top-ups approved | Your payment method is approved | Approval does not switch auto-recharge on; the owner turns it on and chooses amounts. | Open billing |
| B5b | Your automatic top-up approval has ended | Automatic top-ups are off | The reason; approve again to keep the balance topped up. | Open billing |
| B6a | {amount} of credit added to your account | Credit added | A gift: no payment was taken and nothing is owed. Amount and balance. | Open your dashboard |
| B6b | Your {Product} account is now a paid account | You are on a paid account | No payment was taken; trial limits are lifted; any credit given with it. | Open your dashboard |
| B7 | Your calling rates change on {date} | Your rates are changing | Credit already bought is NOT affected; the new rate of every pack on each voice; today's rates until then. | See your credit |
| B8 | Your payment dispute is resolved (or closed) | same | The bank's decision, what happened to the held credit, the balance, whether outbound calls are back. | See your credit |
| B10 | Your offer from {Product} is ready / Your commitment has ended | Your offer is ready / Your commitment has ended | Offer: the monthly amount, the price of a minute on each voice, the day it closes. Ended: what credit costs from now on. | See your offer / Open Billing |

### Call and lead alerts

| # | Subject | Heading | Says | Button |
|---|---|---|---|---|
| L1 | {the call's outcome}: a call your AI agent flagged · A call your AI agent flagged for you (prefixed "Test call: " for the business's own test calls) | Someone is waiting for you (Your test call was flagged; {Booking} cancelled on a call, which is the subject too, when that is all the call came to, D-1370) | The person: name and whole number (D-1364). The redacted summary; the stage by the business's own name; why. | Open the lead |
| L2 | A caller needs your team: {agent} (Cancelled on a call: {agent}) | A caller needs your team (Cancelled on a call) | The person: name and full number. Which agent asks; the redacted summary; time, reasons, what the agent noted. | Open the call |

Both carry the person's whole number, written as the screens write it, so whoever reads the mail
can ring them, and a redacted summary (`redact()`): a number said on the call stays hidden. The
hot-lead mail goes to the billing address, which no role check stands behind; that is the cost
accepted in D-1364. Each team address was verified by its owner. The caller's name and the summary are untrusted text: neither can become a link or
the button.

---

## 4. Unsubscribe headers (RFC 8058)

Not built. Gmail's sender guidelines (support.google.com/a/answer/81126, read 29 Oct 2026)
require one-click unsubscribe for "Marketing messages and subscribed messages" from senders
above 5,000 messages a day to Gmail; the page does not address transactional mail. Of the
emails above N9 (weekly digest) and N11 (daily summary, which the owner switches on and off
on Notification settings; its footer links there) are subscribed periodic messages. There is
no per-person email preference store to honour an unsubscribe, so a `List-Unsubscribe` header
would promise something nothing records. What it needs: a per-recipient opt-out row
(tenant-scoped, RLS, one migration), a signed one-click `POST` endpoint on the api, the digest
worker reading the row, and `Transport.send` gaining optional headers. Security, billing and
alert mail stay without it.
