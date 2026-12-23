# 20-sign-in

97 rows. Seen on 3071 at 1440 and 375 (many at 1024 too): reset, invitation, bootstrap, Google and /oauth landings, all of sign-up, both account pages, step-up, "Still there?", not-found, failure page, /c. Preview copies of about 00:28 to 00:50, 23 Dec.
Second round (preview copies of 01:19 to about 01:40): both sign-in pages with their code steps, both account pages' sign-outs and the stay-signed-in switch with a failing server, both new sign-out screens. The first findings were not judged again.

## Not right
| row | verdict | what is seen now, width and state | file:line | what is still to do |
|---|---|---|---|---|
| 20-22 | half fixed | A failed read now says "Not loaded". A person with no business (server answers 403) still gets a green "Verified" with no address, 1440 and 375. The operator page has the same gap when its address read fails (code only: no `unread` is passed) | app/(auth)/auth/account/page.tsx:142; app/(auth)/auth/admin/page.tsx:116-121; components/authn/accountSections.tsx:68-79 | Never a pill without an address: "Not loaded", in both realms |
| 20-12 | half fixed | "Not loaded", "The list did not load." and "Try again" are there. After pressing "Set up my business" the error turns into "Choose the kind of business you run.", over a list with nothing to choose, 1440 and 375 | app/signup/page.tsx:652-658 | Keep "The list did not load." while the list is missing |
| 31-3 | half fixed | "I have confirmed it already" now sends the same answers again. Refused again: the same screen stands and nothing is said or announced, 1440 and 375. "Not right now", "Try again" refused again is built the same way (code only) | app/signup/page.tsx:270-292, 197-262, 328-332 | One line after a second refusal: "Not confirmed yet." / "Still busy." |
| 31-1 | half fixed | Focus arrives in every place seen or tested. Left: the account email code, once verified: the form goes and nothing takes focus (code only) | components/authn/accountSections.tsx:80-111 | Focus the email row when it turns to "Verified" |
| 01-81 | half fixed | "Remove number" is on the row. The gap to Cancel still differs: about 19px in the mobile form (Next, Cancel), about 8px in the password form, 1440 and 375 (measured on the pictures) | components/authn/mobileNumberRow.tsx:175; components/authn/passwordRow.tsx (`gap-2`) | One gap in both |

## New
| number | A/B/C | place | what is wrong | cause | smallest right fix |
|---|---|---|---|---|---|
| N20-1 | B | /auth/account, email not verified, press "Verify"; 1440, 1024, 375 | The pressed button is taken away and focus falls to the page body; "Email me a code" appears unannounced | components/authn/accountSections.tsx:97-109 | Focus "Email me a code" when it appears |
| N20-2 | C | Reset password, blocked password refused, 375 | "New password" turns red, but focus stays in "Type it again". Sign-up puts it in the red box | components/authn/setPasswordForm.tsx:159-171 | Focus the refused box |
| N20-3 | C | Sign-up code step, wrong code | The words stand about 250px under the red boxes at 375 (boxes to y 343, words y 596), about 240px at 1440, below the password | components/authn/createAccountForm.tsx | Words right under the boxes, as on sign-in |
| N20-4 | C | Sign-up finished, 1440, "/c/sri-lakshmi-motors" | The full stop stands alone on a line of its own | app/signup/page.tsx:416-419 (`inline-block` before the stop) | Drop the stop |
| N20-5 | C | Sign-up, "You already have a business here" (403) | "Open it from sign-in." has no link, and the person is signed in already | the refusal notice in app/signup/page.tsx | Link "Open your console" to /c |
| N20-6 | C | Sign-up business step, connection lost, 375 | "contact us" is not a link; the 32-letter error code breaks over two lines | components/ui.tsx:1130, 1157 | Link it, as the failure page does |
| N20-7 | C | Reset link sent, all widths | "then try another address." stands right above the button "Try another address" | components/authn/resetRequestForm.tsx:71 | "No email? Check spam." |
| N20-8 | C | /auth/account and /auth/admin, 1440 | The address has a narrow column beside free space: a long one takes four lines and "Verify" drops under it, away from the right edge where "Change" is; "operator.one@example.com" already drops its pill | components/console/settingRow.tsx:60-81 | Let the value use the free width, action at the right |
| N20-9 | C | Sign-up, "I have confirmed it already", 1440 and 375 | Starts about 8px right of everything above it | app/signup/page.tsx:281 (text button keeps its side padding) | Pull the padding out |
| N20-10 | C | /c chooser, all widths | 21px over the heading, 41px under the last name (39 against 19 at 375) | app/c/page.tsx, last row's `py-3` | No bottom padding on the last row |
| N20-11 | C | Change password, both realms | Hint of "Current password" stands under its box, the other hints above theirs. It was put there on purpose so a refusal does not move the form | components/authn/passwordRow.tsx:189 | Hint above; or drop it |
| N20-12 | C | Client account, "Mobile number", 1440 | "For WhatsApp alerts and automatic top-ups." leaves "ups." alone beside empty space | components/console/settingRow.tsx:60 | Same as N20-8 |
| N20-13 | C | Sign-up, taken address, "Use sri-motors-hyderabad" (code only) | The pressed button goes away; nothing takes focus | app/signup/page.tsx:629-638 | Focus the address box |
| N20-14 | B | Sign-up business step, "Change" beside the web address, 1440 and 375 | The address box opens but the pressed button goes away and focus falls to the page body | app/signup/page.tsx :620-:628 (the "Change" button) | Focus the address box |
| N20-15 | C | "Still there?", "Stay signed in" refused, 375 | "We could not extend the session" appears but is not announced (no role); a screen reader hears nothing after the press | components/authn/adminIdleTimeoutModal.tsx:309 | `role="alert"` on the notice |
| N20-16 | C | Sign-in, "Your WHYB Voice session ended", dismissed with the keyboard, 1440 and 375 | Focus falls to the page body | components/authn/signedOutToast.tsx | Focus the page heading |
| N20-17 | C | Operator sign-in, and both code steps, 1440 and 375 | One word is left alone on a line: "Password, then a six-digit code we email / you.", "Valid for 10 / minutes."; at 1440 also "by invitation / only." | app/(auth)/auth/admin/sign-in/page.tsx; components/authn/signInForm.tsx (code step lead) | `text-balance`, or shorter: "Then a six-digit code by email." |
| N20-18 | C | Foot of every sign-in page, "Privacy" / "Terms" with keyboard focus, 1440 | The ring's lower edge touches the version line under it | components/authPage.tsx, the footer | 4px more between the two lines |

