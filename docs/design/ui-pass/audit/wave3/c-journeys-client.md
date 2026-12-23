# Wave 3: one product. The client's journeys from page to page

Walked in the preview at 375 and 1440, as owner, staff and free trial, with a sample API that keeps what is done: sign up to going live; a list of people to a campaign's results; a call to a lead, a note and a call-back;
low credit to a receipt; a colleague invited; a lead source and WhatsApp; Pip's approvals. Asked at each hand-over: does the next page know where I came from and what I did, is the figure right everywhere, is there a next
step, can I go back without losing anything. `C/` is `apps/web/src/app/c/[slug]/`.

| # | A/B/C | Place, width, state | What is wrong | Cause | Fixed in, or why not |
|---|---|---|---|---|---|
| 1 | A | Phone numbers, the first number bought, every width | ₹499 is taken and nothing says so: "is yours", the charge and "Put it live" are gone as they appear, and step 3 reads "Next step" again. The line behind the number is a draft, so callers hear nothing and the owner is not told. With a number already there it worked, which is why it was missed | C/phone-number/PhoneNumberScreen.tsx: with the first number the buying panel moved below the list and was drawn afresh, without its answer | afff19abd: it stays where it is |
| 2 | B | Go live, "Choose a number", "Ask for a number", "Add credit", "Add it to a line", "Open the line" | The page it opens knows nothing of the guide: no way back and, once done, no way on. Verify and Agreements had both since wave 1 | GoLiveGuide.tsx: only two of its links said where they came from | afff19abd: `lib/useWayBack.ts` for all of them |
| 3 | B | A campaign, a line, a call or an agent held up by credit, the business check, the agreements or a number | The button leads to a page of the menu. The owner clears the cause and has to find the campaign again | blockerCopy.tsx `fixDestination` and seven callers | afff19abd: "Back to your campaign", then "Continue with your campaign" |
| 4 | B | Add credit, first payment, "Credit added" | Ends at "Done", on the billing page. What a first payment opens, the guide with the number and the switch, is not mentioned | C/billing/TopUp.tsx | afff19abd: "Continue going live", once the credit is on the balance; for a campaign, its own |
| 5 | B | Go live, free trial, the business check not open before payment | "Verify my business" leads to a page that says it opens after credit. The guide's own card on the last step of the first agent did the same | GoLiveGuide.tsx, ResultStep.tsx | 875bc4958: "Opens once you add credit." and Add credit |
| 6 | B | Go live, a line put live on its own page, or an agent switched on on its page, then back within 10 seconds | The guide still asks for it, with nothing left to press, until the page is loaded again | lib/api/goLive.ts: the old answer counted as fresh, and nothing announces a new one | afff19abd: asked again each time a page shows it |
| 7 | B | Phone numbers, a number on a line that is not live | "Ready", and counted as ready, under a notice that callers hear nothing | PhoneNumberScreen.tsx `numberState` read the agent only | afff19abd: "Line not live yet", with "Open the line" |
| 8 | B | Phone numbers, staff, no number bought yet | "Add credit" is the page's filled button and leads to a page where they cannot | OwnNumbers.tsx `CreditFirst` (wave 1 mended four others) | afff19abd: "Ask the account owner to add credit." |
| 9 | B | Make a call, from a lead or a call, before and after the call | No way back to the person. Going down a list of leads took two presses of the browser's Back for each | MakeCallScreen.tsx | afff19abd: "Back to the lead", "Back to the call" |
| 10 | B | Make a call, refused for credit, "Add credit" | "Leave without saving?", and the number and the reason are gone on return | MakeCallScreen.tsx | bcb97389a: kept until the call is made or the page is reloaded; in memory only |
| 11 | B | One call or one lead opened from Needs attention or a campaign | "All calls", "All leads": out of the queue or the campaign being worked through | CallDetailScreen.tsx, LeadDetailScreen.tsx | f6d725c35 |
| 12 | B | Campaigns, narrowed or searched, one opened, then back (either way) | "All" and an empty search again; Call logs and Leads keep theirs | CampaignsListScreen.tsx, plain state | 2b49daf7f |
| 13 | B | Leads, a search, one person opened, then back | The stage is kept and the search is not: 2 people instead of the 1 searched for | useLeadsLens.ts kept no search, since a number may not go into the browser's storage | 2b49daf7f: kept in memory, never stored (tested) |
| 14 | C | Call-backs, "Upcoming", a lead opened, then back | "All" again | CallbacksScreen.tsx | 2b49daf7f |
| 15 | B | Lead sources, a source added, "I've saved it" | Back at the top of the page: the new source, with "Send test lead" and "Switch on calling", is about 2,000px down on a phone. Integrations leads to its new row | LeadSourcesScreen.tsx | 8e67ccf45: one hook for both, `lib/useFreshRow.ts` |
| 16 | C | Go live, staff of a live account | "Your agent is taking calls." over "Only an account owner can go live.", and no way on | GoLiveGuide.tsx | bcb97389a: "Go to Dashboard" |
| 17 | C | Leads, "Find leads by what they asked for", then a person, then back | The question is gone | useLeadsLens.ts | Left: every asking uses the account's AI help, so it is asked only when somebody presses for it |

## Seen and right
- Low credit to a top-up: the top bar, the menu, the dashboard's row and tile and the billing page all change together, and stay right after Back (375 and 1440). A receipt is on its payment.
- An invite: the row and "4 unused invites" at once, with where to look when it does not come. Staff are told once a page what is the owner's.
- A call to its lead, the note on both, Call back with the call's words carried over; Pip's approvals open in their place and say what will happen.
- Waves 1 and 2 together: a payment window closed halfway, "Do not pay again", one number for one press, a refusal that goes when the number changes, unsaved words asked about, Agreements and Verify leading back to the guide.

## Not checked
Real payments, calls, WhatsApp and Meta sign-in; the sample API has no missed calls for the day the dashboard counts and no leads in a finished campaign, so those two lists were read in the code only.
