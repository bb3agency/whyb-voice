# Wave 3: public site and every way in, "one product"

Looked at on 23 Dec 2026: all 71 public addresses at 1440 and 375, 24 of them at 768 and 13 at 1920, with their titles, descriptions, canonical links, share pictures, structured data,
headings, links and anchors; the pictures of the console against the console itself, word by word; sign in, sign up, invitation, forgotten and new password, Google and Zoho returns, the page between
signing in and the dashboard, the operator's doors. The live price page and sign-up page were read; nothing was sent.

| # | A/B/C | place, width, state | what is wrong, with numbers | cause file:line | fixed in commit, or why not |
|---|---|---|---|---|---|
| w3h-1 | A | Home, "What happens when someone says stop calling me?"; /resources, "Do-not-call list"; /security, picture | "Not removable by anyone", "Permanent". The owner can restore the number, with a stated reason (`compliance/dnc.py` restore_optout, Do not call page) | marketing/faq.tsx, app/resources, security/mockups.tsx | 0b0793d67, a42a211b0 |
| w3h-2 | B | /pricing, the picture of the billing page | Tabs Overview, Credits, Usage, Statements, and four headings: none of them exists since the pass (Usage, Transactions, Statements) | pricing/billingMockups.tsx | a42a211b0: drawn again from today's page |
| w3h-3 | B | Home, /solutions, /security, /why-whyb-voice, /industries, /roi: the other pictures | About 40 names the console no longer has: "Your endpoints", "Delivery log", "Before you launch", "Review this launch", "What it writes down", "Add variable", "Key points", "Suppressed numbers", List and Board, "Status" for a lead's stage, "Export this view as CSV", `lead.created`; times as "10:42 AM", the console says "10:42 am" | the mockup files | a42a211b0; tests/mockupConsoleWords.test.ts now names the picture to change when the console renames something |
| w3h-4 | B | Home and /solutions, "Follow-up" | "Paste in a list", "you paste the numbers in"; /jobs/campaigns says upload. The console takes an Excel or CSV file | home/whatItDoes.tsx, app/solutions | a42a211b0 |
| w3h-5 | B | /pricing, /roi, /partners, /at-a-glance, /resources | "Billing page", "billing screen", "Usage tab", "Spend cap", "Wallet and credits", "automatic recharge": in the console Credits & billing, spending limit, calling credit, Auto top-up. "An invoice you can check" over a text saying we issue none | five pages | a42a211b0; old addresses of the two glossary words still work |
| w3h-6 | B | /pricing, "Two limits" | Did not say that incoming calls are still answered at the limit, beside a card saying that they stop when credit runs out | app/pricing | a42a211b0 |
| w3h-7 | B | Site header "Open dashboard"; then "Opening your console", "Client console", "Open your console", "Back to your console" | One place, two names. "Console" is now the operator's only, as on the cookie page | 12 files | 861049439 |
| w3h-8 | B | /c with two businesses, and the switch in the sidebar | One role has three names: "Team member", "Team", and "Staff" on the Team page. "Choose an account" beside "Switch business" | app/c/page.tsx, BusinessSwitch.tsx | 861049439 |
| w3h-9 | B | /pricing at 768 | The price table is 16 px wider than its frame and scrolls; "1,666 / min" on two lines | marketing/rateCard.tsx | 7d0456cfe |
| w3h-10 | C | /signup and /auth/sign-in | Cards 512 and 368 px wide: every "Sign in" and "Get started" changes the card's edges | app/signup/page.tsx | e669bc574 |
| w3h-11 | C | /signup | "Work email", "Email address" on every other form; many owners have only their own | authn/createAccountForm.tsx | 24d1d1c6c |
| w3h-12 | C | /c and the console when the session cannot be checked | The page's name for a screen reader is "WHYB Voice WHYB Voice" | authn/sessionGate.tsx | 861049439 |
| w3h-13 | C | /auth/google/callback and the Zoho or HubSpot return, cancelled | The tab still says "Signing you in", "Connecting your account" | two layouts | 861049439 |
| w3h-14 | C | Home at 768, "What it does" | The fifth card stands alone beside an empty place | home/whatItDoes.tsx | 7d0456cfe |
| w3h-15 | C | /jobs/x, /business-types, /trust | Nothing in the header is marked, though /guides marks Resources | lib/site.ts navCovers | 7d0456cfe |
| w3h-16 | C | /security, picture of the campaign check | Read out as "the voice template", which is not drawn | app/security | a42a211b0 |

Held: every link and anchor leads to a page or a part that exists; one title, description and canonical link per page, the social title the same; one h1 and no jump in heading order; nothing wider than
the window; one price everywhere, from the price list. Waves 1 and 2: the partner's code through sign-up, sign-in and back, an expired invitation, and a signed-in person at the sign-in page were
walked again and hold; the rest rests on their tests, which pass.

## Claims for the founder (not changed)

1. Home, last panel: "We build the agent with you", over a button that opens an account where the owner builds it with Pip. True only for those who write to us.
2. Home and /why-whyb-voice: "No six-week ramp, no re-hiring in four months". Two figures without a source, on a site that says it prints none it cannot show.
3. /security, first picture: an "Audit log" with names. The entries are written, but a client has no page that shows them. Build one, or take the picture away?
4. /security, /solutions and the glossary say that outgoing calls need two things (business verified, pledge accepted). Since 17 Nov 2026 the product also asks to confirm the calling numbers, as the
   home page's DLT answer says ("From 17 Nov 2026 you also confirm", a date now past). One wording for all, from whoever answers for compliance.
5. /security and the home page: "which since 27 August 2026 we no longer let you read as processing that stays in the country" is hard to follow. Legal wording.

Legal pages: "callers' personal data" has a straight apostrophe where the site has curly ones; the description of /legal is 169 letters and of the terms 161 (already asked).