## Security, against origin/main
No weakening found. No server file is changed in the branch and the client session code (lib/authn/realm.ts, transport.ts) is the same. Requests seen on screen carry the expected fields only: reset request {email}; reset, bootstrap {token, password}; invitation {token, password}; sign-up start {email}, complete {email, code, password}; password change {current_password, new_password}; code requests {purpose}. Sign-in {email, password}, its code {code}, a new code (nothing), sign-out (nothing) and stay signed in {stay_signed_in} were seen in the second round. Reset says "If that address has an account…" for every address; sign-up says both cases together. Link codes leave the address bar. Stronger than before: an operator sign-out that fails now covers the whole screen until the server confirms (seen, 1440 and 375).

## Ok
Seen on the preview: 20-3, 20-4, 20-8, 20-9, 20-10, 20-11, 20-13, 20-14, 20-15, 20-16, 20-17, 20-18, 20-19, 20-20, 20-21, 20-23, 20-24, 20-25, 20-26, 20-31, 20-32, 20-34, 20-35, 20-36, 20-37, 20-39, 20-40, 20-41, 20-42, 20-43, 20-44, 20-45, 20-46, 20-47, 20-48, 20-49, 20-50, 20-51 (the mark is there, on purpose not a link), 20-52, 20-53, 20-54, 20-56, 20-57, 20-58, 20-59, 20-60, 20-61, 20-63, 20-66, 20-67, 20-71, 20-72, 20-73, 20-74, 20-75, 20-76, 20-1, 20-55, 31-4, 31-5, 31-20, 31-21, 31-24, 31-27, 01-75, 01-76, 01-80, 01-82, 11-116, 36-63, 36-64
Second round, now seen: 20-2, 20-5, 20-6, 20-7, 20-27, 20-28, 20-29, 20-30, 20-33, 20-38, 20-62, 20-64, 20-65, 20-68, 20-69, 20-70, 20-77, 31-25, 31-26, 36-65
Still by code only: 31-2 ("Opening your console…" was replaced by the console too fast to catch)

## Sign-outs with a failing server (second round)
- Account pages, both realms, 1440 and 375: "Sign out" refused says "You may still be signed in" under its own row, focus stays on the button, a second press sends again; also offline (client page). settingRow.tsx on a phone: "Sign out" and "Try again" stay on their row at the right edge now.
- "Sign out everywhere": the refusal stays in the dialog, focus on the button, "Try again" sends again; Escape closes it and focus goes back, and it is held while the request runs.
- Stay signed in: "Saving" is announced, a refusal is announced under the row and the switch goes back.
- "Confirm it is still you" (41d96d6e0): "Signing out…", then "You may still be signed in" and "Try again" in the dialog, which stays, also on Escape and offline. When the session was already over it leaves the page.
- "Still there?" (41d96d6e0): "Signing you out…" on a cover over the whole window, then "You may still be signed in" with the one button. Escape does not uncover it and Tab reaches nothing else; also offline.

## Round 2
| row | fixed in commit, or why not |
|---|---|
| 20-22 | 7c8afe44d: a pill only beside an address, "Not loaded" without one, grey while it is read; all three account pages |
| 20-12 | 7c8afe44d: "The list did not load." stays after "Set up my business" |
| 31-3 | 7c8afe44d: "Not confirmed yet." and "Still paused.", read out each time |
| 31-1, N20-1 | 7c8afe44d: Verify puts the focus on "Email me a code"; after the code it is on the email row |
| 01-81 | 7c8afe44d: 12px in both forms |
| N20-2, N20-3, N20-4, N20-7, N20-9, N20-10, N20-13 | 7c8afe44d |
| N20-5 | not a fault: the words came from the test answer ("already_owner"). The server has no such refusal (no match in apps/api or packages) |
| N20-6 | 7c8afe44d: in the shared notice, so on every screen; the code is kept whole |
| N20-8, N20-12 | 7c8afe44d: the account pages are 96px wider, the action stays at the right edge (settingRow.tsx), hints leave no word alone |
| N20-11 | 7c8afe44d: hint dropped, its room kept under the box so 30-55 (no jump) stays fixed |
| N20-14, N20-15, N20-16, N20-18 | 0c691e3c5 |
| N20-17 | 0c691e3c5, and 29b697286 (no break inside "six-digit") |
| 39-60 | 29b697286: a grey card until the link has been read |
| 39-61 | 29b697286: no frame of its own before the console's; the logo only after 0.8 s |
| found while looking | b9a214205: a refused sign-out on the account page always starts with "You may still be signed in" |
