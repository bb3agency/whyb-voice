# Wave 1: public site and sign-in

Looked at on 23 Dec 2026: all 70 addresses of the site map at 1440 and 375 (title, canonical link, every link and jump, headings, overflow, contrast), the menu at 1024 and 375, the calculator and
the price list in use, every step of signing up, signing in, resetting, inviting and the operator's doors, the account pages, failure and not-found pages. The live site was read, nothing sent.

| # | A/B/C | place, width, state | what is wrong, with numbers | cause file:line | fixed in commit, or why not |
|---|---|---|---|---|---|
| i-1 | A | /signup?partner=CODE, all widths, "Continue with Google" or "Sign in" | The partner's code is gone when the person comes back, and it can never be added to an account later: the partner loses the reward | authn/createAccountForm.tsx started Google with no way back; app/c/page.tsx sent on to a bare /signup | 4aad48713 |
| i-2 | B | /signup, an owner who is signed in (every "Get started" on the public pages) | "Tell us about your business" with no word that they have one: the form makes a second business | app/signup/page.tsx SignupForm | 4aad48713: names the business, with a link to it |
| i-3 | B | /signup, signed in with the wrong login (an invited colleague's other Google account) | No way out but the browser's; the form asks them to set up a business nobody wants | app/signup/page.tsx | 4aad48713: how to join a colleague, and Sign out |
| i-4 | B | /signup code step, all widths | A slip in the address is not seen: "If this address is new, a six-digit code is on its way", and no code comes | authn/createAccountForm.tsx | 4aad48713: the address typed is shown |
| i-5 | C | /auth/forgot-password and the operator's, after sending | The same: "If that address has an account" without the address; "Valid once, for 1 hour" names nothing | authn/resetRequestForm.tsx | ee5854a55 |
| i-6 | B | Home, "Already a client" | "Sign in with your email or phone." There is no way to sign in with a phone | marketing/home/closing.tsx:87 | ef5bcdb56 |
| i-7 | B | Home, "How do we get started?" | "You talk to us. We set your business up with you", while the button beside it opens an account in minutes on the live site | marketing/faq.tsx:55 | ef5bcdb56, true whether signing up is open or closed |
| i-8 | C | Home, under the calculator | "The next step is a short conversation", above a "Get started" button that opens an account | marketing/home/cost.tsx:131 | ef5bcdb56 |
| i-9 | B | /roi and Home, the calculator | "Your actual WHYB Voice cost is simply your minutes used": a phone number's monthly fee (₹399 on the live card) and any platform fee are left out and not mentioned | marketing/roiCalculator.tsx:1239 | 777f26791: "Not counted here", from the live card |
| i-10 | B | /pricing, /at-a-glance, jobs, trades, places, integrations, and "What calls cost" in the console | "You pay for talk time only" right under a month that counts one phone number at ₹399 | lib/workedMonth.ts:79 | 777f26791 |
| i-11 | B | /solutions, "Your own tools" | "There is no certified integration with any named CRM", while /integrations describes Zoho CRM, HubSpot and LeadSquared; no link to that page | app/solutions/page.tsx:294 | 777f26791 |
| i-12 | C | /pricing, Clear chosen while it is not open | The same two sentences twice on one card; with Studio chosen the switch says nothing | marketing/rateCard.tsx, app/pricing/page.tsx:235 | 9dc0f507d: "Not open yet" on the switch, why once |
| i-13 | C | /guides/x, /compare/x, /legal/x, an address nobody has | The tab says "WHYB Voice" or "Not found", elsewhere "Page not found" | contentPage.tsx:22 and two pages | 9a41b2f98 |
| i-14 | C | Every not-found and stopped page outside the consoles | No main part, so a screen reader has nothing to jump to | components/failureScreen.tsx:105 | 9a41b2f98 |
| i-15 | C | /solutions, /resources, Home | "callback" beside "Call-backs", the name in the product | three files | ef5bcdb56; the glossary's old address #term-callback works |
| i-16 | C | /auth/reset-password and the operator's | No way back for a person who remembers the password; "Valid once" names nothing | authn/setPasswordForm.tsx | ec524ab4a |
| i-17 | B | /industries, Coaching (tracker 22-16) | The example call says a demo class is booked; the coaching page says agents do not book them | founderLines.json, industryCall.tsx, industries.ts | 1990dd3a7, founder 23 Dec |
| i-18 | C | /auth/sign-in, "Get started" | Drops the partner's code of somebody who came from /signup | app/(auth)/auth/sign-in/page.tsx | fixed by D-1184: the way to sign-up keeps the code |
| i-19 | C | /auth/google/callback, cancelled | Somebody who was signing up is offered "Back to sign-in" only | app/(auth)/auth/google/callback/page.tsx | fixed by D-1184: the page names the partner's link |
| i-20 | B | The live site, three times in the first hour on 23 Dec | Error 522 from the edge: /auth/sign-in once, app.whybvoice.com/version.json once, one script of /status once, which left that page without its status. The next try worked each time, and 80 later requests all did | between Cloudflare and the server | not ours: the server. One came minutes after a release; why is unknown |
| i-21 | C | /pricing | "supplier's" has a straight apostrophe | the server's `registered_buyer_note` | not ours: wording about GST |

Telugu lines and what is drawn beside them that still say a demo class is booked, left as they are: see the report to the lead (tracker 22-16).
