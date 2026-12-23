# Check: public website (key 21-public-site)

Seen on the preview copies of 01:38 to 01:46 (23 Dec). Whole pages at 1440, 1024 and 375: home, pricing, ROI, solutions, industries, why, security, resources, partners, trust, at a glance, developers, Telugu, business types, status, 3 of 5 jobs, legal index, Privacy, Terms, DPA, guides, integrations, Google Sheets, WhatsApp, website forms, your own API, clinics, Guntur, the price guide. More at 320 and 768. The HTML of all 70 addresses was read.
Printed (A4): home, ROI, pricing, security, solutions, Privacy, clinics, price guide, the caller notice.

## Not right
| row | verdict | what is seen now, width and state | file:line | what is still to do |
|---|---|---|---|---|
| 21-41 | half fixed | 375: home is 26,779px (was 27,000), /industries 14,443 (was 11,944), /security 12,424 (was 11,802), /solutions 12,768 (was 15,290). On /solutions only "What you set up" folds; "What it does not do" stays open in all six parts. Follow-up and Your own tools still show two drawings each; home still shows its small ones | app/solutions/page.tsx:383-400; components/marketing/home/* | Fold "What it does not do" too, one drawing per part on a phone, and shorten home |
| 21-73 | half fixed | /industries, all widths: all four section headings still end in a full stop ("...the clinic down the road.", "...not buying this year.", "...does not ring twice.", "...several hundred times.") | lib/marketing/industries.ts:75, 95, 116, 137 | Drop the four full stops |
| 22-10 | half fixed | The page now says "Use shared settings undoes it"; the console's button is "Use the shared settings" | lib/marketing/content/integrations/google-calendar.ts:86; console campaigns/JobIntegrations.tsx:261 | "Use the shared settings undoes it" |
| 22-34 | half fixed | Quotes are curly in the word files, but the month band under all 24 trade, integration and city pages still says "Your phone number's" with a straight mark. Straight marks also stand beside curly ones on home (4), pricing (3), solutions (3), industries (3), developers | lib/workedMonth.ts:44; the pages' own words | A curly mark there, and in the pages named |
| 22-50 | half fixed | 375: "X-/Whyb-Signature" still breaks at the hyphen on /integrations/your-own-api (last table). On /guides at 1440 the card says "5-/minute study". "do-/not-call" and "mid-/call" still break on /solutions, /jobs/* and in the rules band under the trade pages | lib/marketing/content/fill.ts (ONE_WORD); PageCards in estate/contentParts.tsx; estate/blocks.tsx | Add the header name, and use the same words in cards and the rules band |
| 22-56 | half fixed | /guides/140-and-1600-number-series: the share picture still has three title lines; 18px under the logo, 14px above the green line. The other 45 with a picture of their own are right | lib/seo/shareCard.tsx:26 (48 letters still gets 76px) | Smaller size from about 44 letters |
| 39-63 | half fixed | Privacy printed: notes and table rows stay whole. The name of a definition stands alone at the foot of a sheet, its text on the next: "You use a WHYB Voice client account" (sheet 1), "The answers you give during onboarding" (4), "Consent and suppression records" (8), "Complaints" (33). 34 sheets with 12mm margins | lib/legal/document.tsx:188 | `print:break-after-avoid` on the `dt` |
| 07-65 | half fixed | Staff, a finished call, 1440, 1024, 375: one greyed button in the header and one in Conversation (was four), but still two sentences in two places: "The full transcript is for account owners." and "Only an account owner can place a call-back." | c/[slug]/calls/[callId]/transcriptAccess.tsx:104 and the Needs you card | One sentence for both |
| 22-16 | waits for the founder | Bullet changed to "Note the demo class they want". The example call still says the demo is booked, in Hindi and English, and the summary says "demo class booked for Friday" | lib/marketing/industries.ts; industries/industryCall.tsx | The founder's answer |

## New
| # | A/B/C | place | what is wrong | cause file:line | smallest right fix |
|---|---|---|---|---|---|
| N1 | B | /security, /trust, /resources, /pricing, /roi, last panel | Promises origin/main did not make: "we answer in writing"; "a person answers with how it is kept and where it is written down"; "a person answers"; "we work the month out with you"; "we go through it with you". The founder has to be willing to do these | security/page.tsx:329; (public)/trust/page.tsx:237; resources/page.tsx:418; pricing/page.tsx:485; roi/page.tsx:204 | Ask the founder, or say only "Write to us" |
| N2 | B | /why-whyb-voice, last panel | New claim: "Set up one agent on your own answers and ring it yourself". A trial account has no number to ring: its test calls come out from our shared number to the owner's phone. Every other page says "have it ring you" | why-whyb-voice/page.tsx:220 | "...and have it ring your phone" |
| N3 | B | /pricing, all widths (D-1182, "show it once") | The Studio price stands three times: in the title, in the voice choice about 500px lower, and in "One month of talk time". Insurance, car dealers, restaurants, IndiaMART, Vijayawada, Visakhapatnam and Guntur say it twice (last paragraph and month band); the price guide three times. No "from", no price per pack, no words that a bigger pack is cheaper anywhere | pricing/page.tsx (title, `minutePrice`); components/marketing/rateCard.tsx (VoicePrice) | Title without the figure, or the choice without it: the lead or the founder decides |
| N4 | B | /solutions, Your own tools | "There is no certified integration with any named CRM, and this site shows no integration logos." /integrations shows the logos of Google, WhatsApp, Meta, Razorpay, Zoho and HubSpot. On main too | solutions/page.tsx:293 | Drop the half about logos |
| N5 | B | Calculator, / and /roi, a telecaller typed below ₹21,240 | Type 20,000 as the monthly cost: two telecallers come to ₹42,480, not ₹40,000, because the hidden "Advertised base pay" stays at 21,240. The gap in the verdict is wrong by the same sum. On main too | lib/roi.ts:311-319 | Never let base pay stand above the typed cost |
| N6 | C | Calculator, the opening figures | "the running costs come out close (about ₹1,600 a month apart)" does not say which is cheaper (hiring ₹64,000, ours ₹62,400) | roiCalculator.tsx:1025-1029 | "WHYB Voice costs about ₹1,600 less a month" |
| N7 | C | 3 integration pages, last panel | "Then connect Website forms, and try it once", "Then connect Your own API", "Then connect 99acres, MagicBricks and Housing.com" (and "it") | estate/contentPage.tsx:326 | A line without the name for these three |
| N8 | C | /resources, card 3 | "how a plan is shaped": /pricing says there is no separate plan. On main too | resources/page.tsx:83 | "What is metered, the two spending limits and the published prices" |
| N9 | C | /trust against /solutions | /trust: "Service and transactional campaigns are not held by this"; /solutions: only promotional or service lists run. On main too | (public)/trust/page.tsx:98 | "Service campaigns are not held by this" |
| N10 | C | /solutions and home question 8 | "Pause it and it starts no more calls within moments" reads two ways | solutions/page.tsx:181; components/marketing/faq.tsx:173 | "Pause it and new calls stop within moments" |
| N11 | C | Header logo, 1440 | The drawing starts 6px right of the page's left edge (110 against 104); the footer's was pulled in (row 21-59), this one not | components/marketing/siteHeader.tsx; brand.tsx | The same pull |
| N12 | C | /status, 375 and 320 | The title is centred, the sentence under it starts at the left edge | status/StatusScreen.tsx (StatusSummary) | Centre both, or start both left |
| N13 | C | /security and /resources, the eight legal cards | 12px between cards; 16px in the other lists of the same pages and on /legal | security/page.tsx:314; resources/page.tsx:364 | `gap-4` |
| N14 | C | Drawings | "Rakesh / Khanna" on two lines in the voice list (home, 1440 and 1024); "Call-/backs" (solutions, 320); "Credit / added" (pricing, 1024) | mockups/featureMockups.tsx; solutionMockups.tsx; billingMockups.tsx | Shorter name, no break in the two labels |
| N15 | C | /solutions, 1440 | Drawings in a pair now end level, but by stretching: the Hot lead card is about 90px tall empty space, Campaigns has about 150px of white under its bar | solutionMockups.tsx (COLUMN) | Fill or start both at the top |
| N16 | C | Search descriptions | Longer than about 160 letters: /solutions 206, /roi 175, /pricing 170, /legal 169, /jobs/campaigns 164, /legal/terms 161. Same as main | each page's metadata | Shorten (legal: ask first) |
| N17 | C | roiCalculator.tsx, business-types/page.tsx, lib/roi.ts | Comment lines run over 150 letters and the new `return (` block is not indented | the files | Tidy |

## Compared with origin/main (9009e8c80)
- Legal papers: no file with words changed; lib/legal/document.tsx has classes only; the /legal index line is word for word.
- "Where each part runs", the four calling rules, both GST sentences and the platform fee text: word for word (the first is cut into paragraphs by sentence; read back whole on both pages).
- Telugu and Hindi: 44 strings before, the same 44 now.
- 70 addresses in the sitemap, all answer 200, all right canonical and share address, one h1 each, none hidden from search. No dead link and no dead jump among them; robots.txt unchanged; 47 share pictures load; guides are articles with dates, all 39 deep pages carry a trail and page data. No public address was removed; the redirects added are client ones (/c/...).
- No price of ours is typed into a page. The rupee figures left in the source are other people's prices, examples, and the calculator's starting pay.
- Legal wording to know about, not changed: Terms still say "larger packs carry bonus credit" (already on the founder's list).

## Ok
21-1, 21-2, 21-3, 21-4, 21-5, 21-6, 21-7, 21-8, 21-9, 21-10, 21-11, 21-12, 21-13, 21-14, 21-15, 21-16, 21-17, 21-18, 21-19, 21-20, 21-21, 21-22, 21-23, 21-24, 21-25, 21-26, 21-27, 21-28, 21-29, 21-30, 21-31, 21-32, 21-33, 21-34, 21-35, 21-36, 21-37, 21-38, 21-39, 21-40, 21-42, 21-43, 21-44, 21-45, 21-46, 21-47, 21-48, 21-49, 21-50, 21-51, 21-52, 21-53, 21-54, 21-55, 21-56, 21-57, 21-58, 21-59, 21-60, 21-61, 21-62, 21-63, 21-64, 21-65, 21-66, 21-67, 21-68, 21-69, 21-70, 21-71, 21-72, 21-74, 21-75, 21-76, 21-77, 21-78, 21-79, 21-80, 21-81, 21-82, 21-83, 21-84, 21-85, 21-86, 21-87, 21-88, 21-89, 21-90, 22-1, 22-2, 22-3, 22-4, 22-5, 22-6, 22-7, 22-8, 22-9, 22-11, 22-12, 22-13, 22-14, 22-15, 22-17, 22-18, 22-19, 22-20, 22-21, 22-22, 22-23, 22-24, 22-25, 22-26, 22-27, 22-28, 22-29, 22-30, 22-31, 22-32, 22-33, 22-35, 22-36, 22-37, 22-38, 22-39, 22-40, 22-41, 22-42, 22-43, 22-44, 22-45, 22-46, 22-47, 22-48, 22-49, 22-51, 22-52, 22-53, 22-54, 22-55, 22-57, 22-58, 22-59, 22-60, 39-46, 39-47, 39-48, 39-51, 39-62, 39-64

(158 rows: 149 ok, 8 half fixed, 1 waiting for the founder.) The /compare table (21-90) was read in code only: it stacks on a phone now.

## Not checked
- /compare/* on screen (404). Pages with the rate card failing or with both voices open: read in code. The signed-in header.
- /jobs/missed-call-call-back, /receptionist and /reminders were measured, not looked at one by one; the same for 5 legal papers and about 25 deep pages (HTML read, same template).
- Safari, Firefox, real phones, a screen reader. Whether the outside pages the guides cite still say so.

## Round 2
| row | fixed in commit | or why not |
|---|---|---|
| 21-41 | b260a9f7d | "What it does not do" folds on a phone, except in Follow-up: that list holds the 9am-9pm and do-not-call rules, which UX-DOCTRINE section 3 keeps in view. One drawing per part. At 375: /solutions 11,626px, /industries 12,993px, home 23,877px |
| 21-73 | b260a9f7d | |
| 22-10 | b260a9f7d | |
| 22-34 | b260a9f7d | the JSON sample on /developers keeps its straight marks: it is code |
| 22-50 | b260a9f7d | |
| 22-56 | b260a9f7d | |
| 39-63 | b260a9f7d | class only, no word changed |
| 07-65 | | left on the coordinator's word: a console row |
| 22-16 | | waits for the founder |
| N1, N2 | b260a9f7d | /industries had a sixth one ("We set the questions up with you"): main's own sentence is back |
| N3 | b260a9f7d | /pricing: headline and voice choice only. The price guide: once in the text and once in its sum. Other pages: once in the text, and in the month's sum |
| N4 | b260a9f7d | |
| N5 | b260a9f7d | not on purpose: see the report |
| N6 | b260a9f7d | |
| N7 | b260a9f7d | one sentence for every integration page |
| N8, N9, N10 | b260a9f7d | |
| N11, N12, N13, N14, N15 | b260a9f7d | |
| N16 | b260a9f7d | /legal and /legal/terms left: legal wording, ask first |
| N17 | b260a9f7d | |
