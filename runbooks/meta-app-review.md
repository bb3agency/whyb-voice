# Meta App Review: the answers, the recordings, the reviewer's way in

Approved by the founder on 20 Dec 2026 and typed into our app's own review form the same day
(submission `2421620421784092`, a draft, NOT submitted). Read from that form and from Meta's pages that day: `whatsapp/solution-providers/app-review` (16 Jun 2026),
`resp-plat-initiatives/appreview/tutorial` (30 Jun 2026), `development/release/access-verification`
(23 Oct 2026). Set-up around it: `whatsapp-tech-provider.md`.

## What Meta asks, and where each part stands

| Part of the form | State on 20 Dec 2026 |
|---|---|
| Verification | Done |
| App settings | Done |
| Allowed usage | Both explanations are in. Still missing: the recordings, the test calls and the agreements. For each WhatsApp permission a one-line business description, a written explanation, a recording, one successful API call, and an agreement. `public_profile` needs the agreement only |
| Data handling | Done |
| Reviewer instructions | Text in, Facebook Login answered Yes. Still missing: the demo login. The Website platform `https://app.whybvoice.com/` was added in App settings > Basic to open this section |
| Data protection | Meta shows this only to some apps. Not shown to ours so far |

Three facts that shape the plan:

- **A submission cannot be edited or cancelled once it is in review.** Everything is read once more
  before Submit.
- **Publish only after approval.** A live app may ask anyone, its own admins included, only for
  approved permissions.
- **Access verification is retired.** Meta: "Access Verification is no longer required." One page
  (`embedded-signup/overview`, 11 Dec 2026) still lists it for the 200-a-week limit, so keep our
  console at 10 until WhatsApp Manager > Partner overview shows the higher number.

## 1. Allowed usage

**Business description** (both permissions):

> WHYB Voice gives small businesses in India AI phone agents that answer and make their calls.

**`whatsapp_business_messaging`**

> Each business connects its own WhatsApp Business account to WHYB Voice through Embedded Signup, or
> with its own key. We use this permission to register the business's number, show and update its
> WhatsApp business profile when the business saves it in our dashboard, and send the business's
> approved message templates from the business's own number.
>
> Messages go to people who spoke with the business or were called by it, and who agreed to get
> WhatsApp messages from it. During a call the agent asks whether it may send the details on WhatsApp
> and sends only after the person says yes. Examples: a booking confirmation, requested details, a
> payment link, or a note that the business tried to call. The business chooses each message and
> switches it on in its dashboard. We never message a business's customers from our own account.

**`whatsapp_business_management`**

> When a business connects its WhatsApp Business account, we use this permission to read the account
> and phone number status, subscribe to the account's webhooks, and create message templates for
> Meta's review. The business can write its own templates in our dashboard and see whether each is
> waiting, approved or refused. We also read the number's quality rating, messaging limit and account
> alerts, so the business is told when something needs fixing. We use it only for accounts their
> owners connected, and the owner can disconnect at any time.

**The agreement ticks** ("comply with allowed usage", three of them) are the founder's to approve.

## 2. Data handling

| Question | Answer | Why it is true |
|---|---|---|
| Processors with access to Platform Data? | **Yes**: Hostinger (server and database), Cloudflare (network in front of the app, storage of database backups), Google (the in-dashboard assistant, when the business asks it about its WhatsApp) | `docs/DEPLOYMENT.md`; `/legal/subprocessors`. Access tokens are sealed with our own key before they are stored |
| Who is responsible? | **WHYB VOICE** | The name on the Udyam certificate and on the Meta verification |
| Country | **India** | As above |
| Personal data given to public authorities for national security, last 12 months? | **No** | Confirmed by the founder, 20 Dec 2026 |
| Policies for such requests | All four boxes | Section 5, in force since 20 Dec 2026 |

The form also asks each company's service (all three: IT solutions and services) and countries. Entered:

| Company | Countries | Source, read 20 Dec 2026 |
|---|---|---|
| Hostinger International Ltd. | India, Cyprus, Luxembourg, United Kingdom | Our server is in India. The other three are the contracting companies in its data processing addendum, which names no processing countries |
| Cloudflare, Inc. | USA, UK, Singapore, Australia, Germany, Portugal, France, Japan, Canada, Netherlands, UAE, India, South Korea, Mexico, Malaysia, Sweden, Switzerland | Its sub-processor page, Cloudflare group companies (1 Oct 2025) |
| Google LLC | USA, Ireland, Netherlands, Denmark, Finland, Belgium, Germany, Norway, UK, Taiwan, Japan, Singapore, Malaysia, Chile, India | Its Gemini API terms say "any country in which Google or its agents maintain facilities"; these are the running sites on its data centre page, plus India |

