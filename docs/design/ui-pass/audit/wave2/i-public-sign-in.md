# Wave 2: public site and sign-in, "break it"

Tried on 23 Dec 2026. Public pages: 34 of them (every kind of page) at 320, 768, 1366x650, 1920, 200% zoom and 200% text, without JavaScript, printed, with forced colours. Every script file of the
sign-in page refused one at a time. The calculator with 11 kinds of input in each of 6 boxes. Six forms (sign in, sign up, reset, forgot, invitation, first operator) with 14 answers each: 500, a gateway
page, two kinds of 429, three of 422, 403, 404, 409, a reply cut off, an empty one, a lost one; every button pressed twice with Enter after it: each sent once. The live site was read, nothing sent.

| # | A/B/C | place, width, state | what is wrong, with numbers | cause file:line | fixed in commit, or why not |
|---|---|---|---|---|---|
| w2i-1 | A | /auth/sign-in and the operator's, before the page's script is there (slow phone, or none) | The form is in the server's first paint since the console-entry merge, without a method: Enter sent it as a GET, the password and the address in the URL, the history and the logs | authn/signInForm.tsx, the two forms | 219e15d11 |
| w2i-2 | A | Sign-in, sign-up, /c, /admin: one script file does not arrive (weak signal, a file gone after a release) | "Checking…" for ever, no word, nothing to press: 21 of the 27 files of the sign-in page do it, each alone. Wave 1 saw it happen once on the live /status | nothing ran before the page's own code | 8dd44787a: loaded once more, then a bar with "Load it again" |
| w2i-3 | A | /signup?partner=CODE, "Continue with Google", a new account | Sent on to a bare /signup: the partner's code is lost and cannot be added later (it came back in the merge) | auth/google/callback/page.tsx:72 | d2617904b |
| w2i-4 | A | Home, /pricing, /roi and every page with a price, the price list hanging | Nothing is drawn until the list answers, up to 70 s | lib/api/rateCard.ts fetchPublicRateCard | b5535afc5: 4 s, then the page says the list did not load |
| w2i-5 | A | Setting up a business, the answer lost | "Check whether it did", then the address is taken by the business just made, another one is offered, and a second business is made | lib/api/signup.ts useSignup | e8b940bc2, d70b5d632 |
| w2i-6 | A | Sign-up, code step, 10 minutes later, any code | A new address says "That code has expired", one with an account "did not match": a stranger learns which it is | authn/createAccountForm.tsx | e8b940bc2: one sentence. The server's two codes still differ (`authn/otp.py`, `code_expired`): for the lead |
| w2i-7 | B | /pricing, an odd list | A rate of "0.0000" was printed as "₹0.00 a minute"; a fee that is no amount or half a worked month stopped the page | lib/api/rateCard.ts isRateCard | b5535afc5 |
| w2i-8 | B | Every form of signing in, the answer lost | "Could not connect, so nothing was submitted", of a request the server may have done | lib/authn/problems.ts:252 | e8b940bc2 |
| w2i-9 | B | Reset, change of password, new account, verifying an address: done, answer lost, pressed again | "Used or expired", "not your current password", "that code did not match" | setPasswordForm, passwordRow, createAccountForm, emailVerificationPanel | e8b940bc2: says it may be done, with the way to sign in; an address is checked by itself |
| w2i-10 | B | Sign-in form typed in before the page wakes up | What was typed is wiped at the next draw | authn/fields.tsx AuthField | 219e15d11 |
| w2i-11 | B | /auth/forgot-password, the same early Enter | The email address in the page's URL | authn/resetRequestForm.tsx | 03bcc4c24 |
| w2i-12 | B | Sign-in, sign-up, links from an email, no JavaScript | "Checking…", "Opening your link…", "Loading…" for ever | the two layouts, /invite | 03bcc4c24 |
| w2i-13 | B | Operator's code step, the sign-in has ended meanwhile | "You are signed out. Sign in again." under six boxes: every code is refused, the only way on is called "Use a different email address" | authn/signInForm.tsx | 219e15d11, f425a26e5: back at the password, the address kept |
| w2i-14 | B | A console form, the session ends (idle, or signed out in another tab) | The form goes without a word | useRealmSession.ts, signedOutToast.tsx | d2617904b, f425a26e5: "Anything typed and not saved is gone. Sign in to go back.", for every form, and back to the same page. Nothing typed is kept: the next person at the computer may be another |
| w2i-15 | B | Signed out, then the browser's Back button | A browser that keeps pages whole can show the console with its data again | useRealmSession.ts | d2617904b |
| w2i-16 | B | Another person signs in from a second tab | The first tab goes on drawing the first person's console | useRealmSession.ts | d2617904b: loaded again when the session is next asked about |
| w2i-17 | B | /c, first-run or go-live read hanging | The console opens for up to 140 s, for reads that only choose between two pages | app/c/page.tsx | d2617904b: 4 s each |
| w2i-18 | B | /auth/account and /auth/admin, signed out in another tab, then a save | "You are signed out. Sign in again." under the form, no way there | lib/authn/realm.ts | e8b940bc2: goes to sign-in and says why |
| w2i-19 | B | /auth/admin, half signed in | "Enter the code" leads to the password form | authn/sessionGate.tsx | d2617904b: says "Sign in again" |
| w2i-20 | B | "Accept with Google", cancelled or failed | "Open its link again", though this tab still had the invitation | auth/google/callback/page.tsx | d2617904b: "Back to your invitation"; it leaves the tab's storage at once now, before it stayed until the tab closed |
| w2i-21 | B | /auth/sign-in, "Get started", sent there from a partner's sign-up (wave 1 i-18) | Drops the partner's code | auth/sign-in/page.tsx | d2617904b |
| w2i-22 | B | /auth/google/callback, cancelled while signing up (wave 1 i-19) | Offers sign-in only; the partner's code is gone without a word | auth/google/callback/page.tsx | d2617904b: "Get started", and "Sent by a partner? Open their link again." The code itself cannot come back without the server handing it over or a new item in the browser's storage (question below) |
| w2i-23 | B | Calculator: 3.75 minutes, 150.6 calls, 3.75 days | Shows 3.8, 151 and 4, counts with 3.75, 150 and 3 | marketing/roiCalculator.tsx Control | 8818ed93b |
| w2i-24 | B | /status, a state the page has no words for; an empty list | The page stops; "Everything is working normally." of nothing | status/StatusScreen.tsx | 67a7fcd82 |
| w2i-25 | B | /signup after its account was made, the session cannot be read | "Create your account" again, to a person who has one | app/signup/page.tsx | d2617904b |
| w2i-26 | C | New password of four emoji | "Long enough", then refused by the server | lib/authn/password.ts | 1ac8ef88a |
| w2i-27 | C | A password that is shown, ending in a space | Counted without it: "Use at least 8 characters" under "Long enough" | components/formValidation.tsx | 1ac8ef88a |
| w2i-28 | C | Calculator: words, or Hindi and Telugu digits | The old figure comes back without a word | marketing/roiCalculator.tsx | 8818ed93b |
| w2i-29 | C | /status at 320, a name or a problem's title with a long word | 60 letters make the page 480 px too wide | status/StatusScreen.tsx | d70b5d632 |
| w2i-30 | C | A notice with a word of 60 letters ("You already have ... here") | Runs out of the card at 320 | components/ui.tsx NoticeBox | 7f4b0e949 |
| w2i-31 | C | Forced colours: /pricing, /roi, every emailed code | The chosen voice cannot be told from the other; a slider has no line; the code is drawn twice, over the first box | rateCard.tsx, slider.tsx, otp-input.tsx | b78c2fd09 |
| w2i-32 | C | Credit that lasts one month | "1 months" | app/pricing, app/resources | b5535afc5 |

Held: printing (mock-ups and folded sections are drawn on paper), the not-found page on every host, a wrong or odd return address from Google, Zoho and HubSpot, `?next=` pointing outside, long names in
Telugu, the list of business types failing (offers "Try again", keeps the answers), wave 1's A and B rows but its first (w2i-3). The whole way from a partner's link to a business was walked at
1440 and 375, with one failed try: one business, the partner's code in the request.

Not seen in a browser: a page brought back whole by the Back button (tests only), and the dead page (w2i-2) in Safari and on the live build.

For the lead, not ours:
- Server: `complete_signup` answers `code_expired` for a new address and `invalid_code` for one that has an account. The screen says the same for both now; the API still tells.
- Question: after a cancelled Google sign-up the partner's code could come back if the page kept it in the tab for the round trip. That is a new item in the browser's storage and a line on the cookie page.
  The server could also hand it back on the cancelled return. Until then the page tells the person to open the partner's link again.
- `tests/auditScreens20Dec.test.tsx:141` fails since the agents' area changed `QuestionsToAnswer.tsx`; named to that area in KIT-REQUESTS.
