# Balances, and the warnings about them (D-1168, D-1169)

Admin console > **Money > Balances** shows what is left at every outside service we pay for, the worst
first. `out`, `very low` and `low` are told to the admins; `not known` is not fine, it is a figure
nobody has. Where a figure comes from stands beside it: read from them, told by them, our estimate,
typed by us.

## A warning came

1. Press **Pay** on that service, and pay on its own page.
2. Open its **Details** and press **Check now**. For an estimate, type the top-up (without tax) or
   the balance their page shows: our estimate starts again from it.
3. If calls had stopped, they start again by themselves once the service answers.
4. Cannot pay today? **Stop daily reminders** in Details. It speaks up again when the state changes.

"Key refused" is not about money: save a working key under Keys.

## Who is told

Every admin account, by email, unless they switch it off under **Warn me** on the same page.
WhatsApp goes to the admins who added a number there. One message covers every
service that changed at that moment. `very low` and `out` repeat once a day; `fine again` is said
once. If everybody has switched everything off and calls stop, every admin is emailed all the same.

- A message that did not arrive goes to the same admin the other way within seconds of the report,
  whatever their switches say. "Last warning did not arrive" then shows beside that way.
- A warning about our email service also goes by WhatsApp, and one about WhatsApp also by email.
- The address in `alerts_email` gets the first "out" from the alarm, not twice.
- `service_warning_undelivered` on Alerts: no admin was reached either way after three tries.
  Press **Send me a test** to see which way fails.

## Getting WhatsApp to arrive (once, the founder)

Balances > **WhatsApp set-up** lists what is missing and disappears when nothing is.

1. **Settings.** Platform configuration: WhatsApp provider `meta_cloud_api`, sending number ID and
   business account ID (both in WhatsApp Manager). Keys: the access token of a
   Meta system user with full control of our app and our WhatsApp account, with the permissions
   `whatsapp_business_messaging` and `whatsapp_business_management`.
2. **Number.** It must say Connected in WhatsApp Manager. Register it there once Meta's review of
   the account is done.
3. **Payment method** on our WhatsApp account in Meta. Meta charges for each delivered message.
4. Press **Send to Meta** on Balances. That submits seven messages: a service needs attention, it
   is fine again, the code for a client's own phone, a client has paid, an urgent alarm while our
   email is down, payment received and everyone on a campaign called once (the last two to the
   client). Meta may refuse the code message (code 10) until our account sends more; the others
   go all the same and no warning waits for it. Only those Meta does not hold yet are sent. Review "can take up to 24 hours" (Meta).
5. Type your number under Who is warned and press Save, now or later: no code is asked for.
   Sending starts by itself when Meta approves.

App Review is not needed for this: "if you are using the API for yourself as a Direct Developer,
you do not need Advanced access or app review" (developers.facebook.com/documentation/
business-messaging/whatsapp/solution-providers/app-review, read 20 Dec 2026). Delivery reports may
need the Meta app to be Live: "some webhooks will not be sent if your app is in Dev mode"
(.../whatsapp/webhooks/overview, read 20 Dec 2026). Until it is, a message Meta took and did not
deliver still reads "sent", and the email has gone out beside it.

### The urgent alarm, while our email is down (D-1376)

The same admins get it, on the same numbers. Until Meta approves it nothing goes, and
Operations > Alerts says why. **Send to Meta** submits exactly this:

| | |
|---|---|
| Name | `whyb_system_alarm_v1` (setting `whatsapp_template_system_alarm`) |
| Language | English (`en`, setting `whatsapp_template_locale`) |
| Category | Utility |
| Header | An urgent alarm |
| Body | 🚨 \*Alarm:\* {{1}}<br>👥 \*Who it affects:\* {{2}}<br>🗓️ \*Since:\* {{3}}<br><br>You get this on WhatsApp because our email is not going out. |
| Sample {{1}} | Our call service is not picking up |
| Sample {{2}} | Every client on our own call service: people are connected to silence. |
| Sample {{3}} | 31 Dec 2026, 02:38 pm IST |
| Footer | WHYB Voice system alert |
| Button | Open alerts, to `https://admin.whybvoice.com/admin/ops/alerts` |

Each alarm goes once, whether WhatsApp takes it or not. The message never holds a client's name, a
caller's number or the alarm's detail: those are on the Alerts page.

The words are `apps/api/ops/admin_whatsapp_templates.json`. To change one Meta already approved,
edit it in WhatsApp Manager and here alike, with the same blanks in the same order.

## Checks

- Jobs: `send_service_warning` (from the outbox) and `sweep_service_warnings` (every five minutes).
- `whatsapp_unsent_pages` (every minute); an alarm's own `whatsapp_tried_at` and `whatsapp_sent_at`.
- What reached whom: `outside_service_deliveries` (`status`, `detail`, `arrived_at`; no address).