No other company holds a copy: there is no off-site backup (D-927). Add one here if that changes.

## 3. Recordings

Meta's rules: a separate clip per permission; a screen recording, never a picture; 1080p or better;
window at most 1440 wide; English screens; no sound (reviewers do not listen), so captions say what
happens; mouse rather than keyboard. No token, password or personal number may be in the picture.

**Recording 1, `whatsapp_business_messaging`: our dashboard sends, WhatsApp shows it**

Uses Meta's own free test number for our app, `+1 555 637 2144` (phone number ID `1593197113868909`,
account `1892337672122107`), so no SIM and no payment.

1. Before recording, off camera: the founder adds their own WhatsApp number as a recipient on the
   app's **Step 1. Try it out** page and types Meta's code there; makes a system user token as
   Integrations > "Use a key from your provider instead" > Meta describes, and pastes it in the demo
   account.
2. Dashboard > Agents > the demo agent > Actions > Send a WhatsApp message. Show the template.
3. Press **Test**, choose the business's own number, send.
4. WhatsApp Web in the window beside it: the message arrives and is opened.

The same send is the successful API call Meta requires for this permission. One was sent from Meta's
Step 1 page to the founder's own number on 20 Dec 2026 and arrived; the Testing page can take 24 hours to count it.

**Recording 2, `whatsapp_business_management`: a template is made**

Meta accepts WhatsApp Manager for this clip. Our own template form needs an account connected through
Embedded Signup, which waits for a spare number.

1. WhatsApp Manager > Message templates > Create template, on the test account, not on our own one.
2. Name `order_ready`, Utility, English. Body: "Your order from Lakshmi Traders is ready for pickup,
   {{1}}. Thank you." Example: Ravi.
3. Submit, and show it listed.

The call itself is done: the test account's template list was read in Graph API Explorer on 20 Dec 2026
(`1892337672122107/message_templates`). Creating a template in WhatsApp Manager is not a call from our app: read the account's templates once with the same token, so
the Testing page counts a call for this permission. Meta says a test can take up to 24 hours to
appear and is good for 30 days.

**If Meta refuses either clip**: connect a spare number (not on WhatsApp) through our own Connect button
and record both clips wholly in our dashboard. That also settles gate W-4 and the four guide drawings
not yet held against the real window.

## 4. Reviewer instructions

The client sign-in asks for an email and a password, with no code, so a reviewer can get in.
The founder types the password into Meta's form; it is never written here or in a chat.

> Website: https://app.whybvoice.com
> Sign in with the email and password given below. This is a demo business account.
>
> WHYB Voice does not use Facebook Login for signing in. Facebook Login for Business is used only to
> connect a business's WhatsApp account: open Integrations, find "WhatsApp from your own number", choose
> "I'm new to WhatsApp Business", fill in the details and press Connect WhatsApp.
>
> To see whatsapp_business_messaging: open Agents, choose the demo agent, open Actions, open "Send a
> WhatsApp message" and press Test. The message is sent to the demo business's own number.
>
> To see whatsapp_business_management: once a WhatsApp account is connected, Integrations shows Message
> templates, where "Add a template" sends a new template to Meta for review and shows its status.

The demo account must hold no calling credit and no real customer data. Meta asks that the login work
for one year after submission.

## 5. Requests from public authorities: our policy

In force since 20 Dec 2026, adopted by the founder.

1. Every request for a person's data goes to the founder. Nobody else answers one.
2. We check that it is in writing, names the law it relies on, and comes from an authority with that
   power. If we are unsure, we take legal advice first.
3. If it looks unlawful or too wide, we object or ask for it to be narrowed before giving anything.
4. We give only the least that the request lawfully needs.
5. We keep a record of the request, our reply, the legal reason, and who was involved.
6. Unless the law forbids it, we tell the business whose data was asked for.

## Order of work

1. Done 20 Dec 2026: sections 1, 2, 4 and 5 approved.
2. Done 20 Dec 2026: Website platform added, approved answers typed into the draft.
3. Demo account, test number, token. Record both clips. Wait for both calls on the Testing page.
4. Read everything once more with the founder. The founder agrees to the ticks; then Submit.
5. Meta says about 24 hours on average. After approval: publish the app, then one real client connection.
