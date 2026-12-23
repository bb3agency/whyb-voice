# Every fault found in the UI audit

One row per fault, none left out. The number leads to its file: `02-7` is fault 7 in `02-kit.md`, with the measurement, the cause and the fix.
Status: open, fixed (with the commit), not a fault (with the reason), or waiting (for whom). A row is never deleted.

**3209 faults: 78 A (broken or unreadable), 881 B (clearly wrong), 2250 C (polish).** 32 of 21 areas are in.

| File | Area | A | B | C |
|---|---|---|---|---|
| [01-client-shell](01-client-shell.md) | Client shell | 3 | 22 | 64 |
| [02-kit](02-kit.md) | The shared kit (key 02-kit) | 1 | 11 | 22 |
| [03-dashboard-results](03-dashboard-results.md) | Dashboard and results: /c/sri-clinic, /attention, /improve, /performance, /quality; components/improve, compon | 3 | 18 | 35 |
| [04-first-run](04-first-run.md) | First run: a new owner's path from sign-up to a live agent (key 04-first-run) | 1 | 33 | 116 |
| [05-agent-page](05-agent-page.md) | Agents list and one agent's page (05-agent-page) | 2 | 32 | 77 |
| [06-script-knowledge](06-script-knowledge.md) | Script, test and knowledge (06-script-knowledge) | 0 | 24 | 107 |
| [07-calls](07-calls.md) | Calls, call-backs, Follow-ups and Make a call | 1 | 31 | 68 |
| [08-leads](08-leads.md) | Leads, lead page, lead sources, lead details | 3 | 46 | 79 |
| [09-campaigns](09-campaigns.md) | 09 Campaigns (client list, new, one campaign, edit; admin Campaigns and Campaign setup) | 2 | 24 | 93 |
| [10-inbound-numbers](10-inbound-numbers.md) | Inbound lines, phone numbers, call forwarding, call handling, line protection (key 10) | 1 | 43 | 175 |
| [11-integrations](11-integrations.md) | 11 Integrations, API keys, Google/Zoho/HubSpot return page, WhatsApp, and the Integrations section on campaign | 5 | 51 | 61 |
| [12-billing](12-billing.md) | Billing (/c/sri-clinic/billing and the old addresses /credits, /invoice, /spend, /usage) | 2 | 19 | 69 |
| [13-client-settings](13-client-settings.md) | Client settings | 2 | 36 | 120 |
| [14-admin-main](14-admin-main.md) | 14 Admin frame and main admin screens | 2 | 27 | 124 |
| [15-admin-money-numbers](15-admin-money-numbers.md) | Admin: money, numbers and call checks | 9 | 46 | 122 |
| [16-admin-client-a](16-admin-client-a.md) | 16 Admin, one client (A): shared header and menu, overview, agents, agent script, numbers, KYC, before-first-c | 2 | 23 | 75 |
| [17-admin-client-b](17-admin-client-b.md) | Admin, one client (activity, closing, account state, people, feature flags, DND scrub) and operations (alerts, | 3 | 24 | 77 |
| [18-admin-ops-a](18-admin-ops-a.md) | Admin operations, part A (ops, configuration, engine, voices, voice comparison) | 1 | 44 | 139 |
| [19-admin-ops-b](19-admin-ops-b.md) | Admin: how agents speak, call mistakes, Pip quality, reply speed, voice response time (key 19-admin-ops-b) | 3 | 24 | 71 |
| [20-auth](20-auth.md) | Sign in, sign up, invitations, account and security, error pages | 1 | 17 | 59 |
| [21-public](21-public.md) | Public website | 3 | 40 | 47 |
| [22-public-content](22-public-content.md) | Public content pages (guides, trades, integrations, cities) | 2 | 18 | 40 |
| [30-after-save-settings](30-after-save-settings.md) | After a save: client shell, dashboard and results, client settings | 3 | 30 | 27 |
| [31-after-save-first-run](31-after-save-first-run.md) | First run and sign-in, after the save (areas 04-first-run and 20-auth, second round) | 1 | 13 | 18 |
| [32-after-save-agents](32-after-save-agents.md) | After a save: the agent's page, the inbound script and Knowledge (32-after-save-agents) | 2 | 24 | 42 |
| [33-after-save-calls-leads](33-after-save-calls-leads.md) | After a save: Calls and Leads | 3 | 18 | 48 |
| [34-after-save-campaigns-inbound](34-after-save-campaigns-inbound.md) | After a save: campaigns, inbound lines and phone numbers (second round) | 2 | 19 | 28 |
| [35-after-save-integrations-billing](35-after-save-integrations-billing.md) | Integrations | 0 | 12 | 14 |
| [36-after-save-admin-money](36-after-save-admin-money.md) | 36 After a save: admin main and admin money (second round) | 4 | 29 | 33 |
| [37-after-save-admin-client](37-after-save-admin-client.md) | Admin client pages and operator tools, after a save (key 37) | 1 | 21 | 70 |
| [38-after-save-admin-ops](38-after-save-admin-ops.md) | After a save: admin operations (ops, configuration, engine, voices, voice comparison, how agents speak, call m | 8 | 39 | 80 |
| [39-keyboard-widths](39-keyboard-widths.md) | Keyboard, focus, odd widths, short windows, loading and print | 2 | 23 | 50 |

| # | Severity | Where | What is wrong | Status |
|---|---|---|---|---|
| 01-1 | A | /assistant (375, 1440) and /agents/first | The phone bar's Pip tab, Help > Ask Pip, and Find > 'Ask Pip: | fixed 26a4432 |
| 01-2 | A | /assistant, Conversation (1440x900, 375x812) | The ask box is below the fold. | fixed 26a4432 |
| 01-3 | A | Top bar at 1024 with a live call and low or stopped credit | The Find magnifier and the green live dot are drawn on top of each other: | fixed be0a2a8 |
| 02-4 | A | A drawer with a form: 1440 and 375 | Typing is thrown away without a word when the person presses Escape, taps beside the drawer, or drags the sheet down. | fixed ef25eb1 |
| 03-1 | A | /c, staff, all widths | "Add credit" in Credit and spend is offered to staff, and leads to a page that only says "Only the account owner can see spending." The page head hide | fixed f0dacf2 |
| 03-2 | A | /performance, phone | Three tables lose a fact on a phone with nothing in its place: | fixed ff14e79 |
| 03-5 | A | /c, pinned card, renaming | On a phone the name field is left 73px wide (28 high): | fixed 62684e0 |
| 04-116 | A | /setup (/settings/business?mode=steps), address, offer and staff steps | Long answers are cut inside one-line boxes and cannot be read back: | fixed 47168e5 |
| 05-1 | A | Actions tab, 375, every row with its own settings (Tool 1, 2, 3), payi | "Has its own settings. | fixed 4cf4a26 |
| 05-2 | A | Voice tab, How it sounds, Speed and Loudness, all widths, keyboard and | Arrow keys cannot move the slider off Normal. | fixed 82380f9 |
| 07-1 | A | /callbacks, 1024, owner, default data | The Move and Cancel buttons sit past the right edge of the table: | fixed ff5c6c9 |
| 08-1 | A | /leads table, a person whose name is one long unbroken word (an email) | The name runs over Phone, Stage and Owner; four columns print on top of each other and cannot be read | fixed 02da7fa |
| 08-2 | A | /leads table and phone cards, any choice or many-part detail, all widt | A choice prints in its stored form ("site_visit"), several answers run together ("Braces,Cleaning"), a detail in parts prints "[object Object]". | fixed 02da7fa |
| 08-3 | A | /settings/lead-details, How calls end, all widths | The bin deletes an outcome at once: | fixed 3715999 |
| 09-1 | A | `/campaigns/{id}?tab=calls`, 375 | Calls cannot be read on a phone. | fixed 123b618b5 |
| 09-2 | A | `/campaigns/{id}?tab=checks`, 375 (draft with checks left) | The open tab is cut off at the right edge: | fixed 567adfa |
| 10-1 | A | /phone-number?section=existing → /phone-number/existing-number, all wi | "Add another" cannot add another. | fixed 47b5d43 |
| 11-1 | A | `/integrations`, any width, when one WhatsApp field is missing | The whole page is replaced by the error screen ("Cannot destructure property 'total' of 'e.messages'"): | fixed 057c989 |
| 11-2 | A | `/integrations`, Send results to, 1024 | The words run out of the buttons: | fixed 057c989 |
| 11-3 | A | `/integrations/developers`, Make an API key drawer, 1440 and 375 | The drawer's one main action, "Make the key", is plain black text, not a button: | fixed 057c989 |
| 11-4 | A | `/integrations`, Recent deliveries, View, 1440 and 375 | Pressing View changes the word to Hide and nothing else on the screen moves: | fixed 057c989 |
| 11-5 | A | `/integrations`, Send a payment link form, 375 | Three choices are cut and cannot be read: | fixed 057c989 |
| 12-1 | A | Add credit drawer, 375, after Continue with a lower pack chosen (₹50,0 | Nothing on screen changes. | fixed 30a0822 |
| 12-2 | A | Usage, large, 1440 and 1024: Spending (Spent, Calls, Phone number rent | A rupee figure breaks in the middle: | fixed ff14e79 |
| 13-1 | A | Business profile, 1440 (and any width with a menu) | Typed answers are lost without a word when the owner presses a link in the sidebar. | fixed ef25eb1 |
| 13-2 | A | Messaging consent > Record drawer, 'They do not want messages', 375 | The chosen words are cut off in the drop-down: | fixed e365bed |
| 14-1 | A | /admin/new, name and email filled, no business type, 1440 and 1024 | Pressing "Create and invite" does nothing you can see. | fixed 801b3f7 |
| 14-2 | A | /admin/announcements, New and Change drawer, 1440 | Pressing "Publish now" with an empty message shows nothing when the drawer is scrolled to its end: | fixed 69c40b6 |
| 15-1 | A | /admin/spend, large figures (12 lakh), 1024 and 375 | The Margin figure breaks. | fixed ff14e79 |
| 15-2 | A | T/spend, large figures, 375 | The Margin figure has its minus sign alone on the line above "₹12,73,638.82". | fixed ff14e79 |
| 15-3 | A | T/spend, Agents, 375, large figures | The line "₹12,74,856.93 trial covered" runs past the panel edge and is cut ("trial covere"). | fixed 2ef12c8 |
| 15-5 | A | T/spend, Costliest, 1440 | Eight columns in a 728px panel: | fixed 2ef12c8 |
| 15-7 | A | /admin/balances, services table, 1024 | The second button of every row ("Pay") is cut at the right edge of the panel. | fixed ff14e79 |
| 15-8 | A | T/credits, Wallet history, 1024 | Seven columns do not fit; the Actions menu, the only way to correct an entry, is off screen until you scroll sideways. | fixed ff14e79 |
| 15-9 | A | T/credits, Wallet history, 375 | The phone card drops Reference, Balance after and Left to take back altogether. | fixed ff14e79 |
| 15-12 | A | T/invoice, 375 (the client sees the same sheet) | The lines table shows only Description, SAC and part of Qty. | fixed 83837e2 |
| 15-73 | A | T/commercials Agree new terms, waiver and bank-transfer forms; /admin/ | What was typed is lost without a question when the drawer is closed or the page left. | fixed 4b0238f |
| 16-1 | A | prompt `?section=test`, 375 | The results table breaks: | fixed 5a4bd14 |
| 16-2 | A | every page here, failed read, all widths | When a read fails with an ordinary server error there is no "Try again" button, and the notice does not say what failed: | fixed 117544956 |
| 17-1 | A | ops/dnc, release drawer, all widths. Seen | Pressing Cancel shows a green tick: | fixed adcaedc |
| 17-2 | A | closure, closed with an erasure filed, all widths. Seen | The page contradicts itself about an irreversible act. | fixed c1a5d8b |
| 17-3 | A | ops/maintenance, read-only operator. Seen | An operator without the permission gets a live green "Schedule a window", and live Change / Call it off / End now. | fixed b02c799 |
| 18-1 | A | config, any Change drawer longer than the window (seen: Shared trial n | Save change and Use the default are cut by the bottom of the window: | fixed 7c5956e |
| 19-1 | A | /admin/ops/reply-times · 1440 and 1024 · all eight tables (By client,  | Every table is wider than its panel, so the figure it is sorted by is off the screen. | fixed f67a55a |
| 19-2 | A | /admin/ops/reply-times · 375 · By client, By agent, By day, By voice,  | A phone shows no wait at all in the breakdowns. | fixed ff14e79 |
| 19-3 | A | /admin/ops/how-agents-speak #words and #sound · every width · a save,  | The reason a save failed is shown far off screen. | fixed bef2ea6 |
| 20-1 | A | Both sidebars (client and operator), Sign out when the request fails;  | The strip says "Signed out on this device only", which is not true: | fixed d08ebb48e |
| 21-1 | A | /legal/* tables, all widths; /pricing rate table left edge from 768px; | A grey-green band about 40px wide lies over the first and last words of the text on white, full height. | fixed 3f106ea13 |
| 21-2 | A | /developers, first sample and all endpoint tables, all widths | The white (or tinted) ground asked for never paints. | fixed ec8d5dc6e |
| 21-3 | A | /developers endpoint tables, 375 | Only the Request column shows; What it does and Permission are off screen. | fixed ec8d5dc6e |
| 22-1 | A | 15 pages · price sentences · all widths. guides: ai-telecaller-vs-hiri | When a voice is not offered (as on this machine, where /pricing says Clear is "Not open yet"), its price is replaced by the words "the per-minute rate | fixed ec8d5dc6e |
| 22-2 | A | same 15 pages · Clear offered while it is not open | These pages tell a visitor to choose Clear and what it costs. | fixed ec8d5dc6e |
| 30-1 | A | /c, pinned card, rename, 1440 and 1024 | Pressing the middle of the green tick throws the new name away. | fixed c7fa5d0 |
| 30-2 | A | /ai-assist, month used up, Add ₹…, all widths | After the money is taken nothing says so. | fixed 3e08f3f |
| 30-3 | A | Team, "Access removed", Give their leads to me, refused because the co | Dead end. | fixed dba13e5 |
| 31-6 | A | Account, mobile number: save, then Change and "Remove number" within 2 | The red button in "Remove your mobile number?" reads "✓ Done" before anything is removed, and stays so: | fixed 2c40b33 |
| 32-1 | A | /inbound/<line>, Pip's draft, "Review part by part" | The screen says "Kept ones go to your draft, not live." and the button says "Add all 4 to my draft". | fixed 8fdc76c |
| 32-61 | A | /inbound/<line>, a script part refused (403, 409, needs fixing), both  | The reason is printed above "Edit your script", not by the part. | fixed 8fdc76c |
| 33-1 | A | /callbacks, 375, several rows ticked far down, Move or Cancel them | The sheet closes, the ticks and the bar vanish, and nothing on the screen says it worked: | fixed ff5c6c9 |
| 33-2 | A | /make-a-call, 375, Call now or Book the call works | The button is at the foot of a long form; the short result card takes the form's place above the screen, so the person sees only "Booked for later" an | fixed 043ce46 |
| 33-3 | A | /follow-ups/<id>, 375, Start for leads | Opens /leads, which says "Tick the leads to start the Follow-up for.", but the phone list has no tick boxes: | fixed 02da7fa |
| 34-1 | A | /phone-number/existing-number, after "Save and show my codes", both wi | The guide vanishes the moment it saves. | fixed 47b5d43 |
| 34-2 | A | /phone-number?section=existing, "Stop using this number", both | The dialog says "Also switch the forward off on your phone, or calls keep coming". | fixed 47b5d43 |
| 36-1 | A | /admin/announcements, New or Change, refused (403, 409) / 1440, 375 | The refusal is drawn at the very end of the form, y=1295 of 900 and y=1482 of 812. | fixed 69c40b6 |
| 36-2 | A | /admin/announcements, New or Change, a field is wrong / 1440, 375 | Pressing Save does nothing you can see: | fixed 69c40b6 |
| 36-3 | A | T/credits, Refund, accepted / 375 | The form empties and the receipt starts at y=804 of 812. | fixed 4b0238f |
| 36-47 | A | /admin when the server asks for two-step verification (rare) / 1440, 1 | A bare page and a dead end: | fixed a9c95f86f |
| 37-1 | A | Agent page, Script: typed words, then a link in the page's own row (Nu | A script that has been typed but not saved is thrown away without a word. | fixed ef25eb1 |
| 38-1 | A | ops, Vendor deletion, The answer | Typing the proof and then pressing Escape, the cross or outside closes the drawer without a question and the words are gone. | fixed 7c5956e |
| 38-2 | A | config, "Chance of naming the wrong best campaign" (campaign_best_fals | This setting can never be saved from the console. | fixed 7c5956e |
| 38-3 | A | config, "Tell the agent we rang them" (caller_rang_recently_hours), ro | 72 hours is shown as "1 min 12 s", and typing 24 says "That is 24 seconds.": | fixed 7c5956e |
| 38-4 | A | config > Per-minute rates, Record the rate, refused (409), 1440 and 37 | The reason for the refusal is drawn under the whole list, off the window: | fixed 7c5956e |
| 38-5 | A | config > Model prices (Confirm price) at 375, data use (Record attesta | The reason stands at the top of a long form, above the window: | fixed 7c5956e |
| 38-6 | A | config > Rate card, Record card, refused (409), 1440 and 375 | The reason is drawn at the top of the form, far above the window: | not ours: the one-price session owns the panel |
| 38-7 | A | ops, Call loop on Pipecat Cloud, Create the agent | Pressing it with an empty Build id is not stopped: | fixed 7c5956e |
| 38-8 | A | voices, Add voices, every row with a preview, 1440 and 1024 | The tick box cannot be ticked at its middle: | fixed c7fa5d0 |
| 39-1 | A | Every console page, client and operator, 1440 and 375 | Page Down, Space and End do nothing after a page opens. | fixed c7fa5d0 |
| 39-2 | A | /credits, /invoice, /spend, /usage, /setup, /setup/existing-number, /v | An old address opens an empty cream page in the old look with the wrong title ('Agents', 'Dashboard', 'Operations'), then the whole frame turns white  | fixed f9bb60235 |
| 01-4 | B | Every screen, 1440 and 1024 | Decision of 22 Dec not applied: | fixed 9973f1a |
| 01-5 | B | Pip panel open, any screen, 1440 and 1024 | The 416px panel lies over the page and nothing moves aside: | kept: founder, 2 Nov |
| 01-6 | B | Pip panel header, 375 (and /assistant) | The title is not level with its buttons: | fixed 26a4432 |
| 01-7 | B | /assistant, a task running, all widths | The running task is a floating card inside the panel: | fixed 43089fd |
| 01-8 | B | /assistant, --as broken, all widths | The three figures stay grey loading bars for ever when their reads fail. | fixed 26a4432 |
| 01-9 | B | /assistant and Pip side panel, no messages yet, 1440 and 375 | Grey-green bands are painted at both ends of the row of suggested questions, on white, even when nothing scrolls (about 40px wide on the right at 1440 | fixed a9c95f86f |
| 01-10 | B | /account and every settings list, 375 | The action is 11px lower than its own label ('Password' y=513, 'Change' y=524; 'This browser' 647, 'Sign out' 658), and leaves 20px of empty space und | fixed b7d8ad2 |
| 01-11 | B | Update bar (new version), all widths | A pale blue bar fixed at the bottom. | fixed be0a2a8 |
| 01-12 | B | Unknown address under /c/<business>/..., all widths | The whole shell disappears: | fixed dd53664 |
| 01-13 | B | Mobile preview (bar > Mobile), 1440x900 | The phone (864px plus its label) does not fit a 900px window: | fixed be0a2a8 |
| 01-14 | B | 'Start again' in Pip, all widths | One press forgets a conversation that is otherwise kept across devices. | fixed 26a4432 |
| 01-15 | B | Several strips at once (offline, maintenance, phone service, announcem | They stack with no limit: | fixed be0a2a8 |
| 01-16 | B | Announcement that has a link, 375 | The link takes up to 40% of the row, so the message is squeezed to about 130px and cut ('is doing planned...'), and the link is cut too ('means for yo | fixed 50f5d7d |
| 01-17 | B | /assistant tabs, 375 | The open tab is not brought into view: | fixed eeb673d82 |
| 01-18 | B | /assistant Tasks and Approvals; Pip's plan and suggestion cards, all w | Amber-outlined cards sit inside a white panel (box in a box), each with its own filled Approve, so one screen has several main buttons; the Tasks page | fixed 26a4432 |
| 01-19 | B | /assistant Approvals, a plan opened, all widths | Approve is inside the amber card and Decline is outside it, under it and 12px further left, in another size. | fixed 26a4432 |
| 01-20 | B | Pip, an answer that holds a table, 1440 and 375 | The table is printed as raw signs: | fixed 26a4432 |
| 01-21 | B | Pip, an answer that only started a background task, all widths | It says 'Done.' directly above a card that says 'Working on it'. | fixed 26a4432 |
| 01-22 | B | Pip's running task card, all widths | 'Working on it' is written three times plus 'In progress', over an empty grey bar. | fixed 26a4432 |
| 01-23 | B | Client console closed for maintenance, all widths | The notice stands on the bare page, not in a panel, and is centred in a 672px column: | fixed f928ee1 |
| 01-24 | B | AI help > See what more AI help costs, dialog, all widths | The month is printed as a machine code: | fixed 42c4497 |
| 01-25 | B | New routine, Next with no name, all widths | 'Give the routine a name.' appears at the foot, about 230px below the Name field at 375; the field is not marked and gets no focus. | fixed 44d9f5d |
| 02-1 | B | Every button, chip, pill and field, all widths | Words sit 1.5 to 2.3 px above the middle. | fixed 2a4293d |
| 02-2 | B | Any row with two kinds of control, desktop | Heights never match: | fixed 2a4293d |
| 02-3 | B | Every confirm dialog and every ActionButton, desktop | A short label floats in a wide button: | fixed 2c40b33 |
| 02-5 | B | Labels, table heads, small buttons, all widths | Every "medium" weight shows as ordinary text, because Nilo has only 200, 400 and 600. | fixed 759414b |
| 02-6 | B | Every form, all widths | Labels, help and error sentences are 12 px, while the look's small text is 13.5 and table text 15. | fixed 2a4293d |
| 02-7 | B | Disabled text fields, all widths | A switched-off text field looks exactly like a live one: | fixed 2a4293d |
| 02-9 | B | Tick boxes and round buttons, desktop and phone | 88 hand-made ones in 12, 13, 14, 16 and 20 px; about 25 name no colour, so the browser draws them blue; the rest come in two greens. | fixed 5c11dfec3 |
| 02-10 | B | Lists with tick boxes on a phone (Leads, Callbacks) | In a card the first value stops 44 px short of the edge ("Hot" at 688, "3:12" at 732 under it), so the right column is ragged | fixed ff14e79 |
| 02-11 | B | Copy button with words, 1024 and 375 | "Copy phone number" breaks in two: | fixed f241d7f |
| 02-12 | B | Calendar and date range, all widths | Day columns are uneven: | fixed f241d7f |
| 02-13 | B | Pointer over any button, desktop | The arrow stays an arrow on all buttons, menus, tabs and chips, but turns into a hand on links with the same look. | fixed fdead54 |
| 03-3 | B | /c, /attention, /improve, /performance, broken | A server failure reads "We could not load this. | fixed ed06f06db |
| 03-4 | B | /improve, broken | Seven of the nine cards share one read, so one failure prints seven identical red notices (nine in all; the page is 2,178px long on a phone). | fixed f0b826f |
| 03-6 | B | /c pinned cards, wide | Up and down arrows move a card, but at 1440 the cards stand side by side, so "down" moves it right. | fixed 62684e0 |
| 03-7 | B | /c, /performance, all widths | "vs the previous 7 days" is printed under every figure (4 on the dashboard, 6 on Performance). | fixed f0dacf2 |
| 03-8 | B | /c, Credit and spend, 1440 | "Calling credit left" then "About 171 to 240 minutes left" at 26px: | fixed f0dacf2 |
| 03-9 | B | /performance, wide and phone | Five charts are a panel with the chart inside it with its title hidden, which the HOW-TO tells us not to do. | fixed d88f8d2 |
| 03-10 | B | /performance, filter panel | The switch "Include my test calls" stands on the label line of Dates, at the far right, 58px above the row of controls it belongs with. | fixed d88f8d2 |
| 03-11 | B | /performance, "Day by day, week by week", 1440 | The panel is stretched to the height of the two chart panels beside it, leaving 112px of white under the last row (68px over 26px in the staff view, a | fixed d88f8d2 |
| 03-12 | B | /performance, How fast your agent answered | Words in the figure's place: | fixed d88f8d2 |
| 03-13 | B | /performance, busy hours, Show as table | The table is 25 columns: | fixed 31b105c |
| 03-14 | B | /performance dates on a phone | The date box is cut at its foot: | fixed 16d72db |
| 03-15 | B | /quality head | One chip for each report stands in the page head for ever: | fixed 941c59b |
| 03-16 | B | /attention | Buttons say "Add credits"; everywhere else (dashboard head, tile, billing) it is "Add credit". | fixed 6109e08 |
| 03-17 | B | /attention, empty | "No problems right now. | fixed 6109e08 |
| 03-18 | B | /improve, Compare your campaigns | Its own hand-made table: | fixed f0b826f |
| 03-19 | B | /improve and campaign / line Improve, phone and side column | When a card's small line wraps, its i jumps to the far right edge and hangs between the two lines, away from the words (4 of 9 cards at 375, two at 14 | fixed f0b826f |
| 03-20 | B | Fields in a row: What it knows chat, performance filters, answer forms | A field meant to have no top margin keeps 4px: | fixed 2a4293d |
| 03-53 | B | What it knows and /knowledge, answering a question | One row of three buttons at three heights and two word sizes: | fixed 82380f9 |
| 04-1 | B | /agents/first all steps, all widths | Progress is counted several ways at once and they disagree: | fixed 4c63a4bc7 |
| 04-2 | B | /agents/first team step (also view-as), deleted agent | "Skip for now" still stands when there is nothing left to skip: | fixed 4c63a4bc7 |
| 04-4 | B | /agents/first every step, 375 | The question starts 350-430px down an 812px screen: | fixed 4c63a4bc7 |
| 04-5 | B | /agents/first step 2, after "Choose its voice", worst at 375 | Pressing the main button seems to do nothing: | fixed 4c63a4bc7 |
| 04-6 | B | /agents/first step 3, writing failed | When Pip could not write the script the only way on is "Open it and write it", which leaves the guide. | fixed 4c63a4bc7 |
| 04-10 | B | /agents/first a call that failed or was blocked, and the result | No Back. | fixed 4c63a4bc7 |
| 04-11 | B | /agents/first step 3 opened when no test call is possible (limit used, | The number box, the opening line and the "Before it rings" ticks are still asked for though no call can be made. | fixed 4c63a4bc7 |
| 04-16 | B | /agents/first step 1, 1024 | The job cards break: | fixed a3462a69b |
| 04-21 | B | /agents/first step 1, recordings used up | Wrong words: | fixed 4c63a4bc7 |
| 04-22 | B | /agents/first step 2 against /agents/new | The two name fields contradict each other: | fixed d98d8f5 |
| 04-33 | B | /agents/first team step against /go-live | The card lists 4 steps (Add credit, Verify, Choose your number, Put it live); the guide it leads to says "3 steps to real calls" and starts at Verify. | fixed 4c63a4bc7 |
| 04-39 | B | /agents/first staff, and any failed read | Staff who may only read "Only an account owner can build an agent." still see a rail, a "Checking" bar that never ends and an empty agent card. | fixed 4c63a4bc7 |
| 04-45 | B | /agents/new, "Set which way it calls and its longest call" | The name and language already typed are lost when this link is pressed, and lost again on the way back. | fixed 4c63a4bc7 |
| 04-46 | B | /agents/new, longer flow, step 2 | The error for an empty name is one red line at the foot of the step, 250px below the field; the field is not marked or focused. | fixed 4c63a4bc7 |
| 04-56 | B | /agents/new, done with the voice skipped | It says "Voice not chosen yet." but "Choose a voice" is the last of three loose links, while "New Inbound line" is filled. | fixed 4c63a4bc7 |
| 04-61 | B | /go-live, finished | "You're live" stands under "3 steps to real calls. | fixed a6c9a34 |
| 04-62 | B | /go-live, staff | Staff see "Skip for now"; the server allows it only to an owner, so it is refused. | fixed a6c9a34 |
| 04-63 | B | /go-live, business being checked, agreements not accepted | "Nothing to do. | fixed a6c9a34 |
| 04-64 | B | /go-live, line not live | "Asha: | fixed a6c9a34 |
| 04-77 | B | /verify-business, details form empty | The button is grey and says only "Fill in each field above."; nothing marks which field is missing. | fixed 0bc03a7 |
| 04-78 | B | /verify-business, numbers not confirmed | The page says opposite things side by side: | fixed 0bc03a7 |
| 04-79 | B | /verify-business, refused | A refused certificate keeps a green tick and a green "Uploaded", and counts in "3 of 4 done". | fixed 0bc03a7 |
| 04-81 | B | /verify-business, certificate uploaded, 375 | The file name is squeezed into about 92px and breaks over 8 lines, mid-word ("Venkateswar / a-Agro"), because "View" holds 106px beside it. | fixed a3462a69b |
| 04-101 | B | /agreements, not accepted yet | "Accept 4 agreements" is grey with no reason; verify-business says "Tick the box above first." in the same case. | fixed d315a61 |
| 04-113 | B | /setup (/settings/business?mode=steps), some steps skipped | The numbers contradict each other: | fixed 47168e5 |
| 04-114 | B | /setup (/settings/business?mode=steps), last page | Skipped steps wear the same green tick as answered ones ("Opening hours ✓ Skipped"), even one that calls need. | fixed 47168e5 |
| 04-115 | B | /setup (/settings/business?mode=steps) | "Needed for calls" stands on the Address and People steps, but the list at the side marks only hours and offer as "Needed". | fixed 47168e5 |
| 04-121 | B | /setup (/settings/business?mode=steps), 375 | The main button is the smallest thing at the foot: | fixed 47168e5 |
| 04-129 | B | /phone-number/existing-number (/setup/existing-number), last step | "Save and show my codes" is bright while the box is unticked, and pressing it does nothing; only a grey "Tick the box to save." stands above. | fixed 47b5d43 |
| 04-130 | B | /phone-number/existing-number (/setup/existing-number), staff, 375 | The steps cover the whole screen, so the only line telling staff they may not do this is hidden behind them. | fixed 47b5d43 |
| 04-131 | B | /phone-number/existing-number (/setup/existing-number), step 1 | "Airtel" is already chosen as the network. | fixed 47b5d43 |
| 04-140 | B | /help/unknown topic | "Pick one from the list." with no list and no button; the title repeats the back link. | fixed fea18ee |
| 04-147 | B | Failed reads on /go-live, /agreements, /verify-business, /setup steps | "Try again in a minute." with no Try again button. | fixed 4c63a4bc7 |
| 05-3 | B | Agent header, "Taking calls" switch, 1440 and 375 | One tap stops all calls and frees the agent's numbers with no question asked. | fixed 82380f9 |
| 05-4 | B | Try it in the header and in every list row, 375 | Lands on What it knows showing Questions to answer; the Try it panel is about 1,500px further down the page. | fixed 82380f9 |
| 05-5 | B | Tour, last step "Try it before callers do", 375 | The ring is drawn round the announcement banner at the top, not round Try it, which is scrolled away under the top bar | fixed 6d3d4f1 |
| 05-6 | B | Voice tab, 1440 and 375 | A voice picked but not saved is lost without a word when another tab is pressed. | fixed 197449f |
| 05-7 | B | Voice tab: How it sounds sliders and emotion, the "Teach" box; What it | Same loss. | fixed a2da275 |
| 05-8 | B | Settings, What it is, Name, 1440 (375 shares the code) | Clear the name and nothing happens: | fixed 82380f9 |
| 05-9 | B | Voice tab: Use this voice refused; Settings: Save model refused; 1440  | The reason appears at the top of the list, the button at the bottom turns to "Try again" with no reason beside it. | fixed 197449f |
| 05-10 | B | Voice tab, staff, 1440 | Staff can pick a voice, move sliders, press Hear it and Save, though the server lets only the owner do it; nothing says so. | fixed 197449f |
| 05-12 | B | Settings, staff | The same sentence "Only an account owner can change…" up to six times on one page (header, call handling, transfer, model, what it is, delete) | fixed 82380f9 |
| 05-13 | B | "Review and put live" and "Put it live", 1440 and 375 | The dialog shows nothing to review: | fixed 82380f9 |
| 05-14 | B | Voice tab, Voice callers hear, all widths | The value reads "Chosen"; the voice's name is only in the small line under the label ("Callers hear Anika.") | fixed d98d8f5 |
| 05-15 | B | Voice tab, saved voice | No card carries "In use" when the voice heard (Anika) is not in the list; the owner sees two voices, neither marked, and cannot tell what is chosen | fixed 197449f |
| 05-16 | B | Voice tab, 1440 | Two panels in one column called "How it sounds" and "How it should sound" | fixed 82380f9 |
| 05-17 | B | Voice tab, How it should sound | 25 words of explanation in the panel, over three lines | fixed 82380f9 |
| 05-18 | B | Voice tab, notes, 1440 and 375 | The ✕ stands 44px in from the edge the rest of the column uses (1088 against 1132; 298 against 342), so at 375 "am" and "pm" drop to a line of their o | fixed 82380f9 |
| 05-19 | B | Everywhere on these routes that uses ActionButton | Buttons far wider than their words, uneven beside a neighbour: | fixed 2c40b33 |
| 05-20 | B | What it knows chat (Send 39 beside a 35 field), Voice notes (Teach 39  | Button taller than its field and 4px higher, so the pair does not line up | fixed 82380f9 |
| 05-21 | B | Settings, Transfer to a person, 1440 | Three heights on one line: | fixed 82380f9 |
| 05-22 | B | Settings, Longest one call may run, all widths | The row says "10 minutes", the editor asks for seconds and, while the standard limit applies, opens empty | fixed 82380f9 |
| 05-23 | B | Settings, seven call rows and Background sound, "Change" | Change opens no value to change: | fixed 28c02ed |
| 05-24 | B | What it knows, answer form, 1440 and 375 | Three buttons in a row, three sizes: | fixed 82380f9 |
| 05-25 | B | What it knows, answer form | The big box has no label and no example; 34px of empty space above it. | fixed 82380f9 |
| 05-26 | B | What it knows, "Not something we answer", 375 | Opens a second form under the first: | fixed 82380f9 |
| 05-27 | B | Settings, It also replies in, all widths | Tick boxes are browser blue (13px at 1440) where every other tick box is deep green 16px | fixed 82380f9 |
| 05-28 | B | Settings, Remembering callers, statement to confirm | Same bare tick box | fixed a93952b28 |
| 05-29 | B | Agent page broken or not found, all tabs, all widths | The page is headed "Agents" on one agent's page, under a link that says "All agents"; the not-found text is "Not found / No such agent." | fixed 82380f9 |
| 05-30 | B | Agent page loading | Also headed "Agents", with eight grey bars like a list, so the wrong page seems to open | fixed 3c9ecd7fd |
| 05-31 | B | List, broken | Two identical red boxes, "We could not load this.", that do not say what each one is | fixed d98d8f5 |
| 05-32 | B | List and agent page, broken | "Try again in a minute." but no button to do it | fixed 82380f9 |
| 05-33 | B | Actions tab, "Has its own settings. Use the shared ones" | One tap throws away this agent's own settings; no question, no undo | fixed 4cf4a26 |
| 05-34 | B | Settings, 1440 and 375 | Too much on one tab: | fixed f1af4bf90 |
| 05-35 | B | Settings, What it is, direction and purpose, 1440 | Five tall cards (90px each) stacked one under another in the narrow column to answer two short questions | fixed 82380f9 |
| 06-1 | B | /knowledge, any, all widths: a fact, a pinned fact, a service, a commo | Remove deletes at once: | fixed 0eaa54b |
| 06-2 | B | /knowledge, pinned facts, 1440 | Five equal buttons (up, down, Edit, Unpin, Remove, 102 to 105px each) take 537px, so the fact gets 134px: | fixed 0eaa54b |
| 06-3 | B | /knowledge, facts, 375 | Edit and Pin on one line, Remove alone under them (103+6+105+6+104 = 324 in 309). | fixed 0eaa54b |
| 06-4 | B | /knowledge, reads failed, all widths | Four identical red notices that do not say what failed. | fixed 0eaa54b |
| 06-5 | B | /knowledge, all tabs, 375 | The Teach card is 720px tall and comes before the tabs, so a link to `?tab=questions` or `?tab=training` opens about 990px above what it points to | fixed 0eaa54b |
| 06-6 | B | /knowledge, staff who cannot add, 375 | The same card comes first, all of it dead | fixed 0eaa54b |
| 06-7 | B | /knowledge, tabs, 375 | "Company training" is cut to "Cc". | fixed 567adfa |
| 06-8 | B | /inbound/<line>, save refused, all widths | The refusal is drawn above the whole editor, not at the part being saved: | fixed 4f2998b |
| 06-9 | B | /inbound/<line>, Pip failed, all widths | Two filled "Try again" buttons for one thing in one section | fixed a2586ccd6 |
| 06-10 | B | /inbound/<line>, "A line needs fixing", all widths | Three filled buttons at once: | fixed 4f2998b |
| 06-11 | B | /inbound/<line>, a step with examples, all widths | Shows a code to the owner: | fixed 4f2998b |
| 06-12 | B | /inbound/<line>, Quick facts open, 375 | The bin has a column of its own, so every box is 192px in a 375 screen; "How much is a root canal?" is cut at "ca" | fixed 4f2998b |
| 06-13 | B | /agents/<id>, What it knows, test results, 375 | "Add answer" and "See the chat" fill their buttons: | fixed 82380f9 |
| 06-14 | B | "Fix N with Pip", all widths | Pip's mark is lost on the filled button: | fixed 7153f78 |
| 06-15 | B | /knowledge, Teach pills, 1024 and 1440 | The five ways fall into four ragged rows in the 372px column (one, one, one, two) | fixed 0eaa54b |
| 06-16 | B | /knowledge, an upload "Could not be added", a link "Agents couldn't re | The reason is printed twice, one under the other | fixed 0eaa54b |
| 06-17 | B | /knowledge, failed read, first use, loading, no search match | Words, buttons and skeletons sit on the bare page, not in a panel, unlike every other section; the no-match block has 60px of nothing under it | fixed 0eaa54b |
| 06-18 | B | /knowledge, five ways to add, empty submit | Three behaviours. | fixed 0eaa54b |
| 06-19 | B | /knowledge, Website link, empty address | The message appears under Save link, not under the address | fixed 0eaa54b |
| 06-20 | B | /agents/<id>, header, changes waiting | The "Changes waiting to go live" notice comes from one read, the Put it live button from another. | fixed a93952b28 |
| 06-21 | B | /inbound/<line>, "Stick to the steps", all widths | The chosen radio is the browser's own blue (by eye, not measured); every other ticked control is green | fixed 4f2998b |
| 06-22 | B | /inbound/<line>, a script exists, all widths | "Let Pip write it" stays the only filled button and the loudest thing in the section when the owner most likely came to edit | fixed a2586ccd6 |
| 06-23 | B | Every row where a box sits beside a button | The box is 4px lower and the row is out of line: | fixed 2a4293d |
| 06-24 | B | /knowledge, saving a "staff may add" change that failed, 375 | The notice opens under the switch behind the bottom bar | fixed 0eaa54b |
| 07-2 | B | /calls/<id> live call, all widths | While the person is still on the line the filled button is "Call back now", with Mark, Call back later and Send WhatsApp beside it, and the panel says | fixed 81a6310 |
| 07-3 | B | /calls/<id> finished with a call-back overdue, all widths | "Goal reached" (a good result) is drawn in amber warning ink, because the call-back is late. | fixed 81a6310 |
| 07-4 | B | /calls/<id> finished, all widths | One result is said four ways: | fixed 81a6310 |
| 07-5 | B | /calls/<id> finished | Two "Next step" entries on one page, which can disagree: | fixed 81a6310 |
| 07-6 | B | /calls/<id> What they told you; same on a lead | A date detail prints as a machine date: | fixed 81a6310 |
| 07-7 | B | /calls/<id> header, 1440 | Four full buttons take 713 px, so the name and facts are squeezed into about 408 px: | fixed 81a6310 |
| 07-8 | B | /calls/<id> header, 1024 | "Call back now" stands alone on its own row above the other three buttons, leaving about 530 px empty beside it, and the actions take two rows | fixed 81a6310 |
| 07-9 | B | /calls/<id>, 1024 | The conversation is 345 px wide and the side column 340 px: | fixed 81a6310 |
| 07-10 | B | /calls/<id> missed and live | With no words spoken the Conversation panel still offers "Show full transcript" and says "Personal details are hidden here.", above "Nobody spoke on t | fixed 81a6310 |
| 07-11 | B | /calls/<id> missed | "Your agent picks up where this call stopped." under "The call did not connect, so nobody spoke." There is nothing to pick up | fixed 81a6310 |
| 07-12 | B | /calls/<id> Show where (4 step rows, What went wrong) | Pressing with a mouse or finger scrolls the conversation but nothing marks which line was meant. | fixed 81a6310 |
| 07-13 | B | /calls, 1440 and 1024 | Outcome chips wrap to two lines ("Appointment moved", "Question answered") though the row has room. | fixed ff5c6c9 |
| 07-15 | B | /calls saved view, all widths | After choosing a view and pressing Clear all (or changing any filter) the picker still says "Call saved view 1" and the line still says "Shows calls f | fixed 2969414ee |
| 07-16 | B | /calls saved view | "Delete view" deletes at one press, with no question and no undo | fixed 2969414ee |
| 07-17 | B | /calls Missed, with "Not handled yet" or a call-back filter on | "Call them again" does not carry those two filters, so the plan covers more people than the list on screen. | fixed ff632ef |
| 07-18 | B | /calls broken, all widths | Two red notices stacked. | fixed 2969414ee |
| 07-19 | B | /make-a-call broken, all widths | Where the Agent field should be: | fixed 043ce46 |
| 07-20 | B | /make-a-call, 375, empty number | Call now is at the foot of the form. | fixed 043ce46 |
| 07-21 | B | /make-a-call, after a call that nobody answered (from code; the sample | The progress bar ticks "Talking" as done for No answer, Busy and Did not connect, because an ended call jumps to step 3 and every earlier step gets a  | fixed 043ce46 |
| 07-22 | B | /callbacks, all widths | The time a call-back finished ("13 Dec, 11:30 pm") sits in the column headed "Action" with no label, 200 to 400 px from the status it belongs to; on a | fixed ff5c6c9 |
| 07-23 | B | /callbacks, all widths | Rows that are finished ("Ran out of time", "Called", "Cancelled") have a tick box and count in "2 call-backs selected", though they cannot be moved or | fixed edf59753c |
| 07-24 | B | /callbacks, 1440 and 1024 | On one row: | fixed ff5c6c9 |
| 07-25 | B | /callbacks, all widths | Rows name only the number; to learn who it is the owner must press Open lead. | not ours: the API sends no name with a call-back |
| 07-26 | B | /follow-ups, all widths | On the filled "New Follow-up" button Pip's mark is dark green on dark green: | fixed 7153f78 |
| 07-27 | B | /follow-ups/<id> draft | "Not published yet. | fixed eac079a |
| 07-28 | B | /follow-ups/<id> Change the wait | Typing "abc" shows "Enter a whole number." while the field keeps its green focus border; the box is not marked wrong for a screen reader and the messa | fixed eac079a |
| 07-29 | B | /follow-ups/<id> Results, 375 | Under each step a bare "—" with no label. | fixed eac079a |
| 07-30 | B | /calls and /calls/<id>, all widths | The button "Let Pip do this" says nothing about what Pip will do (it asks for a summary of the latest calls), and Ask Pip already stands in the top ba | fixed ff5c6c9 |
| 07-31 | B | /calls, 1024 | The caller column is about 250 px, so the number drops to its own line on some rows and not others, and agent, direction and line each take another; r | fixed ff5c6c9 |
| 07-32 | B | /calls phone rows | The words Incoming and Outgoing are missing: | fixed ff5c6c9 |
| 07-33 | B | /calls filters, all widths | Every chosen filter is shown twice: | fixed ff5c6c9 |
| 08-4 | B | /leads and phone cards, /leads/<id> What they told you | Dates people gave print raw, "2026-12-16", while every other date on the page reads "14 Dec" | fixed 02da7fa |
| 08-5 | B | /leads phone list, 375 | The last-call sentence is meant to stop at two lines; it runs to 6 lines with long text and 3 with ordinary text, a card grows to about 300px | fixed 02da7fa |
| 08-6 | B | /leads, default five columns, 1024 and 1280 | Stage, Call and the row menu are all off the right edge; the last visible column is cut mid-word ("Appointment move"). | fixed 02da7fa |
| 08-7 | B | /leads with 12 columns 1440, 17 columns 1024 | 1937px of table in 1103px (834px hidden); 2994px in 687px. | fixed 02da7fa |
| 08-8 | B | /leads table scrolled sideways, 1440 and 1024 | The next column is cut mid-letter against the pinned name ("ck booked", "he price") with no line or shadow, so the row reads as one broken word | fixed 8fdd4b7ed |
| 08-9 | B | /leads table, many rows, 1440 and 1024 | The line between rows is missing under the pinned Name cell on some rows (the gap is the whole 175px of the column), so the list looks broken in patch | fixed 6a8437c8e |
| 08-10 | B | /leads, row under the pointer | The row turns grey but the pinned Name cell stays white | fixed 6a8437c8e |
| 08-11 | B | /leads scrolled sideways | The tick boxes scroll away while the name stays, so you cannot tick people while reading the far columns | fixed 6a8437c8e |
| 08-12 | B | Lead page and list, "Mark this lead" dialog | Offers "Won / Lost / Interested" while the account calls those stages "Visited / Not coming". | fixed 02da7fa |
| 08-13 | B | /leads table header and hidden labels | The column is "Status"; every other place says "Stage" | fixed 02da7fa |
| 08-14 | B | /leads top of page, 1024, 1440, 375 | The first person starts 546px down at 1024, 462 at 1440 and 1280, 510 on a phone: | fixed 785ee1244 |
| 08-15 | B | /leads, 1024 | "Not coming" drops alone to a second line of stages, then Table/Desk drops to a third, against the left edge | fixed 02da7fa |
| 08-16 | B | /leads, switching Table and Desk, 1440 | The switch itself jumps from the right edge (x 1267) to the left (x 308) the moment it is pressed, because the stages beside it vanish | fixed 02da7fa |
| 08-17 | B | /leads More filters open, 1440 | Controls end in uneven rows (Call-back and Test calls alone on a second); label styles differ in one row: | fixed 02da7fa |
| 08-18 | B | /leads More filters, captured details | Chips say "Dental check-up 5 · retired" | fixed 02da7fa |
| 08-19 | B | /leads ticked, 1440 and 1024 | Two separate bars for ticked people: | fixed 02da7fa |
| 08-20 | B | /leads ticked, 1024 | "Review" and "Clear selection" fall under the count on a second line, left | fixed 48aaecb |
| 08-21 | B | /leads ticked | The filled button says "Review", which does not say it changes the stage | fixed 02da7fa |
| 08-22 | B | /leads, a question typed, 1440 | "A question can't be exported. | fixed 02da7fa |
| 08-23 | B | /leads on a phone | Calling, marking and WhatsApp hide behind a sideways swipe and nothing on the row says so | fixed ffa6af1 |
| 08-24 | B | /leads on a phone | Ticking people, changing many at once, adding to a campaign, Open the last call and Copy phone number do not exist on a phone | fixed 02da7fa |
| 08-25 | B | /leads on a phone, Filters | "Filters" opens another closed fold "More filters, Show": | fixed 02da7fa |
| 08-26 | B | /settings/lead-details, page failed, 1440 and 375 | "We could not load this. | fixed 3715999 |
| 08-27 | B | /lead-sources, Add source, Meta Lead Ads, 1440 and 375 | The App Secret box is 267px wide with its show button 180px away at the far edge; every other box fills the drawer. | fixed 33e39df |
| 08-28 | B | /lead-sources, one-time secret just issued | The ✕ and Escape close the drawer with no warning although "we will not show it again" | fixed 33e39df |
| 08-29 | B | /lead-sources, portal source, Issue a new address | The menu says "address"; the drawer title, picker and button all say "secret" | fixed 33e39df |
| 08-30 | B | /lead-sources, several sources of one kind | Three rows reading only "Website" in By source, in the list and in Recent deliveries: | fixed 33e39df |
| 08-31 | B | /lead-sources, Send test lead result | Machine words: | fixed 33e39df |
| 08-32 | B | /lead-sources, test sample | The owner must edit raw code to try other details; the errors say "valid JSON" and "JSON object" | fixed 33e39df |
| 08-33 | B | /lead-sources, Meta set-up | "Recorded as {reason code}" prints the server's code | fixed 33e39df |
| 08-34 | B | /lead-sources, Recent deliveries | "Retries absorbed" column and a raw event key in every row | fixed 33e39df |
| 08-35 | B | /lead-sources | "Waiting for you", 14 people needing a choice, comes after a full panel of figures and looks like any other panel; the map planned it first and amber | fixed 33e39df |
| 08-36 | B | /lead-sources, 1024 | "Send test lead" breaks onto two lines (102x46), 13px one side and 16 the other | fixed 33e39df |
| 08-37 | B | /lead-sources, When to call, 1440 | "Add holiday" stands about 100px away from its date box | fixed 33e39df |
| 08-38 | B | /lead-sources, five folds open, 1440 and 375 | The space above the first line differs by fold: | fixed 64a3c73 |
| 08-39 | B | /lead-sources, Fields your form sends | "What this form is" uses the browser's blue radios; every other radio is green | fixed 33e39df |
| 08-40 | B | /lead-sources, Fields, Add a detail, 375 | Hints are cut: | fixed 33e39df |
| 08-41 | B | /settings/lead-details, a campaign with a long name, 375 | The name is squeezed to 90px and seven lines while the space under the chips is empty; the line below starts left of the name | fixed a2586ccd6 |
| 08-42 | B | /settings/lead-details, nothing made yet, 1440 and 375 | Two filled green buttons at once, New campaign and New line | fixed 3715999 |
| 08-43 | B | /settings/lead-details, New ones start with | Says "Standard details for clinic." and right under it "Drafting your details" or "Nothing here yet." and then "Only the fixed details." Three answers | fixed 3715999 |
| 08-44 | B | /settings/lead-details, folds under Campaigns and Inbound lines | Folds stand 32px apart (decided 12), while Collapse all sits 6px above the first | fixed 3715999 |
| 08-45 | B | /leads and lead page, one action with several names | "Call with AI" beside a menu "Call now"; "Mark" and "Mark this lead"; "Send a WhatsApp", "Send WhatsApp" and "WhatsApp" | fixed 02da7fa |
| 08-46 | B | /leads table, last column | The row button "Call with AI" and the first menu line "Call now" do the same thing, side by side | fixed 02da7fa |
| 08-47 | B | /leads/<id>, permission ended | The green Call now stays the loudest thing on the page while "Their permission ended 16 Dec" sits lowest in the side column (last of three on a phone) | fixed 29f9ed0 |
| 08-48 | B | /leads/<id>, staff, 1440 and 375 | A greyed Call now and a full-width warning panel about 68px high state a rule that never changes for this person | fixed 29f9ed0 |
| 08-128 | B | /leads Desk, 1440 and 1024 | The whole page slides sideways as well as the board: | fixed 02da7fa |
| 09-3 | B | `/campaigns/{id}?tab=calls`, 1440 and 1024 | The four columns do not line up from row to row. | fixed 123b618b5 |
| 09-4 | B | `/campaigns`, 1440 and 1024 | The progress column does not line up. | fixed 123b618b5 |
| 09-5 | B | `/campaigns`, 1024 | A draft row's three buttons leave about 138px for the name, so "Created 05 Dec, 05:30 / pm" and "Can't launch yet: | fixed 123b618b5 |
| 09-6 | B | Every campaign screen and the list | Buttons in one row have uneven side space. | fixed 056fcbf |
| 09-7 | B | Test call, saved numbers, all widths | In each saved-number pill the x stands in the middle with about 45px of nothing after it (pill 226px wide, x at 173). | fixed 123b618b5 |
| 09-8 | B | Campaign header, all states, 1440 | Five buttons, four heights and two text sizes in one row: | fixed 123b618b5 |
| 09-9 | B | Campaign header, 375 | Everything reads from the left edge except the buttons, which hang from the right, and "Duplicate" always falls alone onto a second line at the right. | fixed 123b618b5 |
| 09-10 | B | Every tab with folds, all widths | Collapse all and Expand all sit 4px above the first fold but 20px under the line above them, so they look stuck to the fold. | fixed 123b618b5 |
| 09-11 | B | Test call, 1440 and 1024 | The number row is off line: | fixed 123b618b5 |
| 09-12 | B | Leave people out, 375 | Phone numbers break in two: | fixed 123b618b5 |
| 09-13 | B | Test call, "Your test calls", 375 | Each call's four actions fall into two uneven lines: | fixed 123b618b5 |
| 09-14 | B | Settings, `Integrations` rows, 375 | "Connect" sits alone 23px under "Put back to shared" with an empty right half, so three rows take 530px and the button looks like it belongs to nothin | fixed 4cf4a26 |
| 09-15 | B | Settings, `Integrations` fold title | The gold title and icon are hard to read on cream: | left: campaigns keep their look |
| 09-16 | B | `/campaigns/{id}/edit`, Set hours picked | The line under the switch still says "Your hours from Leads & hours." when the owner has picked Set hours and typed his own. | fixed a2586ccd6 |
| 09-17 | B | Settings, Scheduled and Repeats card when something still blocks the s | "Won't start until the items below are fixed." and "Couldn't start. | fixed a2586ccd6 |
| 09-18 | B | Script, `Files and notes it can use`, Add a file or note, all widths | "Write a note", "Upload a file" and "Add a link" look the same whichever is open, so the owner cannot see which form is showing. | fixed a2586ccd6 |
| 09-19 | B | Call steps in full screen | "Choose a box to change it on the right" but the editor opens below the canvas. | fixed a2586ccd6 |
| 09-20 | B | Draft header and Start dialog | The header says "4 checks left" but the dialog that opens lists 6 things to fix. | fixed a2586ccd6 |
| 09-21 | B | `/admin/tenants/{id}/campaign-setup`, 375 | The chosen answer is cut: | fixed 1fc60afa1 |
| 09-22 | B | People tab on a draft, 1024 | The Status column is 80px wide, so its sentences stand one or two words to a line and one word is broken ("Appointmen / t booked"). | fixed 123b618b5 |
| 09-23 | B | Settings, Integrations, 1440 and 1024, when some actions can be custom | Connect and the switch do not line up: | fixed 4cf4a26 |
| 09-24 | B | Improve, Follow up on WhatsApp, all widths | The switch is named "On", so when it is off it stands off beside the word "On", with "Sends this message after this campaign's calls." under it. | fixed a2586ccd6 |
| 09-25 | B | Improve, last block, all widths | The test call (saved numbers, number, Call me) stands loose in the last place of the card grid with no card and no title, beside eleven cards that hav | fixed a2586ccd6 |
| 09-26 | B | `/campaigns/{id}/edit`, saved with no name, all widths | "Give this campaign a name." shows only by Save at the foot, about 1,250px below the Name box. | fixed 123b618b5 |
| 10-2 | B | /inbound/[id] every state, all widths (same folds on every campaign pa | Fold titles too pale at 15px/600: | fixed a2586ccd6 |
| 10-3 | B | /inbound/[id] Test call, 1440/1024 | Number box 35px high beside "Call me" 30px, bottom-aligned, so their middles are about 3px apart. | fixed 81afe23 |
| 10-4 | B | /inbound/[id] Test call, all widths | Order fights the task: | fixed 81afe23 |
| 10-5 | B | /inbound/[id], all widths, live | Five filled green buttons on one page: | fixed 81afe23 |
| 10-6 | B | /inbound/[id] Alerts (also campaigns, Settings Alerts) | "Save alerts" is filled and pressable when nothing changed; every other Save on the page is grey until something changes. | fixed 81afe23 |
| 10-7 | B | /inbound/[id] What it notes, all widths | "No details yet." is a tall empty box inside the fold: | fixed 81afe23 |
| 10-8 | B | /inbound/[id] What it notes, 375 | "Why?" beside each suggestion is a 32x16px touch target; needs 44px. | fixed 79ba85f |
| 10-9 | B | /inbound/[id] Script, no task yet | The same instruction twice, 50px apart, in two wordings: | fixed 81afe23 |
| 10-10 | B | /inbound/[id] Voice, staff | The agent picker cannot be used by staff but looks fully live (full ink, white), while switches, ticks and buttons beside it are greyed. | fixed 2a4293dce |
| 10-11 | B | /inbound list and line header, 375, 1440, 1024 | "1 want a call back": | fixed 81afe23 |
| 10-12 | B | /inbound list, line with several numbers, 1440 and 1024 | Phone numbers break in the middle: | fixed 81afe23 |
| 10-13 | B | /phone-number, each number an agent uses, 1440/1024 | Agent box 35px beside Save 28px. | fixed cfd1f31 |
| 10-14 | B | /phone-number?section=existing | The same two facts are told twice in one panel: | fixed 47b5d43 |
| 10-15 | B | /settings/line-protection, 1440/1024/375 | One filled "Turn line back on" for each trouble, so several filled greens on one page (three with the sample data). | fixed 558dc03 |
| 10-16 | B | /settings/line-protection, forwarding not available | It says callers hear "try again later" if the agent stops, then asks for a backup phone without saying what that phone would do. | fixed 558dc03 |
| 10-17 | B | /phone-number/existing-number step 1; /settings/line-protection backup | The error shows from the first digit typed, before the owner has finished. | fixed 558dc03 |
| 10-18 | B | /settings/call-handling → /agents?open=call-handling, account with sev | The old address lands on the plain agents list with no word about call handling or which page to open. | fixed 4102da7 |
| 10-19 | B | call handling rows, all with a form | A refused save is drawn above the opened form, far from the Save just pressed; on a phone it is off the screen. | fixed 28c02ed |
| 10-20 | B | /phone-number, a held number | "Released on Monday, 28 December." reads as already done, though the number is still held and can be saved by adding credit. | fixed cfd1f31 |
| 10-21 | B | /phone-number, a held number | The one action that saves the number, "Add credit", is a plain link at the far right (at 375 a link below), while weaker actions beside it are buttons | fixed cfd1f31 |
| 10-22 | B | /phone-number, choosing a number, 1440/1024 | City box 35px and digits box 36px beside "Show numbers" 30px. | fixed cfd1f31 |
| 10-23 | B | /phone-number, no numbers yet, our team buys | The page's main task ("Get a number in your business's name", "Ask for a number") is drawn as a quiet side note: | fixed cfd1f31 |
| 10-24 | B | /phone-number, buy dialog | It says "₹589 a month while you keep it." but not that the first month is taken from the credit now, nor how much credit is left. | fixed cfd1f31 |
| 10-25 | B | /phone-number, staff | The agent picker looks live while Save and Release beside it are grey. | fixed cfd1f31 |
| 10-26 | B | /phone-number?section=existing, test calls not available | "We ring your number. | fixed 47b5d43 |
| 10-27 | B | /phone-number?section=existing, none set up | The same sentence twice: | fixed 47b5d43 |
| 10-28 | B | /phone-number/existing-number, last step | "Save and show my codes" is filled and pressable with the box unticked; pressing it does nothing at all, no message. | fixed 47b5d43 |
| 10-29 | B | /phone-number/existing-number, staff | Staff can fill in all three steps under the note "Only an account owner can set up your existing number."; at the end the box is locked and the filled | fixed 47b5d43 |
| 10-30 | B | /phone-number/existing-number step 1 | Network starts as "Airtel" for everybody. | fixed 47b5d43 |
| 10-31 | B | /phone-number/existing-number, business with several WHYB numbers | The guide forwards to the first number on the list and never asks which; the owner first sees it at "Check and confirm" and cannot change it. | fixed 47b5d43 |
| 10-32 | B | /phone-number/existing-number step 1, wrong number | Two different messages for one mistake in two places: | fixed 81afe23 |
| 10-33 | B | /settings/line-protection broken | Three failure notices say "We could not load this." without naming what, one of them in a panel with no title. | fixed 558dc03 |
| 10-34 | B | /settings/line-protection backup phone | "Save backup phone" is pressable (filled when no line is stopped) with nothing changed. | fixed 558dc03 |
| 10-35 | B | /settings/line-protection backup phone | "Remove" takes the backup phone away at one press with no question, though it leaves callers uncovered; the number is gone from the box. | fixed 558dc03 |
| 10-36 | B | /inbound/[id] spreadsheet drawer | An owner whose Google cannot be connected yet still gets the whole form (choice, name, columns) under the notice "Not available on your account yet." | fixed 81afe23 |
| 10-37 | B | /inbound/[id] Rehearse, all widths | "Send" is taller than its box and stands above it: | fixed c975a1102 |
| 10-38 | B | /inbound/[id] Script, Pip failed | Two filled "Try again" buttons 110px apart for one action, and "Pip's last try did not finish. | fixed 81afe23 |
| 10-39 | B | /inbound/[id] What callers will ask, answering (also wherever these qu | Three buttons in a row at three heights: | fixed 82380f9 |
| 10-40 | B | /inbound/[id] What callers will ask, answering | "Save answer" is filled and pressable with the box empty; the like form in Improve ("Teach an answer") greys it. | fixed 82380f9 |
| 10-41 | B | /inbound/[id] What it notes, adding a detail (also agent page, campaig | One small field shows the word optional twice: | fixed 82380f9 |
| 10-42 | B | admin client Call handling, a row opened | "Change" opens a tick already set ("Use the WHYB Voice default: | fixed 28c02ed |
| 10-43 | B | /inbound/[id] Edit script, "How it talks" (also agent script page) | The chosen round button is the browser's blue; every other chosen mark in the app is green. | fixed 4f2998b |
| 10-44 | B | /inbound/[id] Integrations, "Put back to shared" refused | The error stands under the whole list, not by the row pressed, and does not say which row it is about. | fixed 81afe23 |
| 11-6 | B | `/integrations`, Accounts your agents use; all widths | "Connect each one once. | fixed 057c989 |
| 11-7 | B | `/integrations`, page top and Used on calls; agent Actions tab; campai | The three steps (set up once here, allow per agent, switch on per campaign and line) are never said together. | fixed 0111e1a |
| 11-8 | B | `/integrations`, set-up drawer; agent Actions tab after switching on;  | "For campaigns and lines you have, switch it on there." names no place and links to none; the owner has to find each campaign alone. | fixed 057c989 |
| 11-9 | B | `/integrations`, every section, 375 | The section explanations are hidden behind ⓘ on a phone, so the line that says what each part is for (including the D-1178 lines) is not on the screen | fixed c44e8e3 |
| 11-10 | B | `/integrations`, the after-the-call set-up drawer | "Saves the caller as a lead while on the call." stands directly above "This runs after each call". | fixed 057c989 |
| 11-11 | B | `/integrations`, set-up drawer, Agents that may use it | An agent shown "On" can only be "Open"ed, so switching off means another page, while switching on is one press here. | fixed 057c989 |
| 11-12 | B | `/integrations`, set-up drawer | "Switch on" next to an agent only allows it; nothing runs until a campaign or line is switched on. | fixed 057c989 |
| 11-13 | B | `/integrations`, set-up drawer | "Every agent, new ones too" shows off although all three agents are on, so the switch seems wrong. | fixed 057c989 |
| 11-14 | B | `/integrations`, set-up drawer, when an agent uses it | Delete is simply missing and nothing says why or what to do first. | fixed 057c989 |
| 11-15 | B | `/integrations`, whole page | Very long: | fixed 176a9ac23 |
| 11-16 | B | `/integrations`, WhatsApp from your own number, connected | About 1,900 px at 1440 when everything is fine: | fixed 057c989 |
| 11-17 | B | `/integrations`, Accounts your agents use, connected rows | Each connected account takes about 157 px at 1440 and 260 px at 375: | fixed 176a9ac23 |
| 11-18 | B | `/integrations`, Accounts, 375 | The account, "Used by" and buttons start at x=33 while the name and line above them start at x=89: | fixed 057c989 |
| 11-19 | B | `/integrations`, Google Calendar row, Why? open, 1440 | Opening Why? squeezes the account column: | fixed 057c989 |
| 11-20 | B | `/integrations`, Send results to, 375 | A card says neither what is sent nor for which campaigns, nor the key's age: | fixed 057c989 |
| 11-21 | B | `/integrations`, Recent deliveries, all widths | A row never says where it was sent. | fixed 057c989 |
| 11-22 | B | `/integrations`, Recent deliveries, Destination filter and Paused noti | Every sheet is called "Google Sheet", so two sheets are the same choice twice and the Paused notice cannot say which. | fixed 057c989 |
| 11-23 | B | `/integrations`, sheet row "Not connected" | "Not connected to Google. | fixed 057c989 |
| 11-24 | B | `/integrations`, after a failed Test or Disconnect | The button turns to a red-edged "Try again" and the reason is printed three sections lower, after WhatsApp and Messages to your callers, off the scree | fixed 057c989 |
| 11-25 | B | `/integrations`, after a sign-in that fails or succeeds | The notice appears under all five accounts, not beside the pressed one. | fixed 057c989 |
| 11-26 | B | Campaign Settings, inbound line, agent Actions: a switch that is refus | The reason is printed under the whole list (six or seven rows down). | fixed 4cf4a26 |
| 11-27 | B | Agent Actions tab after switching on | "... | fixed 4cf4a26 |
| 11-28 | B | `/integrations`, after connecting an account | "... | fixed 057c989 |
| 11-29 | B | `/integrations`, account not available | "Why not yet?" opens to "We have not switched this on yet.": | fixed 057c989 |
| 11-30 | B | Agent Actions, campaign, line; 375 | The words get about 155 px between the logo and the switch, so one row wraps to 8 to 10 lines and an email breaks mid-word ("sri.clinic.frontdesk@gm / | fixed 4cf4a26 |
| 11-31 | B | Agent Actions, campaign, line; 375 | The word (Customise, Details) is hidden on a phone and only a chevron is left, so nothing says the row can be changed for this campaign. | fixed 4cf4a26 |
| 11-32 | B | Agent Actions tab, WhatsApp row, 375 | "Has its own settings. | fixed 4cf4a26 |
| 11-33 | B | `/integrations`, Message templates, 375 | Status, Read and Edit never drop below the name, so a long name gets about 80 px and runs to 6 lines. | fixed 057c989 |
| 11-34 | B | `/integrations`, Recent deliveries, 375 | The Result cell is a loose stack: | fixed 057c989 |
| 11-35 | B | `/integrations`, Add destination and Change drawers, What to send | Every owner is shown machine codes ("lead.created", "call.completed") beside the words, even for a Google Sheet. | fixed 057c989 |
| 11-36 | B | `/integrations` drawers and `/integrations/developers` drawer | Browser-blue tick boxes and round choices, off our green look: | fixed 176a9ac23 |
| 11-37 | B | `/integrations`, Add destination | Four words for one thing: | fixed 057c989 |
| 11-38 | B | `/integrations`, Add destination drawer, 375 | Three 122 px cards push the first box down to y = 536 of 812; the button is only reached after scrolling 1,362 px (own system), 1,666 (sheet), 1,142 ( | fixed 057c989 |
| 11-39 | B | `/integrations`, Add destination, set-up and Customise drawers | Where the main button sits changes: | fixed 057c989 |
| 11-40 | B | `/integrations`, Add destination drawer | No Cancel; the only way out is the cross. | fixed 057c989 |
| 11-41 | B | `/integrations`, Change what is sent drawer | Save comes first and Cancel second, the reverse of every other drawer here (Cancel then Save). | fixed 057c989 |
| 11-42 | B | `/integrations`, Add destination and set-up drawers | Closing with the cross, Esc or a press outside throws away a half-filled form without asking. | fixed 057c989 |
| 11-43 | B | `/integrations`, Send to this address, Send to this sheet | The button is grey and nothing says what is missing. | fixed 057c989 |
| 11-44 | B | `/integrations`, LeadSquared, Zoho/HubSpot and own API forms | The opposite: | fixed 057c989 |
| 11-45 | B | `/integrations`, Your signing secret; Your new signing secret; `/integ | Shown once only, yet the cross, Esc or a press outside closes it with no warning. | fixed 057c989 |
| 11-46 | B | `/integrations`, Send a payment link form | Sends with AiSensy by default although the clinic's own WhatsApp number is connected, then blocks Save with "Choose a WhatsApp account first". | fixed 057c989 |
| 11-47 | B | `/integrations`, Know who is calling form, only keys connected | Starts on Zoho, which is not connected, whatever is. | fixed 057c989 |
| 11-48 | B | `/integrations`, Send a payment link form | Reads like a developer's form: | fixed 176a9ac23 |
| 11-49 | B | `/integrations`, owner forms and rows | More developer words shown to owners: | fixed 176a9ac23 |
| 11-50 | B | Links that promise Send results to: agent Actions, campaign and line,  | All land at the top of Integrations, one to two screens above the section. | fixed 0111e1a |
| 11-51 | B | `/integrations`, LeadSquared form | An extra field cannot be removed once added, and the first is called "field 2". | fixed 057c989 |
| 11-52 | B | `/integrations`, WhatsApp section with only an AiSensy key | The accounts row says Connected, while the section below still asks how to start ("I'm new to WhatsApp Business"...). | fixed 057c989 |
| 11-53 | B | `/integrations`, WhatsApp not connected | Two overlapping ways for the same person: | fixed 057c989 |
| 11-54 | B | `/integrations`, WhatsApp set-up, after Continue, 1440 and 375 | The next step opens with its heading hidden behind the top bar (at 1440 "Start" is half cut at y = 96) because the page stays where it was scrolled. | fixed 057c989 |
| 11-55 | B | `/integrations`, WhatsApp signed out by Meta | One fact said seven times: | fixed 057c989 |
| 11-56 | B | `/integrations`, WhatsApp with several problems | Four notices stack, and the header's one word is "One step not finished" while Meta has restricted the account, which is worse. | fixed 057c989 |
| 12-3 | B | Transactions, large, 1440 and 1024, Amount | The minus stands alone on the line above the figure: | fixed 30a0822 |
| 12-4 | B | `/credits`, `/invoice`, `/spend`, `/usage`, 1440 and 375 | They land right (`?tab=credits`, `statements`, `usage`, `usage`), but first an empty cream page in the old look headed "Dashboard" shows for 340 to 82 | fixed cdd9e9c |
| 12-5 | B | All three views, 1440 and 375, when a payment is unfinished or a refun | The balance is not on the first screen. | fixed 6898443ae |
| 12-6 | B | Usage, spending limit, Minutes, large (12,34,567), 1440 and 375 | The number is cut: | fixed 30a0822 |
| 12-7 | B | Receipt and statement, on screen and printed: "Received on 13 Dec, 08: | A money document carries a date with no year | fixed f496720 |
| 12-8 | B | Your credit, by purchase ("Bought 01 Sept, 10:00 am"); Transactions "W | No year either. | fixed 6898443ae |
| 12-9 | B | Statement document: "Billing month 2026-11" | A machine date; everywhere else it is "November 2026" | fixed 30a0822 |
| 12-10 | B | Statement document, lines with a negative or large unit price | "₹-1234.50" in Unit beside "-₹1,234.50" in Amount: | fixed 30a0822 |
| 12-11 | B | Statement drawer, 375 | The line table is 600px wide in a 279px space: | fixed 30a0822 |
| 12-12 | B | Statements list, 375 (and 768 and under for some) | Credit added, Spent, expired and Calls are missing on a phone, and the opened statement does not show credit added or spent either | fixed 057c989 |
| 12-13 | B | Add credit drawer, 1440 and 375 | The pinned bottom bar floats 16px above the bottom of the drawer; the list shows through under it (words "bought on.", a card edge). | fixed 30a0822 |
| 12-14 | B | Add credit drawer, 375 | Continue moves: | fixed 30a0822 |
| 12-15 | B | Any part that fails alone: Calling credit, Monthly platform fee, Auto  | Cards say only "We could not load this. | fixed c5562ad72 |
| 12-16 | B | Partner link, when its own read failed or is still loading | The chip says "Not made" and the fold offers "Make my link" although a link may exist | fixed 30a0822 |
| 12-17 | B | Add credit drawer after the payment window is blocked or fails | Two filled green buttons at once: | fixed 30a0822 |
| 12-18 | B | Add credit drawer, order for a bank transfer | The bar says "✓ Ready to pay", but there is nothing to pay with here; the needed step (transfer, quote the reference) is in the panel. | fixed 30a0822 |
| 12-19 | B | Spending card, table under the chart, all widths | A rupee column is headed "Calls": | fixed 30a0822 |
| 12-20 | B | Fee table, overdue, 1440 and 375; large | Chip "Overdue — outgoing calls paused" becomes a two-line block (three with a large amount) and squeezes the month to "December / 2026". | fixed 30a0822 |
| 12-21 | B | By agent and by call, 375 | In "Charge" the figure sits by its label and the small bar alone at the far right; in the costliest calls the agent's square is at the left and the na | fixed 30a0822 |
| 13-3 | B | All ten areas and 8 more in the sidebar, all widths | The account's settings are spread over two sidebar groups of 18 entries with no settings page to start from. | founder: one Settings page to start from needs its own menu entry, and the server's list of screens (apps/api/copilot/screens.py) must name every entry; add it? |
| 13-4 | B | Team, Alerts, Business profile, Call notices, AI model, 1440x900 | The sidebar does not bring the page you are on into view: | fixed 9122e8178 |
| 13-5 | B | Team, Alerts, Business profile, Call notices, AI model, Messaging cons | Five different save behaviours that look alike. | fixed 7d67bb9 |
| 13-6 | B | Alerts > What you hear about, all widths | Quiet hours is a switch that does nothing until 'Save alerts' is pressed, 140px lower, while the switch in the next panel ('Send me a daily summary')  | fixed 7d67bb9 |
| 13-7 | B | AI model, Call notices, Team (people list), Do not call (two side pane | These panels have no heading while the panel beside them has one, so the first words start at a different height and a screen reader has nothing to ju | fixed f2cfb4fe4 |
| 13-8 | B | When a read fails: Team, Alerts (6 notices at once), Business profile, | The notice says 'We could not load this. | fixed 713db9f |
| 13-9 | B | Alerts and Do not call, failed read, all widths | Six (Alerts) and three (Do not call) identical red notices with the same words and code; none says what did not load. | fixed c5562ad72 |
| 13-10 | B | Every page here, every button that can fail | Buttons are as wide as their longest hidden word ('Try again', 'Saved'), so the inner gaps differ side by side: | fixed 056fcbf |
| 13-11 | B | Business profile > Languages and every 'Closed' box; Alerts > Add some | Tick boxes and radio dots are the browser's blue, 13px, while Alerts, the sign-off boxes and Messaging consent use green, 16px | fixed 7d67bb9 |
| 13-12 | B | Team, 1024 and 375 | 'Invite someone' stands above the list of people, so on a phone the people, which is what the page is for, start low (first name at y=576 of 812) | fixed dba13e5 |
| 13-13 | B | Team > Cancel an invitation, all widths | One press cancels it; no question and no undo, and the link the person holds stops working. | fixed dba13e5 |
| 13-14 | B | Team, after a failed press, all widths | The failure is printed at the top of the table and pushes the whole list down 98px; the row pressed gives no reason. | fixed dba13e5 |
| 13-15 | B | Team > Send invite, first look, all widths | The page's main button is grey and dead with no reason until three letters are typed; the kit has waitingFor for this | fixed dba13e5 |
| 13-16 | B | Alerts, 375 | Not-sent channels show only '–' with no channel name, so 'A campaign finished' reads 'Bell ☑ – – Email ☑ –'; the owner cannot tell which three are off | fixed 7d67bb9 |
| 13-17 | B | Alerts > Remove a person, all widths | One press removes them; no question, no undo, and the word is green like 'Open agents', not the danger red Team uses for Remove | fixed 7d67bb9 |
| 13-18 | B | Alerts, emails bouncing, 375 | Each bouncing address is its own notice on the bare page; three take 470px before the first setting. | fixed 7d67bb9 |
| 13-19 | B | Alerts > bouncing > Why? | 'To use a different address, ask us.' with no button or link to ask | fixed 7d67bb9 |
| 13-20 | B | Alerts > Add someone, empty press, all widths | 'Add and send code' with an empty box does nothing at all: | fixed 7d67bb9 |
| 13-21 | B | Business profile > Opening hours, typing the first time of a day, all  | As soon as 'Opens' is set, and before 'Closes' can be, the row turns red: | fixed 6429767 |
| 13-22 | B | Business profile > Opening hours, server refusal | A refusal about hours is printed under all seven days, because each day falls back to the section's error | fixed 6429767 |
| 13-23 | B | Business profile, 375 | A week of hours takes 1,170px: | fixed 6429767 |
| 13-24 | B | Business profile, side panel, all widths | 'Legal name: | fixed 6429767 |
| 13-25 | B | Business profile, all widths | 'Done' stands over Opening hours while six of seven days say 'Not set'; the page also says '8 of 8 answers given'. | fixed 6429767 |
| 13-26 | B | Business profile, 'One at a time', finished, 1440 | The same eight finished answers are listed twice side by side: | fixed 6429767 |
| 13-27 | B | Business profile > bin on a branch, service, question, person, contact | One press removes a filled row at once; no undo and no question, and the bin has no words | fixed 6429767 |
| 13-28 | B | AI model, 1440 and 375 | The current model is said three times above the choices: | fixed f2cfb4fe4 |
| 13-29 | B | Messaging consent > Record drawer, all widths | The person must type a 'Call ID from Call logs' by hand to record a spoken yes. | fixed 4753d1a |
| 13-30 | B | Data rights > What your agents remember, all widths | 'Memory is off. | fixed fa0493e |
| 13-31 | B | Data rights > page head, 375 | Three buttons break unevenly: | fixed fa0493e |
| 13-32 | B | Data rights > a request, 1440 and 375 | Four small buttons of equal weight per request, of which one only opens a drawer and three close the case for good with one press and no question: | fixed fa0493e |
| 13-33 | B | Data rights > Export or Erase from a request | The drawer opens with an empty number box: | fixed fa0493e |
| 13-34 | B | Your privacy notice, 1024 and 375 | 'Not said at the start of a call' (260 to 355px of text) and the blanks list stand above the document, so on a phone the draft itself starts at y=625 | fixed fa0493e |
| 13-35 | B | Messaging consent > Record drawer, 'They do not want messages', all wi | The form for a refusal still explains a yes: | fixed e365bed |
| 13-36 | B | Every drawer here (Record an answer, Log a request, Export, Erase), 37 | The title is not level with the closing cross: | fixed 44d9f5d |
| 13-37 | B | Data rights | The same act has two very different brakes: | fixed fa0493e |
| 13-38 | B | If data leaks, steps 1, 4 and 5 | Step 1 says 'Change passwords. | fixed fa0493e |
| 14-3 | B | /admin, a service has stopped calls, all widths | The "Calls have stopped" panel is a heading with nothing under it (74 px box, 20 px of extra empty foot): | fixed 2ab4f9c |
| 14-4 | B | Every other admin page, same state | The top bar says only "Calls have stopped. | fixed 846ee94ea |
| 14-5 | B | /admin, 375 | The client list scrolls sideways and the name does not stay: | fixed 2ab4f9c |
| 14-6 | B | /admin, 375 | The first column is 120 px, so "/c/vidya-degree-college · Education or coaching · added 14 Dec 2026" takes five lines and rows are 130 to 170 px high; | fixed 2ab4f9c |
| 14-7 | B | /admin, 1024 | Same squeeze: | fixed 2ab4f9c |
| 14-8 | B | /admin, 1024 | The amber "Identity not filed" chip is wider than its column and touches the credit column (chip ends at 676, "₹0.00" starts at 675) | fixed 2ab4f9c |
| 14-10 | B | /admin, 375 | Filter chips and the table are cut 13 and 9 px before the panel's edge, with a hard edge: | fixed 2ab4f9c |
| 14-11 | B | /admin, list failed, all widths | "New client" is switched off with "Can't add clients until the list loads.", though adding does not need the list; the sidebar's own New client still  | fixed 2ab4f9c |
| 14-24 | B | Failed reads: pinned charts, business types on New client, Admin accou | The notice says only "We could not load this." with no name of what failed, and the retry button passed to it is not drawn when the server calls the f | fixed 801b3f7 |
| 14-25 | B | /admin/announcements, failed | The screen passes "Announcements did not load." but it is never shown | fixed 69c40b6 |
| 14-29 | B | Sidebar, any page low in the list, 1440 and 1024 | The page you are on is hidden under the footer: | fixed 9122e8178 |
| 14-30 | B | Phone menu, 375 | "superadmin · all clie..." is cut off | fixed 9122e8178 |
| 14-43 | B | Search palette, 375 | No visible way to close it: | fixed a9c95f86f |
| 14-46 | B | Phone menu open, 375 | Pip's round button stays bright and pressable over the dimmed page beside the open menu | fixed 9122e8178 |
| 14-50 | B | /admin/new, before typing | The help under Web address reads "Left blank: | fixed 801b3f7 |
| 14-52 | B | /admin/new | Owner's Name and Mobile are optional and not marked so; what is required is not marked either. | fixed 801b3f7 |
| 14-62 | B | /admin/new, done | After success the page still says "New client. | fixed 801b3f7 |
| 14-69 | B | /admin/health, 1024 | The client column is 88 px: | fixed 7f298b4 |
| 14-89 | B | /admin/announcements | "The newest 3 of 21 are shown." and there is no way to see the others (true once there are more than one page) | fixed 69c40b6 |
| 14-103 | B | /admin/operators, Add drawer | "Cannot Cannot see or change the vendor API keys, cannot change..., cannot use..., cannot give..., cannot add": | fixed e76ca02 |
| 14-104 | B | /admin/operators, Add drawer | An ordinary Admin gets the same red danger line as a super admin | fixed e76ca02 |
| 14-109 | B | /admin/operators, Change tier | The act is a small 28 px, 12 px button beside a 35 px, 15 px "Cancel": | fixed e76ca02 |
| 14-122 | B | /admin/call-complaints, proof late | A missed deadline still says "Due 14 Dec, 06:30 pm"; only the red says it is late | fixed 6229ff5 |
| 14-134 | B | /admin/assistant, 1440x900 and 1024 | The box to type in is cut by the bottom of the window (it starts at 844 of 900): | fixed 26a4432 |
| 14-139 | B | Sidebar, an ordinary admin (not super admin), every page | Each page they may not open stays in the menu with a lock and a four-line sentence under it: | fixed a9c95f86f |
| 14-143 | B | /admin/call-complaints, Set up, the address cannot be shown, 1440 | The red notice is stuck to the button (0 px between them) and the button turns red and says "Try again" without of what | fixed 6229ff5 |
| 14-145 | B | /admin/assistant, 375 | Same as row 134 on a phone: | fixed 26a4432 |
| 15-4 | B | T/spend, Agents, 375, ordinary figures | Margin and "trial covered" sit side by side on one line; margins start at x 165, 166 and 163, so they line up with nothing above. | fixed 2ef12c8 |
| 15-6 | B | T/spend, Agents, 1024 and 1440, large figures | The Margin column is cut at the panel edge ("−₹12,72,0"). | fixed 2ef12c8 |
| 15-10 | B | T/credits, Credit lots, 375 | The Opened column (when, from where, sold at whose rates, the lot's id) is dropped on a phone, though the re-price form asks the person to type the lo | fixed 4b0238f |
| 15-11 | B | /admin/spend, Each client's month, 375 | The card drops Our cost and Margin %. | fixed 29bbe65 |
| 15-13 | B | T/invoice, line unit prices | Unit prices have no Indian commas beside amounts that do: | fixed 736b467 |
| 15-14 | B | T/commercials, In effect now, 1440 and 375 | The three per-minute rates have no commas (₹2892.10, ₹3411.50, ₹4776.36) between fees that do (₹4,214.65, ₹3,071.55). | fixed 736b467 |
| 15-15 | B | T/commercials, Every agreement table | Same ungrouped rates (₹4511.48) beside grouped fees. | fixed 736b467 |
| 15-16 | B | /admin/balances, service drawer | Rupees are rounded to one decimal: | fixed 2ab4f9c |
| 15-17 | B | /admin/balances, services table, 1440 and 1024 | The money column "Left" is left-aligned, unlike money in every other table, so amounts cannot be compared down the column. | fixed 2ab4f9c |
| 15-18 | B | T/spend, Spend cap, 1440 | The minutes note follows each amount on the same line, so ₹1,418.55, ₹4,537.92, ₹1,427.61 and ₹3,979.65 all start and end at different places. | fixed 2ef12c8 |
| 15-19 | B | T/spend, Spend cap, 1440 | "Spent · December 2026" wraps to three lines and its value to three right-aligned lines, the last being the one word "cap". | fixed 2ef12c8 |
| 15-21 | B | /admin/payments, Recent payments | Status, amount, method and "Open client" run together in one line, so amounts never line up from row to row. | fixed 4505fd9 |
| 15-22 | B | /admin/payments, Disputes, all widths | The disputed amount is joined to the client's name ("Sri Clinic · ₹999.00") and is never in line with the next one. | fixed 4505fd9 |
| 15-23 | B | T/credits, Credit lots | "₹3,990.33 left of ₹1,524.92" puts two amounts and words in one left-aligned cell; nothing lines up. | fixed 4b0238f |
| 15-24 | B | /admin/spend, Show every column, 1024 | Margin and four more columns are off the edge. | fixed 29bbe65 |
| 15-27 | B | Money board at 1024 and 375, T/spend at 375: "Revenue · December 2026" | The label wraps to two lines, so its figure drops about 19px below the figure beside it. | fixed 29bbe65 |
| 15-28 | B | T/commercials facts, 375 | Long labels (Monthly retainer, Base overage rate / min, Second overage rate / min, AI model surcharge / min, Most campaign calls at once) wrap, so the | fixed 4b0238f |
| 15-29 | B | T/spend figures, 1440, 1024 and 375 | Five figures in three columns: | fixed 2ef12c8 |
| 15-31 | B | T/invoice, tax lines, 1440 and 375 | The rate falls alone on a second line ("Invoice tax component 1 @" / "52.0%"). | fixed 7344f54 |
| 15-33 | B | T/invoice, sheet head | "Date of issue" reads "12 Dec, 10:30 am" with no year, on a document for accountants. | fixed f496720 |
| 15-34 | B | T/commercials (In effect from, Until, Recorded, every agreement row, p | No year on any date. | fixed d2c427e |
| 15-41 | B | /admin/spend, Voice cost model (two places) | Sends the reader to "the ops model-prices panel", which is not the name of any page, and gives no link. | fixed 29bbe65 |
| 15-59 | B | /admin/payments, Disputes | "held —" is shown with no meaning when nothing is held; "reason goods not received" runs on as if one phrase. | fixed 4505fd9 |
| 15-63 | B | T/credits, Credit lots, Opened column | Each row is three lines of machine ids: | founder: the override stays as it was |
| 15-65 | B | T/credits, words pointing at the old layout | "Use Correct a wrong entry above" (it now lives in the Fix or adjust drawer), "on the ledger below" inside a drawer, "Type the lot's id from above", " | founder: the override stays as it was |
| 15-74 | B | /admin/payments, Contest | Cancel throws away the written answer and chosen files at once. | fixed 4505fd9 |
| 15-75 | B | T/credits, Issue a refund | The button for money that cannot come back is the ordinary green, and the amount is not on it. | fixed 4b0238f |
| 15-76 | B | T/credits, Refund, Give credit, Re-price, End trial | The button is off with no line saying what is missing. | fixed 4b0238f |
| 15-78 | B | T/credits, refund and grant | The refusal comes after the button; in Record it comes before. | fixed 4b0238f |
| 15-82 | B | T/credits, Record a payment, wrong confirmation | "These do not match" shows, but only the first box turns red, not the one to fix. | fixed 526b68ce0 |
| 15-84 | B | T/credits, seven forms (Record, Correct, Restate, Refund, Give, Start, | "Why?" is 13.5px beside a 12px hint, and a field that has one stands 111px from the next while others stand 96px. | fixed 4b0238f |
| 15-93 | B | T/credits, Fix or adjust drawer | After choosing, there is no way back to the list. | fixed 4b0238f |
| 15-96 | B | T/commercials, Agree new terms, 1440 | Boxes in one row are 16px out of line (tops 354 and 338): | fixed d2c427e |
| 15-107 | B | /admin/calling-numbers, Mark filed | The button is off with no line saying the reference is missing. | fixed a5b2aae |
| 15-108 | B | /admin/calling-numbers | Each number is shown twice: | fixed a5b2aae |
| 15-122 | B | /admin/new-numbers | Several filled green buttons at once, one for each "Our turn" row, against one filled button a page. | fixed a5b2aae |
| 15-126 | B | /admin/payments, Disputes, all widths | "Accept (refunds the customer; cannot be undone)" is red text that starts 12px in from the lines above (8 on a phone) and jumps to 4px in when Contest | fixed 4505fd9 |
| 15-127 | B | /admin/payments, Disputes, 375 | The dangerous choice is a two-line text link above a bordered "Contest", so the less dangerous one looks like the only button. | fixed 846ee94ea |
| 15-129 | B | All pages here | Five looks for "open this": | fixed 4505fd9 |
| 15-131 | B | /admin/payments, "Events to tick" | A fold with no chevron or sign: | fixed 4505fd9 |
| 15-145 | B | /admin/payments, Disputes, 375 | The "Show resolved disputes" tick box pushes the title down: | fixed 4505fd9 |
| 15-147 | B | /admin/payments, set-up, 1440 | "Webhook URL" wraps to two lines, the address to two more, and the copy icon stands alone on the next. | fixed 4505fd9 |
| 15-170 | B | /admin/new-numbers, failed | The same error is shown twice, one panel under the other, when both reads fail. | fixed a5b2aae |
| 15-171 | B | /admin/qa-sampling, failed | The failure is said three times: | fixed 89ac65a |
| 15-172 | B | /admin/payments (3 panels), /admin/new-numbers, /admin/qa-sampling, /a | "Try again in a minute." with no Try again button. | fixed 4505fd9 |
| 15-173 | B | All T/ pages, client itself failed | The page is one small red panel: | fixed 925c48a |
| 16-3 | B | prompt, every part except Live and Script | The line under the agent's name says "Each save waits for Apply to live calls." on Voice, Call handling and Reply length, where a save works at once ( | fixed 5a4bd14 |
| 16-4 | B | prompt `?section=test`, running test | "Promote A", "Promote B" and "Stop, keep the control" change what callers hear on one press, though "Roll back to this", which does the same thing, as | fixed 5a4bd14 |
| 16-5 | B | KYC, submitted | Approve and Reject act on one press. | fixed eac58e8 |
| 16-6 | B | KYC, document review | Approve is grey until the PAN box is ticked and nothing says why. | fixed eac58e8 |
| 16-7 | B | KYC | Two checks on one page seem to disagree: | fixed eac58e8 |
| 16-8 | B | every page here, 375 | Too much before the page: | fixed 936a1da |
| 16-9 | B | prompt, 375, opened on Model, Call handling or A/B test | The open part's pill is off the right edge, so the strip shows no chosen part (Model is cut in half). | fixed 567adfa |
| 16-10 | B | prompt, state read failed | A card "Voice platform" with a title and nothing under it. | fixed 5a4bd14 |
| 16-11 | B | call handling, prompt limits, numbers side card, all widths | Setting rows add their own 14px above the first and below the last row, so these cards have about 32px above and 32-36px below the words; every other  | fixed d804708 |
| 16-12 | B | numbers, 1440, "Account ceiling" | In the narrow side card the label gets about 75px: | fixed d804708 |
| 16-13 | B | all pages with a warning | Warning titles show in the same regular weight as the text under them ("Business type not confirmed", "This account is suspended.", "Callers still hea | fixed 759414b |
| 16-14 | B | prompt, call handling, all widths | Our own name in small letters: | fixed 5a4bd14 |
| 16-15 | B | header and overview, overdrawn, 375 and 1440 | The minus sign stays at the end of one line and the amount starts the next ("Overdrawn: | fixed aaf5633 |
| 16-16 | B | numbers, add-a-number, all widths | Rent has no Indian grouping: | fixed 56a5b24 |
| 16-17 | B | numbers (Existing number), call handling | Staff read the client's voice: | fixed 83e3490e5 |
| 16-18 | B | lead details, all widths | The page draws the campaign's own editor: | fixed d97f0ad |
| 16-19 | B | business details, 1440/375 | Hints of 22 to 45 words with NOT and NEW in capitals. | fixed c6af491 |
| 16-20 | B | overview, business type warning | At 1440 the select and button take about 355px, so the text wraps into 270px. | fixed d99a5b5ba |
| 16-21 | B | prompt, call handling | Two filled buttons on one screen, in two sizes: | fixed 5a4bd14 |
| 16-22 | B | KYC, Record a verification, 1440 | The chosen Status is cut: | fixed eac58e8 |
| 16-23 | B | language model, per-account choice (patched) | A model that cannot be chosen fades its own reason to 60%, so the one sentence that explains it is the hardest to read. | fixed 73ff416 |
| 16-45 | B | KYC and language model, record read failed | The warning says "Retry the read above; the form comes back with it", but no retry is drawn above (see 2), so the form cannot be brought back without  | fixed 713db9f |
| 16-46 | B | KYC, Require DigiLocker on | "Stop requiring DigiLocker" acts on one press and asks no reason, though turning it on needs one and it is what holds outgoing calls. | fixed eac58e8 |
| 17-4 | B | Any failed read on activity, closure, feature-flags, dnd-scrub, dnc, m | "We could not load this. | fixed 713db9f |
| 17-5 | B | feature-flags, dnd-scrub, dnc, maintenance, failed read. Seen | One failure, told twice: | fixed d354bce |
| 17-6 | B | Every form here for a read-only operator. Seen | A disabled field looks exactly like a live one: | fixed f6de1cf |
| 17-7 | B | ops/dnc, suppress drawer, 375. Seen | The pinned button bar floats over the form: | fixed 3203a71 |
| 17-8 | B | People (invite, remove access, wrong address) and both DNC drawers, al | Drawers of one console end in different ways: | fixed 639b33b |
| 17-9 | B | Suppress numbers, invite, wrong address, remove access; close, erase,  | Typed work is lost without a word on a stray tap outside, Escape or a tab press; a pasted list of numbers to suppress is the worst case. | fixed d354bce |
| 17-10 | B | dnd-scrub form before a reference is typed, all widths. Seen | The last field is labelled "Type to confirm": | fixed f59b9c4 |
| 17-11 | B | ops/healer switched off, 375. Seen | "The auto-healer is switched off", in red, comes after every problem and result: | fixed bdaffdd |
| 17-12 | B | ops/healer, "Post on the status page" fold. Code, form seen | The same public post asks first when it starts from a problem (dialog "Show this on the status page", Cancel / Post it) and goes out on one press here | fixed bdaffdd |
| 17-13 | B | ops/whatsapp, Meta set-up. Seen | "Served until 14 Dec 2026" in a calm grey chip, eight days after that date (today is 22 Dec 2026). | fixed ebcd30f |
| 17-14 | B | ops/maintenance, Schedule drawer. Seen (dead button), code (rest) | "Schedule it" is grey with no reason. | fixed b02c799 |
| 17-15 | B | ops/maintenance, "Call off this window?", all widths. Seen | The two answers are "Cancel" and "Call it off", which mean the same thing in plain English. | fixed b02c799 |
| 17-16 | B | Time boxes in Change window, 375. Seen | "04:00 AM" is cut: | fixed 4b0238f |
| 17-17 | B | closure, lifecycle, invite, wrong address, remove, scrub, on arrival.  | An amber line scolds before anything is typed ("A reason is required", "That does not look like an email address." on an empty box), and repeats the " | fixed d354bce |
| 17-18 | B | feature-flags, a flag "Left over from an older release" with no overri | "Change caller_memory" opens a form that can never be saved: | fixed 8574bcc |
| 17-19 | B | ops/alerts table and drawer, all widths. Seen | A row reads "Emailed" (a chip) and "not sent" (red) at once. | fixed bdaffdd |
| 17-20 | B | lifecycle, all widths. Seen | A greyed "Suspend" keeps its amber words and amber border, so it looks ready to press. | fixed 5c82fe7 |
| 17-21 | B | ops/dnc list, 375. Seen | Each number carries an extra line, the grey word "Actions" and "…", so a row is 143px against 95px for a read-only operator. | fixed 3203a71 |
| 17-22 | B | Typed confirmations, all widths. Seen | The grey placeholder is the very word to type (CLOSE, SUPPRESS, RELEASE), so an empty box looks filled, and a right answer changes only the border col | fixed 6212090 |
| 17-23 | B | lifecycle, suspended or closed. Seen | Under "Account state: | fixed 5c82fe7 |
| 17-24 | B | People, role list on every member row, all widths. Seen | Choosing a role saves at once, with no question. | fixed 639b33b |
| 17-25 | B | ops/whatsapp, Clients table, 1024. Seen | Two of six columns, Templates and Status, are off the right edge; "No end date from Meta" is cut by the fade. | fixed ebcd30f |
| 17-26 | B | Dates on activity, closure, erasure, people, dnc, alerts, maintenance, | No year anywhere: | fixed f496720 |
| 17-27 | B | ops/dnc suppress and release drawers, save failed, all widths. Seen | The failure appears at the top of the drawer, above the fields (release: | fixed 3203a71 |
| 18-2 | B | config, every short Change drawer; voices: Test Koyal, Choose accounts | Save floats mid-drawer (y 460-810) at the LEFT, with a tick, no Cancel, and blank white under it. | fixed 7c5956e |
| 18-3 | B | config > Credentials > Key management, after a failed re-lock | "Try again" does nothing: | fixed 7c5956e |
| 18-4 | B | engine, Switch drawer; engine/pipecat, Move calls drawer | After a failed save, Esc or the cross closes the drawer and loses the typed reason without asking | fixed f909ef5 |
| 18-5 | B | engine, Switch drawer, 375 | A failed switch shows no reason: | fixed f909ef5 |
| 18-6 | B | ops, broken | Three of the five status links (#outbound, #slowdown, #registration) go nowhere: | fixed 7c5956e |
| 18-7 | B | ops, broken (health, drift, deletions, recordings, Pipecat Cloud, regi | Six identical "We could not load this." with no name and no Try again | fixed 7c5956e |
| 18-8 | B | voices, broken | One bare "We could not load this." with no name and no Try again | fixed 9215087 |
| 18-9 | B | ops, broken | "We do not know whether outbound calling is halted" sits bare on the canvas, with jargon: | fixed 7c5956e |
| 18-10 | B | ops, all widths | Summary, strip and fold say 46 stuck; the open panel says 19 stuck and 27 not sent: | fixed 7c5956e |
| 18-11 | B | ops > Carrier recordings | "Delete this recording" is permanent and runs on one press | fixed 7c5956e |
| 18-12 | B | ops > Call loop on Pipecat Cloud | Stopping a live session runs on one press | fixed 7c5956e |
| 18-13 | B | config, money and percent forms (plivo_inr_per_usd, plivo_tax_pct, wal | Broken words: | fixed 7c5956e |
| 18-14 | B | config, plivo_tax_pct | A ₹ stands in front of a percentage | fixed 7c5956e |
| 18-15 | B | config, every number and duration form (97 settings also carry the ran | Range said twice and the value echoed: | fixed 7c5956e |
| 18-16 | B | every md Drawer with unsaved words (config Change, voices account draw | "Close without saving?" strip: | fixed 44d9f5d |
| 18-17 | B | config, 375, every section after the first few | The row of section pills never scrolls to the selected one: | fixed 567adfa |
| 18-18 | B | config, broken | Two notices for one failure, bare on the canvas, no Try again, search bar gone | fixed 7c5956e |
| 18-19 | B | config > Exchange rate and Vendor credentials, broken | Same double notice inside each panel | fixed 7c5956e |
| 18-20 | B | config, no permission | Five panels repeat the same two sentences, each with its own "What is hidden?", bare on the canvas (157 words to say one thing) | fixed 7c5956e |
| 18-21 | B | config, language models, model price forms (input, output); Voice plan | The example is cut mid-word and starts with a figure, so an empty box looks filled: | fixed 7c5956e |
| 18-22 | B | voices, a list row whose switch is locked | The reason is only for screen readers, though the code comment says it is said beside the switch. | fixed 9215087 |
| 18-23 | B | voices, a voice that is ON but gone or no longer sold | It cannot be switched OFF from the list, though its own drawer allows it | fixed 9215087 |
| 18-24 | B | voices, voice drawer | Closing it loses a typed name, tags and the consent form (speaker, statement, file) without asking | fixed c13ddea |
| 18-25 | B | voices, 1440 | Up to five filled buttons on one page: | fixed 0e0c68c |
| 18-26 | B | voices, nothing added | Two filled Add voices buttons 200px apart | fixed 9215087 |
| 18-27 | B | voices > Gnani, Koyal, 1440 | "Choose accounts" while closed floats mid-row (x 457-607 of 48-1127) with its reason at the far right | fixed 9215087 |
| 18-28 | B | voices > Gnani, Koyal, Mayna lists of agents, 375 (and 36px rows at 14 | Linked names have 44px lines inside a sentence, so its lines are 33px apart ("does not speak / Unspoken language") and rows are uneven | fixed 9215087 |
| 18-29 | B | engine/pipecat and /bolna, 375 | Step rows give no sign that they open or are open: | fixed f909ef5 |
| 18-30 | B | config > Dashboard AI data-use; engine/pipecat step 6 | "Pip may run here" is rgb(23,144,79) at 13.5px: | fixed 7c5956e |
| 18-31 | B | config, search with no match | The suggestion link "Voice engine" has the same 4.1:1 green, and is 89x22 to touch | fixed 7c5956e |
| 18-32 | B | config > Model prices, "Available to customers" | Same 4.1:1 green in the good verdict | fixed 7c5956e |
| 18-33 | B | config, language models, 1440 and 375 | Long: | fixed 7c5956e |
| 18-34 | B | engine/pipecat step 6 "Agents find answers by meaning" | Opening an optional step draws the whole knowledge price list and the whole dashboard data-use panel inside it: | fixed f909ef5 |
| 18-35 | B | config > Rate card | About 230 words in three barred blocks stand before the prices | not ours: the one-price session owns the panel |
| 18-36 | B | config > Rate card | Jargon and a broken figure: | not ours: the one-price session owns the panel |
| 18-37 | B | config > Rate card table, 375 | Four of eight columns show; the rest is cut to the right with little sign | not ours: the one-price session owns the panel |
| 18-38 | B | config > Rate card, small volume table, 1024 and 375 | "Average minute costs us" is cut | not ours: the one-price session owns the panel |
| 18-39 | B | config > Exchange rate | One fact three times (line, green notice, list), and "for an unknown date" twice | fixed 7c5956e |
| 18-40 | B | config, any setting that reaches live agents (Webhook base URL and oth | "Applies to live agents now" is a paragraph of about 45 words with "engine-side config" | fixed 7c5956e |
| 18-41 | B | config, every section | Every setting takes about 109px because "Default  Details Show" is a third line in each row; the Not set list is over 9000px and 2046 words | fixed 7c5956e |
| 18-42 | B | ops (Outbound calling, Slowdown, Stuck messages), config (Per-minute r | Panels that end in a button have about 30px under it instead of 18 | fixed 056fcbf |
| 18-43 | B | voice comparison | No main action: | fixed 607dcf9 |
| 18-44 | B | voice comparison, a round | Two filled buttons at once: | fixed 607dcf9 |
| 18-45 | B | voice comparison, a round | What the scale means ("1 is robotic, 5 sounds like a person.") comes after both scales, just above Save | fixed 607dcf9 |
| 19-4 | B | /admin/ops/how-agents-speak #words and #sound · every width | Typed words are thrown away without asking. | fixed bef2ea6 |
| 19-5 | B | /admin/ops/how-agents-speak #words and #sound · every width | Remove acts at once and cannot be taken back. | fixed bef2ea6 |
| 19-6 | B | Both consoles, every screen that shows Telugu or Hindi without a langu | Telugu falls to whatever font the computer has. | fixed 2a4293d |
| 19-7 | B | /admin/ops/how-agents-speak #listening · every width · list previews a | Telugu inside typewriter text is hard to read. | fixed 75e4ab6bd |
| 19-8 | B | /admin/ops/how-agents-speak #words, #sound · every width | English labels are drawn in the Telugu font and read out as Telugu. | fixed bef2ea6 |
| 19-9 | B | /admin/ops/how-agents-speak #words · 1440 and 375 | Two short words take a 90 px row. | fixed bef2ea6 |
| 19-10 | B | /admin/ops/how-agents-speak · no language in use · every width | An empty white box about 38 px high is the first thing on the page. | fixed bef2ea6 |
| 19-11 | B | /admin/ops/how-agents-speak #listening · Show: All lists · every width | 543 lists on one page, 65,510 px tall at 1440. | fixed bef2ea6 |
| 19-12 | B | /admin/ops/how-agents-speak #listening · every width | The rows speak code. | fixed bef2ea6 |
| 19-13 | B | /admin/ops/how-agents-speak #listening · every width | Two long paragraphs on every waiting list. | fixed bef2ea6 |
| 19-14 | B | /admin/ops/how-agents-speak #listening · six groups | Six groups have no written title and show their code name in small letters: | fixed bef2ea6 |
| 19-15 | B | /admin/ops/how-agents-speak and its review; the three folds of /admin/ | No Try again button when the page itself does not load. | fixed bef2ea6 |
| 19-16 | B | /admin/ops/pip-quality · Answers to review · every width | The one thing to act on cannot be opened. | fixed b932508 |
| 19-17 | B | /admin/ops/pip-quality · By area · 1024 | The "Low" column is cut off at the right edge, and it is the reason the table exists: | fixed b932508 |
| 19-18 | B | /admin/ops/pip-quality · figures · every width | "Answered by a backup model: | fixed b932508 |
| 19-19 | B | /admin/ops/call-mistakes · Waiting for you · every width | One filled green button per ask: | fixed 762d486 |
| 19-20 | B | /admin/ops/call-mistakes · Use this rule dialog, both Take it out dial | The dialog does not show the rule. | fixed 762d486 |
| 19-21 | B | /admin/ops/call-mistakes · Script fixes and Rules tried · 1024 | The last columns are cut: | fixed 762d486 |
| 19-22 | B | /admin/ops/reply-speed · one client · every width | "1 clients had calls." | fixed b932508 |
| 19-23 | B | /admin/ops/reply-speed · every width | The page says "per client" but has no client in it. | fixed b932508 |
| 19-24 | B | /admin/ops/reply-times against /admin/ops/reply-speed · every width | The same waits are named and measured in two ways on two pages one menu apart. | fixed 8694722 |
| 19-25 | B | /admin/ops/reply-times · every table with a client, voice or setting n | Names are squeezed to one word a line while figures have room: | fixed 8694722 |
| 19-26 | B | /admin/ops/reply-times · 375 · every table card | One value is torn into two. | fixed 8694722 |
| 19-27 | B | /admin/ops/how-agents-speak, its review, /admin/ops/reply-times, /admi | Pip's round button covers things in use: | fixed 9122e81 |
| 20-2 | B | Main button after any refusal, all widths: /auth/sign-in, /auth/admin/ | The button's words change to "Try again" with a retry arrow and a 1px red ring, also for refusals another press cannot cure: | fixed 2c40b33 |
| 20-3 | B | /signup business step and its success screen, all widths; /auth/sign-i | Text stands on the ASCII voice pattern. | fixed d08ebb48e |
| 20-4 | B | All 11 /auth/** pages, all widths, whenever the page is taller than th | The build number stands in its own 48px strip under the scrolling page (y 852 to 900 at 1440x900; 764 to 812 at 375x812). | fixed d08ebb48e |
| 20-5 | B | Grey main buttons: sign-in (both realms), both code steps, reset passw | The button is dead with no reason given. | fixed d08ebb48e |
| 20-6 | B | /auth/sign-in, /auth/admin/sign-in, both forgot-password pages, /signu | The malformed address goes to the server; the answer comes back as a general red notice, the field is not marked and focus does not go to it | fixed 355c880 |
| 20-7 | B | Every sign-in and signup form while offline | The button spins on "Signing in…" for ever, with no refusal; the request then goes by itself when the line returns. | fixed 01e576369 |
| 20-8 | B | /signup code step, wrong code, all widths | The six boxes keep the refused code, never turn red, never shake, and focus stays in the password. | fixed d08ebb48e |
| 20-9 | B | /signup code step, password on the blocked list | The server says "That password is a run of keys next to each other"; the screen gives the general "That password is too easy to guess" in a notice, an | fixed d08ebb48e |
| 20-10 | B | /auth/accept-invitation, person who already has an account | The words say "Already have an account? Enter its password.", but the box is "New password", must be typed twice, shows the rule for making one, and i | fixed d08ebb48e |
| 20-11 | B | /signup business step, agreements not loaded or still loading | "Set up my business" stays green and does nothing when pressed with the other fields filled: | fixed d08ebb48e |
| 20-12 | B | /signup business step, list of business kinds not loaded | The box says "Loading the kinds of business…" while the line under it says "Could not load the list. | fixed d08ebb48e |
| 20-13 | B | /signup, "Confirm your email address first" | The step sends the person to /auth/account, where the first line is "Not linked to an account yet. | fixed d08ebb48e |
| 20-14 | B | /auth/account, a person with no business yet | "Not linked to an account yet. | fixed d08ebb48e |
| 20-15 | B | /auth/admin/bootstrap, used or expired link | The form stays up under "This setup link cannot be used", with a green "Try again" that can only fail again | fixed d08ebb48e |
| 20-16 | B | Operator "Still there?" dialog, all operator pages | On a phone the red "Sign out now" stands first, above "Stay signed in", in a dialog that comes up unasked over someone's typing. | fixed d08ebb48e |
| 20-17 | B | "Email me a code" in the step-up dialog (any guarded operator action)  | The pressed button disappears and focus falls to the page body (measured BODY in both), in the dialog's case behind the dialog. | fixed d08ebb48e |
| 20-18 | B | Password set, dead reset link, reset link sent; by the same code invit | The form is replaced and focus falls to the body (measured on the first three); the new words are not announced | fixed d08ebb48e |
| 21-4 | B | /pricing pack list, 375 | The highlighted "Lowest rate" row has 0px left padding: | fixed 3f106ea13 |
| 21-5 | B | Header, all pages | The logo is a picture, not a link. | fixed 3f106ea13 |
| 21-6 | B | /, /telugu | The two pages disagree. | fixed by main f59ce63 |
| 21-7 | B | /resources against home and /solutions | "Nothing you type is answering a caller until you publish it" against "goes to the agent once it has been read, with no approval step". | fixed 3f106ea13 |
| 21-8 | B | / and /roi calculator, first mode, as it opens | The result reads ₹72,800 for us against ₹64,000 for hiring, but the verdict says "a small team can match the running cost". | fixed 3f106ea13 |
| 21-9 | B | / closing, against every page | "WHYB Voice does not open accounts online. | fixed 3f106ea13 |
| 21-10 | B | /resources first line | "there is no client in production to write one about": | fixed 3f106ea13 |
| 21-11 | B | /resources, Wallet and credits | "lasts 12 months" is typed in, while /pricing prints the live figure (27 in the sample). | fixed 3f106ea13 |
| 21-12 | B | /roi | "the page makes no request and stores nothing": | fixed 3f106ea13 |
| 21-13 | B | /why-whyb-voice | The intro promises a third answer, "what this website refuses to say". | fixed 3f106ea13 |
| 21-14 | B | / | "What is different in your business by next week": | fixed 3f106ea13 |
| 21-15 | B | /, /industries (all four trades), /resources card 2 | Workshop talk to buyers: | fixed 3f106ea13 |
| 21-16 | B | Last panel of /pricing, /security, /trust, /resources, /industries | The heading invites a question ("Ask us what it would cost", "Ask us the hard questions", "Still have a question this site does not answer?") but the  | fixed 3f106ea13 |
| 21-17 | B | Last panel, 18 pages | The same paragraph on every page, whatever the heading. | fixed 3f106ea13 |
| 21-18 | B | Calculator, /, /roi | The answer is not on screen while you change a number on a phone: | fixed 3f106ea13 |
| 21-19 | B | Calculator, assumptions open, 1024 and up | The left panel grows by about 1,300px and the right column stays empty beside it | fixed 3f106ea13 |
| 21-20 | B | Calculator number boxes | "32000", "21240", "5000" and the result "10000 telecallers" have no commas; every other figure has | fixed 3f106ea13 |
| 21-21 | B | Calculator number boxes, typed | Clearing a box writes 0 at once; 999999 calls a day is taken without a word though the slider stops far lower, giving ₹36,39,99,636 a month | fixed 3f106ea13 |
| 21-22 | B | Calculator tick "Also weigh the value of the leads at stake" | A loose line between two panels, belonging to none, in the browser's own blue on a green page; 16px box | fixed 3f106ea13 |
| 21-23 | B | Calculator, voice choice | Clear can be picked while its own caption says "Not open yet" | fixed 3f106ea13 |
| 21-24 | B | /, /roi, /solutions, /pricing, /why-whyb-voice, /resources, /at-a-glan | Trade words an owner will not know: | fixed 3f106ea13 |
| 21-25 | B | / closing, Already a client | "Your business is at `/c/your-slug`, the URL we gave you" | fixed 3f106ea13 |
| 21-26 | B | /solutions drawing, Opening notices | Shows "after the opening line". | fixed 3f106ea13 |
| 21-27 | B | Drawings on /, /solutions, /security, /pricing | Buttons in the drawings are round pills ("Create campaign", "Add it", "Review this launch", "Check"), while "Save limit" is square; the real console u | fixed 3f106ea13 |
| 21-28 | B | Drawings on /, /industries, /why, /solutions, /security | Labels not as the console shows them: | fixed 3f106ea13 |
| 21-29 | B | Home voice list drawing, 1024 and up and phone | The chosen voice has a grey bar where its name should be, and each row prints "te-IN" | fixed 3f106ea13 |
| 21-30 | B | /security drawing, How long you keep it | Two of three rows show grey bars in place of the time | fixed 3f106ea13 |
| 21-31 | B | All drawings, 1440 and 375 | Words at 10px and 11px: | fixed 3f106ea13 |
| 21-32 | B | /solutions, Qualification drawing, 375 | "What did they ask for? e.g. | fixed 3f106ea13 |
| 21-33 | B | Header and menu, all pages | Nothing marks the page you are on, seen or spoken | fixed 3f106ea13 |
| 21-34 | B | Site | /status and the five /jobs pages are in neither header nor footer; found only through cards and links on other pages | fixed 3f106ea13 |
| 21-35 | B | Footer, 375 | 22 links wrap in ragged rows about 55px apart with no headings; about one whole phone screen, on every page | fixed 3f106ea13 |
| 21-36 | B | /security and home "Where each part runs" | One paragraph of about 200 words, 18 lines at 1440 and about 37 on a phone; hard for anyone to read | fixed 3f106ea13 |
| 21-37 | B | /pricing first screen | The intro is over 60 words with four prices: | fixed 3f106ea13 |
| 21-38 | B | Every page but home | No button of its own on the first screen; only the one in the header | fixed 3f106ea13 |
| 21-39 | B | Page tops | Three different tops. | fixed 3f106ea13 |
| 21-40 | B | Section spacing and sizes | Section padding on a phone is 80px on /pricing, /roi, /solutions, /industries and in the last panel, 64px elsewhere. | fixed 3f106ea13 |
| 21-41 | B | Length | Home is about 17,800px at 1440 and 27,000px at 375, about 33 phone screens and 3,155 words. | fixed 277cd2ad1 |
| 21-42 | B | Printing any page but legal | Parts not yet scrolled to print blank, checked on /security (rule cards, drawings) | fixed 3f106ea13 |
| 21-43 | B | /status with no connection | "Checking…" for about 17 seconds before it says it could not load. | fixed 3f106ea13 |
| 22-3 | B | trade, integration and city pages (24) · price in the text against the | Two prices for Studio on this site's own pages with no explanation: | fixed 7c62be059 |
| 22-4 | B | /guides/ai-calling-agent-price-in-india · "That month on our price" | The guide's own card promises "one month worked out", but the section lists 935 minutes and two rates and never gives a rupee total. | fixed ec8d5dc6e |
| 22-5 | B | 24 trade, integration and city pages, /telugu, /business-types, /prici | The title says everything is in the figure. | fixed 7c62be059 |
| 22-6 | B | 15+ deep pages with a two-column table · phone (375, 320) | A two-column table loses its column names on the phone. | fixed ec8d5dc6e |
| 22-7 | B | /guides/is-ai-calling-legal-in-india · table "The three kinds of busin | The title says three; the table has four rows | fixed ec8d5dc6e |
| 22-8 | B | /integrations/whatsapp · "Three ways to connect your number" | The heading and the contents list say three ways; the table shows four (AiSensy, Interakt, your own Meta app, signing in through Meta) | fixed ec8d5dc6e |
| 22-9 | B | /integrations/property-portals · "what property offices use it for" | The link goes to the page of all trades, not to the real-estate page, which exists | fixed ec8d5dc6e |
| 22-10 | B | /integrations/google-calendar · "Put back to shared undoes it" | There is no button with this name. | fixed 277cd2ad1 |
| 22-11 | B | /integrations/your-own-api and /developers · "under Integrations, For  | No place has this name. | fixed ec8d5dc6e |
| 22-12 | B | /industries · last card under the trades | "Not one of these four?" stands right after eight trade cards | fixed ec8d5dc6e |
| 22-13 | B | /industries · the four big trade sections | Each of the four trades has its own page now, but its big section has no link to it. | fixed ec8d5dc6e |
| 22-14 | B | /business-types and /resources · how many trades | /business-types says "Four trades, in depth" and /resources "which of the four", but eight trade pages exist, and the business-type cards do not link  | fixed ec8d5dc6e |
| 22-15 | B | /guides, /resources and the share text of /guides · promise of sources | The page says each guide links to the page it comes from. | fixed ec8d5dc6e |
| 22-16 | B | /industries (Coaching) against /industries/coaching-institutes · demo  | One page sells "Book the demo class", and its example call says "I have booked the demo for Friday at 5 PM". | founder: the Hindi example line on /industries (coaching) says the demo is booked, while /industries/coaching-institutes says not to book demo classes in the calendar; may the Hindi line say noted? Our English words are changed |
| 22-17 | B | all deep pages, 38 of 39 have 1 to 8 such paragraphs · 768 and wider | Body text runs up to 97 characters a line (car-dealers 97, call-recording 97, DND 96, Hyderabad 96, coaching 94). | fixed ec8d5dc6e |
| 22-18 | B | /integrations/google-sheets · example table · 1440 | The table that shows what the sheet looks like breaks its date into three lines ("2026-", "12-21", "18:42") and the summary into six, while the page h | fixed ec8d5dc6e |
| 22-19 | B | payment, appointment, auto-dialer and speed guides · how many times a  | The guides give different limits with no word on why: | fixed ec8d5dc6e |
| 22-20 | B | /integrations/your-own-api · example request · 320 | The web address in the speech bubble is one long word, 317px in a 278px box, and the box hides what does not fit. | fixed ec8d5dc6e |
| 30-4 | B | Any refusal another press cannot cure: Team invite 403, Team role 409, | The button turns into "Try again" with a retry arrow under words such as "Only the account owner can invite people" or "You already have ten routines" | fixed c7fa5d0 |
| 30-5 | B | Buttons and switches after a save, all widths: Team invite, hand over, | Page focus after a save that worked, because the pressed button turns grey for good or leaves the page. | fixed c7fa5d0 |
| 30-6 | B | Every switch saved at once: both call notices, daily summary, "only ca | Space on a switch loses the focus at once and it does not come back. | fixed c7fa5d0 |
| 30-7 | B | Every switch saved at once, all widths | While it saves the switch does not move, it only fades to half strength (up to 3 s here). | fixed 307472491 |
| 30-8 | B | Alerts, Daily summary, "Evening / Morning", all widths | Pressing the other time shows nothing at all until the answer: | fixed 7d67bb9 |
| 30-9 | B | Messaging consent, Record an opt-in, after a good save, all widths | The emptied form at once shows an amber warning "An opt-in has to record what it rests on. | fixed e365bed |
| 30-10 | B | Messaging consent, Record an opt-in, 375 | The answer "Where this number stands now" starts 78px below the bottom of the sheet. | fixed e365bed |
| 30-11 | B | Data rights, Erase someone's data, newly filed, all widths | The most serious act on the page ends in silence: | fixed fa0493e |
| 30-12 | B | Data rights, Erase, already being erased, all widths | The red button shows a green tick and "Filed" while the line under it says "Already being erased, so nothing new was filed." | fixed fa0493e |
| 30-13 | B | Pip page, Approvals, approving something that no longer applies, all w | A green "Approved" with a tick is shown while the answer is "Nothing to do. | fixed 26a4432 |
| 30-14 | B | Pip page, Approvals, a plan, all widths | While Decline works, Approve stays green and can be pressed, and the other way round. | fixed 26a4432 |
| 30-15 | B | Pip page, Approvals, 375 | The result ("Approved. | fixed 26a4432 |
| 30-16 | B | Team, Cancel an invitation; Alerts, Remove a person; 1440 | The row leaves and the next person's Cancel or Remove slides under the pointer, already lit red. | fixed 7d67bb9 |
| 30-17 | B | Business profile, one at a time, Skip, all widths | "Skipped" with a tick appears on the Skip button of the next question, as if that one were skipped. | fixed 47168e5 |
| 30-18 | B | Business profile, one at a time, every step, all widths | The code means to move focus to the new question's heading; it goes to the page instead. | fixed 47168e5 |
| 30-19 | B | AI model, Save, 375 | On a phone nothing says it worked. | fixed 7d67bb9 |
| 30-20 | B | Do not call, Add 1 number, all widths | No tick and no "Added". | fixed e365bed |
| 30-21 | B | Data rights, the three answers to a request, all widths | The toast says only "Saved". | fixed fa0493e |
| 30-22 | B | Team, "Access removed" notice, all widths | An amber warning for something that worked. | fixed dba13e5 |
| 30-23 | B | Team, hand over refused, all widths | A red bar inside the amber bar: | fixed dba13e5 |
| 30-24 | B | Screen that stopped working, all widths | It says "Nothing was changed or lost." When it stops while a form is being filled, the typed answers are gone. | fixed c7fa5d0 |
| 30-25 | B | Alerts, sample email or WhatsApp sent twice quickly, all widths | A green tick "Sent" on the button while the words beside it say "Sent a moment ago. | fixed 7d67bb9 |
| 30-26 | B | Success toast, 375 | It lies over the announcement and the top bar (menu, search, bell) for 5 s after every save. | fixed c7fa5d0 |
| 30-27 | B | Pip page, Activity, Undo, all widths | After Undo the row no longer says what was undone: | fixed 26a4432 |
| 30-28 | B | Call notices, 1440 and 375 | "Saving…" and "Saved. | fixed 307472491 |
| 30-29 | B | Call notices, blocked by one agent's opening line, all widths | The fix form opens above the switch that was pressed and pushes it down 298px (1440) and 331px (375). | fixed 7d67bb9 |
| 30-30 | B | Dashboard, removing a pinned chart, all widths | Pressing X shows nothing until the answer; the card stays and the X can be pressed again. | fixed 0cb9b03 |
| 30-31 | B | Alerts, Remove a person, 375 | While it works "Removing" has no spinner and runs about 7px past the panel's inner edge. | fixed 7d67bb9 |
| 30-32 | B | Alerts, Add someone from your team, all widths | The form closes, the page shortens 174px (1440) and 228px (375), and only the toast "Code sent" says anything. | fixed 7d67bb9 |
| 30-33 | B | Pip page, Run now on a routine; Team, Send again and Cancel at 375 | Chosen from a menu that closes; then nothing shows while it works. | fixed b3dbaa4 |
| 31-1 | B | Every save that replaces its own form: signup finished and closed scre | Focus falls to the page body (measured BODY each time) and the new words are not announced. | fixed 01e5763 |
| 31-2 | B | /auth/sign-in and code step, accepted | The server has said yes, but the password box empties and the button goes to pale "Done" and then dead grey "Sign in" while the console loads. | fixed d08ebb48e |
| 31-3 | B | /signup, server busy (503) and email not verified | "Try again" and "I have done that" only bring the form back. | fixed d08ebb48e |
| 31-4 | B | /signup, web address taken (409) | The reason stands at the top of the page (y about 185 of 900 at 1440), the pressed button about 450px lower; on a phone the reason is off the screen. | fixed 01e576369 |
| 31-7 | B | Agreements changed while the page was open (409 "Read it again"): /agr | The button says "Try again" and would send the same old wording; nothing is read again. | fixed 4c63a4bc7 |
| 31-8 | B | Any refusal that a second press cannot cure: brief 403 and 409, name t | The button loses its name and says "Try again", though the same press can only be refused again. | fixed 2c40b33 |
| 31-9 | B | /agents/first, new account, "Skip for now" refused | The owner ends on the same step again (page redrawn, focus on its heading) with a red "Could not put this away". | fixed a6c9a34 |
| 31-10 | B | /setup, save refused and then skip refused | Two notices one above the other and two "Try again" buttons side by side; Skip has lost its name, so nobody can tell which is which. | fixed 47168e5 |
| 31-11 | B | /verify-business, DigiLocker return | (a) On arrival with "not finished yet", "Check again" wears a green "Checked" though nobody pressed it. | fixed 0bc03a7 |
| 31-14 | B | /verify-business, "Send for review" accepted, 375 | The step closes up and the page stays at the same scroll place, so the owner is looking at "Calling numbers" and a greyed "Accept the pledge"; "In rev | fixed 0bc03a7 |
| 31-19 | B | A list the frame itself reads comes back malformed: /c/…, /c/…/agents, | The whole console goes, menu and logo too, for a bare "Something went wrong on this page." The operator is offered "Open your console" and "Go to the  | fixed a9c95f86f |
| 31-22 | B | /agents/new longer flow, name taken (409) | The reason shows on "Check and build", where the name cannot be changed: | fixed 4c63a4bc7 |
| 31-30 | B | First run, from "Call me now" to the end of the call | No way to stop or go back if the number is wrong; only "Skip for now" is there. | fixed 4c63a4bc7 |
| 32-2 | B | Agent header, Put it live, both widths | The most important press on the page gets the weakest answer: | fixed 82380f9 |
| 32-3 | B | Every save that closes its own form, hides its own bar, or uses a swit | Keyboard focus falls to the page, so the next Tab starts at the top. | fixed c7fa5d0 |
| 32-4 | B | Settings, Most one call can cost, Set limit | The form just closes: | fixed 82380f9 |
| 32-5 | B | Knowledge: edit a fact, edit a service, add a pinned fact | The form closes and nothing says it was saved | fixed 0eaa54b |
| 32-6 | B | Company training, About the business | The form closes and nothing says it was saved, while Training right under it toasts | fixed 0eaa54b |
| 32-7 | B | Company training, How to say names | The words "Saved. | fixed 0eaa54b |
| 32-8 | B | Knowledge, Remove note, then Undo in the toast | Undo says nothing. | fixed 5781d67 |
| 32-9 | B | Knowledge, Remove note, then Undo | "3 scripts still say what you removed." stays at the top although the note is back. | fixed 5781d67 |
| 32-10 | B | Knowledge, any removal that is still in a script, both widths | The page jumps to the top by itself to show that notice (375: | fixed 5781d67 |
| 32-11 | B | /inbound/<line>, Pip has finished writing, both widths | The decision is below the screen: | fixed 8fdc76c |
| 32-12 | B | /inbound/<line>, after Keep or Discard, both widths | 440 to 640px of page disappears above the finger, so the person is left at "What callers will ask" or "What it notes" and never sees the new script | fixed 8fdc76c |
| 32-13 | B | /inbound/<line>, Stop writing | The whole view vanishes. | fixed 8fdc76c |
| 32-14 | B | /inbound/<line>, Pip could not finish | "Pip's last try did not finish. | fixed 4f2998b |
| 32-15 | B | Settings, How it works (model) | The bar vanishes and the only "Saved" tick is at the top of the panel, off the screen. | fixed 82380f9 |
| 32-16 | B | Settings, main language changed | The answer is a notice at the top of the panel. | fixed 82380f9 |
| 32-17 | B | Agents list and header, agent switched off after 86 calls | The side panel says "Before its first call, 5 of 6 done", which is false | fixed 82380f9 |
| 32-18 | B | Agents list, Delete… on a working agent | The owner asked to delete. | fixed 82380f9 |
| 32-19 | B | Knowledge, rename a note, 375 | The name box is 45px wide: | fixed 307472491 |
| 32-20 | B | Knowledge, rename in the file's drawer, 375 | The toast "Renamed" lies over the drawer's title, which is the thing that changed, and over its close button for 5 seconds. | fixed c7fa5d0 |
| 32-21 | B | Knowledge, Add service and Add question and answer, both widths | The success is drawn as a failure: | fixed 0eaa54b |
| 32-22 | B | Actions, switching an action on, both widths | The answer, "Setup 1 is on for Asha. | fixed 4cf4a26 |
| 32-23 | B | Actions, "Use the shared ones" | It throws away this agent's own settings with one press: | fixed 4cf4a26 |
| 32-25 | B | Every refusal that a second press cannot cure (403, 409 "Already answe | The button loses its own name and says "Try again", though trying again can only fail the same way | fixed c7fa5d0 |
| 32-60 | B | Knowledge, Pin | The fact vanishes from under the finger and nothing says where it went. | fixed 0eaa54b |
| 33-4 | B | /follow-ups/<id>, Publish works, all widths | Nothing says so. | fixed eac079a |
| 33-5 | B | /leads/<id>, They agreed to calls, Save works | The dialog closes and the written message "Saved. | fixed 29f9ed0 |
| 33-6 | B | /follow-ups/<id>, Remove this step is refused | The step vanishes, comes back, and the reason is printed under the whole step list. | fixed eac079a |
| 33-7 | B | /leads table, 1440 and 1024, ticking people far down | The bar that acts on ticked people sits above the table and does not follow. | fixed 02da7fa |
| 33-8 | B | /lead-sources, Waiting for you, Call now works, 1440 and 1024 | The row leaves and the next person slides up, with their own Call now exactly under the pointer (1156, 774 both times). | fixed 33e39df |
| 33-9 | B | /lead-sources, Waiting for you, an answer is refused | The button says "Try again", though a colleague has already decided and pressing again can never work. | fixed 33e39df |
| 33-10 | B | /make-a-call, call placed or booked, all widths | The card never says who: | fixed 043ce46 |
| 33-11 | B | /settings/lead-details, How calls end, saving on its own, all widths | "Saving…", "Saved" and every refusal are printed only at the foot of the section, 300 to 3,000px below the box being typed in. | fixed 3715999 |
| 33-12 | B | /settings/lead-details, Keep all or Keep none works | No word of what happened. | fixed 3715999 |
| 33-13 | B | /settings/lead-details, Rename stages and Rename (always captured) wor | The form just closes; no tick, no toast. | fixed 3715999 |
| 33-14 | B | /lead-sources, a Meta source is added, all widths | The screen says "Saved. | fixed 33e39df |
| 33-15 | B | Focus after a save that works, many places, all widths | Keyboard focus falls to the page itself, so the next Tab starts from the top of the page. | fixed c7fa5d0 |
| 33-16 | B | Send a WhatsApp (Call logs, call page, Leads, lead page), a message wi | "What they receive" keeps printing "Hello {{1}}, here is our price list for {{2}}" after both blanks are filled in, so nobody sees the message that wi | fixed 02da7fa |
| 33-17 | B | /calls/<id>, Listen to this call, all widths | The press prepares the recording and then shows a stopped player at 0:00, so a second press on Play is needed to hear anything. | fixed 81a6310 |
| 33-18 | B | /lead-sources, Fields your form sends, both the names and the kind of  | The "Saved" toast comes while the second half is still being sent: | fixed 33e39df |
| 33-19 | B | /lead-sources, Receiving switched off or on is refused, 375 | Nothing visible happens: | fixed 33e39df |
| 33-20 | B | /lead-sources, a source switched off | The toast says "New leads from it are turned away for now." while the row's chip says "Saved, not called". | fixed 33e39df |
| 33-21 | B | /lead-sources, Meta setup, Recover unread leads finds some | The button shows a tick and "Recovered" and the box a green bar when only 1 of 3 came back. | fixed 33e39df |
| 34-3 | B | /phone-number, "Yes, they have it", both | The whole step goes with no word. | fixed cfd1f31 |
| 34-4 | B | /phone-number?section=existing, Change, Save, both | The form closes with no word, and the one instruction that matters, "Then dial the new codes and test again.", closes with it. | fixed 47b5d43 |
| 34-5 | B | /inbound/[id], choosing another voice agent, both | The choice springs back to the old agent for the whole 3 s wait, with no waiting sign, so it looks refused. | fixed 81afe23 |
| 34-6 | B | /campaigns, Pause on a row, both | The button ends with a tick and "Resumed" for 2 s while the row says Paused. | fixed 123b618b5 |
| 34-7 | B | /campaigns/[id], Stop campaign, start again, all three widths | Pressing Stop answers "Campaign paused / Calls not yet made wait until you resume." and starting again answers "Campaign resumed". | fixed 123b618b5 |
| 34-8 | B | /campaigns/[id], after confirming the opt-out review, both | It says "Reviewed 22 Dec, 10:30 am. | fixed 123b618b5 |
| 34-9 | B | /campaigns/[id] Script and /inbound/[id], saving one part refused (409 | The reason is drawn at the top of the Script fold, not by the Save just pressed. | fixed 123b618b5 |
| 34-10 | B | Campaign and line, "main task" Save, both | The box closes with no tick, toast or word. | fixed 123b618b5 |
| 34-11 | B | /campaigns/[id], Stop repeating, both | Toast: | fixed 123b618b5 |
| 34-12 | B | Integrations, "Save for this campaign only", both | The drawer closes with no toast or tick. | fixed 057c989ba |
| 34-13 | B | /campaigns/[id], changing the campaign's agent, both | For the whole wait the old agent stays green and all cards fade, with no "Saving". | fixed 123b618b5 |
| 34-14 | B | Integrations switches (during and after the call), both | Every switch fades, the pressed one keeps its old position, and nothing is said when it is done. | fixed 4cf4a26 |
| 34-15 | B | Integrations, Put back to shared, both | Pressing one row shows "Putting back…" on every changed row (three at y 490, 579, 688). | fixed 123b618b5 |
| 34-16 | B | /campaigns/[id] Improve, "Keep this answer", both | It throws the owner to the Script tab at once. | fixed 123b618b5 |
| 34-17 | B | Results, "Make the spreadsheet" with no Google account, 375 | "Connect Google Sheets first." appears below the drawer's visible part, so the press seems to do nothing. | fixed 123b618b5 |
| 34-18 | B | /campaigns/[id] Improve, after "Fix this step" or "Rewrite the opening | It says "Review it in Set up, under Script." There is no "Set up": | fixed 5ede91e |
| 34-19 | B | /phone-number, Release this number, both | "… is released. | fixed cfd1f31 |
| 34-20 | B | /phone-number, Confirm this number, both | The notice disappears with no word; "Confirmed" is never seen. | fixed cfd1f31 |
| 34-21 | B | /phone-number, "It's approved, use it", and the Save our number switch | The drawer closes with no word, on a change that decides whose WhatsApp callers hear from. | fixed 057c989 |
| 35-1 | B | WhatsApp: Edit details saved, New message and Edit message sent to Met | The drawer closes and nothing at all is said, though the words are written in the code ("Profile saved", "Sent to Meta") and can never appear. | fixed 057c989 |
| 35-2 | B | After these work, 1440 and 375: Add a key, Replace, Disconnect (key, a | Focus falls to the page body (recorded each time), so a keyboard or screen reader user is thrown to the top of a page that is over 3,000px long on a p | fixed 057c989 |
| 35-3 | B | Used on calls, set-up changed and saved, 1440 and 375 | The panel comes back looking exactly as before. | fixed 057c989 |
| 35-4 | B | Add an integration, saved, 1440 and 375 | The form turns into "Agents that may use it" with every agent off and no word that it saved, or that nothing uses it yet. | fixed 057c989 |
| 35-5 | B | Add destination, Google Sheet, added, 1440 and 375 | The form fills itself again with "Call results" and "Add sheet" comes back live beside "Sheet added". | fixed 057c989 |
| 35-6 | B | Add destination, LeadSquared, connected, 1440 and 375 | An end with no way on: | fixed 057c989 |
| 35-7 | B | Set-up saved with an agent switched off, 1440 and 375 | "It is now off for Lakshmi. | fixed 057c989 |
| 35-8 | B | Add destination, own system, finished, 1440 and 375 | Back at the top of the page with focus on Add destination. | fixed 057c989 |
| 35-9 | B | Add destination, own system, refused 409, 375 | The refusal is 208px above what is on screen (y -208). | fixed 057c989 |
| 35-22 | B | Auto top-up, "Approve a payment method" refused, 1440 and 375 | The refusal opens at the bottom of the card: | fixed 30a0822 |
| 35-23 | B | Auto top-up, bank has not confirmed yet, 1440 and 375 | Corner message "Payment method approved. | fixed 30a0822 |
| 35-24 | B | Low-credit email saved, 1440 and 375 | Save disappears the moment it works and "Use WHYB Voice's" slides under the pointer in its place (seen lit up as if pointed at); a second tap undoes t | fixed 30a0822 |
| 36-4 | B | T/credits, Give credit, done / 375 | Same as above: | fixed 4b0238f |
| 36-5 | B | T/credits: Record, Correct, Restate, Refund, Give, Re-price, Start tri | After the save works the keyboard place is lost: | fixed 4b0238f |
| 36-6 | B | T/credits, Record a payment, recorded / 1440, 375 | The red warning "This puts real money on Sri Clinic's wallet · There is no undo" stays above the green receipt, and "Type the bank's reference first." | fixed 4b0238f |
| 36-7 | B | T/credits, Record a payment that was already recorded / 1440, 375 | The button shows a tick and "Recorded" while the notice beside it says "Already recorded. | fixed 4b0238f |
| 36-8 | B | T/commercials, Agree new terms, nothing changed / 1440, 375 | A green tick "Recorded" beside "These are already the terms in effect. | fixed 4b0238f |
| 36-9 | B | T/credits, Make a test call, call not placed / 1440, 375 | Amber "This test call was not placed" and, 20 px under it, a tick and "Done". | fixed 4b0238f |
| 36-10 | B | T/credits receipts: Record, Correct, Restate / 1440, 375 | The receipt says the entry is "on the ledger below" while it stands in a drawer that covers the ledger; nothing is below. | fixed 4b0238f |
| 36-11 | B | T/credits receipts: Record, Correct, Restate / 1440, 375 | Two or three raw 36-letter ids inside sentences ("Entry 0190a1b2-c3d4-…", "It opened lot 0190a1b2-…"). | fixed 4b0238f |
| 36-12 | B | T/credits, Correct that empties the wallet / 375 | The worst news of the act, "Sri Clinic cannot place or answer calls until this wallet is topped up", comes last, under the ids: | fixed 4b0238f |
| 36-13 | B | T/credits, Re-price a lot, done / 1440 | The receipt says "Re-priced. | founder: the override stays as it was |
| 36-14 | B | T/credits, where the receipt stands / all | Three places in one group of nine forms: | fixed 4b0238f |
| 36-15 | B | T/credits, Make paid, done / 1440, 375 | The form stays full (reason, 500, 500) under a grey "Make paid and give ₹500.00" for good, with the red "becomes a paid account now" still above the g | fixed 4b0238f |
| 36-16 | B | T/credits, Start trial, done / 1440, 375 | "Enter how many days this client was promised." stands under the green "On us for 14 days", as if the act had failed. | fixed 4b0238f |
| 36-17 | B | Every refused save on these screens (403, 409) / 1440, 375 | The notice says "You may not do this. | fixed 4b0238f |
| 36-18 | B | Refused save in a form without a footer / 375 | The refusal is inserted above the button and pushes it off the screen while it holds focus: | fixed 4b0238f |
| 36-20 | B | /admin/new, client made / 375 | The form is replaced by the result but the page stays scrolled: | fixed 801b3f7 |
| 36-21 | B | /admin/new, client made / 1440, 375 | Focus is lost to the page body when the form goes. | fixed 801b3f7 |
| 36-23 | B | /admin/announcements, New, Cancel after typing / 1440, 375 | Cancel throws the typing away without asking; Escape, the X and the scrim do ask. | fixed 69c40b6 |
| 36-24 | B | T/commercials, Agree new terms, Escape after typing / 1440, 375 | The drawer closes at once and the typing is gone. | fixed 4b0238f |
| 36-27 | B | T/commercials, Agree new terms, recorded / 1440, 375 | The drawer stays open, filled, with the green button live again: | fixed 4b0238f |
| 36-28 | B | T/commercials, Record bank transfer / 1440, 375 | Real money is recorded with one word, "Done", for 2 seconds, and nothing after. | fixed 4b0238f |
| 36-29 | B | T/commercials, Withdraw the waiver / 1440, 375 | One press starts charging the client again: | fixed 4b0238f |
| 36-32 | B | /admin/call-complaints, Send proof, done / 1440, 375 | Said twice in two words, "Proof sent" and a button "Done"; the empty upload box and the grey button stay; focus is lost. | fixed 6229ff5 |
| 36-38 | B | /admin/new, no permission / 1440, 375 | The page is fully open: | fixed 801b3f7 |
| 36-39 | B | T/credits and T/commercials, no permission / 1440, 375 | "Record a payment", "Fix or adjust", "Start trial" and "Agree new terms" stay live and green; the refusal is inside the drawer, and in Record, Correct | fixed 4b0238f |
| 36-48 | B | /admin/new-numbers, Documents drawer: Send to the phone company, Ask t | The drawer closes and nothing is said. | fixed a5b2aae |
| 36-49 | B | /admin/new-numbers, Give up the old number, done / 1440, 375 | A number is given up for good and the dialog closes without one word. | fixed a5b2aae |
| 36-53 | B | /admin/payments, Contest / 1440, 375 | Pressing Contest opens the form but focus is lost (the button is replaced), and it is lost again when the contest is sent. | fixed 4505fd9 |
| 36-55 | B | /admin/balances, a service's drawer, Escape after typing a figure / 14 | The drawer closes at once and the typed figure is gone, no question. | fixed 8fdd4b7ed |
| 37-2 | B | ops/dnc, Suppress numbers sent, 375. Seen | The result cannot be seen. | fixed 3203a71 |
| 37-3 | B | Every form that empties, or leaves the page, after a save: DNC suppres | The keyboard position is lost: | fixed e4f426e16 |
| 37-4 | B | People: remove access, wrong address, send the link again, waiting. Me | Focus is lost one step earlier than above: | fixed 639b33b |
| 37-5 | B | People, change a role, waiting, all widths. Seen | Choosing "Owner" for Kiran snaps the list back to "Staff" for as long as the save takes (1.5 s here), with no spinner or word. | fixed 639b33b |
| 37-6 | B | People, change a role refused (409), 375. Seen | The refusal is drawn under the row that was changed; if the row is not on screen (here the page was at the top) nothing visible happens at all. | fixed 639b33b |
| 37-7 | B | Lifecycle, suspend then reactivate, all widths. Seen | The reason typed for the suspension stays in the hidden box: | fixed 5c82fe7 |
| 37-8 | B | Lifecycle, after suspend or reactivate, all widths. Seen | The green tick is drawn on the button for the opposite act: | fixed 5c82fe7 |
| 37-9 | B | Closure, erasure finished, all widths. Seen | With "Data erased on 22 Dec, 07:30 pm" on the same page, the top still says "Closed · 30 days to undo", "Records are erased on 21 Jan, 06:30 pm", "Tim | fixed 5c82fe7 |
| 37-10 | B | KYC, "Require DigiLocker", turned on or off, all widths. Seen | The green tick says the opposite of what happened. | fixed eac58e8 |
| 37-11 | B | KYC, Approve and Reject, all widths. Seen | The decision is never confirmed. | fixed eac58e8 |
| 37-12 | B | Numbers, Add a number: give one we hold, and buy one, all widths. Seen | The money action ends in silence. | fixed 56a5b24 |
| 37-13 | B | Numbers, Take it back and Give it up for good, all widths. Seen | Nothing says it is done. | fixed 56a5b24 |
| 37-14 | B | Numbers, Answered by, waiting, all widths. Seen | You choose Asha and the list snaps back to "Nobody: | fixed c24e32299 |
| 37-15 | B | DND scrub, recorded, all widths. Seen | Two results that need opposite actions look the same at the button. | fixed f59b9c4 |
| 37-16 | B | Business details, saved, all widths. Seen | The save contradicts itself: | fixed c6af491 |
| 37-17 | B | Knowledge awaiting approval, Approve or Reject, all widths. Seen | The decision ends in silence. | fixed aaf5633 |
| 37-18 | B | Agent page, Live, Publish done, 375 and 1440. Seen | The big tick is followed by our own long id: | fixed 5a4bd14 |
| 37-19 | B | Agent page, Script, Save as new version done, all widths. Seen | Saving looks like losing the work: | fixed 5a4bd14 |
| 37-20 | B | Language model, saved, all widths. Seen | Three lines disagree: | fixed 73ff416 |
| 37-21 | B | Lead details, Replace on 1 campaign, done, all widths. Seen | After a red, not-to-be-undone replace, the dialog closes and the fold it was started from snaps shut. | fixed d97f0ad |
| 37-22 | B | Do-not-call, search the full list, number found. Seen | Dead end: | fixed 3203a71 |
| 38-9 | B | ops, Halt all outbound, Resume outbound, Switch slowdown mode, Resend  | For the two seconds in which the button shows its tick ("Halted", "Resumed", "Switched", "Queued") it is greyed out, so the good news looks like a dea | fixed 7c5956e |
| 38-10 | B | ops, Halt all outbound, 375 | After the press the button has moved 64px down (20px at 1440) because the state line and reason appear above it; on the phone it leaves the window, so | fixed 7c5956e |
| 38-11 | B | ops, Halt, Slowdown, vendor answer: save refused for good (403) or tak | The button changes to a green "Try again" though another press can only fail again; the notice above pushes it down 26px (1440), 68px (375), 72px in t | fixed 7c5956e |
| 38-12 | B | ops, Slowdown mode, after the switch | The select keeps the mode just chosen, so the form at once shows a red notice that the platform is already in that mode, and the option in the box is  | fixed 7c5956e |
| 38-13 | B | ops, Resend stuck messages, after the press | The answer ("19 messages queued to resend") appears far above the button, off the window on both widths, beside a second green notice "Nothing is stuc | fixed 7c5956e |
| 38-14 | B | ops, Vendor deletion, Save the answer | The drawer closes and the row is gone but nothing says it was recorded: | fixed 5765bea01 |
| 38-15 | B | config, 5 drawers of 363 at 1440x900 (Test Koyal on chosen accounts, T | Measured list of who has known fault 1 of the first round: | fixed 7c5956e |
| 38-16 | B | config, "Shadow comparison store", 375 | The four choices do not fit: | fixed 7c5956e |
| 38-17 | B | config, "Platform default LLM", 375 | The chosen value is cut inside the closed box: | fixed 7c5956e |
| 38-18 | B | config, "Supplier registered address" at 1440 and 375, "Where Bolna's  | One-line box for a long value: | fixed 7c5956e |
| 38-19 | B | config, 207 of 364 drawers at 375, 14 at 1440 | The title runs to two lines because "Change" is put before a name that is already a sentence ("Change Tell us when the Plivo balance is low") | fixed 7c5956e |
| 38-20 | B | config, 29 settings that reach live agents | "Applies to live agents now" runs 4 to 6 lines at 1440 and 5 to 9 at 375, the same sentence each time (the first round listed this on one setting; it  | fixed 7c5956e |
| 38-21 | B | config, after every save | The result says for the third time what the row above it already shows: | fixed 7c5956e |
| 38-22 | B | config, save refused because the person may not (403) or because the s | The button turns into a green "Try again" though pressing it can never work, and a red ring stays round it | fixed 7c5956e |
| 38-23 | B | config, somebody else saved first (412) | One fact five times: | fixed 7c5956e |
| 38-24 | B | config, 412, after Keep mine | The question is answered but a red "Changed meanwhile. | fixed 7c5956e |
| 38-25 | B | engine, Try again and Try all again on agents that did not move | After a press the row's button sits grey as "Trying..." with nothing saying when it ends, focus is lost to the page, and a toast tells the reader to w | fixed f909ef5 |
| 38-26 | B | engine, Bolna, Try it with one agent, after Move this agent | The form does not clear: | fixed f909ef5 |
| 38-27 | B | engine set-up, Does it answer?, 375 | The answers appear under the bottom of the window (y 824 of 812) after "Asked": | fixed f909ef5 |
| 38-28 | B | config > Per-minute rates, after Record the rate | "Recorded. | fixed 7c5956e |
| 38-29 | B | config > Rate card, Record card with no start day, 375 | Pressing Record card seems to do nothing: | not ours: the one-price session owns the panel |
| 38-30 | B | config, every inline form that closes after a save (Phone number price | Focus drops to the page, and because the form above the finger folds away the page moves under it: | fixed 7c5956e |
| 38-31 | B | config, saying that it worked | Four ways on one page: | fixed 7c5956e |
| 38-32 | B | config > Rate card, after Record card, 1440 and 375 | The form (more than a window high) closes and the page stays where it was scrolled, so the operator lands in the middle of the "Prices" settings list, | not ours: the one-price session owns the panel |
| 38-33 | B | config > Credentials, Test with the vendor, 1440 and 375 | The button turns to a tick and "Checked" also when the vendor REFUSED the key, when it could not be reached and when no check exists for that key type | fixed 7c5956e |
| 38-34 | B | config > Credentials, Test with the vendor and Install or Rotate, refu | The answer opens above the fields and pushes both buttons down: | fixed 7c5956e |
| 38-35 | B | config > Credentials > Key management, Re-lock every key | The result stands above the form and pushes the button off the window: | fixed 7c5956e |
| 38-36 | B | config > Credentials > Key management, Re-lock with keys that failed | The button shows a tick and "Re-locked" while the red notice says "3 could NOT be unlocked by any master key the server has." | fixed 7c5956e |
| 38-37 | B | voices, voice drawer, after Save name, Save tags, Archive, Restore; Ad | Focus is lost to the page while the drawer is open. | fixed 9215087 |
| 38-38 | B | voice comparison, Start the round, 375 | The new round opens at the place the page was scrolled to: | fixed 607dcf9 |
| 38-39 | B | voice comparison, Start the round or Save and next, refused, 375 and 1 | The reason comes in above the button and pushes it off: | fixed 607dcf9 |
| 38-40 | B | how agents speak, Words agents use, Add or Edit, refused (409) | "Already changed" opens at the top of the fold, not in the form: | fixed bef2ea6 |
| 38-41 | B | call mistakes, Use this rule and Take it out, after the answer | The dialog has no close of its own: | fixed 762d486 |
| 38-42 | B | a person without the right, /admin/ops/pip-quality, reply speed, reply | "Not allowed. | fixed b932508 |
| 38-43 | B | call mistakes, Waiting for you, Dismiss, 1440 and 375 | The row vanishes with no word that it was dismissed and no Undo, and the next row slides up so that its own Dismiss is under the finger: | fixed 762d486 |
| 38-44 | B | voice comparison, Save and next, 1440 and 375 | Focus is lost to the page after every pair, up to 36 times in one round: | fixed 0cc74b3 |
| 38-45 | B | config, every Change drawer that scrolls, 375 | Tabbing to the reason box leaves it behind the pinned foot: | fixed d804708 |
| 38-46 | B | ops, Our telemarketer registration, after Record | The form stays open, still full with the old reason, and its button goes grey. | fixed 7c5956e |
| 38-47 | B | config, every Change drawer whose setting was last changed by somebody | The "Now:" line does not break a long word: | fixed 7c5956e |
| 39-3 | B | Every dialog that opens with focus on its panel: campaign Delete draft | Shift+Tab as the first key leaves the dialog and lands on the page behind it. | fixed c7fa5d0 |
| 39-4 | B | Add credit drawer (from Add credit and from Try again), 1440 | Tab goes amount, method, 'Details', then out of the drawer to nothing, on every round. | fixed c7fa5d0 |
| 39-5 | B | T/numbers, 'Add a number' drawer, 1440 | After 8 Tabs focus leaves the drawer. | fixed c7fa5d0 |
| 39-6 | B | Pip's panel opened by a page button: 'Let Pip do this' (/calls, /leads | Escape puts focus on 'Ask Pip' in the top bar, not on the button that was pressed. | fixed 72b2e84 |
| 39-7 | B | /admin/ops/how-agents-speak/review, 320 | Change, Remove and Skip are about 63px wide and their words run over each other's key letters: | fixed 5b3b6f1 |
| 39-8 | B | /calls and /leads lists, 320 | The name column is about 100px, so badges break onto two lines, 'am' / 'pm' stands alone and each row is 210px tall. | fixed ff5c6c9 |
| 39-9 | B | /settings/business opening hours, /setup, 320 | '09:00 AM' is cut to '09:00 A' under the clock icon in both boxes. | fixed c54f2c0 |
| 39-10 | B | /account 'Every device', and other settings rows with a wide button, 3 | The explanation is squeezed to about 60px: | fixed b7d8ad2 |
| 39-11 | B | /leads table, 768 | 'Added' is cut and the row menu is off the screen; the 'Not coming' chip stands alone on a second line. | fixed 02da7fa |
| 39-12 | B | /leads table, 1280 | The table is 1,618px in a 943px frame: | not a fault: the live app opens on five columns, only the sample data returns them all |
| 39-13 | B | Lists and settings, 1920 (measured on every console page) | The control stands over 1,000px of empty row from the words it belongs to on 50 addresses. | fixed addf23417 |
| 39-14 | B | Every client page while an announcement or maintenance notice is live, | The notice arrives last and pushes the whole console down 41px (top bar 0 to 41, title 88 to 129) after the page can be read and pressed. | fixed f928ee1 |
| 39-15 | B | Every operator page, loading | The red 'Calls have stopped' strip arrives last and pushes the whole console down 38px (56 to 94), on about 35 pages. | fixed 63466ff |
| 39-16 | B | Every operator page, loading | First a bare grey outline in the middle of an empty window ('Checking your operator console'), no logo, bar or sidebar. | fixed b1b172d |
| 39-17 | B | /admin/ops, loading | Outbound calling, Protective slowdown, Telemarketer registration, Stuck messages and Engine agents all say 'Unknown' while loading, the same word as a | fixed e5902b498 |
| 39-18 | B | /billing, loading | The page moves four times (.031, .102, .034, .317). | fixed 6898443ae |
| 39-19 | B | Ctrl+P on any console page, client and operator | Prints one page only, with the sidebar and bar: | fixed c7fa5d0 |
| 39-20 | B | Transcript, /calls/<id> | There is no way to print or save a transcript: | fixed 2eb7e0414 |
| 39-21 | B | Client top bar, 640px wide, with a live call (clear again at 767) | The magnifier and the green live dot are drawn on top of each other. | fixed be0a2a8 |
| 39-22 | B | Main client screens at 200% zoom on a laptop (720x450 seen) | The notice, the top bar and the phone's bottom bar together take about 155 of 450px, a third of the window, on every screen. | fixed be0a2a8 |
| 39-23 | B | Any drawer, Pip's panel or a menu near the right edge, with a failure  | The notice stands over what the person needs next: | fixed 307472491 |
| 39-24 | B | Add credit drawer, phone on its side (812x375) | The title and the pinned foot leave about 135px for the amounts: | fixed a51f5ea |
| 39-25 | B | Folded two-column pages, 375 and 768: / , /data-rights, /make-a-call,  | Tab runs through one column to the end, then jumps back up the page: | fixed 44d9f5d |
| 01-26 | C | Sidebar, bell, dashboard, 1440 | One idea, three numbers: | fixed be0a2a8 |
| 01-27 | C | Sidebar collapsed, 1440 and 1024 | The same badge is red when open and a brown dot when collapsed. | fixed be0a2a8 |
| 01-28 | C | Sidebar, collapsed most of all | Inbound, Make a call, Phone numbers, Call logs and Call-backs are five nearly identical phone outlines; Agents and Call notices share one robot. | fixed eeb673d82 |
| 01-29 | C | Sidebar and phone drawer footer, all widths | The build stamp 'v0.13.0 . | fixed 38cf18a |
| 01-30 | C | Phone, every client screen | Two buttons open the same drawer: | fixed be0a2a8 |
| 01-31 | C | Phone bar, every screen | The Pip tab is always green, so it looks chosen beside the real tab, and it is not marked on /assistant. | fixed be0a2a8 |
| 01-32 | C | Top bar on a phone | Bell and Ask Pip stand 2px apart (others 12px). | fixed be0a2a8 |
| 01-33 | C | Wide / Mobile switch, 1440 and 1024 | Its options are 28px tall at 1440 and 22px at 1024, beside 36px buttons; round pill, not the kit's switch. | fixed be0a2a8 |
| 01-34 | C | /assistant figures, 375 | 'Waiting for you' wraps to two lines, so its figure stands about 10px lower than the other two. | fixed 26a4432 |
| 01-35 | C | Shell and floating kit, all widths | Sizes off the scale (body 15, meta 13.5): | fixed a9c95f86f |
| 01-36 | C | Any screen | font-medium (500) does not exist in Nilo, so announcement leads, 'Ask Pip', setting labels, toast titles, tile labels and proposal titles draw as plai | fixed 35eb226 406ebecaa; the price card is another session's file |
| 01-37 | C | Find (Ctrl K), all widths | Hand-made dialog: | fixed 2544d84 |
| 01-38 | C | Strips over the bar, 1440 | The announcement's dot starts at x=32 and its words at 52, over a sidebar whose logo starts at 18 and words at 66. | fixed 48aaecb |
| 01-39 | C | Error toast, 375 | It lies over the whole top bar and announcement and, for an error, stays until closed, so menu, search and bell cannot be reached. | fixed eeb673d82 |
| 01-40 | C | Loading frame, 375 and 1440 | The frame drawn while the account loads is not the real one: | fixed 494e01d |
| 01-41 | C | Page with buttons in the head, 1440 | Filled buttons are 37px tall and outlined ones 35px in the same row ('See calls' beside 'Add credit'; 'Open your console' beside 'Go to the homepage') | fixed f6de1cf |
| 01-42 | C | /assistant, 375 and 1440 | The name is written three times (page title, panel heading, tab bar) and the page summary is 14 words. | fixed 26a4432 |
| 01-43 | C | Bell, nothing new | 'Nothing new. | fixed be0a2a8 |
| 01-44 | C | Trial popover | '14 of 20 left' stands over a bar filled 30% (what is used), so words and bar say opposite things. | fixed be0a2a8 |
| 01-45 | C | Small text buttons in strips, 375 | 'Details' on the phone-service strip and the buttons in the offline and maintenance strips have no 44px target; the view-as band is 12px. | fixed 48aaecb |
| 01-46 | C | Phone-service strip against the announcement, 1440 and 375 | 'Details' is 48x21. | fixed 48aaecb |
| 01-47 | C | /assistant, every tab, 375 and 1440 | The figures and task card stand above every tab, so each tab's content starts at y of about 460 on a phone. | fixed 1a0ec6e |
| 01-48 | C | /assistant, no task running | About 48px of empty space stays under the three figures. | fixed 26a4432 |
| 01-49 | C | /assistant Approvals rows, all widths | The words start 4px inside the panel's edge line. | fixed 26a4432 |
| 01-50 | C | Pip's plans, suggestions and fallback words, all widths | Dashes join words: | fixed 72b2e84 |
| 01-51 | C | Pip's plan card, 375 | Approve and Cancel stack at different widths (about 141 and 136px) and neither fills the card. | fixed 72b2e84 |
| 01-52 | C | Pip's suggestion card, all widths | The button says only 'Confirm' in red; the name of the action is far above it. | fixed 12c524f2b |
| 01-53 | C | Pip, a run waiting for the owner | 'Waiting for you 2s' counts seconds at a person. | fixed 26a4432 |
| 01-54 | C | Pip conversation, 375 | The thumbs, 'Checked 1 thing' and '1 of 2 other checks passed' each take a 44px row, so 40-50px gaps open between lines that belong together. | fixed 26a4432 |
| 01-55 | C | Pip conversation | Up and down thumbs stand under every answer, also under 'Done.'; a chosen thumb is filled green and is the strongest thing in the panel. | fixed 26a4432 |
| 01-56 | C | Pip, no messages yet, 375 | Suggested questions run off the right edge and are cut mid-word ('Summarise today'); about 420px of empty white follows. | fixed 26a4432 |
| 01-57 | C | Pip off, seen by staff | 'The account owner needs to turn Pip on first. | fixed 26a4432 |
| 01-58 | C | Pip consent for the owner, all widths | 'Turn on Pip' is followed by 'Tick the box above first.' 12-15px lower; heading, sub-heading and body are all 15px, so nothing leads. | fixed 26a4432 |
| 01-59 | C | /assistant Settings | Three sentences of explanation stand in view under the switch. | fixed 26a4432 |
| 01-60 | C | /assistant Activity | The first row has about 12px extra space above it; 'Undo' is small text; 'Waiting for you' and 'Not allowed' share one amber. | fixed 26a4432 |
| 01-61 | C | /assistant Routines list, 375 | The switch and the row menu drop to a line of their own at the left, 45px apart; the menu then opens over the routine's own words, 8px outside the pan | fixed 26a4432 |
| 01-62 | C | /assistant Routines list, all widths | The instruction is cut at two lines ('not been calle...') and can only be read by editing it. | fixed eeb673d82 |
| 01-63 | C | /assistant Routines, none yet | No picture, while Approvals, Tasks and Activity have one. | fixed 26a4432 |
| 01-64 | C | Routine history drawer | 'Outcome' is repeated on every row for one word at the far right; the drawer is 704px wide for two short facts. | fixed 26a4432 |
| 01-65 | C | Every kit drawer (seen: New, Edit and History of a routine) | The title is 5px (1440) or 11px (375) higher than its close cross, with about 24px empty under it at 375; the title is 16px, off the scale. | fixed 44d9f5d |
| 01-66 | C | New / Edit routine drawer, all widths | The title is written twice ('Edit routine' in the drawer and above 'Step 2 of 3'). | fixed 44d9f5d |
| 01-67 | C | New routine, step 1 | Two example pills, 12px, have no visible heading; 'Start from an example' is only spoken by a screen reader. | fixed 26a4432 |
| 01-68 | C | Edit routine, days, 375 | Seven day buttons wrap 5 + 2, and widths differ (44 to 50px). | fixed 26a4432 |
| 01-69 | C | Edit routine, last step | The drawer footer is not at the foot: | fixed 44d9f5d |
| 01-70 | C | View-as (admin looking at a client), Pip panel | Title 'Pip is unavailable in view-as' and 'off in a view-as session' are jargon; text is 12px; the cross is not level with the title. | fixed 26a4432 |
| 01-71 | C | View-as, /assistant | The summary says 'What Pip did for this client.' and the page then says 'Pip is not available while you view this account.' | fixed 26a4432 |
| 01-72 | C | View-as band, 375 | 76px tall, three lines at 12px. | fixed be0a2a8 |
| 01-73 | C | Low or stopped credit, 375 | Said twice, one under the other: | fixed be0a2a8 |
| 01-74 | C | Find, 375 | Ask Pip is the last row, under every match. | fixed 2544d84 |
| 01-75 | C | Unknown address and signed-out screens, 375 | 'Page not found' is followed by 'We could not connect you to that page.', the same thing in stranger words. | fixed 70651dc |
| 01-76 | C | Could not check the sign-in, 375 | Three sentences in a row say one thing ('We could not check your session', 'We do not know whether your session is still good.', 'Nothing on this scre | fixed 01e576369 |
| 01-77 | C | /ai-assist, all widths | 'Preparing your files and facts' and 'Extra added' appear both as figures and as bill lines; 'none left this month' follows 'Rs 0 left'; 'part of the  | fixed 3e08f3f |
| 01-78 | C | /ai-assist, month used up | 'AI help is off until next month.' stands over a button that sells more this month. | fixed 3e08f3f |
| 01-79 | C | /ai-assist seen by staff | The whole page is one grey line, 'AI help and its cost are limited to the account owner.', with nowhere to go, while the sidebar still lists it. | fixed 3e08f3f |
| 01-80 | C | /account | 'Sessions' and 'Every device' are system words. | fixed d08ebb48e |
| 01-81 | C | /account, changing the mobile number or password, 375 and 1440 | The gap from the main button to Cancel is 18px in one form and 40px in the other; 'Mobile number' is written twice; 'Remove number' stands alone 50px  | fixed 01e576369 |
| 01-82 | C | /c account chooser, all widths | The hairlines start 12px left of the heading and names and stop 12px right of the chips; the rows are not tied to the card's edge line. | fixed 70651dc |
| 01-83 | C | Sidebar footer, long business name, 1440 and 375 | The name gets about 100px and is cut after its first word and a half ('Sri Venkateswa...'); no way to read it whole on a phone. | fixed 1a0ec6e |
| 01-84 | C | Sidebar footer while the account loads, or its read fails | A '?' avatar over two lone dashes. | fixed be0a2a8 |
| 01-85 | C | Bell, open, all widths | The heading (13.5px) is smaller than the rows under it (15px). | fixed ca042d8 |
| 01-86 | C | Sidebar controls on a mouse, 1440 and 1024 | Switch business, Sign out and Collapse are 32x32; group fold buttons are 20px high. | fixed 9122e8178 |
| 01-87 | C | Toast, all widths | The title is drawn at regular weight and an 'Error code' line is 11px monospace. | fixed f337252 |
| 01-88 | C | Campaign screens, sidebar badge | The badge is a brown filled disc there and a pale red chip everywhere else. | not a fault: only the campaign screens' own look, which stays; its padding and place were checked and are the same as elsewhere |
| 01-89 | C | Mobile preview | The phone inside shows no logo until the drawer opens, and the owner's choice is kept for the next visit, so the console can open in preview. | fixed be0a2a8 |
| 02-8 | C | Switch, all widths | An off switch is a white track with a 1 px pale line on a white panel, so only the grey knob shows; when it cannot be used it is half see-through and  | fixed f241d7f |
| 02-14 | C | Menus with one icon | Words do not line up: | fixed f241d7f |
| 02-15 | C | NumberField with a unit | "600" sits left of the middle and "seconds" hangs by the + sign, while a plain number is centred | fixed f241d7f |
| 02-16 | C | Date fields | The field shrinks (208 against 256) when it gets a clear button, so two dates in one form have different right edges; the x hangs outside the box | fixed f241d7f |
| 02-17 | C | Search box, phone | The hint is 12 px but typed text is 16, beside other fields whose hint is 16: | fixed f241d7f |
| 02-18 | C | Drawer, phone and desktop | Title 16 against the dialog's 17; description 13 against 15; on a phone its buttons sit small at the right while a dialog's fill the width | fixed eeb673d82 |
| 02-19 | C | Selection bar and filter tags, phone | "Clear selection" drops alone to a second line, 8 px in from the text above; "Clear all" 6 px in; both look out of line | fixed f241d7f |
| 02-20 | C | Announcement bar, phone | A 14-word title is cut to "Calls on 26 October may..." although half the width is free: | fixed f241d7f |
| 02-21 | C | Stat band, phone and 1024 | The small trend line sits beside the figure for "292" and drops under it for "Rs 2,882.00", so four figures have two shapes | fixed f241d7f |
| 02-22 | C | Clear against Studio cards | Same lines, 2 px apart: | fixed f241d7f |
| 02-23 | C | Confirm dialog after it worked | "Cancel" comes back to life beside "Removed" for about a second, offering to cancel what is done | fixed ef25eb1 |
| 02-24 | C | Large and red buttons told to fill the width | Their words go to the left unless the screen adds its own centring by hand | fixed 2a4293d |
| 02-25 | C | A `select` with an icon, desktop | 30 high beside 35.4 fields | fixed 2a4293d |
| 02-26 | C | Tiny writing | Below the look's 13.5: | fixed f241d7f |
| 02-27 | C | Focus ring on the page ground | A white band between button and ring on the green-grey page; six ring styles in the kit | fixed f241d7f |
| 02-28 | C | Press, with reduced motion on | Filled, bordered and red buttons show nothing when pressed | fixed f241d7f |
| 02-29 | C | Config search results | No hover at all | fixed fa93cab |
| 02-30 | C | InlineEdit, phone | Editing box about 34 high between 44 px tick and x | fixed f241d7f |
| 02-31 | C | Chart captions | "Show as table" floats between the title and the line under it when there are two lines; legend marks are a dash (lines), a dot (ring) and a square (b | fixed eeb673d82 |
| 02-32 | C | Pieces from the older set | Corners 7, 9, 10, 11, 13, 14 px and brown-tinted shadows and bevels, against 8/12 and no resting shadow | fixed f241d7f |
| 02-33 | C | Campaign-step number badge | White on blue 4.4 to 1, needs 4.5 (12 px) | founder: may the campaign screens' step number badge go one shade darker? White on their blue is 4.4 to 1 and small text needs 4.5; every colour there was kept as you asked |
| 02-34 | C | The kit page itself | Its drawer note says "Unsaved typing asks before it closes"; it does not. | fixed 7c226b3 |
| 03-21 | C | Page heads | The filled button is 37 high with 16px sides, the bordered ones beside it 35 with 12px. | fixed 1ffda65 |
| 03-22 | C | /c, Latest calls and others | Cards end with more white than they begin with: | fixed 82380f9 |
| 03-23 | C | /c, pinned charts | Charts in Pip's cards start their numbers 20px in from the title's edge and stop 8px short of the right edge; the panel charts above run edge to edge. | fixed 164c79eba |
| 03-24 | C | /performance Activity chart | Same: | fixed 31b105c |
| 03-25 | C | Date range picker | The chosen stretch is drawn as loose squares with gaps of 4 to 9px, uneven because each column takes its heading's width. | fixed f241d7f |
| 03-26 | C | All charts | Axis words are 11px, the hour words on the busy chart 10px and pale. | fixed 31b105c |
| 03-27 | C | Charts, "Show as table" | Numbers stand at the left of their column, headings bold; the tables elsewhere put numbers at the right. | fixed 31b105c |
| 03-28 | C | /c, This week | The Calls figure stands 2px lower than the three beside it (540 against 538), because of its small line. | fixed 25ddc83 |
| 03-29 | C | /c, pinned cards on a phone | The title's middle is 9px lower than the arrows and X beside it (350 against 341). | fixed 62684e0 |
| 03-30 | C | /c, Needs you | "Ready to book" chip, then "6 caller nouns at Ready to book": | fixed f0dacf2 |
| 03-31 | C | /c, Agents now | A line starts with a small letter: | fixed f0dacf2 |
| 03-32 | C | /c, notices | Rows in the notice panel start 34px in (coloured bar), every other panel 20; "Details" ends 3px before the buttons under it. | fixed 1ffda65 |
| 03-33 | C | /c, How callers sounded | The ring sits at the left of its panel with 190px of empty white beside it; at 1024 the same. | fixed 31b105c |
| 03-34 | C | /c, trial | Free minutes: | fixed 5bfe857 |
| 03-35 | C | /c, trial, last test calls | The length is in the machine typeface ("3:09"), every other call length in the page's own. | fixed 5bfe857 |
| 03-36 | C | /c, removing a pinned card fails | The toast says one sentence twice ("The sample API saves nothing" / "The sample API saves nothing. | fixed 056fcbf |
| 03-37 | C | /attention | The filter chips stand in another order (Ready to book, Needs you, Delivery failed) than the rows (Needs you first), though the page says "Most urgent | fixed 164c79eba |
| 03-38 | C | /attention, wide | Chips sit in a fixed 192px column, so titles begin 78 to 130px after a short chip. | fixed 875fce7 |
| 03-39 | C | /attention | A WhatsApp row's red chip just says "WhatsApp", not what is wrong. | fixed 6109e08 |
| 03-40 | C | /improve | Three ways to write the same hours: | fixed f0b826f |
| 03-41 | C | /improve | "What works" form: | fixed f0b826f |
| 03-42 | C | /performance | The page and its funnel call them by the business's own word ("Interested ..."), the tables and the busy switch say "New leads" for the same count (34 | fixed d88f8d2 |
| 03-43 | C | /performance | The last-hour line has no words or scale: | fixed d88f8d2 |
| 03-44 | C | /performance 1024 | Six figures stand four and two, leaving half a row empty. | fixed 25ddc83 |
| 03-45 | C | /performance phone | 6,258px long; Day by day is one card of five lines for each day, seven of them (1,070px). | fixed 1f95b27, 8635361 |
| 03-46 | C | /performance, narrowed | "The two panels below count every call." stands loose on the tint above two panels. | fixed d88f8d2 |
| 03-47 | C | /performance titles | "Day by day, week by week", "How calls went, week by week", "Who was on the call, and how it went": | fixed d88f8d2 |
| 03-48 | C | /quality, 1440 | What we tested ends 34px above Known limits beside it (698, 732). | fixed 164c79eba |
| 03-49 | C | /quality | "Problems found 23" under a red chip that says the same; "Since last month: | fixed 941c59b |
| 03-50 | C | /quality folds | Bullets' words begin 4px left of the fold's title; the two folds are 12px apart where every other block is 20. | fixed 941c59b |
| 03-51 | C | What it knows, chat | The agent's answers have the 12px side padding of a bubble but no bubble, so they stand 12px in from the field under them. | fixed 82380f9 |
| 03-52 | C | What it knows, Mistakes on real calls | Three quiet actions on one mistake: | fixed 82380f9 |
| 03-54 | C | /c, trial, test call | Half a number (98765) is answered with "Tick that this number is your own.", not "Finish the number". | fixed 5bfe857 |
| 03-55 | C | /improve, Past weeks | "Past weeks" is offered with none to show; pressed, it says "No earlier weeks yet." 4px under the button. | fixed f0b826f |
| 03-56 | C | An Inbound line's Improve fold, 1440 | Cards side by side end at different heights: | fixed f0b826f |
| 04-3 | C | /agents/first team step and deleted agent, 375 | The phone line says "Step 3 of 3 · Hear it" on "Asha is on your team" and on the deleted-agent screen; at 1440 the rail stands there all ticked. | fixed 4c63a4bc7 |
| 04-7 | C | /agents/first step 3, writing failed | The agent card ticks "Its first work" as done while it still says "Written when Pip writes its script." | fixed 4c63a4bc7 |
| 04-8 | C | /agents/first steps 1 and 3 | Two looks for the same wait: | fixed 4c63a4bc7 |
| 04-9 | C | /agents/first missed call | "The call didn't reach you" is said twice (title and stage). | fixed 4c63a4bc7 |
| 04-12 | C | /agents/first blocked call | The heading still promises "Hear Asha on your phone. | fixed 4c63a4bc7 |
| 04-13 | C | /agents/first agent card, step 1 and later | "Picked on the first step." stands on the very screen that asks for the work, and stays after that step is over. | fixed 4c63a4bc7 |
| 04-14 | C | /agents/first step 3, 1440 | The opening line is shown twice at once: | fixed 4c63a4bc7 |
| 04-15 | C | /agents/first step 1 against step 3 | The same two job cards are drawn two ways: | fixed 4c63a4bc7 |
| 04-17 | C | /agents/first steps with "Why?"; also /setup steps and /phone-number/e | About 40px of empty space between "Why?" and the box or list under it, against 12-20 elsewhere. | fixed 4c63a4bc7 |
| 04-18 | C | /agents/first and /go-live, 1440; /agents/new | In the row layout the rail's number tiles start 4px right of the panel's edge (24 against 20). | fixed a6c9a34 |
| 04-19 | C | /agents/first questions | Skip links differ: | fixed 4c63a4bc7 |
| 04-20 | C | /agents/first step 2, empty name | Emptying the name greys the button with "Give it a name." at the foot; the field itself is not marked. | fixed 4c63a4bc7 |
| 04-23 | C | /agents/first step 1 | One grey line mixes three things: | fixed 4c63a4bc7 |
| 04-24 | C | /agents/first step 1, 375 | "Speaks first in [Telugu]" stands between the title and the title's own hint. | fixed 4c63a4bc7 |
| 04-25 | C | /agents/first step 2 and /agents/new voice step | Wording: | fixed 197449f |
| 04-26 | C | /agents/first step 2 and /agents/new voice step, 1440 | Voice cards stay in one 424px column while the right half of the panel is empty. | fixed 197449f |
| 04-27 | C | /agents/first step 2 | The text says "The one ticked is its voice now" while no voice is ticked. | fixed 4c63a4bc7 |
| 04-28 | C | /agents/first team step, agent card | The voice row reads "Chosen … Change" with no word "voice". | fixed 4c63a4bc7 |
| 04-29 | C | /agents/first call stage | The agent is a round pale disc here and a solid square mark everywhere else. | fixed 4c63a4bc7 |
| 04-30 | C | /agents/first call stage, opening player, agreement details | Grey bordered boxes inside a white box (box in a box). | fixed 4c63a4bc7 |
| 04-31 | C | /agents/first team step, Go live card | A band of typed symbols (64-104px) opens the card and its characters run to the card's edges; it says nothing. | founder: the band of drawn symbols at the top of the Go live card on the first agent's last step: keep it (it now stays inside the card), or drop it? |
| 04-32 | C | /agents/first team step, 1440 | The only filled button on the screen, "Add credit", is the 28px small one and repeats its own row's label. | fixed 4c63a4bc7 |
| 04-34 | C | /agents/first team step | "Ready for its first real callers." with a "Ready" chip contradicts "Until then, Asha only makes test calls to you." The hint is also hidden on a phon | fixed 4c63a4bc7 |
| 04-35 | C | /agents/first team step | The agent and Go live cards are hand-made copies of the kit's panel; three trial chips float on the canvas under them. | fixed 4c63a4bc7 |
| 04-36 | C | /agents/first result | "Make it yours" does not say what it does (it goes on to the last screen). | fixed 4c63a4bc7 |
| 04-37 | C | /agents/first result | "Why?" hangs under a question ("Want it to say something different?") and "Company training" is not explained. | fixed 4c63a4bc7 |
| 04-38 | C | /agents/first result | A captured date is shown raw: | fixed 81a6310 |
| 04-40 | C | /agents/first 375 | The bottom tab bar comes and goes from step to step (hidden only when the step has a main button). | fixed 6d3d4f1 |
| 04-41 | C | /agents/first step 2, 375 | The agent card already says "Answers your calls and calls your leads" before a job is picked, and wraps to two lines. | fixed 4c63a4bc7 |
| 04-42 | C | /agents/first deleted agent | "Bring it back" only opens the Agents list; the owner must find the agent there. | fixed 4c63a4bc7 |
| 04-43 | C | /agents/first Pip chat | "Back to the steps" is a text link under the chat, below the fold on a phone, while every other step has Back at the top left. | fixed 4c63a4bc7 |
| 04-44 | C | /agents/first all | Hand-set sizes outside the type scale: | fixed 4c63a4bc7 |
| 04-47 | C | /agents/new, longer flow, "Check and build" | The longest call the owner set is not read back; only Does, Name, Speaks. | fixed 4c63a4bc7 |
| 04-48 | C | /agents/new 1440 | The page stops at 896px with 228px empty at the right; every other screen uses the full width. | fixed 4c63a4bc7 |
| 04-49 | C | /agents/new longer flow; existing-number guide | The step box has its own sizes (13, 12, 18, 14, 13px) and 24px side padding, so its words start 4px right of every other panel's (42 against 38). | fixed 4c63a4bc7 |
| 04-50 | C | /agents/new longer flow; existing-number guide | The page title is said again in the box's head ("New agent" under "New agent", "Use your existing number" under itself). | fixed 4c63a4bc7 |
| 04-51 | C | /agents/new longer flow; existing-number guide; /setup steps | Buttons in one row have unlike widths: | fixed 4c63a4bc7 |
| 04-52 | C | /agents/new | The name's hint stands above the field in the short flow and below it in the longer one. | fixed 4c63a4bc7 |
| 04-53 | C | /agents/new, "How this works" open, 1440 | Opening it pushes "Create agent" about 38px down the other column, because both columns stretch to one height. | fixed 4c63a4bc7 |
| 04-54 | C | /agents/new | "What it says about itself" (4 lines, a shield icon, a fold) takes half of a two-field form; on a phone it stands between the language and the button. | fixed 4c63a4bc7 |
| 04-55 | C | /agents/new, done | A bare tick stands beside the agent's mark, naming nothing; the page still says "Name it, pick a voice, then give it a job." | fixed 4c63a4bc7 |
| 04-57 | C | /agents/new, done, two ways | The two flows end on two different screens ("is set up" with three links; "is created" with one). | fixed 4c63a4bc7 |
| 04-58 | C | /agents/new, done, 375 | The three links wrap into two rows 48px apart, reading as scattered. | fixed 4c63a4bc7 |
| 04-59 | C | /agents/new, staff | Staff can still type a name, pick a language and open the longer flow though Create is off. | fixed 4c63a4bc7 |
| 04-60 | C | /agents/new, longer flow, step 1 | "What should it do?" is asked here though the job is given on the next screen ("Now give it a job"), so the owner is asked the same thing twice. | fixed 4c63a4bc7 |
| 04-65 | C | /go-live, details refused | The refused check wears a grey "To do" chip, the same as one never started, and is the only open row with no button. | fixed a6c9a34 |
| 04-66 | C | /go-live, agreements left | "Read and accept" stands twice: | fixed a6c9a34 |
| 04-67 | C | /go-live, several agents | One filled "Switch on" per agent, so several main buttons. | fixed a6c9a34 |
| 04-68 | C | /go-live, you have your number | "Put it live" does not put anything live; it opens step 3, whose button is again "Put it live". | fixed a6c9a34 |
| 04-69 | C | /go-live, number locked | "Verify business first" is 37px with no line above; every other state's button is 48px under a line. | fixed a6c9a34 |
| 04-70 | C | /go-live, line waiting, 1440 | "Put it live" is 28px beside "Open the line" at 30px, and is the step's main action at the smallest size. | fixed 24c0f6ee2 |
| 04-71 | C | /go-live, no agent, number on no line | These two states centre their words and button; every other state starts at the left edge. | fixed a6c9a34 |
| 04-72 | C | /go-live, all widths | The step is told twice: | fixed a6c9a34 |
| 04-73 | C | /go-live, 1024 | The rail is a 152px high box above the step, pushing the work down. | fixed a6c9a34 |
| 04-74 | C | /go-live, failed read | The rail shows step 1 as current though the page does not know where the owner is. | fixed a6c9a34 |
| 04-75 | C | /go-live, 375 | "Accept the pledge" drops under its row and starts at the tick's edge, while the other rows keep their button at the right. | fixed a6c9a34 |
| 04-76 | C | /go-live, waiting for a number | "We're getting your number" is one line with no idea of how long it takes and nothing else to do meanwhile. | fixed a6c9a34 |
| 04-80 | C | /verify-business, refused | "See the note at the top." points to a card at the side (1440). | fixed 0bc03a7 |
| 04-82 | C | /verify-business, certificate or PAN uploaded | The "Replace" drop area stays open at full size (176px) under a file that is already fine. | fixed 0bc03a7 |
| 04-83 | C | /verify-business, certificate step | Asked three times: | fixed 0bc03a7 |
| 04-84 | C | /verify-business, steps not open yet | Each says its wait twice: | fixed 0bc03a7 |
| 04-85 | C | /verify-business, saved details, 1440 | The legal name wraps to three lines in a 448px block while about 200px beside it is empty. | fixed 0bc03a7 |
| 04-86 | C | /verify-business, saved details | The owner's name that was typed is not read back; only legal name, type and GSTIN. | fixed 0bc03a7 |
| 04-87 | C | /verify-business, several steps open | Two filled buttons can stand at once (Accept the pledge, Confirm numbers, Send for review, Continue to DigiLocker). | fixed 0bc03a7 |
| 04-88 | C | /verify-business, details form | "Fill in each field above." touches its button (about 2px); under "Accept the pledge" and "Confirm numbers" the gap is 12px. | fixed a3462a69b |
| 04-89 | C | /verify-business, all done | The head still says "Finish these steps to make outgoing calls. | fixed 0bc03a7 |
| 04-90 | C | /verify-business | The count is told twice in words (page head and panel head) over the coloured bar. | fixed 0bc03a7 |
| 04-91 | C | /verify-business, summary card | The chip sits under the heading when the heading is long ("Outgoing calls open after these steps") and at its right otherwise. | fixed 0bc03a7 |
| 04-92 | C | /verify-business | Folds on one page say "Open" (Change the details, How we use it, Details) and "Show" (About verification); "Open" is also a green status here. | fixed 0bc03a7 |
| 04-93 | C | /verify-business, Calling numbers | Labels and hints are 12px while the numbers are 15; three grey lines in two sizes stand around the button; the amber warning has no icon. | fixed 0bc03a7 |
| 04-94 | C | /verify-business, Calling numbers, changing | "Keep these numbers" means cancel but reads like confirm; it is 30px beside a 37px "Confirm numbers". | fixed 0bc03a7 |
| 04-95 | C | /verify-business, no number yet | A boxed notice inside the white panel (words 34px in against 20). | fixed 0bc03a7 |
| 04-96 | C | /verify-business, 375 | The words of a radio choice sit about 5px above the centre of their 24px circle. | fixed a9c95f86f |
| 04-97 | C | /verify-business, PAN wrong | The red message stands under a two-line hint, 32px below the field; the GSTIN's message touches its field. | fixed 0bc03a7 |
| 04-98 | C | /verify-business, staff | "Only an account owner…" is said three times on one page, and greyed forms fill the rest. | fixed 0bc03a7 |
| 04-99 | C | /verify-business, failed read, 1440 | Three identical red notices: | fixed 0bc03a7 |
| 04-100 | C | /verify-business, PAN choice | Seven lines of small print stand between choosing PAN and the file box, plus a fold. | founder: wording stays |
| 04-102 | C | /agreements, all accepted | The list is still called "Agreements to accept". | fixed d315a61 |
| 04-103 | C | /agreements, all accepted | The same good news up to nine times: | fixed d315a61 |
| 04-104 | C | /agreements | "These are drafts" / "These documents are drafts." says one thing twice (the second line comes from the server). | fixed d315a61 |
| 04-105 | C | /agreements | "More" is an icon and a word that opens a two-line tip; it does not say more of what. | fixed d315a61 |
| 04-106 | C | /agreements, 1440 | The panel's foot is about 33px against 18-22 at its top. | fixed d315a61 |
| 04-107 | C | /agreements, 375 | The hint under each heading turns into an ⓘ on a phone, so "Read each one, then accept below." and "Only the account owner can accept." are hidden beh | fixed d315a61 |
| 04-108 | C | /agreements, not accepted yet | "Review and accept →" has an arrow that means "another page" but only scrolls; at 1440 the list is already in view. | fixed d315a61 |
| 04-109 | C | /agreements, not accepted yet | Of the three things in the way only one has a link, and it stands loose under the list ("Verify your business →"). | fixed d315a61 |
| 04-110 | C | /agreements, staff | Rows say "Your move" to a person who may not act, and the refusal stands twice (hint and grey notice). | fixed d315a61 |
| 04-111 | C | /agreements, not accepted yet | Five red chips on one screen; nothing stands out. | fixed d315a61 |
| 04-112 | C | /agreements | The statement sits in a bordered box inside the panel; the accept button is at the right, while verify, go live and new agent keep theirs at the left. | fixed d315a61 |
| 04-117 | C | /setup (/settings/business?mode=steps), languages step; hours step | Tick boxes are the browser's own: | fixed 47168e5 |
| 04-118 | C | /setup (/settings/business?mode=steps) rows of people, offers, places | The bin sits 19px above the fields' centre, level with the labels; a grey bar at the left of every row pushes fields 14px off the edge; 44px is kept f | fixed 47168e5 |
| 04-119 | C | /setup (/settings/business?mode=steps), offer step | "Digits only. | fixed 47168e5 |
| 04-120 | C | /setup (/settings/business?mode=steps), people step | The saved number shows raw as "+919000000999" in typewriter letters. | fixed 47168e5 |
| 04-122 | C | /setup (/settings/business?mode=steps), 375 and 1024 | No list and no bar: | fixed 47168e5 |
| 04-123 | C | /setup (/settings/business?mode=steps), last page | The same eight topics stand twice side by side, with two full bars. | fixed 47168e5 |
| 04-124 | C | /setup (/settings/business?mode=steps), last page | A tick beside the heading pushes its words 32px off the panel's edge; the list below starts at the edge. | fixed 47168e5 |
| 04-125 | C | /setup (/settings/business?mode=steps), last page, still something mis | A tick stands beside "Almost there". | fixed 47168e5 |
| 04-126 | C | /setup (/settings/business?mode=steps), last page, 375 | "All steps seen" floats above the heading; skipped rows are 112px high with "Answer now" 8px right of the words. | fixed a3462a69b |
| 04-127 | C | /setup (/settings/business?mode=steps), hours step | "Opens" and "Closes" are printed seven times; each day is 76px high. | fixed 47168e5 |
| 04-128 | C | /setup (/settings/business?mode=steps), staff | Staff get all the greyed fields with Back and Skip working and Save off. | fixed a3462a69b |
| 04-132 | C | /phone-number/existing-number (/setup/existing-number), step 1, number | The red line is under the network list, two fields below the number; the field keeps its grey hint. | fixed 81afe23 |
| 04-133 | C | /phone-number/existing-number (/setup/existing-number), step 2 | "How long your phone rings first" shows before either choice is made, and stays under "Your agent answers every call" as "0 seconds: | fixed 47b5d43 |
| 04-134 | C | /phone-number/existing-number (/setup/existing-number), last step | The two numbers differ in form: | fixed 47b5d43 |
| 04-135 | C | /phone-number/existing-number (/setup/existing-number), 1440 | The steps are 768px wide while the notice above them is 1120. | fixed 47b5d43 |
| 04-136 | C | /phone-number/existing-number (/setup/existing-number) | "How it works" hangs under the head, pulled up 16px, with a 28px gap below; it belongs in the box. | fixed 47b5d43 |
| 04-137 | C | /phone-number/existing-number (/setup/existing-number), set up, or no  | The whole page is one thin notice in a panel (box in a box). | fixed 47b5d43 |
| 04-138 | C | /help, 1440 and 1024 | "Call us" is 35px beside "Talk to us on WhatsApp" at 37. | fixed f6de1cf |
| 04-139 | C | /help/credits, leads, numbers, notices, your-data | Facts are numbered 1, 2, 3 as if they were steps to follow. | fixed fea18ee |
| 04-141 | C | /help/every topic, 1440 | Each topic is three or four short lines on a page of its own, about 85% empty, with no way to the next topic. | fixed fea18ee |
| 04-142 | C | /help/first-agent | "Open Agents" is offered, not the first-run guide that the four steps describe. | fixed fea18ee |
| 04-143 | C | /help, 375 | Three buttons in two rows (96px) stand before the list. | fixed fea18ee |
| 04-144 | C | /help, 1024 | Rows in one line do not match when one hint wraps: | fixed fea18ee |
| 04-145 | C | /help, Show me around, 1440 | The tour opens over the page's own heading and list and names the Dashboard while the owner is on Help; the rest is not dimmed. | fixed 6d3d4f1 |
| 04-146 | C | /help, Show me around, 375 | The tour's sheet says "How today went. | fixed 6d3d4f1 |
| 04-148 | C | /verify-business, /agreements, /phone-number/existing-number, /agents/ | Four looks for one tick box: | fixed 123c1fd4c |
| 04-149 | C | /agreements, /verify-business staff, /agents/new staff, /help not foun | Notices with a side bar inside a white panel start their words 32-34px in against 20 (30 against 16 on a phone). | fixed 1ffda65 |
| 04-150 | C | Whole area | `font-medium` is asked for but draws as regular, so words meant to stand out do not: | fixed 4c63a4bc7 |
| 05-11 | C | Settings, How it handles calls, staff | "Only an account owner can change how this agent ends its turn and its calls." sits in the middle of the list, after two rows, one of which staff may  | fixed 82380f9 |
| 05-36 | C | Voice, Settings, header | One rate written several ways: | fixed 82380f9 |
| 05-37 | C | Settings, Model cards Plus and Pro | The same amount twice, one line under the other | fixed 82380f9 |
| 05-38 | C | Voice cards | The price under the heading is repeated on every card below it; on trial the heading says "From" and the card "from" | fixed 197449f |
| 05-39 | C | Voice tab | "2 of 2 voices can be chosen today." tells the owner nothing | fixed 197449f |
| 05-40 | C | Voice tab, first panel | No heading, though every panel beside it has one | fixed 82380f9 |
| 05-41 | C | Voice tab | "Platform default. | fixed 197449f |
| 05-42 | C | Voice tab, cards | One card per row takes half the width and leaves the other half empty when a group has one voice | fixed 197449f |
| 05-43 | C | Voice (First language, Also speaks), Settings (Main language, It also  | Two names each for the same two settings | fixed 82380f9 |
| 05-44 | C | Settings, Model | Jargon and repeats: | fixed 82380f9 |
| 05-45 | C | Settings, Model | Chip "the model running now" starts with a small letter; every other chip starts with a capital, and Voice says "In use" | fixed 82380f9 |
| 05-46 | C | Settings, call rows (8 of 10) and Background sound | "WHYB Voice default" under almost every row | fixed 28c02ed |
| 05-47 | C | Settings, Wait for them to say hello, open | Label and hint appear twice, one above the other, and the way out is "Close" while the first row's is "Cancel" | fixed 28c02ed |
| 05-48 | C | Settings, Longest one call, open, 1440 | Field 35, Set limit 28, Cancel 30 on one line | fixed 28c02ed |
| 05-49 | C | Settings, transfer rows | Note box starts at x 70 in row 1 and 72 in rows 2 and 3; the Available switch starts at 77, in line with neither | fixed 82380f9 |
| 05-50 | C | Settings, transfer rows | "Note for this agent (optional)" repeated for each person; three lines per person before a note exists | fixed 82380f9 |
| 05-51 | C | Voice cards, model cards, direction and purpose cards | Three designs for one chosen card: | fixed 197449f |
| 05-52 | C | Settings, under the direction cards | "On a live agent, this changes…" sits about 2px under the green border of the last card | fixed 82380f9 |
| 05-53 | C | Settings, Delete this agent, Lakshmi | Three times the same word: | fixed 82380f9 |
| 05-54 | C | Delete from the list and from Settings | One act, two designs: | fixed 82380f9 |
| 05-55 | C | Header ⋯ menu | Holds a single item, "Delete…", most of the time, and it does not delete: | fixed 82380f9 |
| 05-56 | C | Delete dialog, working agent | "Asha is taking calls / Switch it off first. | fixed 82380f9 |
| 05-57 | C | Header line, 1440, 1024, 375 | "Switched on to answer and make calls. | fixed a6f7eb8 |
| 05-58 | C | Header | Being live is said three times: | fixed 82380f9 |
| 05-59 | C | Header, 1440, 1024 | Buttons line up with "All agents" (y 48) instead of the name (y 71) | fixed 40fb418 |
| 05-60 | C | Header and list | Neighbouring buttons of two heights: | fixed 2a4293d |
| 05-61 | C | "Taking calls" switch, Available, Let callers reach your team, Remembe | The words sit about 3px higher than the switch's middle (147 against 150) | fixed 1ffda65 |
| 05-62 | C | Header, 375, long name | Letter tile floats at the middle of a five-line name and "Live" drops to a line of its own at the far left, under the tile | fixed 40fb418 |
| 05-63 | C | Tabs, all widths | The "15" badge is beige while the same number inside is an amber chip; it stands outside the green tint of the open tab, 4px from it, but about 16px f | fixed 1ffda65 |
| 05-64 | C | Tabs, 375 | Three of six tabs show; a grey smudge at the edge is the only sign of more | fixed 1ffda65 |
| 05-65 | C | Header, 375 | Six stacked rows (link, name, two or three detail lines, switch, Try it, two links, tabs) before any content: | fixed 82380f9 |
| 05-66 | C | Deleted agent, 375 and 1440 | "Model it thinks with", "Follows the standard default", "Change it for every agent" and "Bring it back to change…" twice, for an agent nobody can use | fixed 82380f9 |
| 05-67 | C | List, 375 | Facts break in the middle: | fixed 82380f9 |
| 05-68 | C | List, 375 | Try it and ⋯ take a row of their own, so each agent is about 200px tall and only two fit on a screen | fixed 82380f9 |
| 05-69 | C | List, agent with no calls | "Today: | fixed 82380f9 |
| 05-70 | C | List, long name, 1440 | The name wraps and its chip drops below it, making the row 127px against 79 | fixed 82380f9 |
| 05-71 | C | List, chips against badges | Chips "Working / Off / Not live yet", badges "Live / Ready, not taking calls / Being set up", heading "2 of 3 live": | fixed 82380f9 |
| 05-72 | C | List, search box (shown from 6 agents), 375 | The hint "Find an agent" is 12px at 375, well under the 15 to 16px of other fields on phone | fixed f241d7f |
| 05-73 | C | List, "Deleted (3)" at 1440 | Title and the words beside it are not on one line: | fixed 1ffda65 |
| 05-74 | C | Folds here against folds on What it knows | On the list the hint sits beside the title; in Facts and answers and Test your agent it sits below, and the arrow is higher | fixed 1ffda65 |
| 05-75 | C | List, When changes reach callers | Two bold lines and a loose "Script decides content." do not explain; "Always on." hangs with no subject | fixed d98d8f5 |
| 05-76 | C | List, both folds | 12px between these two panels, 20px between all others | fixed 82380f9 |
| 05-77 | C | What it knows, Mistakes on real calls | 40px empty under the last row at 1440 (44 at 375) against 22 (20) above | fixed d98d8f5 |
| 05-78 | C | What it says, Ready for calls, 375 | 40px under against 20 over when closed | fixed 1ffda65 |
| 05-79 | C | What it says, How ready it is, score fold open | 42px under against 22 over (375: | fixed f1af4bf90 |
| 05-80 | C | Settings, How it handles calls, last editor open; Actions, 375 | 39px under against 20 over; 41 against 20 | fixed 1ffda65 |
| 05-81 | C | Voice, Background sound panel | More space above and below the single row (about 30px) than in any other panel | fixed f1af4bf90 |
| 05-82 | C | What it says and Settings at 1440, rows with "Its jobs" | The icon stands left of the job name but the second line starts under the icon, not under the name | fixed 82380f9 |
| 05-83 | C | What it says, two panels "Ready for calls" and "How ready it is" | Two answers to one question, one above the other; with no job they disagree: | fixed 82380f9 |
| 05-84 | C | How ready it is | Buttons under "Fix these to raise it" have "Why?" folds but no sentence saying what each fixes; three buttons in a pile with uneven right edges | fixed 82380f9 |
| 05-85 | C | What it says, start-of-call panel, 375 | "Change for all calls" falls between the heading and its text, pushing the text away | fixed c5562ad72 |
| 05-86 | C | Section headings with an action, 375 (Add or change, Change in Lead de | Same: | fixed c44e8e3 |
| 05-87 | C | What it knows, Test your agent, running | Said four ways in one panel: | fixed 82380f9 |
| 05-88 | C | What it knows, Facts and answers, open | First list starts 22px in with an empty space where a pin would be, straight under "54 things", without a heading; then a second and third list of fac | fixed d98d8f5 |
| 05-89 | C | What it knows, Knows by heart | Heading "Knows by heart", next line "Knows 3 facts by heart" | fixed 82380f9 |
| 05-90 | C | What it knows, "Not something we answer" | Starts 12px in from the words above and below | fixed 82380f9 |
| 05-91 | C | What it knows, Try it, Call | The tick "This number is my own" comes after the button it unlocks, so Ring my phone looks broken | fixed 82380f9 |
| 05-92 | C | What it knows, Call, after a refusal, 375 | The reason is under the tick and the count, about 130px below the button | fixed 82380f9 |
| 05-93 | C | What it knows, Try it | "Try it", "Try it on", "Just the business. | fixed 82380f9 |
| 05-94 | C | Voice, notes | "Retire one to add another", "Could not retire the note"; "website" and "Telugu" beside each note without meaning | fixed 82380f9 |
| 05-95 | C | Voice, notes box, 1440, 1024, 375 | The example is cut: | fixed 82380f9 |
| 05-96 | C | Settings rows, 375 | When a label wraps, its ⓘ jumps to x 258, away from the words, and Change sits about 10px lower than the label's first line (all rows with a two-line  | fixed d804708 |
| 05-97 | C | Details drawer, 375 and 1440 | Set up row: | fixed d98d8f5 |
| 05-98 | C | Details drawer | A filled Run test that "Runs for real: | fixed c953e75 |
| 05-99 | C | Details drawer | Links in the On in row are black and underlined; links everywhere else on the page are green without a line | fixed b245811 |
| 05-100 | C | Actions tab, staff | Details is dimmed for staff, so they cannot even read what an action does | fixed b245811 |
| 05-101 | C | Actions tab | A switch can be on beside an amber "Not connected", so it reads on and not working at once | fixed b245811 |
| 05-102 | C | Actions, Live information | "No extra charge. | fixed b245811 |
| 05-103 | C | Settings, Alerts | The tick needs a Save below it (101 wide, grey) while the switches on the same page save at once | fixed 82380f9 |
| 05-104 | C | Settings, Alerts, 1440 | About 60px of empty space between the Save button and "After the call", against 20 elsewhere in the panel | fixed 82380f9 |
| 05-105 | C | Settings, 1440 | Descriptions break early: | fixed 82380f9 |
| 05-106 | C | Tour, first step, 1440 | The card opens 88px over the side menu | fixed 6d3d4f1 |
| 05-107 | C | Settings panels | Raw `text-sm`, `text-xs`, `font-medium` instead of the kit's `text-body`, `text-meta` (small lines come out 12px, others 13.5) | fixed 307472491 |
| 05-108 | C | Settings, Longest one call, 375 | Minus and plus are 42px high, under the 44 a finger needs | fixed b09f6bc |
| 05-109 | C | Empty agent page | "Nothing spent this month" and "₹2.5 / min" shown before any call; with no credit the rate vanishes with no word | fixed 82380f9 |
| 05-110 | C | Settings, Leads and calling hours | A whole panel for one link | fixed 82380f9 |
| 05-111 | C | Delete dialog on the list against "Switch off Tool 1 for Asha?" on Act | Bullets start at the words' edge in one dialog and 20px in, with other dots, in the other | fixed 28c02ed |
| 06-25 | C | The rest of row 4 | Notices that never say what failed | fixed 0eaa54b |
| 06-26 | C | Small filled button beside a small outlined one | 28 beside 30px (37 beside 35 in the large size). | fixed 82380f9 |
| 06-27 | C | Questions to answer, answer form, all widths | "Save answer" 28 beside "Say it" 35 and "Cancel" 30: | fixed 82380f9 |
| 06-28 | C | Try it, the call test number, 1440 | Number box 35 beside "Call me" 30 | fixed 1ffda65 |
| 06-29 | C | /knowledge, file and link rows, 375 | The name is pushed down 11px (44px tall) while the icon stays at the top, so icon and name are out of line | fixed 0eaa54b |
| 06-30 | C | /knowledge, rows in general | Three patterns for the same act on one page: | fixed 0eaa54b |
| 06-31 | C | /knowledge, a photo or file waiting for the owner | A spinner turns on "Checked by you", as if we were working, while we wait for them | fixed a93952b28 |
| 06-32 | C | /knowledge, moving files | The step list adds about 110px to each moving row, and three files fill a phone screen | fixed 4102da7 |
| 06-33 | C | /knowledge, a file's drawer | The same fact twice: | fixed 0eaa54b |
| 06-34 | C | /knowledge, a file's drawer with call instructions | A box repeats the whole file name already in the title, and holds another ruled block with "See them" and "Show" | fixed 0eaa54b |
| 06-35 | C | /knowledge, a file's drawer, 375 | Four foot buttons wrap; Remove is alone on a second row and the foot is about 120px | fixed 0eaa54b |
| 06-36 | C | /knowledge, editing a pinned fact | Placeholders only ("What callers ask (optional)"), gone once you type; the Add form has labels above | fixed 0eaa54b |
| 06-37 | C | /knowledge, section links, 375 | "Business details" sits under the title in About your business and Common questions, and to the right in What you offer | fixed c44e8e3 |
| 06-38 | C | Folds in Company training, all widths | The title starts 24px in, the body and the hint on the chevron's edge, against "words begin on the heading's left edge" | fixed 1ffda65 |
| 06-39 | C | Fold rows "Facts and answers", "Test your agent" | The title is 28px in, the body below starts at 0 | fixed 1ffda65 |
| 06-40 | C | Folds in Company training, 375 | The ⓘ is at a different place on each fold (x 330, 264, 310), pushed by "Version 1" or "3" | fixed 1ffda65 |
| 06-41 | C | Folds in Company training, 1440 | The hint sits about 4px lower than its title (239 beside 243). | fixed 1ffda65 |
| 06-42 | C | Three fold styles on two screens | Chevron left (FoldPanel, Disclosure row), "Show" and chevron right (Removed notes, Looks up 30 facts), bare chevron ("OK 1 test") | fixed 1ffda65 |
| 06-43 | C | /knowledge, Removed notes | A bordered box inside a panel | fixed 0eaa54b |
| 06-44 | C | /knowledge?tab=questions | The count is said three times: | fixed 0eaa54b |
| 06-45 | C | /knowledge, staff | The same refusal up to three times, and "No approval needed. | fixed 0eaa54b |
| 06-46 | C | /knowledge?tab=training | "your first agent, knowledge changed, business details changed": | fixed 0eaa54b |
| 06-47 | C | /knowledge, first panel, 375 | The small links ("3 from business details", "1 web page") are 44px tall with a gap, so two rows of 13px words stand 48px apart | fixed 0eaa54b |
| 06-48 | C | Every search box, 375 | "Search" is 12px, the smallest words on the screen, in a box whose typed words are 16px, so the text jumps | fixed f241d7f |
| 06-49 | C | /knowledge, Pinned facts with nothing pinned | "Nothing pinned yet." is 4px under the last orange sentence and reads as part of it | fixed 0eaa54b |
| 06-50 | C | /knowledge, Pinned facts, 375 | The orange sentences are 48px apart, so three short lines take 140px | fixed 0eaa54b |
| 06-51 | C | /knowledge, search | "Nothing matches your search." is followed by the whole Pinned facts section, so it looks as if something matched | fixed 0eaa54b |
| 06-52 | C | /knowledge, Links | The only section of its kind with no ⓘ | fixed 0eaa54b |
| 06-53 | C | /knowledge, Links | A web page wears the file icon | fixed 0eaa54b |
| 06-54 | C | /knowledge, Photo or file | A server refusal is above the drop box and does not name the file; too big or empty is under it | fixed f1af4bf90 |
| 06-55 | C | /knowledge, sending a file | "Sending ok.txt — 0%" uses a long dash | fixed 0bc03a7 |
| 06-56 | C | /knowledge, a file, "Check what we read" | The grey box starts at the icon, 28px left of everything else in the row | fixed 0eaa54b |
| 06-57 | C | /knowledge, Show what it learned | "Hide" in place of "Show what it learned": | fixed 0eaa54b |
| 06-58 | C | /knowledge, a file, opened contents | The rules stop 41px short of the panel's right edge, under the ⋯ | fixed 0eaa54b |
| 06-59 | C | /knowledge, a service or question row | "Edit" and "Remove" are 103px wide for four to six letters, and the 15px name sits 5px higher than the button's words | fixed 0eaa54b |
| 06-60 | C | /knowledge, first pill | Icon gap 10px in "Type or say it", 6px in the other four | fixed 0eaa54b |
| 06-61 | C | /knowledge, Teach box, all | "Say it" and "Teach this" are 35 and 37px | fixed 2a4293d |
| 06-62 | C | /knowledge, Say it as, 375 | The bin is centred on the second box only, at the edge of a 40px empty column | fixed 0eaa54b |
| 06-63 | C | /knowledge?tab=training, 375 | "Collapse all" and "Expand all" are both always shown, whatever is open | fixed 1ffda65 |
| 06-64 | C | /knowledge, staff switch, 375 | The switch is centred on the first of two lines; the words under it repeat the switch's state | fixed 0eaa54b |
| 06-65 | C | Questions to answer, 375 | "Latest call" is 12px further in when no count comes before it | fixed 82380f9 |
| 06-66 | C | Questions to answer, answer open, 375 | "Not something we answer" is 12px further in than the buttons above | fixed 82380f9 |
| 06-67 | C | Questions to answer, "Not something we answer" | The answer box and its three buttons stay above the "Why not?" form: | fixed 82380f9 |
| 06-68 | C | Questions to answer, a drafted answer | The draft is cut in a three-line box that does not grow, so the owner approves words they cannot see | fixed 82380f9 |
| 06-69 | C | Mistakes on real calls, /agents and /inbound | The panel's foot is 38 to 44px, its top 20 to 22 | fixed d98d8f5 |
| 06-70 | C | Mistakes on real calls, 1440 | "Undo" is 106px wide for four letters | fixed 2c40b33 |
| 06-71 | C | Test your agent, running | Two headings one above the other: | fixed 82380f9 |
| 06-72 | C | Test your agent, result | The result is said three times: | fixed 82380f9 |
| 06-73 | C | Test your agent, result | A large red cross beside "2 fixed, 1 broke", most of which is good news | fixed 82380f9 |
| 06-74 | C | Test your agent, result, all widths | Uneven gaps: | fixed 82380f9 |
| 06-75 | C | Test your agent, 1440 | Name at the far left, its pill 890px away at the far right, the buttons on a second row | fixed 82380f9 |
| 06-76 | C | "OK 1 test" | A 17px heading "OK" that does not say what is OK; heavier than the failed ones above it | fixed a2da275 |
| 06-77 | C | Test your agent, 375 | Buttons under one result stretch, under the next do not, so each row has other widths (121, 78, 250px) | fixed 82380f9 |
| 06-78 | C | Test your agent, no prices yet | "Add prices" is underlined black; other links here are green with no line | fixed 82380f9 |
| 06-79 | C | Test your agent, no script yet | "Tests open once your agent has a script." gives no way to a script | fixed 82380f9 |
| 06-80 | C | Your own tests, 1440 | The row's name is 15px semibold, exactly like the group heading "Your own tests" 66px above | fixed f1af4bf90 |
| 06-81 | C | Your own tests | Every test shows all its caller lines, about 129px each; twenty tests is 2,600px | fixed 82380f9 |
| 06-82 | C | Write a test, open | "Save a test from a call" sits 4px under Save test and looks like part of the form | fixed 82380f9 |
| 06-83 | C | Write a test, 1440 | Boxes 1,079px wide for a short sentence | fixed 82380f9 |
| 06-84 | C | Write a test | "Enough to walk through a whole guided call." is our words, not the owner's | fixed 82380f9 |
| 06-85 | C | Facts and answers on an agent | The panel repeats the whole Teach form, so two "Teach" forms exist, and the fold is a page long | fixed 82380f9 |
| 06-86 | C | Facts and answers, facts with no pin | Words start at 22px with nothing before them | fixed 82380f9 |
| 06-87 | C | Try it, Ring my phone | The button is grey above the tick it waits for; the reason is only on tap or hover | fixed 82380f9 |
| 06-88 | C | Try it, 1440 | The number box is 224px and Ring my phone sits under it; chat's box and Send share a line | fixed 82380f9 |
| 06-89 | C | Try it and the training panel | "Nothing here reaches a real caller." is a line at 1440 and hidden behind ⓘ at 375 | fixed a93952b28 |
| 06-90 | C | /agents/<id>, changes waiting | A bar drawn inside a panel, so its words are 34px in where others are 20 | fixed 1ffda65 |
| 06-91 | C | Put it live, failed | "Try again" keeps a red edge on a green button | fixed fcd606e2f |
| 06-92 | C | Put it live, success | "Saved; callers hear it once it is on" joins two thoughts with a semicolon | fixed 82380f9 |
| 06-93 | C | /inbound/<line>, script summary | A step with no name shows as a bare "4."; the editor calls it "Step 4" | fixed a2586ccd6 |
| 06-94 | C | /inbound/<line>, script summary | Quick facts and answers show only a count ("2 facts") while the goal is shown in full | fixed a2586ccd6 |
| 06-95 | C | /inbound/<line>, summary buttons, 375 | Five or six controls wrap to three or four ragged rows | fixed a2586ccd6 |
| 06-96 | C | /inbound/<line>, "Put back the script from before Pip" | Shown grey with "This is already your version." when there is nothing to put back | fixed a2586ccd6 |
| 06-97 | C | /inbound/<line>, staff | Let Pip write it and Edit script are grey; the reason is only a hover title | fixed a2586ccd6 |
| 06-98 | C | /inbound/<line>, Edit your script | A bordered box inside the section's panel; so is the Pip band above it | fixed a2586ccd6 |
| 06-99 | C | /inbound/<line>, Edit your script | Ten general parts and then the steps, all alike, with no "Steps" heading or numbers | fixed 4f2998b |
| 06-100 | C | /inbound/<line>, Edit your script, 375 | Each part's line is cut and no title gives the rest (six of fourteen). | fixed 4f2998b |
| 06-101 | C | /inbound/<line>, Edit your script | "Close" is alone at the foot, 1,000px from the title | fixed 4f2998b |
| 06-102 | C | /inbound/<line>, Stick to the steps | The same words as row title and as the label under it | fixed 4f2998b |
| 06-103 | C | /inbound/<line>, a step | The label "Then go to… 1: | fixed 4f2998b |
| 06-104 | C | /inbound/<line>, Quick facts | "In your callers' language, as callers should hear it." is repeated under every answer | fixed 4f2998b |
| 06-105 | C | /inbound/<line>, editor labels and hints | Label and hint are the same 12px and look like one label in two lines | fixed 4f2998b |
| 06-106 | C | /inbound/<line>, a step, 375 | "If they're confused" and "If they're busy" boxes are 244 by 40; 44 is the rule for touch | fixed 4f2998b |
| 06-107 | C | /inbound/<line>, 375 | "Why?" is 32 by 16 to touch, in Suggested changes under What it notes | fixed 743de3d |
| 06-108 | C | /inbound/<line>, Let Pip write this part | The language list and box are squeezed (`px-1.5 py-0.5`, `px-2 py-1`), unlike every other field | fixed 4f2998b |
| 06-109 | C | /inbound/<line>, 4 suggested changes | Three rules round one row of buttons: | fixed 4f2998b |
| 06-110 | C | /inbound/<line>, 4 suggested changes | The count is said four times: | fixed 4f2998b |
| 06-111 | C | /inbound/<line>, a change open to edit | The row turns wholly green with its own edge and sticks out 12px on both sides; the "added" colour then no longer means added | fixed 4f2998b |
| 06-112 | C | /inbound/<line>, 4 suggested changes | Two names for one act: | fixed 4f2998b |
| 06-113 | C | /inbound/<line>, "Pip could not fix everything" | "Edit it after you keep this, or keep your lines." has no button and "it" has no name | fixed f1af4bf90 |
| 06-114 | C | /inbound/<line>, Pip band while a draft waits | "Let Pip write it" grey beside "Review Pip's script below first." | fixed a2586ccd6 |
| 06-115 | C | /inbound/<line>, Pip's draft, 375 | "thousand rupees…." has four dots, and Show all hides one last line | fixed 355c880 |
| 06-116 | C | Checkboxes in the review and the teach list, 1440 | 16px, 24px on a phone by the shared rule, and set 1px low against the title | fixed f1af4bf90 |
| 06-117 | C | Versions, all widths | "Put back" is beside a short reason but under a long one | fixed a2586ccd6 |
| 06-118 | C | "The script changed" | The button is made by hand and sits outside the notice's bar, 14px left of its words | fixed 4f2998b |
| 06-119 | C | "The script changed" | "Reload it and make your change again." The typed words are lost and it does not say so | fixed 4f2998b |
| 06-120 | C | "The script changed" beside "A line needs fixing" | Two designs for the same kind of notice: | fixed 4f2998b |
| 06-121 | C | Checks could not be read, /inbound/<line> | The retry is a small text button with no touch height | fixed 4f2998b |
| 06-122 | C | Rehearse | "NOT RUN" is 11px in capitals, the smallest words in the app and our jargon | fixed 4f2998b |
| 06-123 | C | Rehearse | Two lines say one thing: | fixed 4f2998b |
| 06-124 | C | Rehearse, 1440 | "Fix this in the script" ends 46px short of the edge; "Start over" 12px short | fixed 4f2998b |
| 06-125 | C | Rehearse, 375 | "Fix this in the script" is 8px further in than the words above it | fixed 4f2998b |
| 06-126 | C | Rehearse | The typing box follows the chat instead of staying at the foot, so it moves with each answer; "Start over" is larger than its neighbour | fixed 4f2998b |
| 06-127 | C | What it is told | A box that scrolls inside a drawer that scrolls. | fixed 4f2998b |
| 06-128 | C | Need more? Ask us. | While loading, or if the read fails, the words show as plain text that looks like a dead link | fixed 743de3d |
| 06-129 | C | "Add a detail" empty box under What it notes, /inbound/<line> | "No details yet." has 48px on the left and 24 on the right | fixed a2586ccd6 |
| 06-130 | C | This area's code, 35 uses in 20 files | `font-medium` asks for a weight the Nilo face does not have, so it looks like regular text | fixed 4f2998b |
| 06-131 | C | Code comments | Two say what is no longer so: | fixed 0eaa54b |
| 07-14 | C | /calls, 375 | The same chip wraps for "Appointment moved" (142 px box) because the right column is capped | fixed ff5c6c9 |
| 07-34 | C | /calls filters 1440 and 1024; Make this call a test; about 35 other fi | `FIELD` followed by `mt-0` keeps its 4 px top margin, because the stylesheet writes `.mt-1` after `.mt-0`. | fixed 2a4293dce |
| 07-35 | C | /calls table, all widths from 640 | The number after the name sits about 2 px lower than the name, and "Live" and "Test call" sit higher than the number | fixed ff5c6c9 |
| 07-36 | C | /calls and /calls/<id>, missed calls | "0:00" is shown as the length of a call nobody answered, on desktop and in the call's header; the phone list leaves it out | fixed ff5c6c9 |
| 07-37 | C | /calls/<id> header | Facts have no labels: | fixed 81a6310 |
| 07-38 | C | /calls/<id> header, 375 (and 1440) | The number row has a 44 px copy button, so "Incoming" is pushed 34 px to the right of the icon and the facts row starts 60 px lower than the number ro | fixed b5e115c27 |
| 07-39 | C | /calls/<id>, 375 | On a phone the finished call's page is about 4,540 px long and the conversation starts about 1,860 px down, after Team notes and Who talked more | fixed 81a6310 |
| 07-40 | C | /calls/<id> Call back row | "Move" (103 px) and "Cancel call-back" (170 px) stack at two different widths, in 234 px where they need 281 | fixed 81a6310 |
| 07-41 | C | /calls/<id> Summary, What they told you | "The full chat is below." and "Check the chat below." The section is called Conversation, and on a desktop it is to the left | fixed 81a6310 |
| 07-42 | C | live calls, several places | One state, three wordings: | fixed ff5c6c9 |
| 07-43 | C | calling someone again, all these screens | Six names for one act: | fixed 81a6310 |
| 07-44 | C | WhatsApp action | "Send a WhatsApp" (row menu, dialog title), "Send WhatsApp" (call page), "WhatsApp" (swipe) | fixed 02da7fa |
| 07-45 | C | /calls preview card (hover and keyboard focus), 1440 | The card opens over the row's own summary and the next row, and for most calls repeats what the row says (name, number, line, direction, agent, time). | fixed ff5c6c9 |
| 07-46 | C | /calls filters opened, 375 | Chips take three rows and each select its own row at a different width (124, 225, 165, 200 px): | fixed ff5c6c9 |
| 07-47 | C | /calls phone, filters closed | Filters, Saved view and Save this view take three rows, about 180 px, before the first call; the first call starts at y 465 of 812 | fixed e217970 |
| 07-48 | C | /calls Save this view form, 1440 | The Save button is 30 px beside a 35 px field; the row jumps 13 px taller, and "Name this view" floats above while "Saved view" sits beside its box | fixed 2969414ee |
| 07-49 | C | /calls saved view line | "one agent's, one campaign's, one Inbound line's" reads broken and names none of them | fixed ff5c6c9 |
| 07-50 | C | /calls filtered | "Clear all" starts 5 px right of the chips above it when it wraps to its own line; the chip's × leaves 7 px right against 11 px left | fixed 48aaecb |
| 07-51 | C | /calls filtered-empty, all widths | "No calls match this filter" has no full stop ("No calls yet." has one) and says "filter" when ten are on; 58 px are empty under the button against 18 | fixed ff5c6c9 |
| 07-52 | C | /calls empty, all widths | With no calls at all the page still offers Export CSV (an empty file), "Let Pip do this" (summarise nothing) and every filter; the panel has 36 px und | fixed ff5c6c9 |
| 07-53 | C | /calls empty | "Make a test call" goes to the Agents list, not to a test call | fixed ff5c6c9 |
| 07-54 | C | /calls phone | "Swipe a call for quick actions." stays under the title for ever, and is the only sign that a call can be acted on from the list | fixed ff5c6c9 |
| 07-55 | C | /calls, date panel, 1440 and 375 | 35 to 40 px stay empty at the foot of the calendar (a place kept for a hint shown only between two presses) | fixed 16d72db |
| 07-56 | C | /calls row menu and Missed box | "Call them again" is a filled button on a page whose other buttons are quiet; the notice inside it has a grey bar and starts 34 px in, while the panel | fixed ff5c6c9 |
| 07-57 | C | /calls sort headings; all lists at 375 | On a phone no list here can be sorted, and /callbacks has no way to tick all rows, because the heading row that holds both is hidden | fixed 6a8437c8e |
| 07-58 | C | /calls/<id> Conversation | "Listen to this call" sits on its own row under the title with 28 px above it, then a line, then "Personal details are hidden here.", then the languag | fixed 7d0b98b |
| 07-59 | C | /calls/<id> player | Mute is 28 px tall beside 30 px buttons; "Private to this page." does not say what is private; at 375 Download drops alone to a second row | fixed 81a6310 |
| 07-60 | C | /calls/<id> Copy link for your team | With no talk share (missed or live call) the panel holds only this button and its caption, a whole card for one small action; button to caption is 4 p | fixed 81a6310 |
| 07-61 | C | /calls/<id> What went wrong on this call | 30 px under the last row against 18 px above the title | fixed 81a6310 |
| 07-62 | C | /calls/<id> Make this call a test | A second filled button ("Save test") on a page that already has Call back now; the title is 15 px where every other card title is 17; Remove has 7.3 p | fixed 5ede91e, 3931998 |
| 07-63 | C | /calls/<id> all cards | Twelve cards in the side column with near-equal titles: | fixed 81a6310 |
| 07-64 | C | /calls/<id> How the call went | "Looked up your information when it was needed" is a system matter in a list for owners, and its figure prints as a range ("3 to 9 of 3" in the sample | fixed 81a6310 |
| 07-65 | C | /calls/<id> refused for staff | Three grey buttons in the header and one in the Conversation title, plus two sentences "Only an account owner can…" in two places | fixed b5e115c27 |
| 07-66 | C | /calls/<id> and /follow-ups/<id> broken | The title falls back to the list's name ("Call logs", "Follow-ups") under a link "All calls" to the same list, so the page looks like the list | fixed 81a6310 |
| 07-67 | C | all broken states here | "Your calls did not load. | fixed 2bf4ed4ad |
| 07-68 | C | /callbacks, 1440 and 1024 | "How it works" floats on the canvas at the right as a 288 px strip, its title and "Show" 134 px apart; at 1024 it drops to the left with its arrow 270 | fixed ff5c6c9 |
| 07-69 | C | /callbacks, 375 | The tick box's right edge is at 332 and the panel's content edge at 342 (10 px short); the ticked row's fill stops 5 px from the panel's sides | fixed 6a8437c8e |
| 07-70 | C | /callbacks, 375, one or more ticked | The bar wraps: | fixed 48aaecb |
| 07-71 | C | /callbacks, 1440, ticked | The bar lies over the last rows (it covers the note of row five) with a gap of 12 px under it | fixed 48aaecb |
| 07-72 | C | /callbacks, 1440 | Number, links and date are not on one line: | fixed ff5c6c9 |
| 07-73 | C | /callbacks, 375 | Status and note have no label while "Agent" beside them has one; the phone number is in heavy mono type where other card titles are plain | fixed ed05eac55 |
| 07-74 | C | /callbacks and How it works, 375 | "call-back" breaks at its hyphen: | fixed ed05eac55 |
| 07-75 | C | /callbacks Upcoming with a server that has none due | "6 still to come" under a sentence "3 call-backs still to come": | fixed ff5c6c9 |
| 07-76 | C | Move this call-back; Make a call, At a time | The Day box is capped at 256 px beside a full-width Time box: | fixed 16d72db |
| 07-77 | C | /make-a-call form | The words in a select start at x 70 and in the inputs at x 65 ("Asha" against "+91"), because the browser adds its own 4 to 5 px inside a select | fixed 2bf4ed4ad |
| 07-78 | C | /make-a-call form | "Now / At a time" has no visible label, while every other control in the form has one | fixed 043ce46 |
| 07-79 | C | /make-a-call form, 1440 | Number and Name have their hint above the box and an error below; the date hint is below the box. | fixed 7d0b98b |
| 07-80 | C | /make-a-call Booked for later | Past times ("13 Dec, 12:30 am") look the same as coming ones, all amber chips; /callbacks says Overdue. | fixed 043ce46 |
| 07-81 | C | /make-a-call, 1440 | Recent calls stands under the form while the right column is empty from the end of the short Booked panel (about y 610) to the end of the page | fixed 043ce46 |
| 07-82 | C | /make-a-call from a call, At a time | The band still says "Calling back" and the page still says "Have an agent call one person, now or at a time you pick." though who is settled | fixed 043ce46 |
| 07-83 | C | /make-a-call for staff | The whole page is one grey line in a panel, with no way on | fixed 043ce46 |
| 07-84 | C | /follow-ups, 375 | The "Starts when…" line under each name takes the title's half-bold weight in grey, so it reads as a second title | fixed eac079a |
| 07-85 | C | /follow-ups list, 1440 | Two different names for one figure: | fixed 2d829acd5 |
| 07-86 | C | /follow-ups status column | "Changes not published" is amber text under the chip, so two states stack, and On + Changes makes the row 22 px taller than a draft | fixed eac079a |
| 07-87 | C | /follow-ups empty | "Pick a ready-made one below, or describe your own to Pip." has no button in the panel, and points "below" even if no ready-made ones are left | fixed eac079a |
| 07-88 | C | /follow-ups ready-made | The + tile makes a new Follow-up at one press and opens it, with no word that it will; the row looks like a link to read more | fixed eac079a |
| 07-89 | C | /follow-ups/<id> Leads, 375 | "Stop" is a 53 px button alone at the bottom left of each card; on /callbacks the same kind of action fills the card | fixed eac079a |
| 07-90 | C | /follow-ups/<id> Results, 375 | "Started, 19 days" wraps to two lines, so its figure sits 20 px lower than Finished and Reached goal | fixed eac079a |
| 07-91 | C | /follow-ups/<id> Results, 1440 | The Reached figure is about 700 px from the step's name, and only one figure of the three is coloured green | fixed eac079a |
| 07-92 | C | /follow-ups/<id> Turn off while Paused (from code) | The confirm dialog's quiet button says "Keep it on" though it is paused | fixed eac079a |
| 07-93 | C | /follow-ups/<id> a refused Pause or Resume (from code) | The error is drawn inside the button group at the top right of the page, squeezed into the buttons' width | fixed eac079a |
| 07-94 | C | /follow-ups/<id> step menu | "Change the wait before calling" opens a dialog called "Change the wait"; the first box is labelled "Wait" and the second "Unit" | fixed eac079a |
| 07-95 | C | times here | A clock time has two forms on one card: | fixed f496720 |
| 07-96 | C | /calls long names, 1440 and 375 | A line or campaign name is cut after two lines with nothing that shows the whole of it (no title); the agent column breaks a long agent name over thre | fixed ff5c6c9 |
| 07-97 | C | /calls phone, long lead name | The name takes three lines in a 190 px column while the date column beside it is mostly empty | fixed ff5c6c9 |
| 07-98 | C | Swipe panel, 375 | "Call back later" breaks over three lines in a 76 px button beside "Mark" and "WhatsApp" on one | fixed 02da7fa |
| 07-99 | C | Phone, small text | Phone rows, table times and captions use 12 to 13 px; agent initials are 11 px (kit choice). | fixed 2bf4ed4ad |
| 07-100 | C | /calls trial | Test calls count in "32 calls. | fixed ff5c6c9 |
| 08-49 | C | /leads Desk, 1440 and 1024 | The board is fixed at 1500px, so at 1440 (1121px shown) the last stage and most of the fifth are off the edge, and at 1024 (705px) only two and a half | fixed 02da7fa |
| 08-50 | C | /leads Desk | "Columns 17/17" stays although Desk has no columns | fixed 02da7fa |
| 08-51 | C | /leads Desk on a phone | The stage picker leaves the panel and becomes a second one on the page background, under it | fixed 02da7fa |
| 08-52 | C | /leads on a phone | The switch says "Table" for what is a list of cards | fixed 02da7fa |
| 08-53 | C | /leads table, one row | Text sizes mix: | fixed 02da7fa |
| 08-54 | C | /leads table | "Set after a call" or "Set by your team" repeats under every stage in every row and adds 20px to it | fixed 02da7fa |
| 08-55 | C | /leads name edit | The box in edit shows a heavy black ring; the search beside it a green one | fixed 02da7fa |
| 08-56 | C | /leads name edit | "Enter to save, Escape to cancel" wraps to two lines and makes the row jump; there is no Save or Cancel to click, and clicking away saves silently | fixed 02da7fa |
| 08-57 | C | /leads, a row did not save | "Not saved — …" uses a long dash, wraps to three lines and offers no way to try again or dismiss | fixed 02da7fa |
| 08-58 | C | /leads toolbar, 1440 and 1024 | Columns is 30px high with 12px words beside 35px boxes with 15px words | fixed 02da7fa |
| 08-59 | C | /leads toolbar, 1024 | "What did they ask for? e.g. | fixed 02da7fa |
| 08-60 | C | /leads toolbar | Two search boxes: | fixed 02da7fa |
| 08-61 | C | /leads, a question typed | Two ways to clear, and the ✕ in the box is the browser's own blue one, unlike the first box | fixed 02da7fa |
| 08-62 | C | /leads on a phone | Search hint 13px beside controls at 15 to 16px | fixed f241d7f |
| 08-63 | C | /leads, all rows on More filters | "Add filter" while disabled is pale green text with no button shape | fixed 02da7fa |
| 08-64 | C | /leads More filters | The captured-detail heading is a third label style; its chips carry hand-made tick boxes, 24px squares on a phone | fixed 02da7fa |
| 08-65 | C | /leads, save a view | Name box, Save (30px) and Cancel sit at three heights beside a 35px box; Cancel falls alone to a new line on a phone; about 40px of nothing follows | fixed 2969414ee |
| 08-66 | C | /leads Columns popover | The list stops at 288px with the tenth name hidden and no sign of more; tick boxes are the browser's 14px blue; the two links under it touch | fixed 02da7fa |
| 08-67 | C | /leads ticked | "Review" 28px beside 35px pickers; "Add 1 lead" 30px beside a 35px picker | fixed 02da7fa |
| 08-68 | C | /leads ticked | "1 person on this page selected" is then called "1 lead" in the dialog and "Add 1 lead" beside it | fixed 02da7fa |
| 08-69 | C | /leads failed | "Your leads did not load. | fixed 2bf4ed4ad |
| 08-70 | C | /leads failed | "Couldn't load your agents. | fixed 02da7fa |
| 08-71 | C | /leads, no people yet | All filters, stages and Table/Desk stay over an empty list; "Each answered call adds the caller here." offers no next step | fixed 02da7fa |
| 08-72 | C | /leads, search finds nothing | The message has 58px under it against 18px at the panel's top | fixed 2bf4ed4ad |
| 08-73 | C | Any failed save, all widths | The pop-up message says the same sentence as its title and its text; on a phone it covers the menu and the page title | fixed f337252 |
| 08-74 | C | /leads, "Let Pip do this" | Does not say what "this" is (it writes "Summarise the leads…"), and stands under a second Pip button in the bar | fixed 02da7fa |
| 08-75 | C | /leads, phone cards | Long outcome words wrap right-aligned in a grey box up to 46% of the card | fixed 02da7fa |
| 08-76 | C | /leads, swipe on a phone | "Call back later" takes three lines beside one-line Mark and WhatsApp | fixed 02da7fa |
| 08-77 | C | /leads table by keyboard | The focus ring touches the first letters of the last-call sentence | fixed 02da7fa |
| 08-78 | C | Row menus, /leads and lead page | The first actions have icons, "Open lead", "Open the last call" and "Copy phone number" none, so the words start at two places | fixed 02da7fa |
| 08-79 | C | /leads/<id> | The way back says "All people"; the page and the menu say "Leads" | fixed 29f9ed0 |
| 08-80 | C | /leads/<id> failed | The title turns to "Leads", and History still offers a note box for a person that did not load | fixed 29f9ed0 |
| 08-81 | C | /leads/<id> | Call now 37px beside Mark and Call back later at 35 | fixed 2bf4ed4ad |
| 08-82 | C | /leads/<id>, What they told you, 1440 and 1024 | With an odd number of details the dividing line runs under the left half only; values stand at the far right from their names; the left one's height l | fixed 29f9ed0 |
| 08-83 | C | /leads/<id>, What they told you, 1024 and 375 | An email breaks with one letter alone on the last line ("co.i / n") | fixed 29f9ed0 |
| 08-84 | C | /leads/<id> | The stage shows twice, a chip by the name and a plain picker in the side; the picker has no stage colour though the list's does | fixed 29f9ed0 |
| 08-85 | C | /leads/<id>, Permission to call | "They agreed" reads as a fact, not a button, under "Their permission ended" | fixed 29f9ed0 |
| 08-86 | C | /leads/<id>, staff | The same rule is said twice on one page in two boxes | fixed 29f9ed0 |
| 08-87 | C | /lead-sources, drawers | The title sits 4 to 12px higher than its ✕ when there is no second line | fixed a51f5eaac |
| 08-88 | C | /lead-sources, Issue a new secret, Fields | On opening, the ✕ gets the focus ring, so the drawer opens with a green box round "close" | fixed 44d9f5d |
| 08-89 | C | /lead-sources, Issue a new secret | The drawer says nothing of what happens: | fixed 33e39df |
| 08-90 | C | /lead-sources, Meta set-up | This drawer is 704px wide, all others 512 | fixed 33e39df |
| 08-91 | C | /lead-sources, Add source | "The agent in Call new leads calls them." names a follow-up most owners have not met, with no link | fixed 33e39df |
| 08-92 | C | /lead-sources, Add source, 1440 | The three choices put their words in 90px columns, four lines each, with 48px empty at the left under the radio | fixed 33e39df |
| 08-93 | C | /lead-sources, Your form's field names, 1440 | The hint "consent_to_cal" is cut | fixed 33e39df |
| 08-94 | C | /lead-sources, Your form's field names, 375 | Opening the fold shows nothing: | fixed 2bf4ed4ad |
| 08-95 | C | /lead-sources, Add source | A website form and a portal wear the same icon | fixed 33e39df |
| 08-96 | C | /lead-sources, words | "Something else (custom POST)", "Signature header", "key ···", "Header: | fixed 33e39df |
| 08-97 | C | /lead-sources, long dashes | "Copy this secret now — we will…", "Copy this address now — …", "Stop it immediately — my secret leaked", "keeps working until … — update"; also bulk  | fixed 33e39df |
| 08-98 | C | /lead-sources, copy buttons in the secret notice, 375 | Each copy button hangs mid-height to the right of its box, 26px away | fixed 33e39df |
| 08-99 | C | /lead-sources, failures | Five panels word it four ways: | fixed 33e39df |
| 08-100 | C | /lead-sources, source rows | "Details" is a bare browser triangle; other folds have a chevron | fixed 33e39df |
| 08-101 | C | /lead-sources, source rows, 375 | Send test lead is only a flask picture among three icons | fixed 33e39df |
| 08-102 | C | /lead-sources, source rows | "Turn on" sits by itself under "Leads arrive but nobody calls them" at 15px, larger than the chip it answers, beside a Receiving switch already On | fixed 33e39df |
| 08-103 | C | /lead-sources, Waiting for you | The coloured letter is the agent's (R beside Suresh, L beside Priya) but stands where the person's would | fixed 33e39df |
| 08-104 | C | /lead-sources, Waiting for you and lists | Dates carry a leading zero, "09 Dec, 05:30 pm" | fixed f496720 |
| 08-105 | C | /lead-sources, hours written two ways | "9am to 9pm", "Between 9am and 9pm only", "9 AM and 9 PM Indian time", "09:00 AM" in one panel | fixed a191b27 |
| 08-106 | C | /lead-sources, Page title | The menu and title say "Leads & hours"; its address, links and buttons say lead sources | kept: the server's list of screens |
| 08-107 | C | /lead-sources, hand-made controls | Boxes and quiet buttons copied from the kit instead of used | fixed 33e39df |
| 08-108 | C | /settings/lead-details, How calls end | A new outcome lands under the button with no focus, and "Not saved yet: | fixed 3715999 |
| 08-109 | C | /settings/lead-details, How calls end | Move up, move down and delete are three 42x30 boxes 4px apart, on a phone 44x44 and still 4px | fixed 3715999 |
| 08-110 | C | /settings/lead-details, How calls end | Every outcome is a full form of five boxes, about 290px each, 470px on a phone; ten outcomes are 3,000px | fixed 3715999 |
| 08-111 | C | /settings/lead-details, agent chips | 6px left of the letter, 12px right of the name; letter is 11px | fixed b09f6bc |
| 08-112 | C | /settings/lead-details, Suggested changes, 375 | "Why?" is a 32x16 target and drops alone onto its own line | fixed 3715999 |
| 08-113 | C | /settings/lead-details, Suggested changes, 375 | "Suggested changes (3)" breaks with "(3)" on its own line | fixed 3715999 |
| 08-114 | C | /settings/lead-details, Suggested changes, staff | The box ends with 40px of nothing where the buttons were | fixed 3715999 |
| 08-115 | C | /settings/lead-details, Use on campaigns / Add them to | "Tick all" floats on its own line with about 20px of nothing above and under it | fixed 3715999 |
| 08-116 | C | /settings/lead-details, Replace dialog | The names run into the sentence: | fixed 3715999 |
| 08-117 | C | /settings/lead-details, Replace button | Disabled it reads "Replace on 0" | fixed 3715999 |
| 08-118 | C | /settings/lead-details, drafted list | Two "Why?" links three lines apart, and two lines saying "keep what fits" and "untick what you don't want" | fixed 3715999 |
| 08-119 | C | /settings/lead-details, heading | "New ones start with": | fixed 3715999 |
| 08-120 | C | /settings/lead-details | "No Inbound lines yet" has a capital in mid-sentence | fixed 3715999 |
| 08-121 | C | /settings/lead-details, staff | The rule stands as bare text on the page; on /leads and /lead-sources it is in a white panel | fixed 2bf4ed4ad |
| 08-122 | C | /settings/lead-details, loading | One block of eight bars at full width, then two columns appear | fixed 3715999 |
| 08-123 | C | /settings/lead-details, right column | After Stage names the right 370px is empty for up to 3,000px | fixed 3715999 |
| 08-124 | C | /settings/lead-details, Always captured and Stage names, Rename | Saving is left-aligned with the hint after the buttons, not before | fixed 3715999 |
| 08-125 | C | /admin/tenants/<id>/lead-details | Rows 41, 44, 115 and 119 show here too; the summary is a broken sentence: | fixed d97f0ad |
| 08-126 | C | All four pages, names in the lists | Names and headings set to medium weight draw as regular: | fixed 3715999 |
| 08-127 | C | Phone foot menu on /lead-sources and /lead-details | Only Pip is green, so Pip looks like the page you are on | fixed be0a2a8 |
| 09-27 | C | `/campaigns/{id}?tab=calls`, 375 | The search hint is cut: | fixed 123b618b5 |
| 09-28 | C | `/campaigns`, 1440, six-figure counts | "98,431 of 1,28,400 reached" breaks onto two lines in the 184px column while 9,850 fits, so the bar drops 21px in that row only. | fixed 123b618b5 |
| 09-29 | C | `/campaigns`, 1440 | With real counts the eight status chips break to two lines ("Archived" alone on the second) while the search box floats at mid height between the two, | fixed 123b618b5 |
| 09-30 | C | Settings, `Integrations`, all widths | Every switch stops 12px short of the edge that the row lines, boxes and buttons reach (1120 against 1132; 1914 against 1926 on the phone). | fixed 1ffda65 |
| 09-31 | C | `/campaigns/{id}/edit`, all widths | Two full lines 25px apart with nothing between them, where "How the calls go out" ends and "Calling rules" starts. | fixed 123b618b5 |
| 09-32 | C | Script tab, `Files and notes it can use` | Two lines 17px apart open the list: | fixed 123b618b5 |
| 09-33 | C | Script tab, spaces between folds | The first three folds are 40px apart, the rest 32px (all other tabs 32). | fixed 123b618b5 |
| 09-34 | C | Script tab, script buttons, all widths | "Copy this script" is 32px tall with 13px grey words beside "Start from another script" and "Paste a script", 30px with 12px dark words. | fixed 00b1302f5 |
| 09-35 | C | Script tab, Pip band, 1024 and 1440 | Language and Tone boxes are 34px, "Let Pip write it" is 36, and the button starts 3px higher; the two labels sit 2px above the words in their boxes. | fixed f6de1cf |
| 09-36 | C | Script tab, Call steps bar, all widths | Five buttons and one loose sentence are mixed in one wrapping row: | fixed a2586ccd6 |
| 09-37 | C | Fold headers with a second line, 375 | The (i) and the count pill float half way down between the title and the hint (title at 565, pill at 595), and the hint starts 4px left of the text be | fixed 123b618b5 |
| 09-38 | C | Checks, `Before it can call`, 375 and 1440 | The green "Next" band runs out past the text on both sides: | fixed b9754f9 |
| 09-39 | C | Checks, `Before it can call` | Three checks are ruled rows, then "Where did this list come from?", also one of the 4 counted checks, follows 24px later with no line and no circle, s | fixed a2586ccd6 |
| 09-40 | C | Settings, `Alerts` | 44px of empty space under Save alerts, 20 in the other folds. | fixed 123b618b5 |
| 09-41 | C | Settings, `When to call`, all widths | Links are larger than the sentence they end: | fixed 123b618b5 |
| 09-42 | C | Settings, day chips, 375 | The day words sit about 3 to 4px above the middle of their chips once the chips grow to 44px. | fixed 123b618b5 |
| 09-43 | C | Settings, `If nobody answers` | "At most 1 days, so no one is called every day." | fixed a2586ccd6 |
| 09-44 | C | Settings on a repeating draft, 1440 | "Start later" fills only the left half (372 of 756px) with nothing beside it. | fixed 123b618b5 |
| 09-45 | C | Before it dials, 1440 | Prices with paise: | fixed a2586ccd6 |
| 09-46 | C | Progress, `Results`, 1440 and 375 | "Show as table" stops 8px inside the right edge (1124 against 1132) and on a phone starts 8px in from the left (1241 against 1233) under text that sta | fixed 31b105c |
| 09-47 | C | People, `Add people`, 1440 and 375 | "Sample CSV" stops 8px short of the edge (1124 against 1132). | fixed 123b618b5 |
| 09-48 | C | Progress, `How it calls` | The fold is named "How it calls" and its first line is the heading "How it calls", 55px below. | fixed a2586ccd6 |
| 09-49 | C | Progress, `How it calls`, large list | "1204 waiting" has no comma while the rest of the screen writes 1,204. | fixed a2586ccd6 |
| 09-50 | C | Progress, `Results` | "Ask Pip about this campaign" takes a whole line above the figures with 850px of nothing to its left. | fixed a2586ccd6 |
| 09-51 | C | Progress, `Where it stands` | "Calls at once" sits 2px lower than the three labels beside it, and its number 4px lower, because of the (i). | fixed 123b618b5 |
| 09-52 | C | Improve, 1440 | The questions list stops at 928 while the cards under it run to 1153, so the tab has two right edges. | fixed 123b618b5 |
| 09-53 | C | Your test calls (End call) and the box editor's remove button, all wid | Both are written to be red but draw as plain buttons. | fixed a2586ccd6 |
| 09-54 | C | People: Add contact and Paste forms; Script: add file, note or link fo | The boxes stop 78 to 102px short of the list's right edge under them (654 against 756px wide). | fixed 123b618b5 |
| 09-55 | C | Every pair of small buttons: What this campaign is for (Save, Cancel), | The dark button is 28px tall and the outlined one beside it 30. | fixed f6de1cf |
| 09-56 | C | People, Add contact, 1440 | Phone and Name boxes are 34px beside a 30px Add. | fixed 123b618b5 |
| 09-57 | C | Rehearse panel, all widths | The message box is 34px beside a 38px Send; on a phone 44 beside 48. | fixed c975a1102 |
| 09-58 | C | Make a spreadsheet drawer, foot and column list | Cancel is 34px beside a 36px "Make the spreadsheet". | fixed a2586ccd6 |
| 09-59 | C | Make a spreadsheet drawer, 375 | "Not connected" drops under its sentence instead of staying at the right. | fixed c953e75 |
| 09-60 | C | "What it is told" drawer, all widths | A drawer with a title and no line under it has the title about 12px higher than the x, with empty space below it. | fixed 44d9f5d |
| 09-61 | C | Script summary, 375 | Label to value is 33px and value to the next label is also 33px, so the pairs cannot be told apart. | fixed 123b618b5 |
| 09-62 | C | Script tab, Let Pip write it when it fails, all widths | The error appears about 118px below the button, under the "Start from another script" row. | fixed a2586ccd6 |
| 09-63 | C | Settings, Integrations, Put back to shared when it fails | The error appears once under the whole list, not by the row that was pressed. | fixed 123b618b5 |
| 09-64 | C | People, Leave them out when it fails, 375 | The error sits between the sentence and the button in one wrapping row, so it pushes the button down the page. | fixed 123b618b5 |
| 09-65 | C | Script tab, buttons above the call steps, 1440 | Edit script, Rehearse and What it is told are 12px apart; the row above them is 8px. | fixed 123b618b5 |
| 09-66 | C | Edit your script, Pip band, 375 | Language and Tone start at different x and are 150 and 167px wide; the band's inside space is 13px here and 17px in the band on the tab. | fixed 123b618b5 |
| 09-67 | C | Script tab, call steps when empty, 375 and 1440 | Two boxes one above the other say nearly the same thing, one dashed and one solid, in two line colours. | fixed a2586ccd6 |
| 09-68 | C | Script tab, Pip note | "8000 characters left" has no comma; other counts have one. | fixed 82380f9 |
| 09-69 | C | Box editor in the call steps, 1440 | The headings "What can happen next" and "Caller and agent responses" sit on their box's line with a cream patch behind them, while the other headings  | fixed 123b618b5 |
| 09-70 | C | Box editor, What can happen next, long names | The tick shrinks to about 13px (16 on other lines) and its words start 3px further left. | fixed 123b618b5 |
| 09-71 | C | Call steps in full screen | Two Close buttons show at once. | fixed a2586ccd6 |
| 09-72 | C | Script tab, touch | Targets under 44px: | fixed 123b618b5 |
| 09-73 | C | Campaign header, rename in place, 375 and 1440 | Opening it moves the status to its own line, so the page jumps 26px on a phone; on a wide screen the 34px box makes the title line taller. | fixed f74cf64 |
| 09-74 | C | `/campaigns` and campaign menu, Archive dialog | The confirm button is red although nothing is lost and the text says "You can restore it". | fixed a2586ccd6 |
| 09-75 | C | Every date picker: Start later, spreadsheet dates, DLT registration | The calendar's day columns are uneven: | fixed 16d72db |
| 09-76 | C | Calls tab, Listen opened, 1440 | "Listen" (80px) turns into "Fold" (71px), so that row's columns jump 9px. | fixed 123b618b5 |
| 09-77 | C | Calls tab, live and missed calls | "Listen" is offered on calls with a length of 0:00 where there is nothing to hear. | fixed a2586ccd6 |
| 09-78 | C | People, Paste and Add contact, 375 | The button of the open form looks the same as the other one. | fixed a2586ccd6 |
| 09-79 | C | People tab, 1440 with two or three lines of result chips | The search box floats at mid height beside the chips, as on the list. | fixed c7f714aab |
| 09-80 | C | People tab on a draft, 1440 | The Status column is about 175px, so its sentences run to three lines and more while the Name column has room to spare. | fixed 123b618b5 |
| 09-81 | C | Checks, What callers will ask, answer open, 375 | "Not something we answer" is set 12px in from the boxes above it, and Cancel drops alone onto a second line. | fixed 82380f9 |
| 09-82 | C | Settings, When to call on a draft, 1440 | "Sun" stands alone on a second line. | fixed 123b618b5 |
| 09-83 | C | Settings, Start later, 375 | The date is 256px and the time 160px wide, one above the other, neither as wide as the 311px form. | fixed 123b618b5 |
| 09-84 | C | Campaign not calling, notice at the top | Two problems run on from each other with gaps of 10 and 8px, and "It restarts by itself once fixed." stands 4px under the button. | fixed 123b618b5 |
| 09-85 | C | Improve cards, 375 | The (i) stands at a different place on each card because it follows the wrapped title. | fixed 5ede91e |
| 09-86 | C | Campaign header, 1440 draft | "4 checks left. | fixed a2586ccd6 |
| 09-87 | C | Campaign header, disabled buttons | Stop campaign when disabled has two looks: | fixed f6de1cf |
| 09-88 | C | Before it dials, 1440 | Rows are 30px apart, but 35 after a value that wraps, so the list looks uneven. | fixed 123b618b5 |
| 09-89 | C | Before it dials, 375 and 1440 | The number breaks ("+91 / 80000 00010") and so does "Do-not- / call list". | fixed 123b618b5 |
| 09-90 | C | Progress, On a call now, 375 | The number and the timer break apart and leave a dot hanging at the end of the first line. | fixed 123b618b5 |
| 09-91 | C | `/campaigns` filters against rows | The filter says "Finished", its rows say "Completed". | fixed a2586ccd6 |
| 09-92 | C | Script tab, Paste a script and the box editor | "Paste the text Copy this script gave you" reads as if a word is missing. | fixed a2586ccd6 |
| 09-93 | C | Test call fold, all widths | The first line stands 37px under the fold's line, 17 to 22 in the other folds. | fixed 123b618b5 |
| 09-94 | C | Improve, Suggested changes, 1440 | "Check now" stops 8px short of the edge the lines reach. | fixed 79ba85f |
| 09-95 | C | Improve and Calls, search or filter with no match | In the questions list the no-match line has no space above or below and touches both lines; in the calls list it has 12px and is set 16px in from the  | fixed 123b618b5 |
| 09-96 | C | Settings, What it notes, 1440 | The move and delete buttons stand 4px apart, other icon pairs 8. | fixed 123b618b5 |
| 09-97 | C | `/campaigns`, few campaigns or a failed load, all widths | The filter changes its whole look with the number of statuses: | fixed a2586ccd6 |
| 09-98 | C | `/campaigns`, load failed | A tray with a single "All" and a search box stand above "We could not load this", with nothing to filter or search. | fixed a2586ccd6 |
| 09-99 | C | `/campaigns`, search on, 375 against 1440 | "5 of 5 campaigns matching" has 26px above and 37 below on a phone, 17 and 25 on a wide screen, because "Show all" makes the line 44px tall on touch. | fixed 123b618b5 |
| 09-100 | C | `/campaigns/{id}`, staff or load failed, 375 | A person without a rename right loses the pencil and the status moves left, so the header differs between two people. | fixed f74cf64 |
| 09-101 | C | `/campaigns/{id}`, a call still connecting, 1440 | "On a call now" fills half the fold with one word, "Connecting...", beside a list of five steps. | fixed 770ac6c |
| 09-102 | C | `/admin/tenants/{id}/campaigns`, 1440 and 1024 | Rows start 8px to the right of the heading, the links and the lines (`sm:px-2`), while on a phone they line up. | fixed 521e0bc51 |
| 09-103 | C | `/admin/tenants/{id}/campaigns`, 1440 | Status and date start at a different x in every row (they follow the name), and Archive takes a line of its own under each name with 600px empty at it | fixed 521e0bc51 |
| 09-104 | C | `/admin/tenants/{id}/campaigns` | Every status dot is the same grey: | fixed 521e0bc51 |
| 09-105 | C | `/admin/tenants/{id}/campaigns` | The Live and Archived switch is two green links; the picked one is only underlined, unlike the tabs above it. | fixed 521e0bc51 |
| 09-106 | C | `/admin/tenants/{id}/campaigns`, 375 | The floating Pip button covers the right end of the last row, and the client's tab row starts with "Money" cut to "M". | fixed 521e0bc51 |
| 09-107 | C | `/admin/tenants/{id}/campaign-setup`, 1440 | Four right edges on one page: | fixed 1fc60afa1 |
| 09-108 | C | `/admin/tenants/{id}/campaign-setup` | "needs a current DND scrub, on DND scrub;" says the words twice. | fixed 1fc60afa1 |
| 09-109 | C | `/admin/tenants/{id}/campaign-setup` | Values are shown as stored, in lower case: | fixed 1fc60afa1 |
| 09-110 | C | `/admin/tenants/{id}/campaign-setup`, 375 and 1440 | The (i) stands 20px from the heading on a phone and 10 on a wide screen. | fixed 1fc60afa1 |
| 09-111 | C | `/admin/tenants/{id}/campaign-setup` | "The exact wording registered with the registrar." and the red "Type the wording registered with the registrar." show one under the other and say the  | fixed 1fc60afa1 |
| 09-112 | C | `/admin/tenants/{id}/campaign-setup` | "Re-recording is normal, it updates what is on file." stands as far from its button (19px) as from the date above it, so it reads as a hint for the da | fixed 1fc60afa1 |
| 09-113 | C | Settings, Integrations, 375 | "Customise" becomes a bare arrow with no word. | fixed 4cf4a26 |
| 09-114 | C | Settings, Integrations, Customise drawer, 375 | In the Account line "Not connected" drops under the word Account while "Add one on Integrations" floats half way between the two. | fixed b7d8ad2 |
| 09-115 | C | Settings, Integrations, Customise drawer, all widths | Cancel and Save stand in the middle of the drawer with "Try it as it is saved now" under them, and Cancel is a green link. | fixed a2586ccd6 |
| 09-116 | C | Script tab, Versions dialog, 1440 and 375 | "Put back" stands at the right for a short reason and drops under the text at the left for a long one, so the buttons do not line up. | fixed 123b618b5 |
| 09-117 | C | Script tab, call steps with saved versions, 1440 and 375 | At 1440 the buttons take three lines, with "Add a step" and "Open full screen" each alone on one. | fixed a2586ccd6 |
| 09-118 | C | `/campaigns/{id}/edit`, Tries per person | Up to 20 number buttons: | fixed 123b618b5 |
| 09-119 | C | Script tab, Pip's last try failed or allowance used up, all widths | Two dark "Try again" buttons show at once, one 36px in the band and one 28px in the notice about 250px below, and "See why below" points past three ot | fixed a2586ccd6 |
| 10-45 | C | /inbound/[id] Test call | The same number is written two ways next to each other: | fixed 81afe23 |
| 10-46 | C | /inbound/[id] Test call | The chosen saved number is a solid purple pill with white words; every other chosen chip in the app is soft green with green words. | fixed a2586ccd6 |
| 10-47 | C | /inbound/[id] Test call | Saved-number chips have uneven sides: | fixed 81afe23 |
| 10-48 | C | /inbound/[id] | Three shapes of Save on one page: | fixed a2586ccd6 |
| 10-49 | C | /inbound/[id] What it notes, not live | Line under Save reads "When you put it live. | fixed 81afe23 |
| 10-50 | C | /inbound/[id] Files and notes, Numbers | Two hairlines 17px apart under the section title: | fixed 81afe23 |
| 10-51 | C | /inbound/[id] every fold | The rule under a fold title runs 4px past the content on both sides (x 52 to 1136, content 56 to 1132). | fixed 81afe23 |
| 10-52 | C | /inbound/[id], 1440 | Content stops at different widths fold by fold: | fixed 81afe23 |
| 10-53 | C | /inbound/[id] Improve, 1440/1024 | Cards in a row end at different heights and leave white holes (1024 heights: | fixed 81afe23 |
| 10-54 | C | /inbound/[id] Improve | "Mistakes on these calls" 22px above the words, 38px under them (20 and 42 at 375); "Why people said no" and "Your latest test call" also end low. | fixed 5ede91e |
| 10-55 | C | /inbound/[id] Improve, What it notes suggestions, Script card, Files f | Cards drawn inside a fold that is itself a card: | fixed 81afe23 |
| 10-56 | C | /inbound/[id] Alerts, Test call, What callers will ask, Calls taken | Folds end with too much empty foot: | fixed 81afe23 |
| 10-57 | C | /inbound/[id] Integrations | Switches stop 12px short of the list's right edge (704 against 716 at 1024), so they line up with nothing above. | fixed 4cf4a26 |
| 10-58 | C | /inbound/[id] | Links look different for the same job: | fixed a2586ccd6 |
| 10-59 | C | /inbound/[id] Integrations | Last row draws its rule, then empty space to the fold's foot (After the call); During the call ends with a rule then a link. | fixed 81afe23 |
| 10-60 | C | /inbound/[id] Integrations, 375 | Each row stands 205px high: | fixed 4cf4a26 |
| 10-61 | C | /inbound/[id] Integrations | Every action wears the same `</>` code icon, a developer's sign an owner cannot read. | fixed c953e75 |
| 10-62 | C | /inbound/[id] folds | Icons that say the wrong thing: | fixed 81afe23 |
| 10-63 | C | /inbound/[id] Calls taken | "Needs you" sits about 3px higher than the date and length on its row. | fixed 81afe23 |
| 10-64 | C | /inbound/[id] Calls taken | Hint says "The latest calls this line answered." while the list shows a "Missed" call of 0:00. | fixed 81afe23 |
| 10-65 | C | /inbound/[id] header, 1440/1024 | "Call back" sits level with the small back link (y 145), not the title (y 168). | fixed a8c28f8 |
| 10-66 | C | /inbound/[id] long name, 1440 | When the name wraps, the pencil floats 165px right of the words, half way down both lines, and the "Live" pill drops to its own line. | fixed f74cf64 |
| 10-67 | C | /inbound/[id] fold headings, 375 | The hint line starts at x 32, under the arrow, while the title starts at x 100; the ⓘ hangs between the two lines. | fixed 81afe23 |
| 10-68 | C | /inbound/[id] Files and notes against Alerts | Ticks are two different greens on one page: | fixed a2586ccd6 |
| 10-69 | C | /inbound/[id] Files and notes; /phone-number/existing-number | Tick boxes written without the larger touch size other ticks carry (`touch:h-5 touch:w-5`). | fixed 81afe23 |
| 10-70 | C | /inbound/[id] Outside hours | "Never a number on your Do not call list." has no verb: | fixed 81afe23 |
| 10-71 | C | /inbound/[id] Outside hours, one day set | Six rows of "Not set" fill 160px to say nothing; Sunday to Saturday are listed even when empty. | fixed 81afe23 |
| 10-72 | C | /inbound/[id] Script, nothing to put back | A greyed "Put back the script from before Pip" plus "This is already your version." show when there is nothing to do. | fixed 81afe23 |
| 10-73 | C | /inbound/[id] Script, 375 | Small label and answer pairs are evenly spaced (33px apart), so "0 facts" looks as close to the next label as to its own. | fixed 81afe23 |
| 10-74 | C | /inbound list and line header, 375 always; 1440 with large figures | Wrapped counts leave a lone "·" at the end of the first line ("7 answered ·"). | fixed 81afe23 |
| 10-75 | C | /inbound list, 1024 | Rows stack in four lines (167px each) with Open at the bottom left while 450px to the right is empty. | fixed 81afe23 |
| 10-76 | C | /inbound list | "Open" beside a row that is itself a link to the same page. | fixed 81afe23 |
| 10-77 | C | /inbound, New line open | The form that replaces the New line button has no heading and does not say the line can be named later; at 1440 a 1120px panel holds one 320px box. | fixed 81afe23 |
| 10-78 | C | /inbound/[id]/callers | Filter says "Missed 2", the rows say "Not answered" and "Hung up quickly": | fixed 81afe23 |
| 10-79 | C | /inbound/[id]/callers, caller with no name | The detail line starts in lower case: | fixed 81afe23 |
| 10-80 | C | /inbound/[id]/callers | The caller's name opens the call but looks like plain bold words, and is a 22px high target on a phone; "Left you a message" gives no other way to hea | fixed 81afe23 |
| 10-81 | C | /inbound/[id]/callers | "Everyone" carries no count while the other three do. | fixed 81afe23 |
| 10-82 | C | /inbound, /inbound/[id], /phone-number, line protection, staff | The staff note takes a whole 68px panel for one line ("Only an account owner can set up inbound lines."), words 34px in against 20px for the rows belo | fixed 1ffda65d0 |
| 10-83 | C | every page here when broken (list, line, callers, numbers, protection) | Failure notice sits 34px in (30 at 375) with a coloured bar inside a panel padded 20 (16), and tells the owner to try again three ways: | fixed 25ddc83 |
| 10-84 | C | /inbound/[id]/callers broken | Back link reads "The line" when the line's name did not load. | fixed 81afe23 |
| 10-85 | C | /phone-number, 375 | The greyed Save stretches the full 309px while "Release this number" and "Change in Inbound" under and above are only as wide as their words. | fixed cfd1f31 |
| 10-86 | C | /phone-number | Numbers are in typewriter letters at 19px, heavier than the panel title (17px) above them; the same numbers are in the normal face on /inbound and in  | fixed cfd1f31 |
| 10-87 | C | /phone-number "Ask callers to save your number", 375 | 20px above the title, 39px under "Change where it goes from"; the two links have 26px of air between them. | fixed 057c989 |
| 10-88 | C | /phone-number "Ask callers to save your number" | Switch is on and green while the line beside it says nothing is being sent. | fixed 057c989 |
| 10-89 | C | /phone-number, /settings/line-protection, /inbound | Letter in the small agent mark is 11px. | fixed edb5df7 |
| 10-90 | C | /phone-number "Calls at once" | Panel title "Calls at once", then its first line "9 calls at once", and the page's top line says "9 calls at once" again. | fixed cfd1f31 |
| 10-91 | C | /phone-number and /phone-number?section=existing | The page's top line drops its counts on the second section, so the title area jumps in height at 375 (22px). | fixed 47b5d43 |
| 10-92 | C | /phone-number spam fold | Title wraps ("If callers see "Suspected / spam"") and the icon chip appears here only; no other panel on the page has one. | fixed cfd1f31 |
| 10-93 | C | /phone-number/existing-number, number set up | The whole page is one notice bar inside a panel: | fixed 47b5d43 |
| 10-94 | C | /phone-number?section=existing | Two buttons for one test on one screen: | fixed 47b5d43 |
| 10-95 | C | /phone-number?section=existing | "Things to try with the test" is the browser's own fold (black ▶) while "Why?" beside it uses the kit's arrow. | fixed 47b5d43 |
| 10-96 | C | /phone-number?section=existing, 375 | "Change" floats 11px lower than "Calls", away from the words it changes, and those words drop below it. | fixed 8fdd4b7 |
| 10-97 | C | /phone-number?section=existing, 375 | "Why?" opens a tall gap: | fixed edb5df7 |
| 10-98 | C | /phone-number?section=existing | "Add another" (a link) and "Stop using this number" (a red link) are words only while every other action here is a button. | fixed 47b5d43 |
| 10-99 | C | /settings/line-protection backup phone | Number shown raw, "+919000000010"; everywhere else it is spaced. | fixed 558dc03 |
| 10-100 | C | /settings/line-protection backup phone | The hint sits between the label and the box here; other fields put it under the box. | fixed 558dc03 |
| 10-101 | C | /settings/line-protection, 375 | "Save backup phone" and "Remove" stack as two uneven widths (191 and 118px) in a column; "Turn line back on" above is full width. | fixed 558dc03 |
| 10-102 | C | /settings/line-protection, each trouble | Foot of a trouble is 24px, top 16px; at 1440 the last button is 25px over the rule. | fixed 558dc03 |
| 10-103 | C | /settings/line-protection ring-back buttons | Each caller to ring is a button named only by a time ("Call at 12 Dec, 09:30 am"), which also reads as if it books a call at that time. | fixed 558dc03 |
| 10-104 | C | /settings/line-protection suggested fixes | A refused Dismiss shows its error under the whole list, not on the row pressed. | fixed 558dc03 |
| 10-105 | C | /settings/line-protection staff | The staff note stands on the bare page, not in a panel as on the other pages here. | fixed 558dc03 |
| 10-106 | C | call handling rows (agent Settings, admin defaults) | Raw small sizes (`text-sm`, `text-xs`) instead of the kit's words sizes. | fixed 28c02ed |
| 10-107 | C | all routes here | `font-medium` asks for a weight the Nilo font lacks and shows as regular, so these read no stronger than plain words: | fixed a2586ccd6 |
| 10-108 | C | /inbound/[id] What it notes suggestions, all widths | "Check now" ends 7px and the ✕ column 10px short of the card's inner right edge, where the row rules end (1108 and 1105 against 1115 at 1440). | fixed 79ba85f |
| 10-109 | C | /inbound/[id] What callers will ask | Rows are lopsided: | fixed 82380f9 |
| 10-110 | C | /settings/line-protection suggested fixes | "Dismiss" stands 29px from its neighbour button; paired buttons elsewhere are 8px apart. | fixed 558dc03 |
| 10-111 | C | /phone-number?section=existing, 1440 | Rows put the name at the far left and the answer at the far right of a 1080px line, so the eye crosses 640px of nothing. | fixed 8fdd4b7 |
| 10-112 | C | /phone-number, top line with mixed numbers | "3 numbers, 1 ready, 1 stopped." does not add up; the one with no agent is left out. | fixed cfd1f31 |
| 10-113 | C | /phone-number, a held and unconfirmed number | Two side-barred notices (red, amber) and a picker stack inside one card row: | fixed cfd1f31 |
| 10-114 | C | /phone-number "Not confirmed as a calling number" | A legal tick sits above a small grey line of numbers and a grey "Tick the statement above first." under a grey button: | fixed cfd1f31 |
| 10-115 | C | /phone-number, choosing a number, 375 | City box 158px, digits box 248px and button 116px: | fixed cfd1f31 |
| 10-116 | C | /phone-number, choosing a number, 375 | In each result, price and Buy stand at the left under the city, each row 130px high, with the right half empty. | fixed cfd1f31 |
| 10-117 | C | /phone-number, choosing a number | Panel title, "3. | fixed cfd1f31 |
| 10-118 | C | /phone-number steps 1 to 3 | Finished steps keep two lines ("Your business is verified.", "Approved.") that repeat their "Done" pill. | fixed cfd1f31 |
| 10-119 | C | /phone-number steps, 375 | "Done" drops to its own line under "2. | fixed cfd1f31 |
| 10-120 | C | /phone-number, verify step | The page's next step ("Verify your business") is a small outline button, while greyed Save is the only filled shape on the page. | fixed cfd1f31 |
| 10-121 | C | /phone-number, details refused | One refusal told three ways: | fixed cfd1f31 |
| 10-122 | C | /phone-number, trial ended | "Add credit" said three times in four lines: | fixed cfd1f31 |
| 10-123 | C | /phone-number "Your new number" | "Step 1 of 4" never says what the four steps are. | fixed cfd1f31 |
| 10-124 | C | /phone-number "Your new number", certificate returned | Our message that the certificate must be sent again has the calm grey bar and the title "From us", so it reads as news. | fixed cfd1f31 |
| 10-125 | C | /phone-number "Your new number", certificate | Two labels for one choice: | fixed cfd1f31 |
| 10-126 | C | /phone-number "Your new number", certificate step and callers step | Empty foot: | fixed cfd1f31 |
| 10-127 | C | /phone-number "Your new number", callers step | "+91 98123 45678 / Still goes to your old number." does not say that this is the owner's own published number. | fixed cfd1f31 |
| 10-128 | C | /phone-number, release dialog | Three facts in a bullet list with an amber bar inside a small dialog; bullets start 30px in from the title. | fixed cfd1f31 |
| 10-129 | C | /phone-number, release button | "Release this number" is jargon; nothing beside it says the number is given up for good until it is pressed. | fixed cfd1f31 |
| 10-130 | C | /phone-number, buy dialog | The number is in the normal face in the title and in typewriter letters in the list just pressed. | fixed cfd1f31 |
| 10-131 | C | /phone-number broken | Five red-barred failure notices at once for one outage, each with four lines and its own Try again. | fixed cfd1f31 |
| 10-132 | C | /phone-number "Calls at once" broken | "Calls at once" then "Calls at once did not load." | fixed 81afe23 |
| 10-133 | C | /phone-number, staff | The switched-off "Change where it goes from" link is pale green (2.5:1), not the grey used for other switched-off controls. | fixed f6de1cf |
| 10-134 | C | /phone-number spam fold, open | Steps are 1.7 lines apart unevenly: | fixed edb5df768 |
| 10-135 | C | /phone-number?section=existing, landline | An 040 landline shows as "+91 40234 56789", split like a mobile; it is 040 2345 6789. | fixed f6de1cf |
| 10-136 | C | /phone-number?section=existing | "Things to try with the test" is the same three lines for every line, though two are about a mobile that rings first ("Switch the phone off", "after t | fixed 47b5d43 |
| 10-137 | C | /phone-number?section=existing | The test block ("We ring your number…") has no heading, so its "Working 11 Oct" reads as part of the codes fold above. | fixed 47b5d43 |
| 10-138 | C | /phone-number?section=existing, codes open | "Airtel's own page lists the all-calls code." is unclear: | not ours: the server sends this note (apps/api/forwarding/codes.py) |
| 10-139 | C | /phone-number?section=existing, codes open | Copy icons stop 8px short of the right edge where the rules end, and have no word; on a phone nothing dials the code for the owner. | fixed 81afe23 |
| 10-140 | C | /phone-number?section=existing, changing calls, 1440 | "How long your phone rings first" is a 1080px box for "20 seconds". | fixed 47b5d43 |
| 10-141 | C | /phone-number?section=existing, changing calls | Cancel and Save are at the right; every other form in this area has its buttons at the left. | fixed 47b5d43 |
| 10-142 | C | /phone-number?section=existing, changing calls | The form opens three rows below "Calls", after "Caller's number" and "Two calls at once", and the old value stays above it. | fixed 47b5d43 |
| 10-143 | C | /phone-number?section=existing, changing calls | "0 seconds: | fixed 47b5d43 |
| 10-144 | C | /phone-number?section=existing | "Codes for your phone" and "To switch it off" folds end with a rule, other rows do not, and gaps between blocks run 27, 45, 61px. | fixed 47b5d43 |
| 10-145 | C | /phone-number?section=existing, several numbers | Two numbers' facts, tests and red links run on in one 1350px panel, parted only by a hairline; the number itself is a 15px fact, not a heading. | fixed 47b5d43 |
| 10-146 | C | /phone-number?section=existing, none set up | 22px above, 38px under. | fixed 31b105c |
| 10-147 | C | /phone-number?section=existing | "Forwards to: | fixed 47b5d43 |
| 10-148 | C | /phone-number/existing-number step 2 | "How long your phone rings first" is asked before either choice is picked, and stays when "Your agent answers every call" is chosen. | fixed 47b5d43 |
| 10-149 | C | /phone-number/existing-number, review | "Your number 9812345678" unspaced beside "+91 80000 00010" spaced. | fixed 47b5d43 |
| 10-150 | C | /phone-number/existing-number, 1440/1024 | "Use your existing number" is the page title and, 120px lower, the panel's title again. | fixed 44d9f5d84 |
| 10-151 | C | /phone-number/existing-number, all widths | The ✕ sits 13px in from the right edge of the boxes below (33px from the screen edge at 375, words are 16). | fixed 44d9f5d84 |
| 10-152 | C | /phone-number/existing-number, 1440 | Back is 35px high beside Next at 37px. | fixed f6de1cf |
| 10-153 | C | /phone-number/existing-number, 375 | "Back" is 116px wide on step 2 and 110 on step 3 while Next is 66px: | fixed 44d9f5d84 |
| 10-154 | C | /phone-number/existing-number step 1, 375 | The Mobile / Landline / Office system control stops 12px short of the boxes above and below (347 against 359). | fixed 47b5d43 |
| 10-155 | C | /phone-number/existing-number, 1440 | Guide panel is 768px and hard left; the staff note above it is 1120px; the phone number box is 718px wide for ten digits. | fixed 47b5d43 |
| 10-156 | C | /phone-number/existing-number, no WHYB number yet | The whole page is one side-barred line "Get your WHYB Voice number first" with no reason shown (it is behind ⓘ). | fixed 47b5d43 |
| 10-157 | C | /phone-number/existing-number and /phone-number?section=existing | Three names for one thing: | founder: consent wording of the tick (test the forward or call forwarding) |
| 10-158 | C | /settings/line-protection, no problems | "No problems in the last 30 days." is centred under a left-aligned title. | fixed 558dc03 |
| 10-159 | C | /settings/line-protection, a problem open, 375 | Fold "What happened" opens on a first line that is again "What happened". | fixed 558dc03 |
| 10-160 | C | /settings/line-protection, problems | "Ongoing"/"Fixed" stands at the right for short titles and drops to its own line for longer ones at 375. | fixed 558dc03 |
| 10-161 | C | /settings/line-protection, problems | "Your part" is regular weight like the sentence beside it (asks for 500), "What happened" is semibold, "Ring back · 3" regular: | fixed 558dc03 |
| 10-162 | C | /settings/line-protection, problems | Fixed problems take the same room as open ones (232px each at 1440, 500px at 375), so the open one is not set apart. | fixed 558dc03 |
| 10-163 | C | /settings/line-protection, turn back on dialog | Button "Turn line back on", dialog "Turn Asha back on?", its button "Turn it back on": | fixed 558dc03 |
| 10-164 | C | /settings/line-protection, suggested fix dialog | It repeats the reason but not what will change ("Go back to the script from 9 December / Callers hung up twice as often…"), and is not a question like | fixed 558dc03 |
| 10-165 | C | /settings/line-protection suggested fixes | Same-rank buttons have different side room: | fixed 056fcbf |
| 10-166 | C | /inbound/[id] "Give this line its own spreadsheet" drawer, Google not  | "Make the spreadsheet" is filled and pressable though the drawer itself says "Not connected"; pressing it only answers "Connect Google Sheets first.", | fixed 81afe23 |
| 10-167 | C | /inbound/[id] spreadsheet drawer | "Connect Google" switched off is pale green (2.5:1) and reads as a faded link; at 375 it stands mid-way beside two lines while "Not connected" drops u | fixed f6de1cf |
| 10-168 | C | /inbound/[id] spreadsheet drawer | "Spreadsheet" is a dark semibold label, "Name of the new spreadsheet" and "Columns" small grey ones, though all three name a field. | fixed c953e75 |
| 10-169 | C | drawers here (Spreadsheet, Rehearse, What it is told), all widths | The ✕ sits lower than the title: | fixed 44d9f5d |
| 10-170 | C | drawers and dialogs | "Cancel" 35px beside filled "Make the spreadsheet" 37px. | fixed f6de1cf |
| 10-171 | C | /inbound/[id] Rehearse | Three grey lines say nearly one thing before the box: | fixed c975a1102 |
| 10-172 | C | /inbound/[id] Rehearse; What it is told | Drawer is 512px wide for Rehearse and 704px for one block of words. | fixed c975a1102 |
| 10-173 | C | /inbound/[id] What it is told | The line under the title sits in the body, 25px under the rule; other drawers put it in the header beside the title, so header heights differ (60 agai | fixed c975a1102 |
| 10-174 | C | /inbound/[id] Script, Pip failed | "Try again" 28px beside "Dismiss" 30px. | fixed f6de1cf |
| 10-175 | C | /inbound/[id] Edit script | "Edit your script" panel: | fixed 4f2998b |
| 10-176 | C | /inbound/[id] Edit script | Title "Edit your script" 17px beside sister card title "Let Pip, our AI agent, write the script" 15px; card padding 16px beside other cards on the pag | fixed 4f2998b |
| 10-177 | C | /inbound/[id] Edit script | "Close" is 103px wide with 35px sides; "Edit", "Answer", "Accept" have 13px. | fixed 056fcbf |
| 10-178 | C | /inbound/[id] Numbers, adding one | A second filled button "Add it" in a small form; label just "Number"; list rule 448px, picker 320px. | fixed 81afe23 |
| 10-179 | C | /inbound/[id] What this line is for, editing | Box has no label (only the fold's hint, far above) and no Pip help; Cancel is as wide as Save. | fixed 81afe23 |
| 10-180 | C | /inbound/[id] Outside hours, calls cannot be placed | "See your agents" is 8px in from the words above it, 23px of space around it. | fixed 81afe23 |
| 10-181 | C | /inbound/[id] Archive dialog | It says "Its calls stay in your call logs." but not that the line stops answering, nor whether it can be brought back. | fixed 81afe23 |
| 10-182 | C | /inbound/[id] Archive | Button "Archive this line" (30px) opens "Archive" and "Keep it"; other dialogs here say "Cancel". | fixed 81afe23 |
| 10-183 | C | /inbound/[id] Improve | The highlighted step in "Where people drop off" hangs 6px outside the bars above and below it on both sides. | fixed 5ede91e |
| 10-184 | C | /inbound/[id] Your test calls, 375 | Buttons sit at the right under left-aligned words, leaving 85px empty at the left; "Play recording" is a box, "Open the call" an underlined link besid | fixed 81afe23 |
| 10-185 | C | /inbound/[id] Test call | "Tick that this number is your own." is 14px beside the button at 1440, and between box and other notes at 375, three lines before the tick. | fixed 81afe23 |
| 10-186 | C | phone service strip, 1440, details open | A blank 25px between the message and its list; the list has 16px bullets and pushes the whole page down 117px (201px at 375). | fixed 41dfc85 |
| 10-187 | C | phone service strip | "Calls are paused: | fixed 41dfc85 |
| 10-188 | C | /inbound with the phone service down | Two strips stack over the page (paused, and Sunday notice), 163px at 1440 and 323px at 375, and the lines below still say "Live" in green. | fixed 123c1fd4c |
| 10-189 | C | admin client Call handling (`components/callHandlingDefaults.tsx`), 14 | 33px above the first row and 35px under the last inside the panel; panel rule is 18 to 20. | fixed 28c02ed |
| 10-190 | C | admin client Call handling, all widths | "WHYB Voice default" repeated on all seven rows. | fixed 28c02ed |
| 10-191 | C | admin client Call handling | "Wait before a filler line" is the only row whose explanation is in the open, joined to the default note; "filler line" is jargon; "your agent" on an  | fixed 28c02ed |
| 10-192 | C | admin client Call handling, 375 | The answer sits under the name with no name of its own, and "Change" floats level with the middle of the title; ⓘ is apart from the words it explains  | fixed 8fdd4b7 |
| 10-193 | C | admin client Call handling, 375 | Seven sub-links wrap to three rows (144px), with 12px more room before the chosen one. | fixed f66cd78ea |
| 10-194 | C | admin, 1440 and 375 | Client name 17px, smaller than the page title "Call handling" 26px under it; two menus and a title before the content, 400px down (592 at 375). | fixed f66cd78ea |
| 10-195 | C | /inbound/[id] What callers will ask, answering | "Not something we answer" is a loose green link on its own line, 12px in from everything above it, with 30px of air under it; it takes the question aw | fixed 82380f9 |
| 10-196 | C | /inbound/[id] What callers will ask, answering | The box has no label or hint; the like box in Improve says "What the agent should say". | fixed 82380f9 |
| 10-197 | C | /inbound/[id] What it notes, adding a detail | "Required" has no word on what it does (the agent keeps asking? the call fails?), and sits 3px above the middle of its switch. | fixed 82380f9 |
| 10-198 | C | /inbound/[id] What it notes, adding a detail | Move up, move down and delete stand 4px apart (8 is the least); delete, the one that loses work, is the only one that looks live when there is one det | fixed 82380f9 |
| 10-199 | C | /inbound/[id] What it notes, adding a detail | A new empty detail gives an amber warning at once ("Give every detail a name.") beside Save, before anything is typed; and all "Accept" buttons above  | fixed a2586ccd6 |
| 10-200 | C | /inbound/[id] What it notes | First rule stands directly under the suggestions card (17px) and "Detail 1" is a small grey label, so the new form reads as part of the card. | fixed 82380f9 |
| 10-201 | C | /inbound/[id] What it notes, Import from another line | The menu is narrower (192px) than its button (208px) and lies over Save; items say "Draft" where the list page says "Not live yet". | fixed 307472491 |
| 10-202 | C | /inbound/[id] Edit script, Quick facts opened | It opens onto a bare link "+ Add a question and answer" and a greyed Save; one more press is needed before anything can be typed. | fixed 4f2998b |
| 10-203 | C | /inbound/[id] What it notes, "Why?" pressed | The link turns into "Hide" (26x16px touch), and the reason follows in the same small grey as the count, so nothing says it is the answer. | fixed 79ba85f |
| 10-204 | C | /inbound/[id] Teach an answer, 375 | The question to answer is 14px, smaller than the reason above and the box below. | fixed 5ede91e |
| 10-205 | C | admin client Call handling, a row opened | The value is told three times: | fixed 28c02ed |
| 10-206 | C | admin client Call handling, 375, a row opened | 46px above "Close", 33px under it; the tick stands beside the first of two lines. | fixed 28c02ed |
| 10-207 | C | /inbound/[id] Edit script, "How it talks" | "In plain English." under two labels gives no example of what to type; the hint stands between label and box, other fields here put it under the box. | fixed 4f2998b |
| 10-208 | C | /inbound/[id] Edit script, "How it talks" | The closed row says "English words: | fixed 4f2998b |
| 10-209 | C | /inbound/[id] renaming the line | ✓ and ✕ are bare icons with no words; box edge touches the "Today" line under it (13px), title jumps from 26px text to a box, and at 375 "Live" drops  | fixed f74cf64 |
| 10-210 | C | admin client Call handling, several rows opened | Six rows can stand open at once, each with its own tick and Close, adding 587px; labels inside ("Ask whether they are still there") are bolder than th | fixed 28c02ed |
| 10-211 | C | agent Settings, "How it handles calls" (`/agents/[id]?section=settings | "WHYB Voice default" under seven of ten rows; "Quick (0.25 s)", "3.5 s", "15 s" use a bare s while the first row says "10 minutes". | fixed 28c02ed |
| 10-212 | C | agent Settings, "How it handles calls" | Three kinds of control for ten like rows: | fixed 28c02ed |
| 10-213 | C | agent Settings, "How it handles calls", 375 | ⓘ drifts to the right of wrapped names (gap up to 55px) and "Change" floats beside the name, two lines above the answer it changes. | fixed 8fdd4b7 |
| 10-214 | C | call handling, a row opened with own choice | A rule cuts the form from its Save and hangs 4px past the row's edges both sides (x 49 to 1136 against 53 to 1132); 28px under Save against 12 above. | fixed 28c02ed |
| 10-215 | C | call handling "Pause", opened | One pause set three ways at once: | fixed 28c02ed |
| 10-216 | C | call handling "Pause", opened | "Applies from the next call. | fixed 28c02ed |
| 10-217 | C | call handling "If the caller goes quiet", opened | Three settings with three default ticks in one form, over 480px tall before Save; "15 s" beside "3 min" on one slider, "How many times" as five square | fixed 28c02ed |
| 10-218 | C | /inbound/[id] Integrations | "Changed here: | fixed a2586ccd6 |
| 10-219 | C | /inbound/[id] Integrations | An action marked "Not connected" still has a green switch that is on, so it looks as if it works. | fixed 81afe23 |
| 11-57 | C | `/integrations`, account names, 1440 and 375 | A long email splits mid-word anywhere it does not fit. | fixed 057c989 |
| 11-58 | C | `/integrations`, Send results to, 1440 | The three buttons of a row stack three high, making each row about 130 px. | fixed 057c989 |
| 11-59 | C | `/integrations`, Send results to | "Google connection ready" and "LeadSquared keys saved" stand under a heading "Key". | fixed 057c989 |
| 11-60 | C | `/integrations`, Send results to, 1440 | The table's lines run from x = 66 to 1169 while every other line on the page runs 78 to 1157 (12 px further each side). | fixed 1f95b27 |
| 11-61 | C | `/integrations`, Send results to, 1440 against 375 | The address is regular weight at 1440 and bold on a phone card. | fixed 1f95b27 |
| 11-62 | C | `/integrations`, Keys panel | "Add a key" sits 2 to 4 px above the line under the title and nearly touches it. | fixed c44e8e3 |
| 11-63 | C | `/integrations`, an account that needs reconnecting | Two filled buttons on one screen: | fixed 057c989 |
| 11-64 | C | `/integrations`, Used on calls and set-up drawer | "Set up" is a button word on one screen and a label in front of the settings on the next. | fixed 057c989 |
| 11-65 | C | `/integrations`, set-up drawer | The row's button is Change; it opens a drawer whose first action is again Change. | fixed 057c989 |
| 11-66 | C | `/integrations`, Used on calls ⓘ | Says "Switch one on or off for an agent on the agent's own page" although the drawer opened here also switches it on. | fixed 057c989 |
| 11-67 | C | `/integrations`, Send results to, empty; campaign and line | "Results go nowhere yet." and "Its results go nowhere yet." sound as if results are lost; they are kept in WHYB. | fixed 057c989 |
| 11-68 | C | `/integrations` and `/integrations/developers`, one-time secret | Two wordings for one warning: | fixed 057c989 |
| 11-69 | C | `/integrations`, Add a key and Replace | "Shown once, here. | fixed 057c989 |
| 11-70 | C | `/integrations`, Add a key, Name | The example says "Main WhatsApp number" for every kind, Razorpay and own API key included. | fixed 057c989 |
| 11-71 | C | `/integrations`, WhatsApp not connected | The three choices stand with no question above them. | fixed 057c989 |
| 11-72 | C | `/integrations`, WhatsApp set-up steps, 1440 | The filled button ends at x = 980 in a panel that ends at 1387, so it floats in the middle with nothing under or over it. | fixed 057c989 |
| 11-73 | C | `/integrations`, WhatsApp header and profile card | The initials SC are 11 px in circles of 48 and 80 px; they look lost. | fixed 1ffda65 |
| 11-74 | C | `/integrations`, WhatsApp | Three names for one thing: | fixed 057c989 |
| 11-75 | C | Agent Actions, campaign, line, Used on calls | Raw template names shown: | fixed 057c989 |
| 11-76 | C | `/integrations`, Send a payment link and Know who is calling forms | Boxes with a logo sit 4 px lower than their neighbours (Sent with at y = 401, WhatsApp account 397) and 4 px further from their label. | fixed 057c989 |
| 11-77 | C | `/integrations`, AiSensy and Google Sheets logos | The AiSensy logo is a smudge at 20 px; the Google Sheets tile does not look like Sheets. | not a fault: both files are the brands' own published square icons, unchanged (sources in serviceLogo.tsx); drawing another would alter a trademark |
| 11-78 | C | All drawers opening on a settings list: set-up, Details, Customise; 14 | A second line sits 17 px under the header's own line with nothing between them. | fixed c953e75 |
| 11-79 | C | The same drawers, 375 | The action sits 11 px lower than its label ("Account" at y = 369, "Change" at 380), and the value falls 50 px under the label. | fixed d804708 |
| 11-80 | C | Cancel in set-up and Customise forms | Green text, while in every other drawer here Cancel is an outlined button. | fixed 057c989 |
| 11-81 | C | Drawer foots: spreadsheet, Edit details, New message, 1440 | Cancel is 35 px tall beside a 37 px main button. | fixed f6de1cf |
| 11-82 | C | Drawers on Integrations | Two widths with no pattern: | fixed d98d8f5 |
| 11-83 | C | `/integrations`, set-up drawer, Delete | Asked inside the drawer in plain text ("Delete it? This cannot be undone."), while every other removal here opens a dialog. | fixed 057c989 |
| 11-84 | C | `/integrations`, set-up drawer, Delete | "Delete" starts 23 px in from the left edge of everything above it. | fixed 057c989 |
| 11-85 | C | `/integrations` and `/integrations/developers`, small buttons | Buttons are wider than their word needs and uneven: | fixed 176a9ac23 |
| 11-86 | C | `/integrations`, WhatsApp and Messages panels | 36 to 39 px under the last text action against 20 to 22 px at the top of the panel. | fixed 176a9ac23 |
| 11-87 | C | `/integrations`, account rows | 38 px empty under "Connect another" against 16 px above the next row's first line. | fixed 176a9ac23 |
| 11-88 | C | Campaign and line section, 1440 | Switches in "After the call" stand at x 1069-1105, those in "During the call" at 956-992: | fixed 176a9ac23 |
| 11-89 | C | Campaign and line section, 1440 | "During the call" rows end 12 px short of the line above and below them. | fixed 123b618 |
| 11-90 | C | Campaign and line section, After the call | "Shared by every call" and "Other campaigns or lines use it too" are also printed under a place that is switched off here, which reads as if it were o | fixed 123b618 |
| 11-91 | C | Campaign and line section | "Changed here: | fixed 123b618 |
| 11-92 | C | Campaign and line section; agent Actions | Pressing one switch greys every switch while it saves, and Put back to shared shows its busy word on every changed row at once. | fixed f1af4bf90 |
| 11-93 | C | Campaign and line section, a CRM destination | No link to Integrations when sheets are available, so a CRM place can be switched here but not found or changed. | fixed 123b618 |
| 11-94 | C | Campaign and line section | The "off for this agent" link is styled by hand rather than with the kit's text link. | fixed 123b618 |
| 11-95 | C | Campaign and line section, staff | The reason the switches are greyed comes after all the rows, so a staff member meets eight dead switches first. | fixed 123b618 |
| 11-96 | C | Agent Details drawer, Try it | "Check this time" is grey with no reason until a time is picked. | fixed 057c989 |
| 11-97 | C | Agent Details drawer, On in | Links to campaigns wrap unevenly, two on one line and a long one on the next, with wide gaps instead of commas. | fixed d98d8f5 |
| 11-98 | C | `/integrations`, staff | Two restriction notes one after the other, then every button greyed, including a pale red Disconnect that looks half available. | fixed 057c989 |
| 11-99 | C | `/integrations`, Recent deliveries | A table made by hand instead of the shared one, so its phone cards, line ends and spacing differ from Send results to on the same page. | fixed 057c989 |
| 11-100 | C | `/integrations`, Recent deliveries | The column and filter are headed "Event", a developer's word; the choices themselves are plain. | fixed 057c989 |
| 11-101 | C | `/integrations`, Recent deliveries | "— No copy kept: | fixed 057c989 |
| 11-102 | C | `/integrations`, Recent deliveries | Two facts are only in a hover label, which a phone cannot show: | fixed 057c989 |
| 11-103 | C | `/integrations`, What we sent | One unbroken block of text: | fixed 176a9ac23 |
| 11-104 | C | `/integrations`, What we sent | "The full body was 8,12,341 bytes." | fixed 057c989 |
| 11-105 | C | Times on every list here | "09:50 am" with a leading zero beside "10:50 am"; hour choices in the booking form say "9 am". | fixed f496720 |
| 11-106 | C | `/integrations`, Used by with long names, 1440 and 375 | Three long agent names take three lines in every row. | fixed 057c989 |
| 11-107 | C | Emphasised words on these screens | Words meant to stand out show as ordinary: | fixed 057c989 |
| 11-108 | C | `/integrations/developers`, 1440 and 375 | The panel's title "API keys" repeats the page's title right above it. | fixed 057c989 |
| 11-109 | C | `/integrations/developers`, First request | The example breaks inside words: | fixed 057c989 |
| 11-110 | C | `/integrations/developers`, Recent requests | "1109 ms" and "1290 ms" raw. | fixed 057c989 |
| 11-111 | C | `/integrations/developers`, Recent requests | Key choices and "Refused only" share one row though they are two different filters; the row is also shown when there is nothing to filter. | fixed 057c989 |
| 11-112 | C | `/integrations/developers`, Recent requests, 375 | Filter buttons are 30 px tall. | fixed 904a6d7 |
| 11-113 | C | `/integrations/developers`, Recent requests, a refused one | Uses the browser's own fold (black triangle) instead of our "Why?" one, with the machine code as its title. | fixed 057c989 |
| 11-114 | C | `/integrations/developers`, agent pick list | 11 px initials A, R, L in the agent badges. | fixed edb5df7 |
| 11-115 | C | Error screen of the client console | "Try again" is 37 px tall beside a 35 px button. | fixed f6de1cf |
| 11-116 | C | `/oauth/callback/google`, cancelled, 1440 and 375 | "Not connected. | fixed 70651dc |
| 11-117 | C | `/integrations`, set-up drawer, two the same | "You have set this up more than once ... | fixed 057c989 |
| 12-22 | C | Usage "By agent and by call", month field, 1440 | The month box is 687px wide for "December 2026" | fixed 30a0822 |
| 12-23 | C | Low-credit email, 1440 and 375 | Same cause: | fixed 30a0822 |
| 12-24 | C | Low-credit email | Not the shared rupee field: | fixed 30a0822 |
| 12-25 | C | Low-credit email, "Use WHYB Voice's" | Half a sentence: | fixed 30a0822 |
| 12-26 | C | Auto top-up failed state, card open | "Off" chip, "Auto top-up is off" and the switch say the same thing three times | fixed 30a0822 |
| 12-27 | C | Auto top-up fields, 1440 and 375 | Monthly limit stands alone on a half-width second row; its hint sits between label and box like the others | fixed 30a0822 |
| 12-28 | C | Auto top-up, "Recent automatic top-ups", 1440 and 375, third row; This | Longer rows drop the value under its label at the left while the others stay at the right | fixed 30a0822 |
| 12-29 | C | Page, 1440 and 375, fold opened with an edit | A second filled green button: | fixed 30a0822 |
| 12-30 | C | Stopped, 375 | Three filled buttons on one screen: | fixed 9122e81 |
| 12-31 | C | Stopped, 1440 and 375 | "Calls stopped" (header), "Calls in and out stopped: | fixed 9122e81 |
| 12-32 | C | Calling credit with money owed | "−₹12,34,567.9", then "You owe ₹12,34,567.9", then "About 0 days left · about ₹340 a day" (if the server sends 0 days) | fixed 30a0822 |
| 12-33 | C | Usage, December so far / spending limit | One thing, two names: | fixed 30a0822 |
| 12-34 | C | Auto top-up, approval withdrawn or paused | The text says "auto-recharge"; the screen says "Auto top-up" | fixed 30a0822 |
| 12-35 | C | Statements | The list and drawer say "Statement", the paper says "INVOICE" and "Invoice number" | fixed 30a0822 |
| 12-36 | C | What each result cost | "Per Visit booked", "Per Interested in a site visit this week": | fixed 30a0822 |
| 12-37 | C | Same row and By agent and by call, long labels, 1440 | A label on two lines pushes its figure about 20px below its neighbours' | fixed 25ddc83 |
| 12-38 | C | Spending card | The total "Spent" is the same size as its four parts and alone on a row, so it does not read as the total | fixed b5404ad24 |
| 12-39 | C | By agent and by call, Direction | Raw "outbound" / "inbound" in lower case | fixed 30a0822 |
| 12-40 | C | By agent and by call, a call with no start time | A bare underlined "—" is the link to the call | fixed 30a0822 |
| 12-41 | C | By agent and by call, "Difference" | An unknown reason prints the server's code in brackets: | fixed 30a0822 |
| 12-42 | C | Fee table, all widths | Amount is right-aligned, Status starts 12px after it, and the right side of the row is empty | fixed 30a0822 |
| 12-43 | C | Your credit, by purchase; Credit history; By agent (2 tables); Fee tab | Five hand-made tables beside three made with DataTable. | fixed 30a0822 |
| 12-44 | C | Credit history foot | 12px over the first words, 34px under the last row (16/35 at 375); Your credit, by purchase 22/47 (20/51 at 375); Statements 31/47 at 375 | fixed 6898443ae |
| 12-45 | C | Download CSV (159px wide), Show earlier months (195px), Pay ₹999, Appr | Words sit in a wide button with 25px or more each side because room is kept for the hidden "Saving…", "Saved", "Try again" | fixed 056fcbf |
| 12-46 | C | Credit history | Download CSV stands 13px from the panel's top, the title 18px | fixed c44e8e3 |
| 12-47 | C | Your spending limit, 1440 | Save limit sits 2px above the fields (fields 39 to 73, button 37 to 71) and is 239px wide | fixed 30a0822 |
| 12-48 | C | Your spending limit, 375 | Three widths in one form: | fixed b5404ad24 |
| 12-49 | C | 375: spending limit fields 42px, steppers 44x42, Auto top-up fields 14 | Just under the 44px touch size | fixed b09f6bc |
| 12-50 | C | Credit history, 375: the "Calls (2 purchases…)" opener | 262x22 touch area | fixed 30a0822 |
| 12-51 | C | Credit history, open "Calls" row | The dotted underline looks like a link and nothing shows that it opens; underlined words run over two lines | fixed 30a0822 |
| 12-52 | C | Both charts, all widths | Axis words are 11px | fixed a9c95f86f |
| 12-53 | C | "Show as table" on Spending and Where your credit went | Rupees and shares are left-aligned in the middle of the table; every other money column is at the right | fixed 30a0822 |
| 12-54 | C | "Show as table" on Where your credit went | The table repeats the list beside the ring word for word | fixed a9c95f86f |
| 12-55 | C | Where your credit went, 375 | The ring stands at the left with empty space at its right | fixed a9c95f86f |
| 12-56 | C | Usage folds, 1440 | About 46px of space above the first row in This month's charges | fixed 30a0822 |
| 12-57 | C | Voices and rates, open | Boxes inside boxes: | fixed a9c95f86f |
| 12-58 | C | Usage, 1440 | The page is about 3,450px tall while the side column ends near 1,660: | fixed 6898443ae |
| 12-59 | C | Usage, 1024 and 375 | Fee, auto top-up, low-credit and partner cards stand between the balance and the view switch | fixed 30a0822 |
| 12-60 | C | Statements | The panel has no title; Usage and Transactions panels have one | fixed 30a0822 |
| 12-61 | C | Statements, large, 1440 and 1024 | "December / 2026 so far", "Not issued / yet", "WHYB/2026- / 27/000123" break | fixed 30a0822 |
| 12-62 | C | Statements, 375 | Label "Statement" beside "Open" says nothing | fixed 30a0822 |
| 12-63 | C | Statement and receipt drawers | The paper begins 32px (statement) and 24px (receipt) in from the drawer's title; at 375 the statement has 48px empty at each side, leaving 279 of 375. | fixed 30a0822 |
| 12-64 | C | Receipt, large, on screen and printed | "AMOUNT / RECEIVED" wraps although the left half is empty | fixed 30a0822 |
| 12-65 | C | Printed statement | Cream patches at both ends of the white rows (old look's colour) | fixed 1ffda65 |
| 12-66 | C | Receipt and statement, 1440 and 375 | Email breaks at its hyphen: | fixed 6898443ae |
| 12-67 | C | Print or save as PDF (receipt and statement) | Nothing shows while the page is prepared: | fixed 30a0822 |
| 12-68 | C | Add credit, Other amount | "Other amount" is said on the card and again as the field's label; the range is said three times ("₹500 to ₹50,000", "Enter at least ₹500.", "Enter ₹5 | fixed 30a0822 |
| 12-69 | C | Add credit, Other amount chosen | The new field does not get the cursor (checked at both widths); on a phone it appears under the pinned bar | fixed 30a0822 |
| 12-70 | C | Add credit | Label sizes differ in one drawer: | fixed 30a0822 |
| 12-71 | C | Add credit, before minutes are typed | About 56px empty between the minutes field and "Amount to add" (a line kept for an answer) | fixed 30a0822 |
| 12-72 | C | Add credit, bank transfer only | The packs can still be chosen but nothing follows; the email does not carry the chosen amount. | fixed 30a0822 |
| 12-73 | C | Notice titles: "Outgoing calls are paused", "Auto top-up is off", "We' | The title is the same weight as its text; failed-load notices have a bold title | fixed 30a0822 |
| 12-74 | C | Every switch on the page (Usage/Transactions/Statements, 7/30/90 days, | Two Tab presses per switch: | fixed c7fa5d0 |
| 12-75 | C | Page, 1440, keyboard | Tab goes through the right column (fee, auto top-up, low-credit, partner) before the view switch at the left | fixed 44d9f5d |
| 12-76 | C | Empty: Transactions vs Statements | "Payments and calls will show here." is as large and dark as the title above; on Statements the same line is smaller and grey | fixed 30a0822 |
| 12-77 | C | Empty, Spending chart | 91px empty under "No spending on any day in this period." and 16px added inside the 20px panel (89 and 16 at 375) | fixed caf22b8b0 |
| 12-78 | C | Spending chart, empty and "Show as table" | "No spending in the last 30 days." and "No spending on any day in this period." are two wordings for one state | fixed 30a0822 |
| 12-79 | C | Unfinished payments | While loading or failed the title is "Payments in progress", then "Unfinished payments" | fixed 30a0822 |
| 12-80 | C | Unfinished payments and Refunds, all widths | Dates "09 Dec", "04 Dec", "01 Sept" with a zero; the chart and expiry lines say "9 Dec", "1 Sept 2027" | fixed f496720 |
| 12-81 | C | Refunds, 375 | In the third row the date sits at the right of the chip; in the first two it drops to its own line | fixed 30a0822 |
| 12-82 | C | Unfinished payments | Every row says "No final answer yet." or "Nothing was charged." under a chip saying the same, plus Details and Reference: | fixed 30a0822 |
| 12-83 | C | Fee card, due | "Why?" appears twice (three times when overdue) in one small card | fixed 30a0822 |
| 12-84 | C | Fee card, waived | "₹999 a month" in the first line, then "We've waived this fee for you" | fixed 30a0822 |
| 12-85 | C | By agent and by call, Telugu agent name | The agent's square shows two squeezed letters | fixed edb5df7 |
| 12-86 | C | Partner link, open | A 12px paragraph of about 20 words is the main text; the link is in code type and breaks at "?" on a phone | fixed 30a0822 |
| 12-87 | C | Your spending limit, near the limit, 1440 | Two chips disagree in one card: | fixed 30a0822 |
| 12-88 | C | By agent and by call, costliest calls, 1440 | "13 Dec, / 10:00 am" on two lines while Direction has room | fixed 30a0822 |
| 12-89 | C | By agent and by call, row without an agent | "Not attributed to an agent" is office language | fixed 30a0822 |
| 12-90 | C | Credit history, large, 1440 and 1024 | "Phone number +91 98765 / 43210, December 2026": | fixed 30a0822 |
| 13-39 | C | Sidebar, all widths | Near-same names for different things: | waiting: Call notices has its own icon (be0a2a8); the names 'AI help' and 'Leads & hours' are fixed by the server's list of screens (apps/api/copilot/screens_test.py), which this pass may not change |
| 13-40 | C | Same pages | 'Saved' is said five ways: | fixed 7d67bb9 |
| 13-41 | C | All ten pages, 1440 | Two page shapes with no reason the owner can see: | fixed 7d67bb9 |
| 13-42 | C | Messaging consent (number box 35 beside Check 37), Data rights (Export | Controls in one row differ in height by 2 to 5px | fixed f6de1cf |
| 13-43 | C | If data leaks (Copy the record sheet beside Tell WHYB Voice), Your pri | Copy buttons are 32px high with 13px words; the buttons beside them 30px with 12px words | fixed f66cd78ea |
| 13-44 | C | Every button on these pages | Words stand 1 to 1.4px high in the button (top 9, bottom 10 at 37px; 11 and 12.4 on Save; 16 and 17 on a phone) | fixed 233343c |
| 13-45 | C | Team (Role), Alerts (daily limit, summary time in forms), Do not call  | In a drop-down the words begin 17px in, in a text box 12px, so stacked fields do not line up; the browser's own arrow stands 10px from the edge | fixed 1ffda65 |
| 13-46 | C | Alerts > Who hears about, 1440 and 375 | When a panel title takes two lines the ⓘ moves to the far right edge, 45px from the last word, and stands between the two lines | fixed 8fdd4b7 |
| 13-47 | C | Alerts (Remove), Team (··· menu), 1440 | Row actions do not end on the panel's inner edge: | fixed fcd606e2f |
| 13-48 | C | Team, Do not call, Alerts > Daily summary, 375 | Panels are not evenly filled on a phone: | fixed 1f95b27 |
| 13-49 | C | Team, 375 (5 of 6 cards); Do not call list, 375 (every row, 'Action') | Each person's card ends with a line 'Actions' and a lone '···' under it, about 44px, so a card is 166px tall | fixed 1f95b27 |
| 13-50 | C | Team, Alerts, AI model, Business profile and others | font-medium has no weight of its own in Nilo, so words meant to stand out do not: | fixed 406ebecaa |
| 13-51 | C | Team, AI model, Do not call, 375 | The figures in the page line break in the middle: | fixed 40fb418 |
| 13-52 | C | Every ⓘ here: Team > Role | Three kinds of 'tell me more' stand on these pages: | fixed fa0493e |
| 13-53 | C | Team, list, 1440 | Invited people are set in typewriter letters with no round mark, so they start 40px left of the members and look like code | fixed dba13e5 |
| 13-54 | C | Team, words | One thing, four names: | fixed dba13e5 |
| 13-55 | C | Team, no invites, all widths | 'No unused invites. | fixed dba13e5 |
| 13-56 | C | Team, emails failed | 'Emails did not load. | fixed dba13e5 |
| 13-57 | C | Team > Role ⓘ, 1440 | The tip says again what the line beside it says: | fixed dba13e5 |
| 13-58 | C | Team > own row, 1440 | 'Only another owner can change yours.' takes two lines in a 145px column and makes the row 86px tall against 66 | fixed f2cfb4fe4 |
| 13-59 | C | Team > ··· menu | The menu holds one item, 'Remove from account', so the owner presses twice to find the only choice; invited people two rows down have their actions as | fixed dba13e5 |
| 13-60 | C | Team, nobody listed | Message 'Every account has an owner. | fixed dba13e5 |
| 13-61 | C | Alerts > Add someone, WhatsApp chosen | Words an owner does not know: | fixed 7d67bb9 |
| 13-62 | C | Alerts, 375 | 'On this computer. | fixed 7d67bb9 |
| 13-63 | C | Alerts > On your phone, 1440 | 'This device – Not available. | fixed 7d67bb9 |
| 13-64 | C | Alerts, all widths | The page line is 20 words over two lines at 1440 and four on a phone: | fixed 7d67bb9 |
| 13-65 | C | Alerts > What you hear about, 1440 | The gap under the last table row is 40px where the others are 23px | fixed 7d67bb9 |
| 13-66 | C | Alerts > Low credit, 375 | 'Computer: | fixed 7d67bb9 |
| 13-67 | C | Alerts > people, 1440 and 375 | The chip 'Gets the alerts you chose' stands beside 'Email' but drops to a line of its own under 'WhatsApp', so like rows have two heights (101 and 125 | fixed 7d67bb9 |
| 13-68 | C | Alerts > Open agents, 1440 | 'Open agents' is 15px beside a 13.5px sentence, base lines 1px apart | fixed 7d67bb9 |
| 13-69 | C | Alerts > Daily summary | The time is said twice: | fixed 7d67bb9 |
| 13-70 | C | Alerts > Try it, 1440 | The two sample buttons stand under the Save button in the same panel, after a line, so a test of unsaved choices looks possible; they send with the sa | fixed 7d67bb9 |
| 13-71 | C | Alerts, a failed press, 1440 | 'I agree, send me WhatsApp alerts' turns into 'Try again' 311px wide, and the notice prints above the consent words, away from the button | fixed 7d67bb9 |
| 13-72 | C | Alerts > Remove, failed | The text button becomes a filled green box with a red ring and a cut-off arrow (only a dot shows) | fixed 7d67bb9 |
| 13-73 | C | Alerts, type sizes | Two sizes for the same kind of line in one panel: | fixed 7d67bb9 |
| 13-74 | C | Business profile, finished, 1440 | Finished is said five times: | fixed 6429767 |
| 13-75 | C | 'One at a time', finished, 375 | 'All steps seen' stands above 'Your agents have what they need' on a phone only | fixed 6429767 |
| 13-76 | C | 'One at a time', finished, 375 | Rows of the finished list are 69px tall for one 14px word each, 550px in all | fixed c44e8e3 |
| 13-77 | C | Business profile > jump list, 1440 | The list has no heading, and its last line 'More about your business' has no mark, so it looks indented and unfinished | fixed 6429767 |
| 13-78 | C | Business profile > every row with a bin | The bin stands between the label and the middle of the box, on neither line; on a phone it keeps 44px for itself so boxes are 251px of 309 wide | fixed 6429767 |
| 13-79 | C | Business profile, section names | Names do not say what is inside: | fixed 6429767 |
| 13-80 | C | Business profile > hours, 1440 | 'Opens' and 'Closes' are printed seven times | fixed 6429767 |
| 13-81 | C | Business profile > hours | 'Copy Monday to Tuesday–Friday' is a bare green line 13.5px under the table; the most useful action here looks like a footnote | fixed 6429767 |
| 13-82 | C | Business profile > price and mobile boxes | Typewriter letters in the price and mobile boxes, Nilo in all others | fixed 6429767 |
| 13-83 | C | Business profile, all widths | Nine grey 'Save' buttons, one per section, stand on the page all the time; the page has no main button | fixed 6429767 |
| 13-84 | C | Call notices, 375 | The line under each switch stands 35px below its name, centre to centre (23 at 1440), so it reads as belonging to the next switch | fixed 1ffda65 |
| 13-85 | C | Call notices, all widths | The page line wraps: | fixed 7d67bb9 |
| 13-86 | C | Call notices, folded text, 1440 | Opened, the words use 620 of 1,078px and leave the right half empty; there is 35px under the last line against 22 above the first | fixed c44e8e3 |
| 13-87 | C | AI model > cards | Price is said twice on each paid card: | fixed 82380f9 |
| 13-88 | C | AI model > cards | 'WHYB Voice's default' and 'Standard' are the same model at the same price; the difference (follows us when we change) is in small grey words, and an  | fixed 7d67bb9 |
| 13-89 | C | AI model > chip | 'the model running now' starts with a small letter and is a phrase; other chips are one or two words with a capital | fixed 82380f9 |
| 13-90 | C | AI model, 1440 | The side column holds one closed fold; the rest of its 372px is empty beside a 458px tall panel. | fixed 7d67bb9 |
| 13-91 | C | Messaging consent > Record drawer | The button says 'Record an answer', the drawer 'Record what a customer said', the end button 'Record their opt-in' | fixed e365bed |
| 13-92 | C | Messaging consent > Record drawer | Labels have two looks in one form: | fixed e365bed |
| 13-93 | C | Messaging consent > Record drawer | 'Not on this list: | fixed 4753d1a |
| 13-94 | C | Messaging consent > Record drawer, empty form | The reason under the dead button names only 'Fill in where in the call', while the number and the call are empty too | fixed e365bed |
| 13-95 | C | Messaging consent, page head, all widths | Two lines under the title, the second in bold though it is an explanation, not a figure; the ⓘ then explains the explanation | fixed e365bed |
| 13-96 | C | Messaging consent, all widths | The page's own job, 'Record an answer', is the pale button; 'Check' is the green one. | fixed e365bed |
| 13-97 | C | Messaging consent > Check, screen reader | The answer is not announced; the same answer on Do not call is (aria-live) | fixed e365bed |
| 13-98 | C | Messaging consent and Do not call, 375 | The example in the number box shrinks to 13px typewriter letters while what you type is 16px | fixed e365bed |
| 13-99 | C | Messaging consent > lower panel, 1440 and 375 | 'How this record works' sits in a panel whose foot is 31px and head 23px; its first line 'Opt-ins last 365 days.' is about the check above | fixed e365bed |
| 13-100 | C | Do not call and Messaging consent | Two pages answer one owner question, 'may I contact this number?', with two boxes, two layouts and two answers; no link between them | fixed e365bed |
| 13-101 | C | Do not call > Phone numbers | The title is the box's label, the hint 'One number, or paste many.' stands 15px below, and the three rows (box, Reason, buttons) use three layouts. | fixed e365bed |
| 13-102 | C | Do not call > Phone numbers, several pasted, Enter | Enter with more than one number does nothing and says nothing (the Check button is gone, Enter still runs it) | fixed e365bed |
| 13-103 | C | Do not call > Numbers on your list | The count is said twice, in the page line and the panel head | fixed e365bed |
| 13-104 | C | Do not call > list, 375 | The date a number was added is dropped on a phone, though there is room beside the reason | fixed e365bed |
| 13-105 | C | Do not call > list actions | Remove and Restore are grey 13.5px words with an icon, made by hand twice; the same act is red on Team and green on Alerts | fixed e365bed |
| 13-106 | C | Do not call > list, staff, 1440 | The column 'Action' stays with nothing under it when the reader may not remove; long lock lines ('opt-out — an owner can restore it') stand in it othe | fixed e365bed |
| 13-107 | C | Do not call > list, up to 500 rows | No search; to find a number the owner must scroll or know that Check finds it | fixed e365bed |
| 13-108 | C | Do not call, words | One thing, four names: | fixed e365bed |
| 13-109 | C | Do not call > Restore dialog | Each piece of evidence is a bordered card inside the dialog, and below it bordered choice cards: | fixed e365bed |
| 13-110 | C | Do not call, page head | Two sentences on two lines at 1440, three to four on a phone: | fixed e365bed |
| 13-111 | C | Do not call > empty list | The drawing for an empty list is the one for leads: | fixed e365bed |
| 13-112 | C | Data rights > request rows | The reason for the code is only in a hover title, which a phone never shows | fixed fa0493e |
| 13-113 | C | Data rights > request rows, 375 | The days-left chip stands beside the title for one request and under the details for the next | fixed fa0493e |
| 13-114 | C | Data rights and others > '? Why?', 375 | The word button drops to a line of its own, indented 6px, under 'Requests from your customers'; under three other lines at 1440 too ('How?' under 'Cal | fixed fa0493e |
| 13-115 | C | Data rights > page head | The '? Why?' explains 'You are the Data Fiduciary', a term with its own dotted tip | fixed fa0493e |
| 13-116 | C | Data rights > Erasure requests, 1440 | Dates start at three different places because the chip before them has three widths (181, 125, 181px) | fixed fa0493e |
| 13-117 | C | Data rights, dates | Three date styles on one page: | fixed fa0493e |
| 13-118 | C | Data rights > Erasure requests | 'Newest first.' as a grey remark at the head; 'Submitted — waiting to run' is a system's words | fixed fa0493e |
| 13-119 | C | Data rights, staff | Two notices one above the other: | fixed fa0493e |
| 13-120 | C | Data rights > What your agents remember | The list has no count and no search; row details run on ('Asha · 7 calls · last 14 Dec 2026 · Call-back booked') and wrap to two lines in the 372px co | fixed fa0493e |
| 13-121 | C | Data rights > certificate | Nested grey box inside an opened row, with four headings of the same 13.5px weight; the words 'Transcript turns erased', 'Extracted records erased', ' | fixed fa0493e |
| 13-122 | C | Data rights > figures in a box | Counts in the drawers stand in four bordered tiles inside a notice inside a drawer | fixed fa0493e |
| 13-123 | C | Data rights > Log a request | 'Log it' is dead without a reason until a number is typed; Export's button stays live and answers at the field | fixed fa0493e |
| 13-124 | C | Your privacy notice, page head | The page line repeats the title: | fixed fa0493e |
| 13-125 | C | Your privacy notice > the sheet | The sheet has 4px corners and a shadow where every panel has 12px and a line; on a phone its inner edge is 21px where panels have 17 | fixed fa0493e |
| 13-126 | C | Your privacy notice > stamp | The stamp 'Draft for your advocate's review' is 11px on a phone | fixed fa0493e |
| 13-127 | C | Your privacy notice > Short notice | Languages are small buttons of which one is tinted; elsewhere a choice of a few is the segmented switch. | fixed fa0493e |
| 13-128 | C | Your privacy notice > Short notice, 375 | 'Copy short notice' stands alone, 'Download' and 'Share' on the next row, all repeating the panel's name | fixed fa0493e |
| 13-129 | C | Your privacy notice, 1440 | The short notice, the version callers read, is last on the page under the long one | fixed fa0493e |
| 13-130 | C | Data rights drawers, 1440 | Boxes in one drawer have two widths: | fixed fa0493e |
| 13-131 | C | Data rights > Log a request | 'mm/dd/yyyy' shows when the date is empty (the browser's own words and order; an Indian browser may show dd/mm, not checked) | fixed fa0493e |
| 13-132 | C | Data rights > number boxes | Export and Erase use typewriter letters, Log a request plain ones, and only two of the three have an example or a hint | fixed fa0493e |
| 13-133 | C | Team > change a role, 375 | The drop-down and 'Save role' end 47px short of the edge the other rows reach, 'Role' stands between two lines, and the words are 12px in a 44px butto | fixed dba13e5 |
| 13-134 | C | Team > change a role, 1440 | Choosing Owner makes the row 164px tall (66 before) and pushes the list down; there is 'Save role' but no way back except choosing the old role again | fixed dba13e5 |
| 13-135 | C | Team, words of the example | The box shows 'name@business.in', its error 'like name@example.com' | fixed dba13e5 |
| 13-136 | C | AI model, after a change, 1440 | 'Save model' is 30px high with 12px words; every other page saves with a 37px button. | fixed c44e8e3 |
| 13-137 | C | AI model, after a change | Nothing marks what is in use now against what is chosen but a small chip; the page line still says 'Now Standard' while Plus is marked | fixed 7d67bb9 |
| 13-138 | C | AI model > How the model is billed | Links are black and underlined; elsewhere they are green | fixed 7d67bb9 |
| 13-139 | C | Alerts > Quiet hours on | Hours are written '9pm', '8am'; the daily summary says '9 pm', '8 am'; the team list '11:30 pm' | fixed 3c5cbd31c |
| 13-140 | C | Alerts > Add someone, 1440 and 375 | 'Send by' has no space (0px) above its first choice, while the two choices stand 37px apart on a desk and 60 on a phone, line to line; the form is not | fixed 7d67bb9 |
| 13-141 | C | Alerts > Add someone, WhatsApp | Seven boxes to add one person, in a 330px column | fixed 7d67bb9 |
| 13-142 | C | Business profile, 'One at a time', all widths | The amber chip 'Needed for calls' stays on a step that is done, beside a list that ticks it | fixed 6429767 |
| 13-143 | C | 'One at a time' | The same step has two names: | fixed 6429767 |
| 13-144 | C | 'One at a time' | '100%' in typewriter letters beside '8 of 8 done': | fixed a9c95f86f |
| 13-145 | C | 'One at a time' | Skip is offered on a step that is already answered; 'Skip' has an icon, 'Back' and 'Save and continue' have none | fixed 6429767 |
| 13-146 | C | Business profile > rows, 375 and 1440 | A grey rule stands down the left of each row group (14px in), a side rule nowhere else used for plain content; it is the look of a notice | fixed 6429767 |
| 13-147 | C | Business profile > price | 'Digits only. | fixed 6429767 |
| 13-148 | C | Business profile > finished sections | 'No questions yet. | fixed f2cfb4fe4 |
| 13-149 | C | If data leaks, page head | The page line repeats the title: | fixed fa0493e |
| 13-150 | C | If data leaks > Tell WHYB Voice | Opens the computer's mail program; on a computer without one nothing happens and no address is shown | fixed fa0493e |
| 13-151 | C | If data leaks, 1024 | Between phone and wide the chip and the button each take a line, so a step is 150px tall and the page 1,044 where it is one screen at 1440 | fixed f2cfb4fe4 |
| 13-152 | C | If data leaks, no main button | The one page used in a hurry has no green button; all four are small and pale | fixed fa0493e |
| 13-153 | C | Your privacy notice > menu | 'Download as Markdown (.md)' is a programmer's file; both downloads hide behind '···' though the page's job is to take the notice away | fixed fa0493e |
| 13-154 | C | Signed in as staff: Team, Alerts, Do not call, Data rights, 1440 and 3 | 'Only an account owner can ...' is said again and again: | fixed dba13e5 |
| 13-155 | C | Signed in as staff: Alerts | Two looks for 'you may not': | fixed b5404ad24 |
| 13-156 | C | Signed in as staff: Team | The list stays split as if there were a column of buttons: | fixed dba13e5 |
| 13-157 | C | Signed in as staff: Team (and any account whose emails fail) | Members show no email, only a name, and nothing says why | fixed dba13e5 |
| 13-158 | C | Paperwork dialog (opens when a save is refused for agreements, the ple | 'Read the pledge' is a bare fold with the browser's own marker, a fourth kind of fold on these pages (Disclosure, 'Why?', FoldPanel) | fixed 4c63a4bc7 |
| 14-9 | C | /admin, 1440 | "added 14 Dec / 2026" breaks onto a second line while Status has 130 to 230 px empty beside it | fixed 2ab4f9c |
| 14-12 | C | /admin, loading | For the same reason the green button is faded on every visit until the list arrives, then snaps to full green. | fixed 2ab4f9c |
| 14-13 | C | /admin, loading | Nothing holds the place of the balances panel, so it pushes the whole list down 94 px or more when it arrives | fixed 2ab4f9c |
| 14-14 | C | /admin, list failed | 46 px of empty foot under the notice against 18 above it | fixed 2ab4f9c |
| 14-15 | C | /admin, 375, balances failed | "Open balances" stands on its own line with 40 px under it against 17 above the words | fixed 2ab4f9c |
| 14-16 | C | /admin, 375 | The search box's hint is 12 px beside a 16 px "Newest first" | fixed f241d7f |
| 14-17 | C | /admin, all widths | No line under the column heads, while Client health, Held accounts and Identity reviews have one | fixed 2ab4f9c |
| 14-18 | C | /admin, all widths | "₹0.00 not in a pack yet" is printed for nothing at all. | fixed 2ab4f9c |
| 14-19 | C | /admin, churned client | "Churned" is red, the colour for "broken"; Held and Capped use the same or milder. | fixed 9e9c7e651 |
| 14-20 | C | /admin | The word "slug" in the search hint, and `/c/...` paths on every row here, in Client health and in Held accounts, are builder's words on screens that s | fixed 2ab4f9c |
| 14-21 | C | /admin, 375, pinned charts | The chart's name sits 9 px lower than its up, down and close buttons (1621 against 1612) | fixed 0cb9b037d |
| 14-22 | C | /admin, pinned charts | "Calls Top 7 of 7": | fixed 72b2e84 |
| 14-23 | C | /admin, pinned charts | When loaded the heading stands on the bare page over two panels; when failed it is inside a panel | fixed in PinnedCards.tsx by the Pip fixer, lands with their commit |
| 14-26 | C | Same | The notice hangs 40 px under the tabs with 42 px of empty foot | fixed 69c40b6 |
| 14-27 | C | Failed reads on /admin, health, holds, identity reviews | Four lines say one thing: | fixed fd090ed |
| 14-28 | C | Same four | Full stop on two titles ("Client list did not load.", "The review queue did not load.") and not on the other two ("Health board did not load", "Hold q | fixed fd090ed |
| 14-31 | C | Sidebar foot, all widths | "superadmin" is the raw code word; Admin accounts calls it "Super admin" | fixed 9122e8178 |
| 14-32 | C | Sidebar foot | "Admin console" is said again though "WHYB Voice admin, Operator console" is at the top; it never says who is signed in | fixed 9122e8178 |
| 14-33 | C | Sidebar foot | Build number `v0.13.0 · 30bf2d86b · 22-Dec-2026` in 11 px under every page, in a date style used nowhere else | fixed 9122e8178 |
| 14-34 | C | Sidebar | 12 plain entries, then five groups in 13.5 px grey; the fourth is cut in half at the fold ("Set-up and team") at 900 px high on every page | fixed 9122e8178 |
| 14-35 | C | Sidebar | A group that holds the current page loses its arrow with no reason, so one heading out of five looks different | fixed 9122e8178 |
| 14-36 | C | Sidebar | Two entries share one picture: | fixed 9122e8178 |
| 14-37 | C | Sidebar folded to a rail | About 28 bare icons in one column. | fixed 9122e8178 |
| 14-38 | C | Sidebar | Pip's icon is always green and smaller than the rest, so it looks chosen | fixed 7153f78 |
| 14-39 | C | Top bar, all pages with the balances bar | Its dot is at x=36: | fixed 2ab4f9c |
| 14-40 | C | Top bar, 375 | The balances bar takes 38 px above the 56 px bar on every page, and two lines (60 px) as soon as it names a service | fixed 2ab4f9c |
| 14-41 | C | Bell, all widths | Its number is 9 px, the smallest writing in the console | fixed 2ab4f9c |
| 14-42 | C | Bell list | "Raise Godavari Motors's call lines", then "2 → 5" with no unit; every waiting queue has a red dot, so nothing stands out | fixed 9122e8178 |
| 14-44 | C | Search palette | One destination twice under two names: | fixed b1c0edc |
| 14-45 | C | Search palette | Its own sizes (15, 14, 13, 12, 11 px), corner and brown-tinted shadow | fixed a9c95f86f |
| 14-47 | C | Every admin page while scrolling | The same round button lies over what is behind it: | fixed 9122e8178 |
| 14-48 | C | Not found under /admin | The whole admin frame is gone: | fixed dd53664 |
| 14-49 | C | Loading, any admin page | One "Opening this screen" shape for every page; then the page's own grey bars appear in another shape | fixed b1c0edc |
| 14-51 | C | /admin/new | "Left blank: | fixed 801b3f7 |
| 14-53 | C | /admin/new | Grey examples look like answers: | fixed 801b3f7 |
| 14-54 | C | /admin/new, Telugu name | The example address becomes "sunrise-clinic", though no clinic was picked | fixed 801b3f7 |
| 14-55 | C | /admin/new, Telugu name | "We cannot build a web address out of that business name, so choose one: | fixed 801b3f7 |
| 14-56 | C | /admin/new, 1440 | Two grids do not meet: | fixed 801b3f7 |
| 14-57 | C | /admin/new, 1440 | Cards in one row are the same height, but rows are 70 or 90 px high by turns: | fixed 801b3f7 |
| 14-58 | C | /admin/new, 375 and 1024 | 14 cards make a 1,400 px stretch at 375 (at 1024 the button is at y=1,505) between the name and the owner's email | fixed 801b3f7 |
| 14-59 | C | /admin/new, 1440 | The page's one main button stands half way up on the right while the left column goes on for 550 px more | fixed 801b3f7 |
| 14-60 | C | /admin/new, business types failed | The form still offers "Create and invite" though no type can be picked | fixed 801b3f7 |
| 14-61 | C | /admin/new, a new error appears | Errors push the owner panel down by 18 px, so the button moves under the pointer | fixed b1c0edc |
| 14-63 | C | /admin/new, done | Steps are 49 or 57 px apart, by whether they have a "Why?", and the number stands 2 to 3 px above its words on those | fixed 801b3f7 |
| 14-64 | C | /admin/new, done | Some steps are links, some a sentence with a link, some plain words; "(by hand)" is not clear | fixed 801b3f7 |
| 14-65 | C | Notices with a title: New client done, view-as, admin confirm refusals | The title of a good, amber or grey notice is ordinary weight while a red one's is bold | fixed 801b3f7 |
| 14-66 | C | /admin/view-as | The card is 512 wide in the middle under a title at the left edge, which says "Clients" | fixed 801b3f7 |
| 14-67 | C | /admin/view-as | "Open the client from the accounts list" is the page called Clients, as a small bold link and no button | fixed 801b3f7 |
| 14-68 | C | /admin/view-as, failed | The red notice does not name what failed and "Try again" is a separate small filled button under it, unlike every other failure | fixed 801b3f7 |
| 14-70 | C | /admin/health, 1024 | When a signal's name wraps, its i flies to the far right (543) and its dot stands between the two lines | fixed 7f298b4 |
| 14-71 | C | /admin/health, 375 and 1024 | "4 sources waiting" falls under the dot (420) and not under its name (434) | fixed 7f298b4 |
| 14-72 | C | /admin/health, 375 | "down 76%" stands 4 px higher than "7 vs 29" in the same line | fixed 7f298b4 |
| 14-73 | C | /admin/health, all | "Calls, 7d vs prior" and "7 vs 29" need explaining | fixed 7f298b4 |
| 14-74 | C | /admin/health, large figures | "123456 vs 98765" has no commas, though the client list writes 12,34,567 | fixed 7f298b4 |
| 14-75 | C | /admin/health | "Calls stopped" beside "3 calls this week" reads as a contradiction | fixed 7f298b4 |
| 14-76 | C | /admin/health | Every row has two buttons of different widths; "Their integrations" is not an action. | fixed 7f298b4 |
| 14-77 | C | /admin/health | Summary has five facts: | fixed 7f298b4 |
| 14-78 | C | /admin/holds, all | The same two-line sentence on every row: | fixed 7f298b4 |
| 14-79 | C | /admin/holds, 1024 | "Held on" is 140 px, so that sentence takes four lines, while Waiting has 200 px for a date | fixed 7f298b4 |
| 14-80 | C | /admin/holds | "Identity (KYC) →" does not say what it does; Identity reviews says "Review" for the same page | fixed 7f298b4 |
| 14-81 | C | /admin/holds | All day counts are red, 10 or 12 days alike, and the red "3 waiting over a week" says it again at the top | fixed 7f298b4 |
| 14-82 | C | /admin/holds, /admin/health, /admin/kyc-reviews | "Oldest first" and "Most broken first" in the summary explain the order in words on each page | fixed 7f298b4 |
| 14-83 | C | /admin/holds | The i's text is about 45 words, about "the same predicates that refuse the client's dial and launch"; its spoken label starts with "About" already ("A | fixed 7f298b4 |
| 14-84 | C | /admin/kyc-reviews, 1440 | Business takes about 620 px for a two-word name; Check, ID, Sent and Review are pressed to the right edge | fixed 7f298b4 |
| 14-85 | C | /admin/kyc-reviews | "3 to review. | fixed 7f298b4 |
| 14-86 | C | /admin/kyc-reviews, all | Lines run 12 px past the words on both sides, and there is 32 px of foot against 18 of padding; hand-made lists on the other pages line up. | fixed by the shared kit, seen on the page |
| 14-87 | C | Lists on /admin, health, holds against kyc-reviews | Column heads are 13.5 px muted on three pages and 12 px fainter on the fourth | fixed 7f298b4 |
| 14-88 | C | /admin/kyc-reviews, 375 | "Review" is at the left under values that are all at the right | fixed 7f298b4 |
| 14-90 | C | /admin/announcements | "1 showing now, 1 scheduled" is counted from the loaded rows but printed beside the full total of 21 | fixed 69c40b6 |
| 14-91 | C | /admin/announcements, all | A 16-word explanation stays in the summary for good, two lines at 1440 and three at 1024 | fixed 69c40b6 |
| 14-92 | C | /admin/announcements | State chips do not line up: | fixed 69c40b6 |
| 14-93 | C | /admin/announcements | One chip mixes two facts, "Information for every client", in four colours; the state chip at the right competes with it | fixed 69c40b6 |
| 14-94 | C | /admin/announcements | Dates read "14 Dec, 03:30 am to 18 Dec, 05:30 am IST" | fixed 69c40b6 |
| 14-95 | C | /admin/announcements, none | "0 current or scheduled." is printed over an empty list, and the empty list offers "Write an announcement" under a button called "New announcement" | fixed 69c40b6 |
| 14-96 | C | /admin/announcements, drawer | The preview is at the top and scrolls away, so the tone is chosen without seeing it. | fixed 69c40b6 |
| 14-97 | C | Same | "Screen readers announce it straight away." is a builder's note to a person writing a message | fixed 69c40b6 |
| 14-98 | C | Same | "Link label" is not marked optional beside "Link (optional)"; its hint "Up to 40 characters" gives no clue it depends on the link | fixed 69c40b6 |
| 14-99 | C | Same | "How clients will see it" is bold 13.5, all other labels 12 regular; the counter under Message is 13.5 beside 12 px help | fixed 69c40b6 |
| 14-100 | C | Drawers: Announcement; unsaved question; confirm blocks on Admin accou | "Cancel" is 35 high beside a 37 high green or red button | fixed by the shared kit, seen on the page |
| 14-101 | C | /admin/announcements, Change | Opens with the ring on the close button, not on the message | fixed by the shared kit, seen on the page |
| 14-102 | C | /admin/announcements, End dialog | Four lines, with the full message quoted | fixed 69c40b6 |
| 14-105 | C | Same | About 75 words of rights in the middle of the form | fixed e76ca02 |
| 14-106 | C | Same | "Add admin" is grey until the word is typed, with no reason beside it. | fixed e76ca02 |
| 14-107 | C | Same | "Add an admin" opens a drawer whose button is "Add admin", and becomes "Add super admin": | fixed e76ca02 |
| 14-108 | C | Typed confirm, Add drawer and all five confirm blocks | The box already shows the exact word in grey in the same type, so it looks filled in | fixed 6212090 |
| 14-110 | C | All dates with a time: /admin, health, holds, kyc-reviews, announcemen | "09 Dec, 03:30 am" has leading zeros while dates without a time are "9 Dec" | fixed f496720 |
| 14-111 | C | /admin/operators, confirm blocks | 50 to 70 words before the first box, then "Give a reason below." over a box called "Why", and "The phrase names this account." under the next | fixed e76ca02 |
| 14-112 | C | /admin/operators, Change tier | What an admin can do is said twice, in two sizes, the second out of line with the first (324 against 353) | fixed e76ca02 |
| 14-113 | C | Same blocks | A thick green ring goes round the whole block when opened by mouse, also round the red one, 2 px wider than the row | fixed e76ca02 |
| 14-114 | C | Same blocks | Done inside the list here, but in a dialog on Announcements and a drawer for Add: | fixed e76ca02 |
| 14-115 | C | /admin/operators | "Admin accounts" is both the page title and the panel's, "3 accounts" under "2 people", and "Who can sign in to this console, and in which tier." afte | fixed e76ca02 |
| 14-116 | C | /admin/operators | "tier", "role", "Super admin", "superadmin", "operator" and "admin" are used for the same two things | fixed e76ca02 |
| 14-117 | C | /admin/operators | Emails are in the code typeface; the owner's email on other pages is not | fixed e76ca02 |
| 14-118 | C | /admin/operators, own row | A 38-word sentence with a lock on your own row | fixed e76ca02 |
| 14-119 | C | /admin/operators, bouncing email | "Emails to them bounce" and "Try again" stand 12 px apart from the rest on their own line; "Try again" does not say of what | fixed e76ca02 |
| 14-120 | C | /admin/operators, failed | "Why is the list hidden?" with a 45-word answer under a failed read | fixed e76ca02 |
| 14-121 | C | /admin/operators, 375 | "Setup link outstanding" wraps under the name for one person only and makes that row taller | fixed e76ca02 |
| 14-123 | C | /admin/call-complaints | "The first is due 14 Dec. | fixed 6229ff5 |
| 14-124 | C | /admin/call-complaints | A 36-character id in code type leads each row's second line | fixed 6229ff5 |
| 14-125 | C | /admin/call-complaints, refused proof | "Proof refused" chip, red due chip and red "Refused: | fixed 6229ff5 |
| 14-126 | C | /admin/call-complaints, opened | "Open" and "Close" on a row that also uses "closed" for a finished complaint | fixed 6229ff5 |
| 14-127 | C | /admin/call-complaints, opened | Consent rows print the raw codes for status and purpose | fixed 6229ff5 |
| 14-128 | C | /admin/call-complaints, opened | The file box's dashed line can hardly be seen on the grey ground, and "Proof" floats in it with no label above | fixed 6229ff5 |
| 14-129 | C | /admin/call-complaints | "Complaints" as the panel's heading repeats the title | fixed 6229ff5 |
| 14-130 | C | /admin/call-complaints, folds "Answered" and "Set up" | The line beside each name hangs 4 px lower, although a note in the code says this was cured | fixed by the shared kit, seen on the page |
| 14-131 | C | Same, 375 | The hint falls under the arrow (33), not under the name (57) | fixed by the shared kit, seen on the page |
| 14-132 | C | Same, 375 | The fold buttons are 105 x 24 and 76 x 24 as drawn; the pressing area is made bigger by an unseen layer, 44 high | fixed by the shared kit, seen on the page |
| 14-133 | C | /admin/call-complaints | "Paste this on the phone company's complaints dashboard." says "this" while nothing is shown yet | fixed 6229ff5 |
| 14-135 | C | /admin/assistant | "Pip" three times: | fixed 26a4432 |
| 14-136 | C | /admin/assistant, history failed | "Retry" here, "Try again" everywhere else | fixed 72b2e84 |
| 14-137 | C | Every button with words on these screens (New client, New announcement | Words stand 1 to 2 px above the middle while icons are centred: | fixed 2a4293d |
| 14-138 | C | Row menus on /admin, operators, announcements | On a two or three line row the "..." is centred on /admin but at the top on the other two | fixed 69c40b6 |
| 14-140 | C | Same person on a page they may not open | The page's own sidebar row is not shown as current (grey with a lock), its sentence is hidden under the footer, and the page opens with no mark of whe | fixed a9c95f86f |
| 14-141 | C | /admin/operators, not allowed, all widths | "Admin accounts" twice, "Your admin account cannot see this", then "Your admin account does not have permission to manage who may use this console. | fixed e76ca02 |
| 14-142 | C | Sidebar foot, ordinary admin | Reads "operator", a third name beside "Admin" (Admin accounts) and "Your admin account" (refusals) | fixed a9c95f86f |
| 14-144 | C | Pip panel and /admin/assistant, 375 | "Pip · admin console" stands 10 px higher than "Start again" and the close cross (22 against 32); 3 px at 1024 | fixed 26a4432 |
| 14-146 | C | /admin/assistant, 375 | The conversation runs edge to edge with no sides or corners while every other panel, the Activity tab included, is a 16 px inset card | fixed 26a4432 |
| 14-147 | C | /admin/assistant, Activity | 30 px above the first entry against 20 at the sides; "Undo" is a small button, "Show older" a full one | fixed 72b2e84 |
| 14-148 | C | /admin/announcements, 375 | The state chip and "..." take a line of their own, so rows are 160 to 180 px, and the "..." is beside the chip in the middle of the row, not at the ri | fixed 69c40b6 |
| 14-149 | C | /admin/announcements, 375 | Five lines of summary before the button | fixed 69c40b6 |
| 14-150 | C | /admin, 1024 and 375 | The dot between facts is left alone when a line breaks: | fixed 2ab4f9c |
| 14-151 | C | Phone top bar, 375, every admin page | The menu icon's lines start at x=30 while the title and panels start at 16 | fixed a9c95f86f |
| 14-152 | C | /admin/operators, long email, 375 | The address breaks into three lines in code type and in the middle of words ("subrahman / yam@") | fixed e76ca02 |
| 14-153 | C | /admin/health, first i | The i holds 50 words about "signals derived from the same rules that refuse the client's dial, meter their spend and gate their knowledge" | fixed 7f298b4 |
| 15-20 | C | T/spend, Spend cap, all widths | "Our ceiling (the plan's)" wraps to two lines and holds a link under its value, so its row is taller than the rest. | fixed 2ef12c8 |
| 15-25 | C | /admin/spend, Show every column, 1440 | The client's name takes up to four lines. | fixed 29bbe65 |
| 15-26 | C | /admin/spend, client table, every column | Margin and Margin % are separated by two columns of absorbed costs. | fixed 29bbe65 |
| 15-30 | C | /admin/spend client table | "Losing money" sits beside the figure at 1440 but above it at 1024, because the cell wraps. | fixed 29bbe65 |
| 15-32 | C | T/invoice, lines table | ₹ is in the column heads and again in every cell ("Unit ₹", ₹4.50). | fixed 7344f54 |
| 15-35 | C | /admin/calling-numbers and /admin/new-numbers | Dates carry the weekday and full month ("Filed Monday, 30 November 2026 · Filing reference 3", "Authorised Wednesday, 9 December 2026", "Told Wednesda | fixed a5b2aae |
| 15-36 | C | /admin/balances, 375 and 1440 | Times break: | fixed 1ffda65 |
| 15-37 | C | Client header on every T/ page, 375 | "Clear 720 min ·" ends the line with a hanging dot, and with a long balance "not in a" / "pack yet" wraps. | fixed 526b68ce0 |
| 15-38 | C | T/credits summary, 375 | Same hanging dot: | fixed 4b0238f |
| 15-39 | C | T/credits | Balance and minutes are said three times within 300px: | fixed 4b0238f |
| 15-40 | C | Client header, T/ pages | "₹0.00 not in a pack yet" is shown when it is zero. | fixed 2ab4f9c |
| 15-42 | C | /admin/spend, Voice cost model | Words only an engineer reads: | fixed 29bbe65 |
| 15-43 | C | /admin/spend | The month is said three times: | fixed 29bbe65 |
| 15-44 | C | /admin/spend | "33 live clients walked." is engineers' speech. | fixed 29bbe65 |
| 15-45 | C | /admin/spend summary | "3 clients are losing money" is bold only on "3 clients are". | fixed 29bbe65 |
| 15-46 | C | /admin/spend and T/spend figures, 375 | Hints under figures take 3 to 4 lines of 12px ("Pip, AI tools, the standby model and post-call extraction. | fixed 29bbe65 |
| 15-47 | C | /admin/spend, not in the totals | Each unpriced client repeats /c/ name and plan, and the "plan" is "Credits" for all. | fixed 29bbe65 |
| 15-48 | C | /admin/spend, not in the totals, 375 | Client names of one line stand about 14px further from their /c/ line than names of two lines: | fixed 29bbe65 |
| 15-49 | C | T/spend, Units | Unit names are raw machine words in typewriter letters ("minutes", and names such as number_rental). | fixed 2ef12c8 |
| 15-50 | C | T/spend, Costliest | Direction is lower case ("inbound") while call checks say "Inbound". | fixed 2ef12c8 |
| 15-51 | C | T/spend, How these figures are made | "What each call took off your balance" speaks to the client, on a staff page. | fixed 2ef12c8 |
| 15-52 | C | T/spend and T/credits titles | Dash titles: | fixed 2ef12c8 |
| 15-53 | C | T/spend summary | Repeats three of the five tiles directly below and adds a sentence listing the page's parts. | fixed 2ef12c8 |
| 15-54 | C | T/spend, Recompute | "This client only — it re-derives the flag, it does not lift the cap". | fixed 2ef12c8 |
| 15-55 | C | T/spend, Spend cap | "Not capped" is said twice, in the pill and in the notice title; when capped the notice shouts STOPPED. | fixed 2ef12c8 |
| 15-56 | C | T/commercials, In effect now | The panel "In effect now" opens with a green notice "Terms in effect: | fixed 4b0238f |
| 15-57 | C | T/commercials | Two "(retired)" facts, Setup fee and Monthly retainer, lead the panel before anything that applies today. | fixed 4b0238f |
| 15-58 | C | T/commercials, platform fee, 1440 | "Raised 01 Dec, 01:30 pm; grace ends 08 Dec, 05:30 am. | fixed 4b0238f |
| 15-60 | C | /admin/payments, Recent payments | Method shows raw "upi", "card". | fixed 4505fd9 |
| 15-61 | C | /admin/payments, set-up not finished | The words become "Razorpay is taking payments in unset mode". | fixed 4505fd9 |
| 15-62 | C | T/credits wallet history foot | 45 words, a dash and WHOLE in capitals. | founder: the override stays as it was |
| 15-64 | C | T/credits, wrong-credit fold and WalletSummary | "Full list: | fixed 4b0238f |
| 15-66 | C | /admin/calling-numbers | "5 numbers of 2 clients are still to file. | fixed a5b2aae |
| 15-67 | C | /admin/new-numbers | Four sentences at the top; "2 clients not told what to do yet."; each row says "Now +91 …" and once "Now … New …". | fixed a5b2aae |
| 15-68 | C | /admin/new-numbers tabs | "Our own call loop" and "Bolna" are engine names that tell a staff member nothing about which list they need. | fixed a5b2aae |
| 15-69 | C | /admin/qa-sampling | Four sentences over two lines at the top ("1 call waiting for review. | fixed 89ac65a |
| 15-70 | C | /admin/qa-sampling rows and review foot | "Pick #1 of 5 from 128 calls" on every row. | fixed 89ac65a |
| 15-71 | C | New numbers papers drawer | "Its id there", "Its id there (optional)", "Record it", "What <name> said": | fixed 2d70f3b |
| 15-72 | C | New numbers papers drawer | "also asks for" listed the same paper twice in the sample ("Incorporation or Udyam certificate, GST certificate, Incorporation or Udyam certificate"). | fixed 2d70f3b |
| 15-77 | C | T/credits forms | The line has a lock icon in Record a payment and none in Start trial. | fixed 4b0238f |
| 15-79 | C | T/credits, refund and grant confirm box | The hint says "Type 500.00, to two decimal places" though 500 is accepted. | fixed 4b0238f |
| 15-80 | C | T/credits, all confirm boxes | The hint repeats the label: | fixed 4b0238f |
| 15-81 | C | T/credits and T/commercials reason boxes | "(required)" in the label, then "Required." under the box. | fixed 4b0238f |
| 15-83 | C | T/credits, Record a payment, 1440 | Its two columns end at different heights because of long hints on one side. | fixed 4b0238f |
| 15-85 | C | T/credits wrong-credit fold, 375 | The line holding "Why?" stands lower than the lines above it, so one paragraph has two line gaps. | fixed by the shared kit, seen on the page |
| 15-86 | C | T/credits, six forms | The red-edged warning block is hand-made six times. | fixed 4b0238f |
| 15-87 | C | T/spend, How these figures are made | Three hand-made edged notes, two amber and one grey, instead of the kit notice. | fixed 2ef12c8 |
| 15-88 | C | T/credits rupee boxes (Record, Correct, Restate, Refund, Give, Make pa | Plain boxes with no ₹ sign; Balances and Commercials use the ₹ box. | fixed 4b0238f |
| 15-89 | C | T/credits, Make paid | "Also give credit (optional)" with the unit only in the hint ("Rupees. | fixed 4b0238f |
| 15-90 | C | T/credits, choice lists | Two styles for nothing chosen: | fixed 4b0238f |
| 15-91 | C | Credits forms, Payments Contest, papers drawer Result, call check filt | In a native choice list the words start 17px in, 12 to 13 in a text box, and the browser's dark arrow nearly touches the right edge. | fixed by the shared kit, seen on the page |
| 15-92 | C | T/credits, Fix or adjust drawer | The list's first rule is 17px under the header's rule (two lines close together); at 1440 the words start 8px in from the drawer's title; choice title | fixed 8fdd4b7 |
| 15-94 | C | T/credits, Give credit | Opens with a six-line grey paragraph. | fixed 4b0238f |
| 15-95 | C | T/credits, End trial and Make paid | The same place in the same drawer holds a white button in one form and a filled one in the other. | fixed 4b0238f |
| 15-97 | C | T/commercials terms drawer; Balances drawer | The ₹ box is 256px wide where its neighbours are 324 (255 of 342 on a phone). | fixed 2ab4f9c |
| 15-98 | C | T/commercials, terms drawer | "AI model surcharge (₹ / minute)" is a plain box though "Spend ceiling" has the ₹ box. | fixed 4b0238f |
| 15-99 | C | T/commercials, terms drawer | Day and time are stacked at 1440 and side by side at 375, the wrong way round. | fixed 4b0238f |
| 15-100 | C | T/commercials, terms drawer | Three grey paragraphs around the form. | fixed 4b0238f |
| 15-101 | C | T/commercials, platform fee | Errors are put inside a row of buttons, so a long refusal is squeezed into a narrow column. | fixed 4b0238f |
| 15-102 | C | T/spend, Recompute | Asks for a typed word though it only checks the cap again. | founder: may the typed word on Recompute the cap go, as it only checks the cap again |
| 15-103 | C | /admin/balances, service drawer | Two saves near each other with different looks and words ("Save", then "Save levels"), and a "Close" button beside the ×. | fixed 2ab4f9c |
| 15-104 | C | /admin/balances, service drawer | 32px of empty space under Save before the next rule, 20 elsewhere. | fixed 2ab4f9c |
| 15-105 | C | /admin/balances, service drawer, set-up | The address sits at the top of a box made taller by the copy button: | fixed 2ab4f9c |
| 15-106 | C | /admin/balances, service drawer, 375 | Six facts take a label line and a value line each (70px a row), so the form starts 620px down. | fixed 2ab4f9c |
| 15-109 | C | /admin/calling-numbers, 375 and 1024 | Date box 256px wide, Reference 309 (at 1024, 256 and 326). | fixed a5b2aae |
| 15-110 | C | /admin/calling-numbers | 31px empty under Mark filed, 18 over the first words. | fixed a5b2aae |
| 15-111 | C | /admin/calling-numbers | Tick boxes are 16px in rows 26px apart, 22 to 24 high on the right column. | fixed a5b2aae |
| 15-112 | C | New numbers papers drawer | "Open" buttons sit on the right edge while copy icons stop 7 to 8px short of it. | fixed 2d70f3b |
| 15-113 | C | New numbers papers drawer | Facts have a rule between rows; the papers list right under them has none, so it looks like one list that changes style. | fixed 2d70f3b |
| 15-114 | C | /admin/qa-sampling/<id>, after a failed save | The red notice opens above the question, far from the button pressed (about 330px at 1440), and pushes the choices down. | fixed 89ac65a |
| 15-115 | C | /admin/qa-sampling/<id>, after a failed save | The green "Try again" button carries a red outline, red on green. | fixed by the shared kit, seen on the page |
| 15-116 | C | /admin/qa-sampling/<id> | The round choice marks are not level with their word; hints are 12px. | fixed by the shared kit, seen on the page |
| 15-117 | C | T/credits, Re-price a lot | "choose a lot first" is lower case in typewriter letters inside the confirm box, and "Type the lot's id from above" stays under it before a lot is cho | founder: the override stays as it was |
| 15-118 | C | /admin/payments, Contest | The line by the button asks only for "at least 10 characters" though a file is needed too, so the button stays off after writing without a clear reaso | fixed 4505fd9 |
| 15-119 | C | /admin/payments, Contest | The form is a tinted box with a dashed box inside it, inside the white panel: | fixed 4505fd9 |
| 15-120 | C | /admin/payments, Recent payments | Each row leads with the payment's machine id in typewriter letters; the client's name is not shown, only "Open client". | fixed 4505fd9 |
| 15-121 | C | T/credits head, T/invoice head, error screen | The main button is 37px high beside a 35px white button or month box. | fixed by the shared kit, seen on the page |
| 15-123 | C | /admin/new-numbers | Row buttons are 28px high, "Write to all 2" is 30. | fixed a5b2aae |
| 15-124 | C | /admin/new-numbers | Only 16px and no rule between the "Write to all" row and the first client, so it reads as part of that client. | fixed a5b2aae |
| 15-125 | C | "Details", "Save", "Check now", "Set it up" (Balances), "Mark filed" ( | Buttons are wider than their words: | fixed by the shared kit, seen on the page |
| 15-128 | C | /admin/payments, Contest, 375 | Cancel and send buttons are stacked with different widths. | fixed 4505fd9 |
| 15-130 | C | /admin/spend, Voice cost model fold | Its title is 15px and its line 12px, beside fold panels at 17 and 13.5. | fixed 29bbe65 |
| 15-132 | C | /admin/balances "See the message", 375 | The press area is 20px high. | fixed 2ab4f9c |
| 15-133 | C | T/spend and T/commercials folds, open | What opens starts under the chevron (308), not under the title (336). | fixed 2ef12c8 |
| 15-134 | C | T/spend, Every cost | A bordered table card inside the fold's panel: | fixed 2ef12c8 |
| 15-135 | C | T/credits row menus | The ••• dots stop about 10px short of the right edge that every other column and the head "Actions" meet. | fixed fcd606e2f |
| 15-136 | C | T/credits cards, 375 | The menu takes a whole row labelled "Actions" (about 50px) in every card, history and lots. | fixed by the shared kit, seen on the page |
| 15-137 | C | T/credits wallet history | Round filter pills where every other page uses the joined switch; on a phone "Adjustments" is cut at the edge and Refund and Given are out of sight. | fixed 526b68ce0 |
| 15-138 | C | T/credits filters | "Refund" is singular beside "Payments" and "Adjustments". | fixed 4b0238f |
| 15-139 | C | T/credits, trial running, 1440 | "Set new terms" and "End trial" drop to a line under the title in the 372px column, while "Start trial" stays at the right. | fixed 4b0238f |
| 15-140 | C | /admin/balances, no services | "Services appear here once their keys are saved." gives no way to go and save a key. | fixed 2ab4f9c |
| 15-141 | C | T/ sub-tabs, 1440 and 375 | The chosen "Credits" chip hangs 12px left of the page's edge, over the margin; other chips do not. | fixed 925c48a |
| 15-142 | C | T/ main tabs, 375 | The strip opens scrolled so that "Overview" is cut to "v". | fixed 925c48a |
| 15-143 | C | /admin/payments, Reconciliation, 1440 | The button's foot is 3px above the line under the title (452 and 455); on the right it touches the words' space. | fixed 4505fd9 |
| 15-144 | C | /admin/payments, Reconciliation, 375 | Only 8px between title and button; other panels have 12 or more. | fixed 4505fd9 |
| 15-146 | C | /admin/payments, Recent payments, loaded | 34px under the title before the list, 12 elsewhere. | fixed 4505fd9 |
| 15-148 | C | /admin/payments, set-up, 375 | The copy icon floats alone with about 50px of empty space. | fixed 4505fd9 |
| 15-149 | C | /admin/balances, 1440 | "WhatsApp set-up" has 98px empty at its foot (22 at its head) to match the taller "Warn me". | fixed 2ab4f9c |
| 15-150 | C | /admin/balances, 1440, large list | The service name has a 400px empty column while Left is squeezed to three lines. | fixed 2ab4f9c |
| 15-151 | C | /admin/balances, services at 1024 | "If it runs out" moves under the name and wraps to "every call" / "stops", the same words on every row. | fixed 2ab4f9c |
| 15-152 | C | /admin/balances "Not in use", open, 375 | 45px empty under the last row, 20 above the first words. | fixed 2ab4f9c |
| 15-153 | C | T/credits, Credit lots open, 375 | 82px empty under the last row, 18 above the first. | fixed 89b5e186f |
| 15-154 | C | /admin/balances, Warn me, 1440 and 375 | "Not set up" stands at the right at 1440 and on its own line under the text at 375, while Email's switch stays at the right. | fixed 2ab4f9c |
| 15-155 | C | /admin/calling-numbers, 375 | With a long client name the "2 to file" pill drops to its own line; also 12px only between title block and list. | fixed a5b2aae |
| 15-156 | C | /admin/calling-numbers, warning | The amber notice stands on the page tint with no panel; the same kind on Balances is in a white panel. | fixed a5b2aae |
| 15-157 | C | T/commercials, platform fee | About 40px between "Waive the fee" and "Moved from…", and no rule closing the folds above. | fixed 4b0238f |
| 15-158 | C | T/spend, Spend cap | 50px between the last row and "Recompute the cap". | fixed 2ef12c8 |
| 15-159 | C | T/invoice, 1440 | The sheet stops at 768px and leaves 353px empty at its right, while the head's buttons go to the edge. | fixed 83837e2 |
| 15-160 | C | T/invoice, 375 | The sheet keeps 32px padding on a phone, leaving 279px for the figures. | fixed 83837e2 |
| 15-161 | C | T/invoice foot, 1440 | "(9 minutes included in" / "plan)." wraps with plenty of room at its side. | fixed 7344f54 |
| 15-162 | C | T/invoice, look | Navy table head, blue-grey boxes with 4px corners and capitals: | fixed 7344f54 |
| 15-163 | C | /admin/qa-sampling, 375 | "Outbound ·" / "1:37" ends a line with a hanging dot; the client band stacks when the name is long; "More filters" stands alone in a 44px row; the Sho | fixed 89ac65a |
| 15-164 | C | /admin/qa-sampling | Bands of tint inside the white panel, one for every client, though each has one or two calls: | fixed 89ac65a |
| 15-165 | C | /admin/qa-sampling, 1440 | About 32px empty under a row's words before the next band, about 11 above them. | fixed 89ac65a |
| 15-166 | C | /admin/qa-sampling, More filters open | Verdict and Week boxes (249px) do not line up with Client (241) and Show above; Verdict is off and only says "Not reviewed yet". | fixed 89ac65a |
| 15-167 | C | /admin/qa-sampling/<id>, 375 | The ⓘ at the foot of the transcript falls alone on a new line. | fixed 89ac65a |
| 15-168 | C | /admin/qa-sampling, T/spend agents | Agents' initials are 11px in a coloured square; in call checks the square is grey. | fixed by the shared kit, seen on the page |
| 15-169 | C | T/credits, trial panel | The notice holds five lines of facts and a fold, all inside an edged note; the figure for our cost is 13.5px. | fixed ff8c75bf7 |
| 15-174 | C | Balances, Money board, Calling numbers, failed | Four lines for one failure: | fixed 4505fd9 |
| 15-175 | C | /admin/payments, failed | "Show resolved disputes" and the ⓘ stay on a list that is not there. | fixed 4505fd9 |
| 15-176 | C | /admin/qa-sampling/<id>, failed | "This call did not load. | fixed 89ac65a |
| 15-177 | C | Balances, Payments and others | Small shared faults seen here too: | fixed by the shared kit, seen on the page |
| 16-24 | C | numbers rows | "Answered by" is said three ways in a row (sentence, label, select). | fixed 56a5b24 |
| 16-25 | C | numbers, 1440 | The side column runs about 580px past the list, leaving the left empty; more so with no numbers. | fixed 56a5b24 |
| 16-26 | C | numbers, limited permission | "Answered by" selects look exactly like live ones though they are off. | fixed f6de1cf |
| 16-27 | C | add a number | The first switch has no visible name ("Our own call loop / Bolna"), nor does "One we have / Buy a new one". | fixed 56a5b24 |
| 16-28 | C | setting rows, 375 | When a name wraps, ⓘ floats at the far right between the lines and "Change" sits 11px below the first line. | fixed 8fdd4b7ed |
| 16-29 | C | section menu | The chosen link's tint hangs 12px outside the page edge; on a phone it starts 4px from the screen edge. | fixed 925c48a |
| 16-30 | C | KYC, language model, numbers, script | Six hand-made fact lists: | fixed 5a4bd14 |
| 16-31 | C | before their first call | The browser's own "Details" triangle, 57x20px on a phone. | fixed 8baa9ac |
| 16-32 | C | overview, What is wrong now | Each reason is 20 to 30 words, four lines at 1440. | fixed aaf5633 |
| 16-33 | C | overview | "Record a payment" twice and "View as client" twice; Quick actions only repeats links. | fixed aaf5633 |
| 16-34 | C | overview, knowledge | Three looks for three actions in one row (green words, red words, 30px bordered button). | fixed aaf5633 |
| 16-35 | C | overview, business examples, 375 | Each question takes about 123px with "No Why?" on its own line; 45px under the last row against 18. | fixed 780c363cd |
| 16-36 | C | script, history | The version callers hear now also offers "Roll back to this" while a change waits; Undo is the right action there. | fixed 5a4bd14 |
| 16-37 | C | script | Save sits in the middle right with its sentence after it; every other form here has Save at the left. | fixed 5a4bd14 |
| 16-38 | C | prompt, wording | Menu "A/B test", card "Script test"; "Arm", "the control", "tokens", "The voice platform holds this", "What the voice platform was confirmed to be run | fixed 5a4bd14 |
| 16-39 | C | prompt, limited permission | The same refusal is printed in each card of the page (twice on Live). | fixed 5a4bd14 |
| 16-40 | C | lead details | "Replace on 0" as a button name before anything is ticked. | fixed 3715999 |
| 16-41 | C | business details | "Nothing has changed yet." always shows in warning colour on an untouched form. | fixed c6af491 |
| 16-42 | C | buttons and fields side by side | Main button 37px beside a bordered 35px ("Save names / Cancel", "Replace / Close") or a small 30px ("Apply to live calls / Undo"). | fixed 2a4293d |
| 16-43 | C | agents, none yet | The empty page has no next step and still offers "Check what would move" with nothing to move. | fixed 9a92315 |
| 16-44 | C | KYC, Require DigiLocker | A reason typed with a full stop shows two: | fixed eac58e8 |
| 16-47 | C | overview, KnowledgeQueue | Approve acts on one press while Reject asks for a reason. | fixed aaf5633 |
| 16-48 | C | language model, set elsewhere | "Clear it" acts on one press; in the code this view has no success line of its own (the per-account view has one), so the row simply disappears. | fixed 73ff416 |
| 16-49 | C | language model, set elsewhere | About 30px empty under the last button against 18 at the top; the page line promises "what it costs" but the page shows no cost; two bordered buttons  | fixed 73ff416 |
| 16-50 | C | language model, per account | Before anything is chosen the page already shows the billing warning, "This will record" with "the same per-minute price as now", an open confirmation | fixed 73ff416 |
| 16-51 | C | language model, per account | "This will record" is a list of half sentences: | fixed 73ff416 |
| 16-52 | C | language model, per account | The chosen row's tint hangs 8px outside the words' edge on both sides. | fixed 73ff416 |
| 16-53 | C | section menu, keyboard focus, all widths | The green focus frame around a first-row tab is cut: | fixed 936a1da |
| 16-54 | C | Account pages, 1024 (Business details, Call handling) | The seven Account links do not fit: | fixed 936a1da |
| 16-55 | C | prompt, below 1024 | The third menu uses fully round pills while the row above it uses 6px corners, so two menus of the same kind look different one under the other. | fixed 1ffda65 |
| 16-56 | C | prompt, all parts | The part's name is said three times: | fixed 5a4bd14 |
| 16-57 | C | prompt, Live | Button heights 37 and 30 side by side (Apply to live calls, Undo); the third, "Check the voice platform now", is 30 on its own. | fixed 5a4bd14 |
| 16-58 | C | prompt, Live | With no change waiting the card still shows an amber "Callers still hear the previous version" when the server sends a reason, and "No changes waiting | fixed 5a4bd14 |
| 16-59 | C | prompt, call handling | Raw seconds: | fixed 5a4bd14 |
| 16-60 | C | prompt, call handling | "Give callers time" uses a bordered "Turn on" button in a list where every other row has a "Change" link. | fixed 5a4bd14 |
| 16-61 | C | prompt, call handling | "Your agent speaks as soon as the call connects." (client's voice again, see 17); the same setting's source is named two ways, "WHYB Voice default" an | fixed 5a4bd14 |
| 16-62 | C | prompt, Voice, 1440 | Voice cards are one narrow column of 420px in an 848px card, with half the card empty; "2 of 2 voices can be chosen today." says nothing when all can. | fixed 197449f |
| 16-63 | C | prompt, Voice | When the voice callers hear is not on the shelf (or is no longer offered), no card is marked and nothing says why. | fixed 197449f |
| 16-64 | C | prompt, Voice | Current voice said three times in one block: | fixed 5a4bd14 |
| 16-65 | C | prompt, What it is told | The folds are in two lists with an unexplained larger gap between "Truthful answers" and "First words". | fixed 1ffda65 |
| 16-66 | C | prompt, What it is told | Times end in "IST" here ("25 Oct, 09:30 am IST") and nowhere else on these pages. | fixed 5a4bd14 |
| 16-67 | C | prompt, A/B test | Column names "Arm", "Dialled (outbound)", "Rate (95% range)" and the line "Gap between the arms: | fixed 5a4bd14 |
| 16-68 | C | numbers, Calls at once, Change | The editor for "Limit" opens under "Account ceiling", the next row, not under the row whose Change was pressed. | fixed 56a5b24 |
| 16-69 | C | numbers, Calls at once | "11 at once; other clients hold up to 28" is hard to follow: | fixed 56a5b24 |
| 16-70 | C | numbers, Buy confirm | The dialog names the number but not the client it is bought for; "If it fails, check this client's numbers before you try again" is shown before anyth | fixed 56a5b24 |
| 16-71 | C | numbers, Existing number | "Forwarding: | fixed 56a5b24 |
| 16-72 | C | numbers, 375 | Number rows are 165 to 210px high for one number, so three numbers fill the screen. | fixed c24e32299 |
| 16-73 | C | agents, 375 | In "Move agents onto their lines and campaigns" the ⓘ stands alone at the far right, centred between two title lines. | fixed c44e8e3 |
| 16-74 | C | agents, before first call, lead details | Section titles name our tidy-up in our words: | fixed 9a92315 |
| 16-75 | C | overview, holds card, 375 | The ⓘ after "Identity (KYC) Not verified" drops alone onto a second line. | fixed c44e8e3 |
| 16-76 | C | overview, reject a document | The whole explanation is a red paragraph of 26 words, and "Write the reason in your own words first" is already red before anything was typed. | fixed aaf5633 |
| 16-77 | C | overview, reject a document | Reject… becomes "Cancel reject" (longer), so the three controls move sideways and no longer line up with the rows below. | fixed aaf5633 |
| 16-78 | C | overview, preview of a document | "#1 … (39 chars)" is storage talk. | fixed aaf5633 |
| 16-79 | C | overview, Cost and margin | Pip's ₹1,273.17 and the month's ₹4,775.68 are each shown twice in one card. | fixed aaf5633 |
| 16-80 | C | overview, Cost and margin | "Cost by overage rung" and "the AI we absorb" are our words. | fixed aaf5633 |
| 16-81 | C | overview, business examples | "No Why?" reads as one phrase; the closed answer, the link and the select say the same thing three ways in one row, for six rows. | fixed aaf5633 |
| 16-82 | C | overview, credit figures | Four figures in a row with two sizes (26px and 17px for the date) and a link under only one of them, so the bottoms do not line up. | fixed aaf5633 |
| 16-83 | C | overview, last calls | An unfinished call shows "incoming · —"; direction words start small. | fixed aaf5633 |
| 16-84 | C | overview, business type, 375 | Suggest again, the select and Confirm are three different widths, one under another. | fixed aaf5633 |
| 16-85 | C | overview, closed account (patched) | A closed client still shows "Pause the account", a filled "Record a payment", and "Business type not confirmed" to answer. | fixed 5c82fe7 |
| 16-86 | C | KYC, after a refused decision | The pressed button changes its name from Reject to "Try again" with a red edge, so beside Approve it no longer says what it will do. | fixed eac58e8 |
| 16-87 | C | KYC, our identity check | The ⓘ text is one 27-word sentence in our words ("re-recording is what happens on every re-verification, and moving off verified clears the verificati | fixed eac58e8 |
| 16-88 | C | KYC | Page title "Identity verification (KYC)" but the menu says "Identity & approval". | fixed eac58e8 |
| 16-89 | C | KYC, no-permission and document review | The PAN tick box is the browser's own small box, 13px at 1440. | fixed eac58e8 |
| 16-90 | C | before their first call | Next step links are plain text of the same weight as the reason above them when no screen is known; three chips in three colours all read "1 of 3". | fixed 8baa9ac |
| 16-91 | C | before their first call and call handling | Page name and menu name differ in the assistant's own title: | fixed 8baa9ac |
| 16-92 | C | call handling, 1440 | Seven rows repeat "WHYB Voice default" as the hint; one of them runs it into a sentence ("How long before your agent fills a slow answer. | fixed eb147e4 |
| 16-93 | C | lead details | The page line is 29 words in five sentences ("Every call becomes a lead. | fixed d97f0ad |
| 16-94 | C | lead details, Always captured | Each detail shows its name twice, one under the other, when it was never renamed. | fixed 3715999 |
| 16-95 | C | lead details, 375 | "Why?" is a 32x16px touch target; "Collapse all / Expand all" shows above a single line. | fixed 3715999 |
| 16-96 | C | call handling, saving two rows quickly | "Waiting for your other change to save." and the client words of 17 come from a piece shared with the client console. | fixed eb147e4 |
| 16-97 | C | business details, business profile | "0 (0 of 0 asked for its type)", "8 of 8 steps answered or skipped", "1 of 7 days answered" are counts with no meaning for the reader. | fixed c6af491 |
| 16-98 | C | business details, address changed, 375 | The confirm box comes after Business type, two fields below the address it confirms, and the example text inside is the exact phrase, so the empty box | fixed c6af491 |
| 16-99 | C | header, all pages | Meta lines at 13px run together: | fixed 936a1da |
| 16-100 | C | all pages, 375 | The dark Pip button sits on the last card's lower right edge or just under it, over the page's last line on long pages. | fixed 9122e81 |
| 17-28 | C | Dialog and drawer footers, 1440. Measured | Cancel is 35px high and the main button 37px beside it. | fixed 639b33b |
| 17-29 | C | People, 1440 and 1024. Measured | Role list 35px beside "Remove access" 30px, on every row. | fixed 639b33b |
| 17-30 | C | alerts and healer; read-only on dnc, people, alerts, healer and whatsa | Notices lie bare on the tinted background (healer: | fixed bdaffdd |
| 17-31 | C | feature-flags, all widths. Measured | The fold's own bottom line stands 18px above the panel's edge, two lines close together: | fixed 8574bcc |
| 17-32 | C | feature-flags, all widths. Seen | The machine name is said twice ("caller_memory", "Change caller_memory") and the state up to three times (chip, Platform default, In effect); the plai | fixed 8574bcc |
| 17-33 | C | feature-flags, 1440. Measured | The three facts stand about 365px apart, so the eye has to travel to compare them. | fixed 8574bcc |
| 17-34 | C | feature-flags hint, People WhatsApp title. Seen | The ⓘ sits 3 to 4px lower than the words beside it; on Members and Waiting to sign up it is level. | fixed 9507655 |
| 17-35 | C | closure, erased or erasing, 375. Measured | "What this erasure did not remove" is a browser triangle, not the kit's fold, and leaves 44px at the foot against 20px at the top. | fixed 5c82fe7 |
| 17-36 | C | lifecycle and dnd-scrub, save failed. Seen | The failure stands in its own panel away from the button that failed (on lifecycle under an unrelated sentence). | fixed f59b9c4 |
| 17-37 | C | People, WhatsApp alerts, all widths. Measured | Two stacked buttons of different widths (286 and 219px); on a phone neither fills the row though "Invite somebody" does. | fixed 9507655 |
| 17-38 | C | People, WhatsApp alerts. Measured | The hint under the field is 13.5px; every other hint is 12px. | fixed 9507655 |
| 17-39 | C | People, WhatsApp alerts. Code | Machine words can reach the screen: | fixed 9507655 |
| 17-40 | C | People, summary, all widths. Seen | It says one thing twice: | fixed 639b33b |
| 17-41 | C | People rows, large number. Seen | "1284 leads assigned" has no comma; the rest of the console groups figures. | fixed 639b33b |
| 17-42 | C | People, deactivated member, 375. Seen | The second line of "Deactivated platform-wide, so they / cannot sign in. | fixed edb5df7 |
| 17-43 | C | People, invite drawer after success. Code | The address and a live "Send the invitation" stay after it has been sent, so a second press sends a second one. | fixed 639b33b |
| 17-44 | C | People, invite drawer. Seen | A key icon on "Send the invitation"; the button that opened it shows a person, and sending again shows a paper plane. | fixed 639b33b |
| 17-45 | C | People, "Wrong address?" drawer opened from the row menu, 375. Seen | The drawer opens with a green ring round its close button. | fixed 44d9f5d |
| 17-46 | C | People, remove access. Seen | "Remove their access" (no undo) is a green main button; cancelling an invitation, which is easy to put right, is red. | fixed 639b33b |
| 17-47 | C | ops/maintenance active or draining; "Call it off" dialog. Seen | Red is also used for "End now and reopen the portals" and "Call it off", which bring service back. | fixed b02c799 |
| 17-48 | C | activity, touch | What "as the client" means is only in a hover tooltip, so a phone never shows it. | fixed 8baa9ac |
| 17-49 | C | People, touch | What each role may do is only in a hover tooltip on the list. | fixed 639b33b |
| 17-50 | C | activity, filter, all widths. Seen | The choices are in lower case ("everyone", "us", "the client", "automatic"); Alerts and the rest begin with a capital. | fixed 8baa9ac |
| 17-51 | C | activity, filter, 375. Seen | The last choice, "automatic", fades out at the right edge. | fixed 8baa9ac |
| 17-52 | C | activity, On column, 1024 and 375. Seen | The full 36-letter id breaks over two lines in every row and is most of what the row shows. | fixed 8baa9ac |
| 17-53 | C | activity, filter with no match. Seen | The small "Show everyone" sits under centred words in a panel whose content is otherwise at the left; the count also vanishes from the summary. | fixed 8baa9ac |
| 17-54 | C | closure, open and closed, 1440. Measured | The form is 666px wide and lifecycle's 576px inside panels 1,120px wide, so the right 40 to 50% is blank and the two sister pages do not line up. | fixed 5c82fe7 |
| 17-55 | C | closure, closed. Seen | The days left are said twice within 150px: | fixed 5c82fe7 |
| 17-56 | C | closure, "Reopen the account". Seen | The gap between icon and words is about 14px; "Invite somebody" has 8. | fixed 5c82fe7 |
| 17-57 | C | closure, erase. Seen | "the same string the API demands as a header, so a request cannot arrive from a screen that did not mean to send it" is written for a programmer. | fixed c1a5d8b |
| 17-58 | C | closure, erase, 375. Seen | The text to copy is 52 letters long, must be typed on a phone, and is cut inside its own box, so it cannot be checked. | fixed 5c82fe7 |
| 17-59 | C | lifecycle, closed client. Seen | The chip says "Churned", the panel under it "This account is closed", and the closing page "Closed". | fixed 5c82fe7 |
| 17-60 | C | lifecycle, all widths. Seen | The sentence with the link to Closing lies bare on the tinted background, between panels. | fixed 5c82fe7 |
| 17-61 | C | lifecycle, onboarding. Seen | The same "Onboarding" chip is a darker grey in the client header than beside the page title. | fixed 936a1da |
| 17-62 | C | Every text box with a hint under it (closure, lifecycle, wrong address | The hint stands about 15px under a text box and 6px under a one-line field, in the same form. | fixed 1ffda65 |
| 17-63 | C | dnd-scrub form, 1440 and 375. Measured | About 35px under the button against 20px over the title. | fixed fcd606e2f |
| 17-64 | C | Day and time fields, all widths. Measured | The time box stands 1px higher than the day box beside it, and so does its label. | fixed 4b0238f |
| 17-65 | C | dnd-scrub day and time, 375. Seen | Day and time stack, two short boxes with blank beside them; in the maintenance drawer they share a row. | fixed f1b4ac76f |
| 17-66 | C | dnd-scrub, campaign list, 375. Seen | The number of contacts is cut ("running · 24"), and with a long name the state is gone too. | fixed f59b9c4 |
| 17-67 | C | dnd-scrub form, all widths. Seen | `preference_scrub_runs`, a database table name, in the hint. | fixed f59b9c4 |
| 17-68 | C | dnd-scrub, reason why Record is off. Seen | The other forms put a short line beside the button; this one is a full notice with an amber bar, on arrival. | fixed f59b9c4 |
| 17-69 | C | ops/dnc, source words, all widths. Seen | Chips in lower case ("asked on call", "added by hand", "imported"). | fixed 7c5956e |
| 17-70 | C | ops/alerts, words, all widths. Seen | "not sent", "not emailed", "stopped 14 Dec" begin in lower case beside capitalised chips. | fixed bdaffdd |
| 17-71 | C | ops/dnc list head, all widths. Seen | "3 entries" repeats the summary ("3 numbers are never called"); on a phone it takes its own line. | fixed 3203a71 |
| 17-72 | C | ops/dnc and ops/alerts summary. Seen | The bold runs on over the verb ("3 numbers are never called", "0 alarms are still happening"); activity and people make only the figure bold. | fixed 3203a71 |
| 17-73 | C | ops/dnc search box, 375. Seen | "Find a number" is about 12px; what you type is 16px. | fixed 3203a71 |
| 17-74 | C | ops/dnc, above 500 rows with no match. Seen | "Clear search" and "Search every suppression" are two equal plain buttons of different widths (117 and 209px); the second is the one that answers the  | fixed 3203a71 |
| 17-75 | C | ops/dnc no match, 375 and 1440. Measured | 36px more under the last button (56 to 58px) than over the title (20 to 22px). | fixed c44e8e3 |
| 17-76 | C | ops/dnc suppress drawer, nothing typed. Seen | The dead button reads "Suppress 0 numbers platform-wide". | fixed 3203a71 |
| 17-77 | C | Phone cards on dnc, alerts and whatsapp, 375. Seen | The small grey lines under each title are heavier than the same lines on a computer. | fixed 1f95b27 |
| 17-78 | C | ops/alerts with nothing open. Seen | Zero is said five times: | fixed bdaffdd |
| 17-79 | C | ops/alerts "Still happening", 375. Seen | Three figures as two and one, with a hole beside "Noted". | fixed bdaffdd |
| 17-80 | C | ops/alerts drawer. Seen | The line under the title and the first and fifth rows repeat each other: | fixed bdaffdd |
| 17-81 | C | ops/alerts drawer, "Copy recording again". Code | The button is not turned off for an operator who may read but not act. | not a fault: reading an alarm and copying a recording again ask for the same right (ops:manage), so whoever can open the drawer may press it |
| 17-82 | C | ops/maintenance number stepper, 375. Measured | Minus, plus and the box are 42px high; the rule is 44. | fixed b09f6bc |
| 17-83 | C | ops/maintenance, scheduled, 1440. Seen | "Current window" holds only two buttons under a line, with 160px of blank below, while when it opens and what clients are told are in a side panel wit | fixed b02c799 |
| 17-84 | C | ops/maintenance, words. Seen | "Drain bound", "Drain deadline", "These numbers are a floor, not a total", `maintenance_voice_incomplete`. | fixed b932508 |
| 17-85 | C | ops/healer rows. Seen | The fold is called "Why?" right under the line that gives the reason; it holds steps, times and codes. | fixed bdaffdd |
| 17-86 | C | ops/healer, What Pip changed, 375. Seen | "Came back" drops under its title while "Repaired" and "Undone" stand at the right, though there is room for all. | fixed bdaffdd |
| 17-87 | C | ops/healer, What Pip can fix, 375. Seen | "Tells you only" stands at the right in two rows and on its own line in the third. | fixed bdaffdd |
| 17-88 | C | ops/healer summary, all widths. Seen | 35, 33 and 25 are bold, the 10 that wait is not. | fixed bdaffdd |
| 17-89 | C | ops/healer, broken. Seen | Three notices with the same words; the third, in the side column, has no title, so nobody can tell what failed. | fixed bdaffdd |
| 17-90 | C | ops/healer, refused operator. Code | The page still asks the server for data this person may not read, and would show its figures above the refusal if they came. | fixed bdaffdd |
| 17-91 | C | ops/healer, "Post" on the status page. Seen | Grey with no reason (it needs three letters), and about 31px under it against 20 at the top. | fixed 3d131f0 |
| 17-92 | C | ops/whatsapp, 1440. Seen | About 420px of blank under "New clients this week", beside a side column twice as tall. | fixed ebcd30f |
| 17-93 | C | ops/whatsapp, new clients. Seen | One figure three ways: | fixed ebcd30f |
| 17-94 | C | ops/whatsapp, no clients. Code | A bare line of text instead of the kit's empty state. | fixed ebcd30f |
| 17-95 | C | ops/whatsapp ⓘ texts. Seen in code | One says "Ops > Config > Integrations", two say "Platform configuration"; none is a link. | fixed ebcd30f |
| 17-96 | C | ops/whatsapp quality chip. Seen | The column is headed Quality and the chip says "Quality high". | fixed ebcd30f |
| 17-97 | C | ops/whatsapp callback address, 375. Seen | The address breaks in the middle of a word ("wha / tsapp"). | fixed ebcd30f |
| 17-98 | C | healer, feature-flags. Code | `font-medium` is used; the typeface has no 500 weight. | fixed 8574bcc |
| 17-99 | C | Avatars on People and healer rows. Measured | Initials are 11px, the smallest words on these pages. | fixed 1ffda65 |
| 17-100 | C | All seven client pages, 375. Measured (another auditor owns this frame | Name, credit, button, tabs and three wrapped rows of links put the page title 508px down an 812px screen. | fixed 936a1da |
| 17-101 | C | Client pages where the chosen link starts a row, 375 and 1024. Measure | The green chip starts 12px left of the text line (4px from the screen's edge on a phone). | fixed 936a1da |
| 17-102 | C | Client pages, 1024. Seen | "Closing the account" falls alone to a second row of links. | fixed 936a1da |
| 17-103 | C | ops/dnc, maintenance, whatsapp, 1440 and 1024. Seen | The chosen menu item is half or fully hidden behind the account box at the foot of the side menu. | fixed 9122e81 |
| 17-104 | C | Every page here, 1024 and 375. Seen | The round Pip button covers things until you scroll: | fixed 9122e81 |
| 18-46 | C | ops, broken | "See the error above." points at nothing | fixed 7c5956e |
| 18-47 | C | ops, 1440 / 375 | 763 words, 3272px (1025 words, 4651px with folds open; 5535px and 7669px on the phone) | fixed 7c5956e |
| 18-48 | C | ops | The summary under the title repeats the strip right below it | fixed 7c5956e |
| 18-49 | C | ops, 375 | The health panel comes before Outbound calling, so the halt button is one screen lower on the phone than on a computer | fixed 7c5956e |
| 18-50 | C | ops, 375 | The strip of five leaves one empty cell | fixed 7c5956e |
| 18-51 | C | ops > Stuck messages, 375 | Times break in the middle ("12 Dec, / 05:30 pm") in the table | fixed 7c5956e |
| 18-52 | C | ops, 375 | Placeholders of the reason boxes are cut | fixed 7c5956e |
| 18-53 | C | ops > Is the voice platform answering? | "Answering" is plain words where every other state is a chip | fixed 7c5956e |
| 18-54 | C | ops > Is the voice platform answering? | Unclear: | fixed 7c5956e |
| 18-55 | C | ops > What the voice platform is running | The information sign falls alone on its own line after the sentence | fixed 7c5956e |
| 18-56 | C | ops > What the voice platform is running | Two headings stacked for one thing ("What the voice platform is running" then "Configuration"), each with its own tip | fixed 7c5956e |
| 18-57 | C | ops > Slowdown, Outbound calling | A red-barred warning carries a grey triangle in Slowdown and a red one in Outbound calling and Stuck messages | fixed 7c5956e |
| 18-58 | C | ops > Slowdown | The switch button stays closed with no reason when the chosen mode is the current one | fixed 7c5956e |
| 18-59 | C | ops > Outbound calling | The 2px red top border curls down at the rounded corners | fixed 7c5956e |
| 18-60 | C | ops > Registration form | A red bar for a harmless sentence: | fixed 7c5956e |
| 18-61 | C | ops > Registration | Says one state three times: | fixed 7c5956e |
| 18-62 | C | ops > Registration, 375 | Record and Cancel fall on two lines with different widths (236 and 116) | fixed 7c5956e |
| 18-63 | C | ops > Carrier recordings, Pipecat Cloud | Raw ids are the main words; "241 s"; "since 13 Dec" in typewriter letters | fixed 7c5956e |
| 18-64 | C | ops > Pipecat Cloud | A 35px box beside a 30px button; typewriter values sit 2px low | fixed 7c5956e |
| 18-65 | C | ops > Pipecat Cloud | Five small groups of buttons (Save instances, Look at it, Test, Sync secret, Check the account, log lines) with no headings and uneven gaps | fixed 7c5956e |
| 18-66 | C | ops, config | Two fold looks inside one card: | fixed 1ffda65 |
| 18-67 | C | ops, config folds, 1440 | The hint beside a fold title sits 4px lower than the title (Phone and call loop, Not used by the current engine, Activity-log tamper check) | fixed c44e8e3 |
| 18-68 | C | ops, config folds, 375 | The hint starts under the arrow while the title starts 24px in; chip and tip float half way down | fixed 2bf4ed4 |
| 18-69 | C | all five areas | Notice titles use `font-medium`, a weight the font does not have, so they read as body text; 56 uses in ops top-level and engine files | not ours: the notice titles are fixed; the last 11 are in RateCardPanel.tsx, which another session owns (D-1182) |
| 18-70 | C | ops, config, engine: every select | Select words start 4px further in than box words, and the black system arrow sits almost on the edge | fixed 1ffda65 |
| 18-71 | C | config, every Change drawer (33 labels) | Titles read wrong: | fixed 7c5956e |
| 18-72 | C | config, voices: every change form, all widths | The example in the reason box is cut: | fixed 7c5956e |
| 18-73 | C | config, every change form | A chosen reason chip is written again in the box under it, so the reason stands twice | fixed 7c5956e |
| 18-74 | C | config, risky text setting | Typed confirmation is asked for a value that is not valid: | fixed 7c5956e |
| 18-75 | C | config, switch settings | The drawer to turn one thing on needs a control (On/Off), a warning and a reason, and "Off" is preselected as the "New value" though it is the value n | fixed 7c5956e |
| 18-76 | C | config, long text setting (Bolna addresses), 375 and 1440 | Several addresses in one single-line box, cut at the right | fixed 7c5956e |
| 18-77 | C | config, date setting | The box shows 11/17/2026 beside "Now: | fixed 7c5956e |
| 18-78 | C | config, reset dialog | Says one thing three times ("is removed and ... | fixed 7c5956e |
| 18-79 | C | config rows, 1440 | On locked rows the lock line is 2-3px higher than "Details Show"; the gap from label to description is 23 or 27 | fixed 7c5956e |
| 18-80 | C | config rows, 375 | Rows with "Reset to default" put both actions on their own line at the left; other rows put Change at the right of the value | fixed 7c5956e |
| 18-81 | C | config rows, Details | Opening Details moves the words: | fixed 7c5956e |
| 18-82 | C | config rows and engine steps, 1024, 1440 in the step list, and 375 | The stored reason is cut to one line; the rest is only in a hover title, out of reach by touch | fixed 7c5956e |
| 18-83 | C | config rows | Values in raw units: | fixed 7c5956e |
| 18-84 | C | config rows | Three words for nothing: | fixed 7c5956e |
| 18-85 | C | config, "Not set" filter | Heading says "Search results / Clear search" though nothing was searched | fixed 7c5956e |
| 18-86 | C | config, "Not set" filter | "9 settings in 2 sections and 1 section, panel or credential." | fixed 7c5956e |
| 18-87 | C | config, "Not set" filter | Two ways to clear stand side by side | fixed 7c5956e |
| 18-88 | C | config, status line, 375 | The turning sign floats beside the middle of three lines instead of the first | fixed 7c5956e |
| 18-89 | C | config, status line | "Configuration version 214" and "Applied to 11 of 26 live agents (28 retrying)... | fixed 7c5956e |
| 18-90 | C | config, 1440 | Collapse all / Expand all stand on their own row on the canvas, 60px of the page, on each section with folds | fixed 7c5956e |
| 18-91 | C | config > Vendor credentials | A panel with a heading and nothing in it (35px empty foot); the keys are in folds below | fixed 7c5956e |
| 18-92 | C | config > keys | The name is said twice, the second time as a code name (`plivo_auth_token`) | fixed 7c5956e |
| 18-93 | C | config > Install and Rotate a key | Cancel is at the top right, where Install was pressed; Install is at the bottom left | fixed 7c5956e |
| 18-94 | C | config > Install a key, 375 | Placeholder in typewriter letters is cut: | fixed 7c5956e |
| 18-95 | C | config > Install a key | "Saving sends a security alert." stands under the button, after the act | fixed 7c5956e |
| 18-96 | C | config > Key management | The typed question sits open on the page, and the grey REWRAP looks like a filled value; elsewhere the question comes in a dialog | fixed 7c5956e |
| 18-97 | C | every typed confirmation (HALT, NORMAL, REPLAY, RECORD, CONFIRM, REWRA | The box shows the very word to type as its placeholder, so it looks done | fixed 7c5956e |
| 18-98 | C | config > Server-only keys | Long, broken reasons: | fixed 7c5956e |
| 18-99 | C | config > Rate card | "Record a new card" is a text link; the same act beside it (Phone number price, Voice plan fee, Per-minute rates) is a bordered button | not ours: the one-price session owns the panel |
| 18-100 | C | config > Rate card | The list "2 of 2 rungs earn less than 20%" repeats the table above it; "rungs" is our word | not ours: the one-price session owns the panel |
| 18-101 | C | config > Rate card | Title "Rate card — six packs, two voices" counts what the table shows; prices carry four decimals ("₹5.0000") | not ours: the one-price session owns the panel |
| 18-102 | C | config > Rate card form | Boxes in one row stand at different heights: | not ours: the one-price session owns the panel |
| 18-103 | C | config > Rate card form | Raw date: | not ours: the one-price session owns the panel |
| 18-104 | C | config > Exchange rate | Recent publications: | fixed 7c5956e |
| 18-105 | C | config > Phone number price, Per-minute rates | The description sits 28px under the heading instead of joined to it; on the phone it stays while every other panel hides its own | fixed 7c5956e |
| 18-106 | C | config > Phone number price form | A red bar and a phone sign for plain information about billing | fixed 7c5956e |
| 18-107 | C | config > Per-minute rates, Fees and number rent | The form opens at the END of the list, not under the row whose button was pressed; it is headed only by the row name | fixed 7c5956e |
| 18-108 | C | config > Per-minute rates, language models | Three words for one act: | fixed 7c5956e |
| 18-109 | C | config, all inline forms (rate, figure, price, fee, attestation, key) | Main button at the left and Cancel at its right; dialogs and drawers have them the other way round. | fixed 7c5956e |
| 18-110 | C | config > Voice plan fee, 375 | The Correct button falls between the title and the facts it corrects; Record and Cancel stack at different widths | fixed 7c5956e |
| 18-111 | C | config > Model prices and data use | "Update price" is a text link, "Update attestation" a bordered button with a shield | fixed 7c5956e |
| 18-112 | C | config > Model prices and data use | Verdicts have three looks (coloured words with a sign, a barred notice, a second coloured line) and say the same thing twice ("Pip may run here" / "Pi | fixed 7c5956e |
| 18-113 | C | config > Model prices and data use | Values start at x 348, 293, 260, 295 and 491 in lists that follow each other | fixed 7c5956e |
| 18-114 | C | config > Model prices, 375 | The verdict is at the right in some rows and on its own line in others | fixed 7c5956e |
| 18-115 | C | config > Model prices | Model code names in typewriter letters are the row titles; the plain name exists elsewhere ("Gemini 2.5 Flash Lite") | fixed 7c5956e |
| 18-116 | C | config > data use | "What you are attesting", "leg", "free-tier terms", "Attested": | fixed 7c5956e |
| 18-117 | C | config, voices, engine: buttons that show progress | Buttons are 103-163px wide with about 25px each side (Check, Cancel 116, Record a new rate 153, Record a new figure 163, Go back to Sarvam 160, Resume | fixed 639b33b |
| 18-118 | C | engine, 375: Check, Set up, Record a new rate, Look at it | Small buttons grow to 44px but keep 12px words beside 15px ones | fixed 1ffda65d0 |
| 18-119 | C | engine | Grammar: | fixed f909ef5 |
| 18-120 | C | engine > progress panel | Chip "Finished" in amber beside "8 of 12 agents moved": | fixed f909ef5 |
| 18-121 | C | engine > progress panel | The bar stops at 448px while the panel is 687 wide, and the percent is typewriter letters | fixed f909ef5 |
| 18-122 | C | engine > progress panel, paused | Resume is outline, so a paused switch has no main action | fixed f909ef5 |
| 18-123 | C | engine > progress panel | "Go back to Bolna" is closed and its reason stands a line below, not beside it | fixed f909ef5 |
| 18-124 | C | engine > agents not moved | Reason and time run together: | fixed f909ef5 |
| 18-125 | C | engine > In use panel | The green "Next" band sticks out 12px past the panel's words on both sides | fixed f66cd78ea |
| 18-126 | C | engine, Other engines | "Switch to this" does not name the engine; "Open" beside it does not say what opens | fixed f909ef5 |
| 18-127 | C | engine, Switch drawer; engine/pipecat, Move calls drawer | The main button is closed and nothing says why (a reason of three letters is needed) | fixed f909ef5 |
| 18-128 | C | engine, page title chip, 1440 | The grey chip ("1 of 3 done") nearly vanishes on the tinted canvas | fixed a51f5ea |
| 18-129 | C | engine/pipecat and /bolna, every step row, 1440 | The title sits 5px above the middle of its chip and button (258 against 263), the round mark between them (260) | fixed f909ef5 |
| 18-130 | C | engine/pipecat and /bolna, step rows, 1440 | Chips start at x 591, 611, 615 or 618 and buttons are 57, 58 or 63 wide: | fixed f909ef5 |
| 18-131 | C | engine/pipecat and /bolna, opened step | The gap from the step row to its content differs: | fixed f909ef5 |
| 18-132 | C | engine/pipecat and /bolna, opened by a link | A thick green ring stays round the step row on arrival, touching the words under it | fixed f909ef5 |
| 18-133 | C | engine/bolna > Account key | Two lines 25px apart under the last setting: | fixed f909ef5 |
| 18-134 | C | engine/pipecat, opened steps | About 40px empty at the foot (When to warn us, Rates, Read the list again), 44px at the end of the panel | fixed f909ef5 |
| 18-135 | C | engine/pipecat > Where our call loop runs, loading | Twelve grey bars, 470px tall, for one list | fixed f909ef5 |
| 18-136 | C | engine/pipecat > Where our call loop runs | The longest step: | fixed f909ef5 |
| 18-137 | C | engine/pipecat > Clear voices | Switches start 4px in from the label and play buttons end 4px before the edge; "female, speaks every language" in small letters | fixed f909ef5 |
| 18-138 | C | engine/pipecat > Clear voices | A list scrolls inside the page (max height 384px) | fixed f909ef5 |
| 18-139 | C | engine/bolna > Try it with one agent | "Move this agent" is closed with no reason; three sentences before the list | fixed f909ef5 |
| 18-140 | C | engine/[engine] > last side card | "Still recorded here / This engine is gone" does not say what the button does | fixed f909ef5 |
| 18-141 | C | engine/bolna with no steps | An empty 38px white strip where the steps should be. | fixed 2ae87ef51 |
| 18-142 | C | voices, set-up cards | Still "Before Gnani voices can be switched on" with a progress bar after the chip says On (Koyal, Mayna the same) | fixed 9215087 |
| 18-143 | C | voices, set-up cards | The list heading is the same 17px as the card title above it | fixed c44e8e3 |
| 18-144 | C | voices, set-up cards, 375 | "3 of 5 done" breaks in two and its arrow shrinks to about 8px | fixed c44e8e3 |
| 18-145 | C | voices, set-up cards | Two words for one act: | fixed 9215087 |
| 18-146 | C | voices > Studio card | "Press Refresh at the top of this page." is an instruction where the other steps have a button | fixed 9215087 |
| 18-147 | C | voices > Mayna | Raw language codes: | fixed 9215087 |
| 18-148 | C | voices > set-up cards | "₹1459.92" without the Indian comma | fixed 736b467 |
| 18-149 | C | voices > Test accounts drawer | Client cards are chosen by pressing but show no tick box until chosen; each repeats the client's web name ("sri-clinic") | fixed 7c5956e |
| 18-150 | C | voices, voice comparison, drawers | Outline buttons are 35px, filled 37px, side by side (Refresh/Add voices, Cancel/Add, Cancel/Save, Keep editing/Discard) | fixed fdead54 |
| 18-151 | C | voices, header | The information sign stands between Refresh and Add voices as if it were a third button | fixed 9215087 |
| 18-152 | C | voices, header | Two sentences say the same: | fixed 9215087 |
| 18-153 | C | voices, list header | Three counts in a line of dots: | fixed 9215087 |
| 18-154 | C | voices, list | Switches end 12px before the column edge under a right-aligned "Offered" | fixed 1ffda65 |
| 18-155 | C | voices, list, More filters open, 1024 and 1440 | The search box is centred between two rows of chips (193-228 against 178-208) | fixed c7f714aab |
| 18-156 | C | voices, list, filters | Filter selects are 27px beside 30px chips; on the phone their words are 16px beside 12px chips | fixed c7f714aab |
| 18-157 | C | voices, list | "2 of 3 voices" with no word that archived ones are hidden | fixed 9215087 |
| 18-158 | C | voices, list | An empty dashed circle stands for "no preview" and says nothing; on the phone a chip says it as well | fixed 9215087 |
| 18-159 | C | voices, list, a switch that failed | The error opens inside the name column: | fixed 9215087 |
| 18-160 | C | voices, list, long name, 375 | The small arrow after a three-line name floats at the right, far from the words | fixed 9215087 |
| 18-161 | C | voices, list, 375 | The round assistant button covers the switch of the row at the bottom of the window (also the last text of other screens here) | fixed 9122e8178 |
| 18-162 | C | voices, 375 | The page is 7818px with 34 voices, and the set-up cards come after the list | fixed 9215087 |
| 18-163 | C | voices, voice drawer | Headings say things twice: | fixed 9215087 |
| 18-164 | C | voices, voice drawer | 49px from a heading to its first row in two sections, 34 in the others | fixed 9215087 |
| 18-165 | C | voices, voice drawer | Save name and Save tags are both filled when both are open | fixed 9215087 |
| 18-166 | C | voices, voice drawer | While editing, Gender has no visible label | fixed 9215087 |
| 18-167 | C | voices, voice drawer | "Not in use across every client." is said under a list of agents, and reads oddly alone | fixed 9215087 |
| 18-168 | C | voices, voice drawer, preview box | Says upload three ways: | fixed 9215087 |
| 18-169 | C | voices, Add voices drawer | Two lines 17px apart between "Find a voice by its id" and the list | fixed 9215087 |
| 18-170 | C | voices, Add voices drawer | "6 of 6 voices you can add · 1 more are in bands we do not sell" | fixed 9215087 |
| 18-171 | C | voices, Add voices drawer, failed add | Two messages, amber then red, for one failure | fixed 9215087 |
| 18-172 | C | config, engine, voices: errors after a press | The error appears in three places: | fixed 7c5956e |
| 18-173 | C | voice comparison | Set-up as sentences ("Sarvam voices ready: | fixed 607dcf9 |
| 18-174 | C | voice comparison, list | A long title pushes Open to its own line at the left | fixed 607dcf9 |
| 18-175 | C | voice comparison, list | "finished" is a plain small word in a line of dots | fixed 607dcf9 |
| 18-176 | C | voice comparison, results | Provider figures are sentences above a table that could hold them; number columns are left aligned; headings are heavier than in other lists | fixed 607dcf9 |
| 18-177 | C | voice comparison, results, 375 | Preferred and Made in are cut off at the right | fixed 607dcf9 |
| 18-178 | C | voice comparison, a round and New round | Small system radios and ticks (about 13px) instead of the kit's; the ticks stand at the middle of a two-line name | fixed 607dcf9 |
| 18-179 | C | voice comparison, a round | Rated pairs are grey like closed buttons, though they can be opened again | fixed 607dcf9 |
| 18-180 | C | voice comparison, New round | "· female" in small letters | fixed 607dcf9 |
| 18-181 | C | voice comparison, a round | "Rate every pair first" stands 34px under its button; elsewhere 6 | fixed 607dcf9 |
| 18-182 | C | voice comparison, a round, 375 | 36 pair buttons of 44px fill 300px between Save and Finish | fixed 607dcf9 |
| 18-183 | C | voice comparison, results | The header button sits 5px higher than the panel padding (241 against 246) | fixed 607dcf9 |
| 18-184 | C | voices, voice comparison, no permission | The refusal is one bare line on an empty canvas; config words it another way ("Your admin account cannot see this") | fixed 607dcf9 |
| 19-28 | C | /admin/ops/how-agents-speak, /admin/ops/call-mistakes, review · deskto | Short buttons are wider than their neighbours for no visible reason. | fixed 639b33b |
| 19-29 | C | /admin/ops/call-mistakes (3 rows), /admin/ops/how-agents-speak forms,  | Buttons on one line differ in height: | fixed fdead54 |
| 19-30 | C | /admin/ops/how-agents-speak (4 folds), /admin/ops/reply-times (3 folds | The line beside a fold's title sits 3 px lower than the title: | fixed c44e8e3 |
| 19-31 | C | /admin/ops/how-agents-speak #words · every width | Add stands alone on a line of its own at the far right, under the filters: | fixed b0e95dc |
| 19-32 | C | /admin/ops/how-agents-speak #words, #sound · Add form open · every wid | The form has no edge below it: | fixed bef2ea6 |
| 19-33 | C | /admin/ops/how-agents-speak #words, #sound · Add form, empty · every w | Add is grey and says nothing about why. | fixed bef2ea6 |
| 19-34 | C | /admin/ops/how-agents-speak #words, #sound · every width | Unchecked words carry no tag; only a missing "Checked" and an extra Keep button tell them apart, though the filter above calls them "Not checked". | fixed bef2ea6 |
| 19-35 | C | /admin/ops/how-agents-speak #words, #sound, #listening · every width | Tags do not sit level with the words beside them: | fixed bef2ea6 |
| 19-36 | C | /admin/ops/how-agents-speak #lines · line being edited · 1440 | The tag jumps 12 px left when Edit is pressed: | fixed bef2ea6 |
| 19-37 | C | /admin/ops/how-agents-speak and the review · every width | Three names for one thing: | fixed bef2ea6 |
| 19-38 | C | /admin/ops/how-agents-speak and the review · Publish · every width | Two names for one thing: | fixed bef2ea6 |
| 19-39 | C | /admin/ops/how-agents-speak #listening · every width | Every waiting list wears two tags, "Needs your words" and "As shipped"; the second adds nothing beside the first. | fixed bef2ea6 |
| 19-40 | C | /admin/ops/how-agents-speak #listening · edit form · 1440 | Fields in one form have different widths: | fixed bef2ea6 |
| 19-41 | C | /admin/ops/how-agents-speak #listening · 375 · list preview | Patterns break in the middle of a word ("id / u", "t / arvata"). | fixed bef2ea6 |
| 19-42 | C | /admin/ops/how-agents-speak #sound · every width | The line of help under an inner title takes a row of its own and repeats the title ("Tags and fillers / Spoken tags and light fillers, used where they | fixed bef2ea6 |
| 19-43 | C | /admin/ops/how-agents-speak · 375 · Show the words in | The select is 304 px wide in a 343 px column, so its right edge lines up with nothing. | fixed bef2ea6 |
| 19-44 | C | /admin/ops/how-agents-speak #words, #sound · desktop | Tick boxes are 13 px with the browser's own blue when ticked, on a green page. | fixed bef2ea6 |
| 19-45 | C | review/te-IN · an answer that fails · 1440 and 375 | The buttons move under the hand. | fixed bef2ea6 |
| 19-46 | C | review/te-IN · every width | Prices read as a loose sentence that repeats the two button names: | fixed bef2ea6 |
| 19-47 | C | review/te-IN and the publish form | A price of 100 paise or more stays in paise ("2729952 paise" in the sample), without even a comma. | fixed bef2ea6 |
| 19-48 | C | review/te-IN · publish step · every width | The heading is "11 kept, 3 changed"; nothing on the card but the button says this is publishing. | fixed bef2ea6 |
| 19-49 | C | review/te-IN · publish step · every width | Publish and "Carry on, 7 left" are 37 px apart on two rows; when nothing is left the empty row still takes 20 px. | fixed bef2ea6 |
| 19-50 | C | review/te-IN · publish step, last check line | Published before runs two sentences together: | fixed bef2ea6 |
| 19-51 | C | review/te-IN · the "how the language is spoken" item · every width | The Telugu inside the English instruction is drawn in a different, thinner Telugu from every other item. | fixed 2a4293d |
| 19-52 | C | /admin/ops/call-mistakes · Waiting for you · every width | The line under the title is five figures joined by dots, wrapping to two lines: | fixed 762d486 |
| 19-53 | C | /admin/ops/call-mistakes · 375 · Waiting for you, Callers still hear t | On a phone the line under a panel's title goes behind an ⓘ, and here that line holds live figures (4 waiting for a person) or the rule that decides "L | fixed 762d486 |
| 19-54 | C | /admin/ops/call-mistakes · Waiting for you · every width | "Rules every agent has (3)" sits 32 px under the last ask's "What was tried", in the same style with no line between, so it reads as part of that ask. | fixed 762d486 |
| 19-55 | C | /admin/ops/call-mistakes · Rules every agent has open · 1440 | Take it out sits at 785 to 870 px, 517 px short of the right edge where the page's other row buttons are. | fixed 762d486 |
| 19-56 | C | /admin/ops/call-mistakes · What was tried open · every width | The sentence that explains Dismiss is hidden at the bottom of What was tried, after the button it explains; Dismiss itself asks nothing. | fixed 762d486 |
| 19-57 | C | /admin/ops/call-mistakes · What was tried open · every width | "What it should do" and "Our own rule" follow the last agent's tries with no gap, so they read as that agent's. | fixed 762d486 |
| 19-58 | C | /admin/ops/call-mistakes · every width | The same facts are set three ways: | fixed 762d486 |
| 19-59 | C | /admin/ops/call-mistakes · Script fixes, Rules tried, What was tried · | The client is shown by its address word ("sri-clinic"), not its name. | fixed 762d486 |
| 19-60 | C | /admin/ops/call-mistakes · Rules tried, Script fixes · 1440 and 1024 | In a 145 px row the agent and date float at mid height while the tag and story start at the top, so no two cells share a line. | fixed 762d486 |
| 19-61 | C | /admin/ops/call-mistakes, /admin/ops/pip-quality · every width | Folding panels stand 20 px apart here but 12 px apart on How agents speak and Voice response time. | fixed 762d486 |
| 19-62 | C | /admin/ops/call-mistakes · 375 · each ask | "Open the newest call" and "What was tried" each take a loose 44 px line with 25 px of empty space between them; one ask is about 370 px tall. | fixed 762d486 |
| 19-63 | C | /admin/ops/call-mistakes · folds · 1440 and 1024 | The ⓘ of a fold is at the far right beside its count, about 930 px from the title at 1440, while a plain panel's ⓘ is beside its title. | fixed c44e8e3 |
| 19-64 | C | /admin/ops/call-mistakes · repairs off · every width | "switched off in configuration" is code talk, and there is no way from here to the switch. | fixed 762d486 |
| 19-65 | C | /admin/ops/pip-quality · By area, By tool · every width | Three figures share a cell ("4 / 1 / 0") and are only read by going back to the head "Actions done / undone / failed"; a phone drops that column, and  | fixed b932508 |
| 19-66 | C | /admin/ops/pip-quality · By tool · every width | Tools are named by their code ("lead_set_status"). | fixed b932508 |
| 19-67 | C | /admin/ops/pip-quality · every width | The page's first line, its description and the first figure say the same 60%: | fixed b932508 |
| 19-68 | C | /admin/ops/pip-quality · Answers to review · every width | The code sits about 2 px lower than the words on its line. | fixed b932508 |
| 19-69 | C | /admin/ops/pip-quality · figure with no slow time · every width | A missing value is printed inside a sentence: | fixed b932508 |
| 19-70 | C | /admin/ops/pip-quality · figures · 375 and 1024 | "Answered by a backup model" wraps to two lines, so its number drops 20 px below its neighbour's. | fixed b932508 |
| 19-71 | C | /admin/ops/pip-quality · 375 | Two switches of different widths (178 and 209 px) stack at the left. | fixed b932508 |
| 19-72 | C | /admin/ops/reply-speed · every width | "The console flag is on" and "(console flag off)" are code talk. | fixed b932508 |
| 19-73 | C | /admin/ops/reply-speed · not public · every width | Said twice: | fixed b932508 |
| 19-74 | C | /admin/ops/reply-speed · one language only · every width | The heavier line meant to group weeks falls on every row when each week has one language, so every row looks like a new block; on a phone it is a thic | fixed b932508 |
| 19-75 | C | /admin/ops/reply-speed · 1024 and 1440 | About 30 px of white under the last row against 20 on the other sides. | fixed b932508 |
| 19-76 | C | /admin/ops/reply-times · page ⓘ · 1440 | The note is five paragraphs in a 287 px box, 628 px tall: | fixed 8694722 |
| 19-77 | C | /admin/ops/reply-times · first line · every width | The line says two findings and a description; its red words stop mid-sentence ("3 of 10 calls with an answer time" red, then "over target" grey). | fixed 8694722 |
| 19-78 | C | /admin/ops/reply-times · targets · every width | The targets are said three times in 100 px: | fixed 8694722 |
| 19-79 | C | /admin/ops/reply-times · figures · 1440 | The two rows of figures do not line up: | fixed 8694722 |
| 19-80 | C | /admin/ops/reply-times · First word · 1024 and 375 | The fifth figure stands alone on a second row, leaving three quarters of it empty. | fixed 8694722 |
| 19-81 | C | /admin/ops/reply-times · hints under figures · 1440 | One hint wraps where its neighbours do not: | fixed 8694722 |
| 19-82 | C | /admin/ops/reply-times · Where the wait goes · 1440 and 1024 | A unit falls to a line of its own: | fixed 8694722 |
| 19-83 | C | /admin/ops/reply-times · jump row · every width | Nine equal buttons: | fixed 8694722 |
| 19-84 | C | /admin/ops/reply-times · every width | Words from the code: | fixed 8694722 |
| 19-85 | C | /admin/ops/reply-times · Where the wait goes · every width | Two tables under one title with 56 px between them and no name for the second (it is by agent). | fixed 8694722 |
| 19-86 | C | /admin/ops/reply-times (days) against /admin/ops/pip-quality and /admi | Choosing the period looks different on sister pages: | fixed 8694722 |
| 19-87 | C | /admin/ops/pip-quality, /admin/ops/reply-times · page ⓘ · 1024 and 144 | The note opens over the controls and figures just under it; at 1024 its left edge (274) also sticks out 13 px past the page's edge (287). | fixed d07d8df |
| 19-88 | C | /admin/ops/call-mistakes, /pip-quality, /reply-speed, /reply-times · p | The failure says one thing three times: | fixed 1ffda65 |
| 19-89 | C | review/te-IN · Suggest pressed · 1440 and 375 | The offers open between the words and the buttons, so Keep, Change and Remove move down 133 px just after a press, against the card's rule that they s | fixed afce2eb8b |
| 19-90 | C | review/te-IN · Suggest or Hear it that fails · 1440 | The reason appears in the far bottom corner while the button in the card only turns to Try again; and the message says its sentence twice (title, then | fixed bef2ea6 |
| 19-91 | C | /admin/ops/how-agents-speak #listening against #words · every width | Two search boxes in one page: | fixed bef2ea6 |
| 19-92 | C | /admin/ops/how-agents-speak #listening · 1440 | The note, the preview and the ask in one row have three widths (670, 760 and 1,080 px), so the row's right side is ragged. | fixed bef2ea6 |
| 19-93 | C | /admin/ops/pip-quality (thumbs, actions, proposals, provider, votes) a | Some thousands have a comma and their neighbours do not: | fixed b932508 |
| 19-94 | C | /admin/ops/call-mistakes · ⓘ on Waiting for you · every width | Money with one decimal: | fixed 762d486 |
| 19-95 | C | /admin/ops/call-mistakes · Waiting for you with long agent names · 375 | Three agent names run together over five lines of grey, with only commas between names that hold commas and hyphens themselves. | fixed 762d486 |
| 19-96 | C | /admin/ops/reply-times, /admin/ops/pip-quality · while loading · 1440 | The page moves down 22 px when the figures arrive: | fixed c354587 |
| 19-97 | C | /admin/ops/reply-times · calls but none with an answer time · every wi | The first line would read "Callers usually wait — for an answer. | fixed 8694722 |
| 19-98 | C | /admin/ops/pip-quality, /admin/ops/reply-times against each other · no | Empty states are set three ways: | fixed b932508 |
| 20-19 | C | /auth/account and /auth/admin rows at 375 | The label sits 11px higher than its action ("Password" y 454, "Change" y 465; same for "This browser" and "Sign out") | fixed d08ebb48e |
| 20-20 | C | Same rows at 375 | The actions end on two edges: | fixed d08ebb48e |
| 20-21 | C | /auth/account, long address, 375 | The address breaks as "…example.co.i / n", one letter alone, and the "Not verified" pill is thrown to the right while the address starts at the left | fixed d08ebb48e |
| 20-22 | C | /auth/account, details failed to load | A green "Verified" pill stands with no address beside it | fixed d08ebb48e |
| 20-23 | C | /auth/account, details failed to load | The refusal, its explanation and "Try again" stand loose above the panels, and "Try again" (15px) drops to a line of its own after a 13.5px sentence | fixed d08ebb48e |
| 20-24 | C | /auth/account and /auth/admin, "We could not check your session" | The card starts about 4px under the page heading; the loaded page leaves 24px or more | fixed d08ebb48e |
| 20-25 | C | Same notice | "We do not know whether your session is still good. | fixed d08ebb48e |
| 20-26 | C | /auth/account and /auth/admin while loading | The waiting shape is the old page (three hairline sections, 40px apart, a name line); the page is two white panels, so it jumps | fixed d08ebb48e |
| 20-27 | C | Sessions panel, Sign out refused | The refusal is drawn under "Every device", two rows below the "This browser" button that was pressed; at 375 it is under the fold | fixed d08ebb48e |
| 20-28 | C | Code steps: both sign-ins, /signup, email check, step-up | "Send a new code in 58s" is about 2.5:1 on white though the person waits for it, with a double space before the number | fixed d08ebb48e |
| 20-29 | C | Code steps: both sign-ins, /signup | An empty 20px status line leaves about 60px between the notice and the button | fixed d08ebb48e |
| 20-30 | C | Code steps | Resend has three looks and two wordings: | fixed d08ebb48e |
| 20-31 | C | Change password on /auth/account and /auth/admin | "Cancel" stands about 40px from the main button, against 8px between buttons elsewhere | fixed d08ebb48e |
| 20-32 | C | Code steps | "6-digit code" in the lead, "Six-digit code" on the label; the code label is 15px where the other labels on the same form are 12px | fixed a9c95f86f |
| 20-33 | C | /signup code step and sign-in code step, working | "Creating your account…" and "Checking the code…" show in the button and again on the line above it | fixed d08ebb48e |
| 20-34 | C | Step-up dialog | "This needs a second factor proved in the last 30 minutes." is engineer's wording; "Not your session? Sign out. | fixed d08ebb48e |
| 20-35 | C | /signup code step | "Your name" may be left empty but is not marked so; the invitation says "Your name (optional)" | fixed d08ebb48e |
| 20-36 | C | /signup business step | A second way to say optional: | fixed d08ebb48e |
| 20-37 | C | /signup business step | The placeholder "Your business name" repeats the label and is dark enough to read as an answer; same for "owner@example.com" | fixed d08ebb48e |
| 20-38 | C | /signup business step on a phone | Billing email's keyboard key says Done though Partner code follows | fixed d08ebb48e |
| 20-39 | C | /signup business step, address taken | The suggestion is said twice: | fixed 01e576369 |
| 20-40 | C | /signup business step, agreements | "Tick to accept the agreements." stands under three links, about 150px below its box at 375; neither box is outlined red though the text fields are | fixed d08ebb48e |
| 20-41 | C | /signup business step, agreements, 375 | The three links start 8px left of the words above them (x 65 against 73): | fixed d08ebb48e |
| 20-42 | C | /signup business step, "Change" beside the web address, 375 | The focus outline is the browser's black box, tight to the letters (52x44); the word sits 4px lower than "Free" | fixed d08ebb48e |
| 20-43 | C | /signup success screen | Ordinary next steps carry a warning circle each; "Your business is at /c/slug. | fixed d08ebb48e |
| 20-44 | C | /signup, business name step heading | "Create your WHYB Voice workspace" and "You will be its owner.", while the fields and button say "business" | fixed d08ebb48e |
| 20-45 | C | Reset, invitation and bootstrap links after a reload (a phone reloads  | "This reset link is missing its code. | fixed d08ebb48e |
| 20-46 | C | /auth/admin/bootstrap without its code | "Or run scripts/bootstrap_admin.py for a fresh link." on a public page | fixed d08ebb48e |
| 20-47 | C | /auth/reset-password, /auth/admin/reset-password | The same fact twice: | fixed d08ebb48e |
| 20-48 | C | /auth/accept-invitation | Three lines of words in two sizes stand between "or choose a password" and the first box (15, 15 and 12px) | fixed d08ebb48e |
| 20-49 | C | /auth/accept-invitation and /auth/admin/bootstrap | Small print is 12px where the kit's small text is 13.5px | fixed d08ebb48e |
| 20-50 | C | /auth/accept-invitation, joined | "You joined … as operator" uses our role word; "This invite link is now used up" and "Next time, sign in with the address…" are two more lines before  | fixed d08ebb48e |
| 20-51 | C | Not-found pages (/nope, /auth/nope, /c/…/nope, /admin/nope, /legal/nop | No WHYB Voice mark on the page; inside /c/… and /admin/… the menu is gone too | fixed 70651dc |
| 20-52 | C | Not-found and error pages at 375 | The buttons are three widths in a ragged stack (177, 159, 149px) | fixed 70651dc |
| 20-53 | C | Not-found and error pages at 1440 | The filled button is 37px high beside 35px ones | fixed 70651dc |
| 20-54 | C | Not-found under /auth | "/auth/nope" offers homepage, console and legal papers but not sign-in | fixed 70651dc |
| 20-55 | C | Error page after a crash | "Nothing was changed or lost." is claimed whatever happened; anything typed and not saved is lost | fixed 70651dc |
| 20-56 | C | Refusal notices on every page of this area | "That did not work" reads in ordinary weight while the kit's other notice title is bold, so two refusals on one page look like two kinds of thing | fixed 1ffda65 |
| 20-57 | C | Same notices | The title "That did not work" says nothing on a page that has not been asked to do anything (dead reset or invitation link) | fixed d08ebb48e |
| 20-58 | C | New password fields: reset, invitation, bootstrap, /signup | The hint is 26 words over three lines; the account page says it shorter and turns it into "Long enough" | fixed d08ebb48e |
| 20-59 | C | Password too long or short, refused by the server | The words send the person to a rule "below" that stands above | fixed d08ebb48e |
| 20-60 | C | Auth fields against the business step and the consoles | Hints stand under the box in steps 1 and 2 of signup and above it in step 3; in step 3 one hint ("Use 3 to 40 small letters…") is under the box | fixed d08ebb48e |
| 20-61 | C | /auth/forgot-password and /auth/admin/forgot-password, all widths | 36px of white under the button where the card's edge is 20px everywhere else | fixed d08ebb48e |
| 20-62 | C | Google and email buttons: /auth/sign-in, /signup step 1, invitation, 1 | 43px above 41px (both 44 at 375) | fixed d08ebb48e |
| 20-63 | C | /signup business step | "Set up my business" is 192px wide and 37px high where every other step's button fills the card at 41px | fixed d08ebb48e |
| 20-64 | C | /auth/sign-in at 1440 and 1024 | The card's inside is 278px in a 720px half, so "Welcome back. | fixed e88c806f9 |
| 20-65 | C | Green side panel, /auth/sign-in and /signup at 1440 | "Answers in your customer's language. | fixed d08ebb48e |
| 20-66 | C | Green side panel, /signup business step at 1440x900 | It is centred on the tall form, not the window, so the lead card runs off the bottom on arrival | fixed d08ebb48e |
| 20-67 | C | Page headings | 22px on /auth/account and /auth/admin, 24px on every other page of the same frame | fixed d08ebb48e |
| 20-68 | C | Signed-out strip on both sign-in pages | The dismiss cross is 24px square on a phone and has no focus ring of ours | fixed d08ebb48e |
| 20-69 | C | Same strip | It leaves by itself after 6 seconds, and the form jumps up while the person may be tapping | fixed d08ebb48e |
| 20-70 | C | "Still there?" countdown | The clock is a polite live region that changes every second, so a screen reader talks for the whole wait | fixed d08ebb48e |
| 20-71 | C | Google sign-in cancelled or failed after "Accept with Google" | The one way on is "Back to sign-in"; the invitation is dropped and nothing says to open its link again | fixed d08ebb48e |
| 20-72 | C | /auth/google/callback, Google did not answer | Three refusals in a row: | fixed d08ebb48e |
| 20-73 | C | /oauth/callback/<anything> | An address we do not know says "Cancelled before it finished." | fixed 70651dc |
| 20-74 | C | /auth/admin at 1440 and 1024, "Email address"; "Every device" on both  | The hint is squeezed to three lines of about 18 letters beside empty space | fixed d08ebb48e |
| 20-75 | C | /auth/admin, "Stay signed in" row | Its hint is 12px where the other rows' hints are 13.5px, and the switch is on the left where every other control is on the right | fixed d08ebb48e |
| 20-76 | C | /auth/admin | "Two-factor complete" is our word, and it can only ever say this | fixed d08ebb48e |
| 20-77 | C | /auth/forgot-password and its operator twin | The address already typed on sign-in must be typed again; the field has no `name`, so some browsers offer no saved address | fixed d08ebb48e |
| 21-44 | C | /, all pages with both buttons; 404 and error page | "Get started" is 52px beside "See how it works" and "Write to us" at 54px; on the 404 "Go to the homepage" is 37px beside "Open your console" at 35px | fixed 3f106ea13 |
| 21-45 | C | All pages | The font is loaded in 200, 400 and 600 only, so words set to medium draw as regular: | fixed 3f106ea13 |
| 21-46 | C | Calculator labels | The label sits level with the bottom of its 42px box, about 9px low; on a phone a four-line label starts 50px above its box | fixed 3f106ea13 |
| 21-47 | C | Calculator hints | 8px under the slider at 1440 and about 30px on a phone; sliders without a hint sit closer | fixed 3f106ea13 |
| 21-48 | C | Calculator text | "Three numbers you already know" is said twice, one above the other, on / and /roi; in the second mode there are five numbers, not three | fixed 3f106ea13 |
| 21-49 | C | Calculator, second mode | "Your 1 salesperson then hold the 1,560" | fixed 3f106ea13 |
| 21-50 | C | Calculator, second mode | The handshake picture stands alone on a line above its sentence at both widths | fixed 3f106ea13 |
| 21-51 | C | Calculator choices | Words sit at different heights in a row (mode cards, "₹2,000 pack" beside "Pay as you go"); the seventh pack card stands alone | fixed 3f106ea13 |
| 21-52 | C | Calculator, last panel's inner padding | Verdict panel 24px, the panels above it 32px, so the words step in and out by 8px | fixed 3f106ea13 |
| 21-53 | C | Folds | Four different open marks: | fixed 3f106ea13 |
| 21-54 | C | "Know where your customer data goes" fold open | The fold label is underlined after a press, "See all four" is not | fixed 3f106ea13 |
| 21-55 | C | Header "Sign in" and "Get started", keyboard | A thin dark browser outline; every other link has the green ring | fixed 3f106ea13 |
| 21-56 | C | "Skip to main content" and the rate table and voice choice, keyboard | Same thin browser outline | fixed 1ffda65 |
| 21-57 | C | Phone menu open | The button still shows three lines, not a close mark | fixed 3f106ea13 |
| 21-58 | C | Header, 1440 | The page links are not centred: | fixed 3f106ea13 |
| 21-59 | C | Footer, 1440 and 375 | The logo's drawing starts about 4 to 8px right of the links under it | fixed 3f106ea13 |
| 21-60 | C | Footer, 1440 | Links in one long row each with no headings, "Cookies & Tracking" drops alone to a second row at 1024; three link sizes and colours | fixed 3f106ea13 |
| 21-61 | C | Shadows in drawings, /, /why, /solutions, /security, /trust | Some drawn panels have a deep shadow at rest, others none, side by side; so does "The same question, asked three ways" card | fixed 3f106ea13 |
| 21-62 | C | / hero drawings, 1440 | The three cards start at three heights and end at three (504, 499 and 345px); the middle one is a different shape from the two beside it. | fixed 3f106ea13 |
| 21-63 | C | / Trust, 1440 and 1024 | The left column is empty for about 470px under the launch drawing; with the folds open about 1,000px above and below it | fixed 3f106ea13 |
| 21-64 | C | /pricing "Two ceilings" card, 1024 and 1440 | A small drawing floats in a tall grey cell; heading wraps one word alone at 1024 | fixed 3f106ea13 |
| 21-65 | C | "One month, everything in it" on /telugu, /business-types, /at-a-glanc | One card in a two-column grid, right half empty | fixed 3f106ea13 |
| 21-66 | C | "Yours to set, and change", five /jobs pages, 1440 | Cards fill two thirds of the width; an odd card alone on /jobs/reminders; "The script for this campaign." has empty space to match its neighbour | fixed 3f106ea13 |
| 21-67 | C | "Where to go from here", /telugu, /business-types, /jobs | Odd last card alone on /telugu and /business-types | fixed 3f106ea13 |
| 21-68 | C | / capabilities, /security, /why, 1024 and 1440 | Neighbouring cards split words and drawing at different heights, so the lines across a row do not meet | fixed 3f106ea13 |
| 21-69 | C | /solutions, two-column drawings, 1024 and 1440 | The two drawings in a pair end up to 200px apart, leaving gaps before the next cards | fixed 3f106ea13 |
| 21-70 | C | /roi intro, /business-types intro | "You type" and "You get" tiles look like controls you can press but are not, and differ in height (70 and 51px) | fixed 3f106ea13 |
| 21-71 | C | /pricing, /roi | Alternate sections are 40% white, barely different from the page; every other page uses solid white | fixed 3f106ea13 |
| 21-72 | C | /solutions, /roi, / | Shouting capitals: | fixed 3f106ea13 |
| 21-73 | C | /industries, /solutions, /why | Some headings end in a full stop, most do not | fixed 277cd2ad1 |
| 21-74 | C | /jobs/lead-call | "Every new lead, called at once", then "called as it arrives, inside calling hours" | fixed 3f106ea13 |
| 21-75 | C | /pricing Credit history drawing, 375 | The amounts drop to a second line, out of their row; the receipt mark hangs outside the Amount column | fixed 3f106ea13 |
| 21-76 | C | /developers | Marks from the source shown as typed: | fixed ec8d5dc6e |
| 21-77 | C | /developers Python sample | The code font joins signs, so "!=" and "->" show as single symbols a person cannot copy by eye | fixed ec8d5dc6e |
| 21-78 | C | /developers code samples, 1024 | Long lines run under the right edge, two of three samples need a sideways scroll | fixed ec8d5dc6e |
| 21-79 | C | /developers Webhooks | The old product name shows: | fixed ec8d5dc6e |
| 21-80 | C | /legal/*, 375 | The copy-link mark sits 8 to 10px below the middle of its heading's first line | fixed 3f106ea13 |
| 21-81 | C | /legal/*, 375 | The round back-to-top button covers the end of words in the paper | fixed 3f106ea13 |
| 21-82 | C | /status, 375 | "pm" drops alone to the next line in a date | fixed 3f106ea13 |
| 21-83 | C | /status, failed or checking, 1440 | A nearly empty page with the footer in the middle of the screen and tint below it | fixed 3f106ea13 |
| 21-84 | C | /status, 1440 | A narrower column than every other page, so title and logo do not line up | fixed 3f106ea13 |
| 21-85 | C | Jump to a part ("See how it works", jump links), 375 | The part's label lands 13px under the header, tight against 80px of space elsewhere | fixed 3f106ea13 |
| 21-86 | C | Jump links | /pricing's have a down arrow, /industries' have pictures, all other pages' have neither | fixed 3f106ea13 |
| 21-87 | C | Card links | On /resources the arrow follows the words in the first list and sits at the far right in the second | fixed 3f106ea13 |
| 21-88 | C | /why, first drawing | The green outline marking the agent's first words is wider than the bubble and nearly touches the panel's edge | fixed 3f106ea13 |
| 21-89 | C | / drawings, 375 and 1024 | "gap timed" sits in a thin column between two cards; "inbound call · Yesterday" and "12 min ago" wrap onto three lines | fixed 3f106ea13 |
| 21-90 | C | Compare pages (code only) | Table needs 704px, so a phone scrolls sideways; same band as row 1 | fixed ec8d5dc6e |
| 22-21 | C | /integrations/meta-lead-ads · "Open Meta setup" | The menu row in the console is "Meta setup and recovery" | fixed ec8d5dc6e |
| 22-22 | C | /integrations/whatsapp · "Your Interakt secret key" | The console asks for "Interakt API key"; Interakt itself says secret key. | fixed ec8d5dc6e |
| 22-23 | C | /integrations/website-forms · table row "No agent error" | No message has this name in the console. | fixed ec8d5dc6e |
| 22-24 | C | /integrations/indiamart · link "do-not-call list" | It opens /security, where the list is one line of many | fixed ec8d5dc6e |
| 22-25 | C | /guides/payment-reminder-call-script · "our copies of recordings are d | The rule card on other pages says recordings are "kept for at least 90 days". | fixed ec8d5dc6e |
| 22-26 | C | /jobs/reminders against /industries/insurance · renewal calls | One page offers a call before a renewal; the insurance page says no such call from our numbers if IRDAI regulates you | fixed ec8d5dc6e |
| 22-27 | C | /integrations/website-forms · example request · 375 | The box is 340px in a 333px space, so it scrolls 7px sideways and the address loses its end; at 320 it is 340px in 278px. | fixed ec8d5dc6e |
| 22-28 | C | 8 trade pages · "Every kind of business, and its list" · phone | Touch height 15 to 19px | fixed ec8d5dc6e |
| 22-29 | C | /industries · "See the list for every kind of business" · phone | Touch height 17px | fixed ec8d5dc6e |
| 22-30 | C | /guides (5 cards in the rules group), /integrations (5 and 3 cards), / | The last row has an empty place, while the "Read next" cards stretch their last card to fill it | fixed ec8d5dc6e |
| 22-31 | C | hub cards and "Read next" · all widths | 12px between cards here, 16px or more between cards on the rest of the site | fixed ec8d5dc6e |
| 22-32 | C | /guides, /telugu, /industries, 8 trade pages · bands | Neighbouring bands have the same background, so parts run into each other: | fixed ec8d5dc6e |
| 22-33 | C | /telugu, /guides, /integrations · small green label over band titles | Some bands have one, some do not | fixed ec8d5dc6e |
| 22-34 | C | 42 word files · quotes and apostrophes | Straight ' and " beside curly ones on the same page (the shared blocks, IVR, auto-dialer and receptionist guides use curly; the rest straight). | fixed 277cd2ad1 |
| 22-35 | C | tables with an empty first column name: coaching, car dealers, LeadSqu | An empty box in the header row; a screen reader reads no name for that column | fixed ec8d5dc6e |
| 22-36 | C | price guide and Google Sheets page · tables · phone | A column name with nothing under it: | fixed ec8d5dc6e |
| 22-37 | C | price, telecaller, Hyderabad and Guntur tables · 1440 | Figures are lined up on the left, so 7% and 90% do not line up by their units, and "40 seconds" breaks in two | fixed ec8d5dc6e |
| 22-38 | C | deep pages · captions, note titles, table titles · phone | One word alone on the last line ("hello", "assumptions", "remove", "answer", "result", "city") | fixed ec8d5dc6e |
| 22-39 | C | /guides/choosing-a-telugu-ai-voice-agent · numbers of tests | "Five details over six calls", while the page lists eight tests and /telugu says "Eight calls to make"; the part's address is `#ten-calls` | fixed ec8d5dc6e |
| 22-40 | C | 39 deep pages · the trail at the top | It shows two steps (Home / Guides); the hidden trail for search engines has three, though the comment says they are the same | fixed ec8d5dc6e |
| 22-41 | C | 39 deep pages · data for search engines and shares | The 15 guides are an Article to search engines and a "website" to social sites. | fixed ec8d5dc6e |
| 22-42 | C | 39 deep pages · "On this page" | The list leaves out "What it writes down from the first call" (the first part of every trade page) and "Where this comes from" | fixed ec8d5dc6e |
| 22-43 | C | deep pages · 1440 | Three different left edges: | fixed ec8d5dc6e |
| 22-44 | C | /resources against /telugu · languages | /resources: | fixed ec8d5dc6e |
| 22-45 | C | /resources · "11 pages, in the order they are useful" | Guides and integrations come before "What an agent does" | fixed ec8d5dc6e |
| 22-46 | C | trade pages · "What it writes down" | Chips say the same thing twice: | fixed ec8d5dc6e |
| 22-47 | C | /telugu and /industries · search description | 174 and 162 characters; search results cut at about 160 | fixed ec8d5dc6e |
| 22-48 | C | 39 deep pages · last band | The same closing sentence under a different title on every page | fixed ec8d5dc6e |
| 22-49 | C | /guides and /integrations · how to reach them | 30 pages can be reached only from the footer's "More" and /resources. | fixed ec8d5dc6e |
| 22-50 | C | deep pages · phone line breaks | "do-/not-call", "5-/minute", "per-/minute", "half-/minute", "X-/Whyb-Signature" break at the hyphen | fixed 277cd2ad1 |
| 22-51 | C | trade pages · rule cards · links "Disclosure, in full" | The link breaks after the comma, so "in full" stands alone | fixed ec8d5dc6e |
| 22-52 | C | /integrations/* · mark by the heading | 7 pages have a logo, 5 have none (IndiaMART, portals, LeadSquared, website forms, your own API). | fixed ec8d5dc6e |
| 22-53 | C | /integrations · line under the heading · 1440 | "or not." stands alone on the second line | fixed ec8d5dc6e |
| 22-54 | C | /developers · request list · phone | "?wait=30" breaks after the question mark, so the line ends in "?" | fixed ec8d5dc6e |
| 22-55 | C | /developers · "Hear about it as it happens" | Three boxes of code follow each other with no title: | fixed ec8d5dc6e |
| 22-56 | C | share pictures with a three-line title: Hyderabad, insurance (and othe | The text sits 20px from the logo above and from the green line below; with a two-line title these gaps are about 60 and 75px | fixed 277cd2ad1 |
| 22-57 | C | /guides, /industries, /integrations, /telugu, /resources, /business-ty | The 7 hub and changed pages share the home page's picture, while all 39 pages under them have their own | fixed ec8d5dc6e |
| 22-58 | C | deep pages · print (A4) | Nothing stops a page end from cutting a table row, a speech bubble or a heading from its text. | fixed 984087b47 |
| 22-59 | C | deep pages · "On this page" and the trail · keyboard | The focus ring touches the first letter of the link (no space at the sides, 4px above and below) | fixed ec8d5dc6e |
| 22-60 | C | /industries · the line under the heading · 1024 | A dash starts the second line: | fixed ec8d5dc6e |
| 30-34 | C | Alerts Save, samples, bouncing Try again; Team Save role and Send agai | Said twice at once: | fixed 7d67bb9 |
| 30-35 | C | Alerts, 1440 | The toast covers the Daily summary switch, or the next person's row, in the right column for 5 s. | fixed 307472491 |
| 30-36 | C | One-line success toast, all widths | The words sit about 9px higher than the cross beside them. | fixed c7fa5d0 |
| 30-37 | C | Alerts and others: toast words | "Removed", "Saved", "Confirmed", "Logged" name nothing. | fixed f9bb60235 |
| 30-38 | C | Buttons with an icon, while working, all widths: WhatsApp agree and st | The spinner stands beside the button's own icon: | fixed c7fa5d0 |
| 30-39 | C | Alerts, WhatsApp agree, all widths | The tick says "Recorded", our word, not the owner's. | fixed 7d67bb9 |
| 30-40 | C | Many saves, while working | Two habits side by side: | fixed c5562ad72 |
| 30-41 | C | Business profile, a refused answer, all widths | The same fault is said three times in 120px: | fixed 47168e5 |
| 30-42 | C | Business profile, a section, after Save, all widths | "Saved" goes back to a dead grey "Save" after 2 s while "Your agents use this now." stays beside it. | fixed 47168e5 |
| 30-43 | C | Business profile, one at a time, Save and continue | The next question comes with no word that the last answer was saved; the page grows 149px at 375. | fixed f9bb60235 |
| 30-44 | C | Team, a refused role change, all widths | The reason is at the top of the panel, about 290px above the button that was pressed (1440). | fixed dba13e5 |
| 30-45 | C | Call notices, blocked form, 1440 | "Ask Pip to rewrite it" is 30px high beside "Save and switch on" at 28px. | fixed 904a6d7 |
| 30-46 | C | Data rights, export ready, all widths | "Build the export" stays the big green button; the next step, "Save the file", is a small pale one. | fixed fa0493e |
| 30-47 | C | Data rights, export ready, 1440 | "30 Calls" sits about 15px lower than its three neighbours, whose labels wrap to two lines. | fixed fa0493e |
| 30-48 | C | Data rights, export with no end date | "29 recordings kept by law until —." | fixed fa0493e |
| 30-49 | C | Data rights, Forget a caller | The toast says "It is on the erasure register below."; the panel is called "Erasure requests". | fixed fa0493e |
| 30-50 | C | Data rights, privacy notice and data leak | "Download the short notice" shows nothing after the press; "Save the file" in the export drawer says "Saved". | fixed fa0493e |
| 30-51 | C | Do not call, Only call people who have opted in, all widths | "Saved" under the switch makes the panel 25px taller for 2 s, then it shrinks back. | fixed 307472491 |
| 30-52 | C | Your privacy notice, "Clear what I typed", all widths | One press empties every blank, no question and no Undo, and the button leaves with the focus. | fixed fa0493e |
| 30-53 | C | Pip page, turning Pip off, all widths | The question is 33 words long; after it closes nothing says Pip is off except that the panel changed. | fixed 26a4432 |
| 30-54 | C | Account, Remove number, 1440 | Focus goes to the page after the question closes; at 375 it goes back to Change. | fixed d08ebb4 |
| 30-55 | C | Account, wrong current password | The page moves 20px (1440) and 36px (375) when the message comes. | fixed 64be0ed2e |
| 30-56 | C | Announcement strip, dismiss, all widths | While it works the cross only goes pale; when the strip leaves, the whole page jumps up about 41px (1440) and 59px (375). | fixed be0a2a8 |
| 30-57 | C | Dashboard on a trial, Make a test call, all widths | "Calling" is on the button while the request is sent, then on the button with a tick, then on the badge, and "Placing the call" stands under it: | fixed 5bfe857 |
| 30-58 | C | Test call stopped by a paper to accept, all widths | Behind the dialog the page already shows a red "Accept first" and "Try again"; after "Not now" both stay. | fixed 5bfe857 |
| 30-59 | C | The same dialog when nothing is left to accept, all widths | "Accept below and we try it again." over "This is already accepted.", with nothing below to accept. | fixed 5bfe857 |
| 30-60 | C | Improve, Use what works, all widths | "Asked" on the button and "Pip is writing it. | fixed f0b826f |
| 31-5 | C | /signup closed (403) and busy (503) | Closed: | fixed d08ebb48e |
| 31-12 | C | /agents/first, file being removed, 375 | Under Continue it says "Waiting for your file to finish sending." while the file is being removed. | fixed 4c63a4bc7 |
| 31-13 | C | /agents/first, adding a file, 375 | The file's own row (sending, reading, read) is under the fixed bar: | fixed a3462a69b |
| 31-15 | C | /verify-business, details refused, both widths | The red notice is stuck to the button (0 to 1px between them); the pledge's stands about 12px off | fixed 0bc03a7 |
| 31-16 | C | /verify-business | (a) While sending, the file's name is said twice, on its card and in "Sending GST-….pdf", under a dead 176px drop box. | fixed 0bc03a7 |
| 31-17 | C | /go-live, line put live | Told three times at once: | fixed 24c0f6ee2 |
| 31-18 | C | /go-live, "Skip for now" refused | The guide closes, and the Dashboard shows a red "Could not put the guide away", about which the owner can do nothing | fixed a6c9a34 |
| 31-20 | C | Same failure page | (a) After "Try again" fails the page is exactly the same, with no sign it was pressed. | fixed 70651dc |
| 31-21 | C | Sign-in page after the session ends, 1440 | A black browser outline is drawn round the whole left side of the page | fixed d08ebb48e |
| 31-23 | C | Buttons that keep their words while waiting: signup "Set up my busines | Only a small spinner is added, beside the button's own icon, so two icons stand together; elsewhere the kit says "Saving…". | fixed 8fdd4b7ed |
| 31-24 | C | Page heading after success: reset password, bootstrap, invitation, for | The heading still asks for what is done: | fixed d08ebb48e |
| 31-25 | C | Invitation, waiting | "Saving…" stands for "Accept and create my account" | fixed d08ebb48e |
| 31-26 | C | Change password refused (409) | "Signs out your other devices…" stands between the reason and the button | fixed d08ebb48e |
| 31-27 | C | /auth/admin, password changed, 1440 | Focus fell to the body; at 375 it went back to "Change", as on the client side | fixed d08ebb48e |
| 31-28 | C | Toast with a title only, 375 | Words sit at the top (y 33) with empty space under them; the cross is lower (y 41); box about 62px high. | fixed a9c95f86f |
| 31-29 | C | First run, "Choose its voice", 375 | The page goes to the top when the voices arrive: | fixed 4c63a4bc7 |
| 31-31 | C | Sent from /go-live to /agreements or /verify-business, finished there | No way back to the guide; the owner must know to open it again | fixed 4c63a4bc7 |
| 31-32 | C | Account, email not verified, 375 | The address and "Not verified" stand at the right; once verified they stand at the left, so the line jumps | fixed 35eb226, both states stand at the left |
| 32-24 | C | Actions, "Use the shared ones", waiting | "Putting back…" with a spinner shows on every row with its own settings, not only the one pressed (3 rows seen) | fixed 4cf4a26 |
| 32-26 | C | Confirm dialogs after a final refusal (403) | The red "Switch it off" and "Remove it" stay lit and pressable under the reason | fixed 2969414ee |
| 32-27 | C | Agent header, refusal of the switch, 375 | The reason is printed 80 to 100px below the switch, under "Try it", and pushes the page down 102 to 124px. | fixed 82380f9 |
| 32-28 | C | Questions, Save answer refused, both widths | The reason comes between the box and the button and pushes Save down 90px (1440) and 112px (375), under the tab bar on a phone | fixed 4f2998b |
| 32-29 | C | Test your agent, Test again refused (nothing changed), 375 | The button reads "Try again" at 711 to 755 and the reason is under it, behind the tab bar | fixed 82380f9 |
| 32-30 | C | Every one-line toast | The words sit high in the card: | fixed c7fa5d0 |
| 32-31 | C | Every toast at 375 | It covers the announcement and most of the top bar for 5 seconds. | fixed c7fa5d0 |
| 32-32 | C | Teach, Save link, Read it again, Give callers time, Team alerts, How i | Success is said twice at once: | fixed 0eaa54b |
| 32-33 | C | "Save", "Save the list", "Teach", "Remove", "Send" while waiting | Only a spinner is added and the word stays; most others here say "Saving…". | fixed 0eaa54b |
| 32-34 | C | Hand-over, Save the list, waiting and refused | "Not saved yet." stays beside the spinner, and beside "Try again" | fixed 82380f9 |
| 32-35 | C | Voice notes, ✕ pressed | The ✕ turns into a 104px wide pale block with a spinner, 8px past the panel's text edge. | fixed 82380f9 |
| 32-36 | C | Voice notes, when full | "Retire one to add another" uses a word that is on no button. | fixed 82380f9 |
| 32-37 | C | Typing and screen calls, switched on | "Callers now get more time to answer." appears above the switch, pushes it down 34px at 375 under the finger, and stays | fixed 82380f9 |
| 32-38 | C | Taking calls switch, Remember callers switch, 1440 | The switch moves while busy: | fixed a6f7eb8 |
| 32-39 | C | Remember callers off, weather, staff may add, action off | Only the switch moves; no word that it was saved, while Taking calls and Give callers time do speak | fixed 82380f9 |
| 32-40 | C | Settings, Delete, "Switch it off" | A plain button, not the kit's: | fixed 82380f9 |
| 32-41 | C | Trial, Get it ready, 375 | A "Make a test call" link appears, wraps to its own row and pushes the tabs down 48px | fixed 82380f9 |
| 32-42 | C | How it sounds, saved | The line "Saved. | fixed 82380f9 |
| 32-43 | C | Run test in an action's drawer | The green result bar touches the button: | fixed c953e75 |
| 32-44 | C | Chat and Rehearse, after Send, both | The box and Send jump down when a question is sent (Rehearse 47px; the chat 85px at 1440 and 99px at 375, where it ends behind the tab bar) and again  | fixed 4f2998b |
| 32-45 | C | Chat and Rehearse, waiting | The question just sent stands in the chat and still in the box, so it looks unsent | fixed 4f2998b |
| 32-46 | C | Undo our fix | It works and says "Undone" for 2 seconds, then the row looks as before with "Undo" still offered. | fixed 4f2998b |
| 32-47 | C | Questions, "Not something we answer" | A question callers asked 6 times leaves the list with "Removed from the list" and no Undo. | not ours: Undo needs a server call that does not exist |
| 32-48 | C | Agents list, agent deleted | "Lakshmi deleted" has no Undo, though Bring it back exists in "Deleted" | fixed 82380f9 |
| 32-49 | C | Knowledge, Read it (waiting for a yes), 375 | Two filled green buttons together: | fixed 0eaa54b |
| 32-50 | C | Knowledge, drawer: rename | "Cancel" looks live while the save runs. | fixed 0eaa54b |
| 32-51 | C | Knowledge, pinned facts, 1440 | When a row reaches the top or the end its arrow goes dead and focus is lost | fixed 0eaa54b |
| 32-52 | C | Knowledge, Throw this away | "3 scripts still say what you removed." comes up for a file no agent ever used. | fixed 0eaa54b |
| 32-53 | C | Knowledge, send a file | The toast says "See the list below", but the list is about 2,000px down at 375 and nothing leads there | fixed 0eaa54b |
| 32-54 | C | Pip writing, the button and the first row | "Writing…" on the button and "Writing the script" just under it say one thing twice | fixed a2586ccd6 |
| 32-55 | C | Pip writing, Stop writing | It moves down with every line that arrives, so it runs from the finger. | fixed 8fdc76c |
| 32-56 | C | Review part by part, opened | It opens at the foot of the list with the first part above the screen. | fixed 8fdc76c |
| 32-57 | C | Company training, Rewrite now | The chip's second part starts with a small letter, "you asked". | fixed 0eaa54b |
| 32-58 | C | Put it live, waiting | Both the dialog's button and the page's own button behind it spin | fixed 82380f9 |
| 32-59 | C | Voice note box, 375 | The example is cut: | fixed 82380f9 |
| 32-62 | C | Same | Here the button keeps the name "Save" after a refusal, where every other form says "Try again" | fixed 8fdc76c |
| 32-63 | C | /inbound/<line>, one part saved | The whole editor closes, though the owner opened a list of parts to change. | fixed 8fdc76c |
| 32-64 | C | /inbound/<line>, "A line in the script needs fixing", after Let Pip fi | The notice, the filled "Let Pip fix it" and Save look exactly as before once "Asked" fades, so it can be asked again. | fixed f1af4bf90 |
| 32-65 | C | Settings, Most one call can cost, refused, 375 | The reason stands between the present value and the box, touching the label "Seconds" (6px), and pushes the button to 815, below the screen | fixed 82380f9 |
| 32-66 | C | Test your agent, after Keep facts, 375 | "These fixes are from before." stays above the green "Kept" box, about fixes that are no longer there | fixed 82380f9 |
| 32-67 | C | Call, Ring my phone, while the call is being placed | "Ring my phone" is live again at once, over the card that says the phone rings in a moment. | fixed 4f2998b |
| 32-68 | C | Test your agent, three buttons in a row, 375 | "Add practice callers" is wider than its button: | fixed 82380f9 |
| 33-22 | C | /callbacks, after a bulk change, 1440 | The result notice pushes the table down 98 to 118px under the pointer, and Dismiss pulls it back up | fixed ff5c6c9 |
| 33-23 | C | Every confirm dialog, a refusal the server calls final (403, 409) | The filled button (bright red on "Yes, cancel it") stays lit and pressable under the reason, though pressing it can never work | fixed 2969414ee |
| 33-24 | C | "Try again" shown for a final refusal: Publish, Call now, Book, They a | A 403 such as "Only an account owner can record this" leaves a button reading "Try again" | fixed 2c40b33 |
| 33-25 | C | /make-a-call, number refused by the server | The same thing twice: | fixed 043ce46 |
| 33-26 | C | /make-a-call, call placed | The words say "Dialling" while the step under them says "Ringing" | fixed 043ce46 |
| 33-27 | C | /make-a-call, form to result | The panel shrinks from about 360 to 107px at once and all below jumps up (page 1,527 to 1,189px) | fixed 043ce46 |
| 33-28 | C | /follow-ups/<id>, Pause and Resume while waiting | A spinner beside the word "Pause"; every other wait here says what it is doing ("Turning off…", "Publishing…") | fixed eac079a |
| 33-29 | C | /follow-ups/<id>, Turn off while waiting | Both the dialog's button and the page's Turn off behind it spin, and Pause greys | fixed eac079a |
| 33-30 | C | /follow-ups/<id>, Remove this step works | A step is gone from the draft and there is no Undo; the toast says "Step removed. | fixed eac079a |
| 33-31 | C | /follow-ups/<id> Leads, Show more, 375 | After Show more adds three rows at the foot, a floating pill with an up arrow says "3 new rows" and lies over the first row's text. | fixed 89b5e186f |
| 33-32 | C | /follow-ups, a ready-made one is made | The new page opens with no word that it was made and that it calls nobody yet | fixed eac079a |
| 33-33 | C | /leads, bulk result | "4 leads changed · of 4 ticked" says one count twice, and in an order nobody speaks | fixed 02da7fa |
| 33-34 | C | /leads, bulk result | Dismiss is small black underlined 12px; the campaign and Follow-up results beside it use the green 14px link | fixed 02da7fa |
| 33-35 | C | /leads, bulk result with some failed | The names of those that failed cannot be opened, and there is no "tick these again": | fixed 02da7fa |
| 33-36 | C | /leads, owner question | "Give these to Dr. | fixed 02da7fa |
| 33-37 | C | /leads, everyone matching, the typed number is wrong | Apply stays grey and nothing says the number does not match | fixed 6212090 |
| 33-38 | C | /leads, added to a campaign or started a Follow-up | "1 skipped" gives no reason, though the server sends them apart (already there, bad number, another account's) | fixed 02da7fa |
| 33-39 | C | /leads, more than 1,000 people | The "Working on it" panel is about 200px tall over the list with 12px text and no way to put it away | fixed e3add5a4f |
| 33-40 | C | /leads table, stage changed in a row | "Saving…" and its spinner appear under the name, not by the stage. | fixed 02da7fa |
| 33-41 | C | /leads, Mark this lead; /calls, Mark this call from the list | The dialog closes on the press and for the 3 seconds before the answer nothing shows it is working | fixed 02da7fa |
| 33-42 | C | /leads, page 2 or 3 at the foot, 1440 and 1024 | The foot reads "Showing 101–200" and page 2 is lit while the rows are still page 1's, for as long as the answer takes. | fixed 02da7fa |
| 33-43 | C | /leads, page 2 opened, 375 | The phone stays at the foot of the new page, 13,400px below its first person; at 1440 the list starts from the top. | fixed 02da7fa |
| 33-44 | C | /leads/<id>, Remove a note, 375 | The question wraps: | fixed 29f9ed0 |
| 33-45 | C | /leads/<id>, Edit a note | Escape throws away what was typed without a question, and Save closes the box with no "Saved" (Add note does say it) | fixed 29f9ed0 |
| 33-46 | C | /leads/<id>, stage saved, 375 | The stage chip changes width and drops to a line of its own under the name, so the page grows about 30px while it is being read | fixed db46c34 |
| 33-47 | C | /lead-sources, Meta source added | The only button says "I've saved it" when there was nothing to save | fixed 33e39df |
| 33-48 | C | /lead-sources, source just added, 375 | The Header copy button sits about 6px lower than its box; Secret and Address are centred | fixed 33e39df |
| 33-49 | C | /lead-sources, Add source refused, 1440 | The reason is at the top of the drawer, about 750px above the button just pressed | fixed 33e39df |
| 33-50 | C | /lead-sources, Send test lead, first run | The button already says "Run again" while the first run is still going, then turns to "Checked" beside the answer that says the same | fixed 33e39df |
| 33-51 | C | /lead-sources, Send test lead, would not get a call | "A lead like this would not get a call. | fixed 33e39df |
| 33-52 | C | /lead-sources, Send test lead, sample is broken | "That isn't valid JSON. | fixed 33e39df |
| 33-53 | C | /lead-sources, How new leads are called, Save works | Said twice side by side: | fixed 33e39df |
| 33-54 | C | /lead-sources, How new leads are called, hours are wrong | Save goes grey with "Check the calling hours" beside it, but the hours are up to 500px above and nothing leads there | fixed 33e39df |
| 33-55 | C | /lead-sources, Your fields for a portal source, Save works | The drawer closes with no message; for a website form the same drawer says "Saved". | fixed 33e39df |
| 33-56 | C | /settings/lead-details, kept details | The date reads "2026-12-12 22:30 IST"; every other date in the app reads "12 Dec, 10:30 pm" | fixed 3715999 |
| 33-57 | C | /settings/lead-details, Replace works | The filled "Replace on 3" stays lit with the same three ticked, as if nothing had been done, under a plain grey line saying it was | fixed 3715999 |
| 33-58 | C | /settings/lead-details, Add an outcome | The new box is added empty and the page at once says "Not saved yet: | fixed 3715999 |
| 33-59 | C | Any one-line toast, 375 ("Turned off", "Saved") | The words sit about 9px above the middle of the 44px close button, with an empty strip under them | fixed f337252 |
| 33-60 | C | Toast on desktop, lists that reach the foot of the screen | The toast lies over the Action column of the last rows for 5 seconds: | founder: may desktop toasts move from the bottom right (your choice of 24 Oct 2026) to the middle of the foot, so they do not lie over a list's action column? |
| 33-61 | C | Saved views, name already taken, then Cancel (Call logs; same bar on L | "That name is taken. | fixed 2969414ee |
| 33-62 | C | /calls/<id>, Show full transcript refused | The button turns to "Hide full transcript" though nothing was opened; the red box says only an owner can open it | fixed 81a6310 |
| 33-63 | C | /calls/<id>, Make this call a test, Discard | Only a tick on a button inside the form that then closes (from code), while Save test beside it gives a toast. | fixed 5ede91e |
| 33-64 | C | Mark this call, the toast, all widths | "Done" with "This call is marked done." under it says one thing twice; the other choice says only "Needs you". | fixed 02da7fa |
| 33-65 | C | /calls, 1440, after picking a mark in the dialog | As the dialog closes, the mouse is left over the list and the preview card of whatever row is under it opens by itself, over that row and the next: | fixed 48aaecb |
| 33-66 | C | Send a WhatsApp, Send pressed with blanks empty | Both boxes turn red and say "Fill this in before sending.", but focus stays on Send, so a keyboard user must go back up to find them | fixed 02da7fa |
| 33-67 | C | /lead-sources, Meta setup, after Recover | "1 refused, see each row": | fixed 33e39df |
| 33-68 | C | /lead-sources, Meta setup, 375 | Both copy buttons drop to a line of their own under the thing they copy, 18px in from the edge; at 1440 they sit beside it | fixed 33e39df |
| 33-69 | C | /lead-sources, one source being switched | Every source's switch fades at once, and the one pressed goes on saying "On" with no sign of its own | fixed 33e39df |
| 34-22 | C | Every screen here, both | After an action whose button goes, fades or is replaced, the keyboard falls to the page: | fixed c3b5632 |
| 34-23 | C | Every toast at 375 | The toast (351x66 at 12,12) covers the whole top bar, menu, search, live calls and bell, for 5 s. | fixed f337252 |
| 34-24 | C | Buttons while they work: Pause, Restore, What it notes Save | The spinner stands beside the button's own icon, so two pictures at once (spinner and disk). | fixed 2c40b33a6 |
| 34-25 | C | Rename a campaign or line, all widths | The old name shows with a green "Saved" for about 650 ms before the new one. | fixed 123b618b5 |
| 34-26 | C | Save alerts, campaign and line | The toast says only "Saved". | fixed 123b618b5 |
| 34-27 | C | Start campaign refused (409), both | The reason shows twice, in the dialog and on the page behind, and both buttons say "Try again". | fixed 123b618b5 |
| 34-28 | C | Buttons whose waiting word is the same as before: What it notes, Call  | They say "Save", "Remove" and so on beside a spinner, where others say "Saving…". | fixed 1fc60afa1 |
| 34-29 | C | What it notes, Accept a suggested detail, both | "Accepting…" is bare text, no spinner. | fixed 79ba85f |
| 34-30 | C | /campaigns/[id], schedule a start, both | The card disappears. | fixed 123b618b5 |
| 34-31 | C | Add people, both | The old line "Added 4 rows from what you pasted." stays above "1,204 added · 312 already on the list …": | fixed 123b618b5 |
| 34-32 | C | Checks, consent "Record this", both | "Recorded" is never seen. | fixed 123b618b5 |
| 34-33 | C | People left out, Put back, 375 | "Putting back" fills the 87px button. | fixed 123b618b5 |
| 34-34 | C | What it notes, Save, both | "You have unsaved changes." stays beside the spinner and beside "Saved". | fixed 123b618b5 |
| 34-35 | C | /campaigns, archive or delete a draft | "You can restore it" in the dialog, but the toast has no Undo. | fixed 123b618b5 |
| 34-36 | C | Improve and People, small switches: "Let Pip do this once it is clear" | They save with no word, where the switches beside them say it in a toast. | fixed 00b1302f5 |
| 34-37 | C | /phone-number, after buying a number, both | "… is yours / ₹500 charged now, then monthly." stands above the city search, under the heading "Choose a number", and step 3 still says "Next step" in | fixed cfd1f31 |
| 34-38 | C | Existing number, Test again, 1440 | The last result is taken away as soon as it is pressed, so the button jumps up 100px (y 856 to 756) and the red "Stop using this number" comes up to 3 | fixed 47b5d43 |
| 34-39 | C | Script, "Let Pip write it"; failed draft, Dismiss | "Let Pip plan what callers might say" also turns to "Pip is planning…", which nobody pressed. | fixed 123b618b5 |
| 34-40 | C | /phone-number, Add a line when it goes to our team | Said three times: | fixed cfd1f31 |
| 34-41 | C | /inbound/[id], add a number that another line had | "Number added" only. | fixed 81afe23 |
| 34-42 | C | /inbound/[id], Archive | The dialog sits on "Done" for 1 to 3 s before the page moves. | fixed 81afe23 |
| 34-43 | C | Line protection, both | Remove backup phone: | fixed 558dc03 |
| 34-44 | C | Admin, a client's Campaigns: archive, restore, delete | "January health camp Already archived." has nothing between the name and the sentence. | fixed 521e0bc51 |
| 34-45 | C | Admin, Record registration, both | "Recorded: | fixed 1fc60afa1 |
| 34-46 | C | A refused confirm (409): Yes, they have it; Turn it off; admin Archive | The button returns to its own word, while other refused dialogs say "Try again". | fixed 2c40b33a6 |
| 34-47 | C | Add a note, campaign | "Adding…" is bare text on a grey button, no spinner. | fixed a2586ccd6 |
| 34-48 | C | Edit campaign, both | Said twice: | fixed 123b618b5 |
| 34-49 | C | Toasts that name nothing: "Saved" after a script part, "Turned on" and | Five seconds on, or read out alone, they do not say what was saved. | fixed 123b618b5 |
| 35-10 | C | Set-up drawer, every agent switched on (one could not), then off again | "Not on for every agent / Lakshmi could not take it." stays after the owner switched every agent off | fixed 057c989 |
| 35-11 | C | "Every agent, new ones too", Messages to your callers, Top up automati | The switch only greys, in its old place, for the whole wait: | fixed 057c989 |
| 35-12 | C | Edit details, New message, Edit message, provider set-up, while saving | Waiting is a grey button "Saving…" or "Sending…" with no spinner, a different width, and focus lost. | fixed 057c989 |
| 35-13 | C | Connect and Reconnect, after the sign-in window has closed | The button still says "Opening sign-in…" while the account is being finished | fixed 057c989 |
| 35-14 | C | Connect WhatsApp, while Meta's window is open | "Waiting for Meta's window…" and "Meta's window did not open" side by side from the first moment, while the button spins with its old words | fixed 057c989 |
| 35-15 | C | Set-up drawer, "Run it during the call" and "Keep one" | The whole notice disappears with the button in it, so its own words "Moved" and "Done" are never seen | fixed 057c989 |
| 35-16 | C | Change what is sent, Renew, Send again, Put back to shared, corner mes | They repeat what the row already shows. | fixed c953e75 |
| 35-17 | C | "Use the shared settings", agent page against campaign and line page | The same action is silent on the agent page and speaks in a corner on the other two; the words differ too: | fixed 057c989 |
| 35-18 | C | Recent deliveries, a refused Resume or Send a test, 1440 and 375 | The notice touches what follows: | fixed 057c989 |
| 35-19 | C | Recent deliveries, after Resume and Send a test | "Resumed. | fixed 057c989 |
| 35-20 | C | WhatsApp, Set a new PIN done, 1440 and 375 | The page rightly scrolls to the new PIN, but focus stays on the button about 1,300px below (y 1798 against 471) and 2,640px at 375. | fixed 057c989 |
| 35-21 | C | WhatsApp messages, Send again done, 375 | The message name is squeezed to six short lines beside "0 of 2 approved" | fixed 057c989 |
| 35-25 | C | Low-credit email and Partner link, corner messages | "Saved" and "Link made" at the far bottom corner (at the top on a phone, over the search bar) say what the chip and the new link already show beside t | fixed 30a0822 |
| 35-26 | C | Low-credit email, "Use WHYB Voice's" | The words stop short: | fixed 30a0822 |
| 36-19 | C | Refused save, the same jump / 1440 | Button moves 98 px down in the drawers, 116 px on New client; Send proof lands at y=894 and Revoke at y=867 of 900, half cut. | fixed 4b0238f |
| 36-22 | C | /admin/new, refused / 375 | The refusal pushes "Try again" to y=795 of 812 and Pip's round button lies on the notice's corner. | fixed 801b3f7 |
| 36-25 | C | /admin/new, /admin/calling-numbers, /admin/qa-sampling/<id>, leaving w | No guard: | fixed 801b3f7, a5b2aae, 89ac65a |
| 36-26 | C | T/commercials, Agree new terms, waiting / 1440, 375 | The button spins but still says "Record new terms"; every other form says "Recording…". | fixed 4b0238f |
| 36-30 | C | T/commercials, Record bank transfer refused / 1440 | "Try again" is a grey button with a red ring and moves nothing, but the notice is under it, 416 px wide, beside nothing: | fixed 4b0238f |
| 36-31 | C | One-line toast / 375 | The words sit at the top of the 66 px card, not level with the X. | fixed 50f5d7d26 |
| 36-33 | C | /admin/call-complaints, Show the callback address / 1440, 375 | The button goes and focus is lost; it should land on the copy button that replaces it. | fixed 6229ff5 |
| 36-34 | C | /admin/operators, Add an admin, done / 1440, 375 | "Setup link sent to …" stands on the bare tint, outside any panel, with no X; it stays until the page is left. | fixed e76ca02 |
| 36-35 | C | /admin/operators, five acts, how success is said / 1440 | Resend, Change tier, Revoke, Stay signed in and emails use a toast; Add uses a standing notice. | fixed e76ca02 |
| 36-36 | C | /admin/announcements, row menu, screen reader / all | The button is read as "More actions for Actions for the announcement …". | fixed 69c40b6 |
| 36-37 | C | /admin/announcements, One client, the picker's list / 1440, 375 | The list opens behind the footer: | fixed c7f714aab |
| 36-40 | C | /admin/payments, no permission / 1440, 375 | "Run reconciliation now" is grey with the reason only in a hover title, and Accept and Contest are gone without a word. | fixed 4505fd9 |
| 36-41 | C | /admin/new-numbers, no permission / 1440 | "Put it right" and "Send its documents" stay green while every button around them is grey. | fixed a5b2aae |
| 36-42 | C | /admin/calling-numbers, no permission / 1440, 375 | The same two-line sentence in every client's block, above a whole grey form each. | fixed a5b2aae |
| 36-43 | C | /admin/balances, no permission / 1440, 375 | In "Warn me" the note's bar touches the word "Email" (0 px), and two notes of the same words stand on one screen. | fixed 2ab4f9c |
| 36-44 | C | Idle prompt, Stay signed in / 1440, 1024, 375 | The prompt closes and focus falls to the page body, not to where the person was typing. | fixed, focus proven by a test ff8c75bf7 |
| 36-45 | C | T/invoice, Print / 1440, 375 | After printing, focus is left inside an invisible frame of 0 x 0. | fixed 30a0822 |
| 36-46 | C | Offline bar with the balances bar / 375 | Two bars take 96 px and push the top bar down; "Saving waits until you reconnect." breaks over two lines. | fixed 9122e8178 |
| 36-50 | C | /admin/new-numbers, Check now / 1440, 375 | The answer is a green tick and "Has to verify its business.": | fixed a5b2aae |
| 36-51 | C | Buttons that end on the bare word "Done" / 1440, 375 | "Done" does not say what: | fixed 4b0238f |
| 36-52 | C | T/commercials, Waive the platform fee / 1440, 375 | Waiting: | fixed 4b0238f |
| 36-54 | C | /admin/payments, Contest refused / 1440 | The refusal starts at y=860 of 900 and pushes "Try again" to y=958, off the screen: | fixed 4505fd9 |
| 36-56 | C | /admin/balances, saving a figure, sending a code, removing the number, | Focus is lost to the page body after each. | fixed 2ab4f9c |
| 36-57 | C | /admin/balances, Remove number / 1440, 375 | One press takes your number away: | fixed 2ab4f9c |
| 36-58 | C | /admin/calling-numbers, Mark filed, done / 1440, 375 | A tick for 2 seconds in a button that turns grey, then nothing; focus lost. | fixed a5b2aae |
| 36-59 | C | Where the refusal stands, other forms / 1440, 375 | Calling numbers and Documents put it under the button (at 1440 the Documents one starts at y=873 of 900, one line visible); New client, Contest and Ba | fixed 89ac65a |
| 36-60 | C | T/spend, Recompute the cap, done / 1440, 375 | "Recomputed. | fixed 2ef12c8 |
| 36-61 | C | T/spend, Recompute refused / 1440 | "Try again" goes to y=916 of 900, off the screen, keeping focus. | fixed 2ef12c8 |
| 36-62 | C | Confirm it is still you, over a refund / 1440, 375 | Behind the dialog the button says "Refunding…" with a spinner the whole time the person looks for the code, though no money has moved. | fixed fcd606e2f |
| 36-63 | C | Confirm it is still you / 1440, 375 | The dialog grows twice, 257 to 377 to 445 px, and at 1440 it is centred, so everything in it jumps up each time (top 321, 261, 227). | fixed 01e576369 |
| 36-64 | C | Confirm it is still you, wrong code / 1440, 375 | "That code is not right" stands under the two buttons, not under the red boxes it is about. | fixed d08ebb48e |
| 36-65 | C | Confirm it is still you, checking the code / 1440, 375 | Two pictures in one button, spinner and key, and still "Confirm": | fixed d08ebb48e |
| 36-66 | C | /admin, renaming a pinned chart, saved / 375 | "Saved" is set beside the name and squeezes it to two lines, so the card's head jumps and jumps back. | fixed a9c95f86f |
| 37-23 | C | ops/dnc, Suppress numbers sent, all widths. Seen | The drawer stays open on an empty form with a dead button and no "Done"; after it is closed the page says nothing about what was just done. | fixed 18da7f9 |
| 37-24 | C | ops/dnc, Suppress result, screen reader. Measured | The three figures are never read out: | fixed 18da7f9 |
| 37-25 | C | People, remove access done, all widths. Seen | The drawer is left almost empty: | fixed 639b33b |
| 37-26 | C | People, remove access done. Seen | "25 leads are still assigned to them. | fixed 639b33b |
| 37-27 | C | People, remove access closed. Measured | After closing, focus is on nothing: | fixed 639b33b |
| 37-28 | C | People, send the link again, all widths. Seen | The answer is 34 words and five lines on a phone: | fixed 639b33b |
| 37-29 | C | People, wrong address sent, all widths. Seen | The same five lines are said twice, in the drawer and under the row behind it, and both "Send the link again" and "Send to the corrected address" spin | fixed 639b33b |
| 37-30 | C | People, wrong address sent. Seen | The typed address and reason stay with a live green button, so a second press sends a third link and kills the one just sent. | fixed 639b33b |
| 37-31 | C | People, invite sent, all widths. Seen | "The invitation is queued for delivery and the link is good for 72 hours. | fixed 639b33b |
| 37-32 | C | People, buttons after success. Seen | The tick says only "Done" on "Send the invitation", "Send the link again" and "Send to the corrected address"; other buttons here say what was done (" | fixed 639b33b |
| 37-33 | C | People, role changed, toast. Seen | "Kiran Kumar is now owner": | fixed 639b33b |
| 37-34 | C | Lifecycle, after a move, all widths. Seen | The result stands in a panel of its own under an unrelated sentence, 100 to 150px below the button and at 375 half under the edge of the screen. | fixed 5c82fe7 |
| 37-35 | C | Lifecycle, closure (reopen, erase), result. Measured | Nothing is announced to a screen reader: | fixed 5c82fe7 |
| 37-36 | C | Closure, account just closed. Seen | No word that it worked: | fixed 5c82fe7 |
| 37-37 | C | Closure, erasure just started. Seen | Same: | fixed 5c82fe7 |
| 37-38 | C | Closure, erasure finished. Seen | Counts have no comma ("1284", "1102"), and "stripped", "anonymised", "destroyed" are three words for one thing. | fixed 5c82fe7 |
| 37-39 | C | Closure, erase refused (409), 375. Seen | "Another erasure is running for this client. | fixed c7fa5d0 |
| 37-40 | C | Lifecycle, refused (403), 375. Seen | The reason ("Not allowed. | fixed 5c82fe7 |
| 37-41 | C | Closure, reopened, 375 and 1440. Seen | "Active again. | fixed 5c82fe7 |
| 37-42 | C | ops/dnc, released. Seen and code | The green note "Released +91 90000 00070…" never goes away, also not when the same number is suppressed again; released from a lower row on a phone, i | fixed 18da7f9 |
| 37-43 | C | Numbers, Answered by, saved. Seen | After the save the row says it three times: | fixed 56a5b24 |
| 37-44 | C | Numbers, Link and route, saved. Seen | The tick ("Linked") and the result ("Recorded. | fixed 56a5b24 |
| 37-45 | C | Numbers, Give it up anyway, waiting. Seen | On the second, knowing press the warning "Callers would reach nobody" and the word "anyway" vanish while it waits: | fixed 56a5b24 |
| 37-46 | C | Numbers, buy refused because documents are not accepted. Seen | "Its documents are not accepted yet" has the right button ("Open its documents"), but the green main button turns into "Try again", which will be refu | fixed 56a5b24 |
| 37-47 | C | Numbers, Calls at once, limit saved. Seen | The form closes and the figure changes from 5 to 8 with no tick or word; "Saved" is never seen; focus falls to the page body instead of "Change". | fixed 56a5b24 |
| 37-48 | C | Numbers, Decline the request, sent. Measured | Focus falls to the page body: | fixed 56a5b24 |
| 37-49 | C | KYC, Record verification, saved. Seen | The receipt is 27 words, two of them ours: | fixed eac58e8 |
| 37-50 | C | KYC, Require DigiLocker, turned off again. Seen | The old reason ("The name on the PAN is unclear") is still in the box, ready to be sent again by one press. | fixed eac58e8 |
| 37-51 | C | KYC, Approve or Reject, waiting, all widths. Seen | A new line "Waiting for the approval to save." appears under the buttons and pushes the rest of the card down about 30px, then goes again. | fixed eac58e8 |
| 37-52 | C | Feature flags, saved, all widths. Seen | The save works and says so in one line ("Changed from on to off. | fixed 8574bcc |
| 37-53 | C | Feature flags, refused (403), 375. Seen | The refusal "Only a platform owner may change flags." is below the screen; all that shows is "Try again", which cannot help. | fixed c7fa5d0 |
| 37-54 | C | DND scrub, recorded, all widths. Seen | The form keeps everything after success, the typed confirmation included, so one more press files again (the hint says a repeat files nothing new). | fixed f59b9c4 |
| 37-55 | C | DND scrub result, words. Seen | "1 were readable but are not pending on this campaign"; then "That is ordinary; it is shown so the totals add up." | fixed f59b9c4 |
| 37-56 | C | DND scrub result, screen reader. Measured | Only "Recorded" is announced; the four figures and the "does NOT open the gate" warning are not. | fixed f1b4ac76f |
| 37-57 | C | Maintenance, Schedule and Change window, saved, all widths. Seen | The toast says "Window scheduled" (or "Window changed") right above the page's own bold line "Nothing has changed yet." | fixed 355b901 |
| 37-58 | C | Maintenance, scheduled. Seen | Nothing says whether clients have been emailed or when they will be, though the drawer just promised an email hours ahead and the window carries `anno | fixed 355b901 |
| 37-59 | C | Maintenance, Schedule, Call it off, End now, saved. Measured | Focus falls to the page body: | fixed 355b901 |
| 37-60 | C | Maintenance drawer, time box, 375. Seen | The time is cut: | fixed 4b0238f |
| 37-61 | C | Healer, status page post and removal. Seen | Posting to the public page and taking it down give the same toast, "Status page updated", and there is no link to look at the page. | fixed 96d107b |
| 37-62 | C | Healer, Mark as handled. Seen | The toast "Marked as handled" does not say which problem, or that a held line was given back and a campaign resumed (the dialog said it would). | fixed 96d107b |
| 37-63 | C | Alerts, Copy recording again, answered, all widths. Seen | After a final answer ("The copy is queued…", "already in our store", "This call's data was erased, so there is nothing to copy.") the same live "Copy  | fixed 1c1109a |
| 37-64 | C | Alerts drawer, a recording alarm. Seen | The three calls are printed twice: | fixed 1c1109a |
| 37-65 | C | DNC list at 500 numbers, search. Seen | A full number that is not among the newest 500 needs a second press on "Search every suppression" to get the answer that matters; Enter does nothing. | fixed 18da7f9 |
| 37-66 | C | Business details, saved, all widths. Seen | The button's tick says "Done", not "Saved"; while it waits the button still reads "Save changes" with a spinner, where the other pages say "Saving…". | fixed c6af491 |
| 37-67 | C | Business details, notices address changed, saved. Seen | The receipt is long (up to 38 words) and its last line is bold but smaller than the rest. | fixed c6af491 |
| 37-68 | C | Business details, business type changed, saved. Seen | The new question ("Use them on these too?", three tick rows, a button and a link) sits inside the green "it worked" box, so work still to do looks fin | fixed c6af491 |
| 37-69 | C | Knowledge awaiting approval, deciding, waiting, all widths. Seen | "Waiting for the other decision to save." appears on every other row, and on the same row beside a pressed "Cancel reject". | fixed aaf5633 |
| 37-70 | C | Business type banner, Confirm, saved. Seen | The whole amber banner is swapped for one plain grey sentence with no tick. | fixed aaf5633 |
| 37-71 | C | Business type banner, Suggest again, all widths. Seen | The button disappears the moment it works, so its "Asked" is never seen; if no answer comes within a minute it returns with the old words and nothing  | fixed aaf5633 |
| 37-72 | C | Business examples, Write again at our cost, sent, all widths. Seen | One press gives two ticks: | fixed aaf5633 |
| 37-73 | C | Business examples, who decides (Yes, No, AI decides), waiting. Seen | The list snaps back to "AI decides" for the whole wait and there is no spinner or word; after success there is no tick either. | fixed aaf5633 |
| 37-74 | C | Agent page, Live, Apply or Undo done, all widths. Seen | The most important moment (callers hear new words) is a small grey line without a tick, and is not read out. | fixed 5a4bd14 |
| 37-75 | C | Agent page, Live, Apply refused (409), 375. Seen | The refusal opens above and pushes the button down 72px (443 to 515). | fixed 5a4bd14 |
| 37-76 | C | Agent page, A/B test, Promote or Stop done, all widths. Seen | "Promoted variant B as v5. | fixed 5a4bd14 |
| 37-77 | C | Agent page, voice tuning and reply length, saved. Seen | Said twice ("Saved" on the button and "Saved. | fixed 5a4bd14 |
| 37-78 | C | Agent page, Longest call, saved. Seen | The answer is in bare seconds ("Saved — 225s per call") though the line beside the box can already say minutes; and it stands a full panel away from " | fixed 5a4bd14 |
| 37-79 | C | Agent page, Voice, saved, all widths. Seen | The toast says only "Voice saved", not which voice; on a phone it stands over the top bar, far from the list; the button and Cancel are gone, so focus | fixed 197449f |
| 37-80 | C | Agent page, Give callers time, Turn on, saved. Seen | The button pressed says "Done", then "Turn on" again beside a toast that says it is on, until the page is read again. | fixed 5a4bd14 |
| 37-81 | C | Call handling, any row saved, all widths. Seen | Every one of the seven rows gives the same toast, "Call settings saved", whichever was changed. | fixed a93952b28 |
| 37-82 | C | Call handling, a row refused (403), 375. Seen | The refusal opens above the fields and pushes the save button down 52px (589 to 641); the button offers "Try again" for a permission that will be refu | fixed 5a4bd14 |
| 37-83 | C | Language model, an old choice cleared (one model for every agent), all | The sentence and the button vanish; nothing says it was cleared; focus falls to the page body. | fixed 73ff416 |
| 37-84 | C | Agents, Move them, done, all widths. Seen | The dialog closes and the words on each line change ("Would move" to "Moved"), but nothing sums it up, and an agent that could not move looks as calm  | fixed 9a92315 |
| 37-85 | C | Lead details, Save names, done, all widths. Seen | No sign that it worked: | fixed 79ba85f |
| 37-86 | C | Lead details, suggestion accepted or dismissed, one or all. Seen and c | No tick, toast or line; the row just goes. | fixed 79ba85f |
| 37-87 | C | Lead details, Accept, waiting, 375. Seen | "Accept" turns into "Accepting…" and grows from 70 to 92px, so the words beside it break again and the list below moves. | fixed 79ba85f |
| 37-88 | C | Do-not-call, search the full list, number found, all widths. Seen | The headline still says "Not among the 500 most recently added." in bold, and the answer that counts, "Suppressed for every client since 13 Oct", is s | fixed 18da7f9 |
| 37-89 | C | Do-not-call, search the full list, answered. Measured | The answer is not read out, and focus falls to the page body because the button that asked is removed. | fixed 18da7f9 |
| 37-90 | C | Healer, Check again, sent. Seen | "Checking again on the next minute's run" is our own way of speaking, and does not say which problem. | fixed 96d107b |
| 37-91 | C | Healer, Post on the status page, sent, all widths. Seen | The page the public reads has changed, and the only sign is "Posted" for 2 s in pale grey. | fixed 96d107b |
| 37-92 | C | Numbers, Add a number drawer, Tab key, all widths. Measured | Tab from "Which number" leaves the drawer for the page once before it comes back to Close. | fixed c7fa5d0 |
| 38-48 | C | ops, Slowdown mode, 375 | "Switch slowdown mode" runs over two lines, 58px high, and its words sit left of the middle because the hidden faces keep their width | fixed 7c5956e |
| 38-49 | C | ops, Resend stuck messages, the answer | "Watch the count above; the webhook-delivery runbook covers the follow-up" and "Resent: | fixed 7c5956e |
| 38-50 | C | ops, Vendor deletion, I have sent it | The same drawer silently becomes the next step, "The answer from Bolna": | fixed 5765bea01 |
| 38-51 | C | ops, Vendor deletion drawers | The main button stands mid-drawer at the left (full width on the phone) with no Cancel, unlike the Switch and Add voices drawers | fixed 7c5956e |
| 38-52 | C | ops, Carrier recordings, Delete this recording | Works: | fixed 0833861db |
| 38-53 | C | every one-line toast at 375 | The words sit about 8px higher than the middle of the cross | fixed a9c95f8 |
| 38-54 | C | config, "Quiet before deciding person or mailbox" and every value of e | "1 seconds" on the row, in Now and in the help | fixed 1ffda65 |
| 38-55 | C | config, 45 drawers with two buttons in the foot | Save change is 37px high and Use the default beside it 35px at 1440 (both 44 at 375) | fixed 7c5956e |
| 38-56 | C | config, money settings | Help above the box and a box three quarters wide; every other kind has the help below and a full-width box | fixed 7c5956e |
| 38-57 | C | config, "Automatic share kept free" | "Read with `inbound_reserved_lines`, and only while that is unset" shows a code name in backticks, a line after the plain "Used only while 'Lines kept | fixed 7c5956e |
| 38-58 | C | config, every Change drawer | Focus opens on the Close button (363 of 363), so typing a value takes a Tab or a tap first, and the green ring round the cross is the first thing the  | fixed 44d9f5d |
| 38-59 | C | config, after a first value is set | Broken sentences: | fixed 7c5956e |
| 38-60 | C | config, Dismiss on the saved notice | Focus is lost to the page (body): | fixed 7c5956e |
| 38-61 | C | config, saved but not yet in force after 12 s | Two bars nested: | fixed 7c5956e |
| 38-62 | C | config, 412, after Use their value | Same red notice over a form that has nothing left to save, with a grey "Try again" and "Nothing to save yet." | fixed 7c5956e |
| 38-63 | C | config, 412 | Focus is lost to the page while the drawer is open, both when the notice comes (the pressed button goes `disabled`) and when a choice is pressed | fixed 7c5956e |
| 38-64 | C | config, Use the default | Three names for one act: | fixed 7c5956e |
| 38-65 | C | config, Use the default | Pressing it loses focus to the page: | fixed 7c5956e |
| 38-66 | C | every Drawer that asks "Close without saving?" | A second Escape puts the question away but leaves focus on the page, not in the drawer | fixed e99c4c1 |
| 38-67 | C | engine, Switch drawer | "Kavitha becomes Meera, whose own language is hi, not Telugu": | fixed f909ef5 |
| 38-68 | C | engine, Switch drawer, 1440 and 375 | "Going back gives each its own voice again." is 20px from the notice under it while other blocks are 24 to 34px apart, so the amber notice seems stuck | fixed f909ef5 |
| 38-69 | C | engine, after the switch | The drawer closes, the toast says "Switched to Bolna" and the page shows it, but focus drops to the page: | fixed f909ef5 |
| 38-70 | C | engine, after the switch, 375 | The new state is said twice at once: | fixed f909ef5 |
| 38-71 | C | engine, Pause and Resume | "Done" on the button and "Paused" in a toast for one press; "Done" says less than the new "Paused" mark beside the title | fixed f909ef5 |
| 38-72 | C | engine, a finished switch with failures | The mark says "Finished" in amber beside "8 of 12 agents moved" and "3 agents not moved": | fixed f909ef5 |
| 38-73 | C | engine, Try it with one agent, picker, 375 | A long name breaks into five short lines because "cannot move yet" keeps its own column | fixed c7f714aab |
| 38-74 | C | engine, This engine is gone, 1440 and 375 | Dialog closes, focus returns, toast "Bolna is closed in our records": | fixed 3cf8df12e |
| 38-75 | C | config > Model prices, Fees | The toasts "Price confirmed" and "Figure recorded" do not say which of up to 20 rows was changed, and the row itself carries no mark | fixed 7c5956e |
| 38-76 | C | config > Model prices form | The filled green button says "Confirm price" while waiting too, so for three seconds only the small turning sign tells that it was pressed | fixed 7c5956e |
| 38-77 | C | config > Fees and number rent, refused, 1440 | The notice stands between the list and the form's name, so it reads as belonging to the third row, not to the figure being entered | fixed 7c5956e |
| 38-78 | C | config > Model prices, four forms of the same kind | The same line under the typed word is written three ways: | fixed 7c5956e |
| 38-79 | C | config > Rate card, Withdraw a scheduled card, refused (409) | The reason comes in above the fields and pushes the button down 94px at 1440 (y 757 to 851) and 116px at 375 (y 754 to 870 of 812, out of the window) | not ours: the one-price session owns the panel |
| 38-80 | C | ops, Call loop on Pipecat Cloud, after Create the agent | The button is gone and focus drops to the page | fixed 0833861db |
| 38-81 | C | ops, Call loop on Pipecat Cloud, Save instances, Sync secret, Make Our | One press is answered twice at once with the same word: | fixed 7c5956e |
| 38-82 | C | ops, Call loop on Pipecat Cloud, Stop this session | Row leaves and "Stopped" shows, with focus lost to the page; the toast does not say what stopped | fixed 0833861db |
| 38-83 | C | ops, Activity-log tamper check, Run again | The result is drawn above the button, so the button drops 158px at 1440 (y 739 to 897 of 900) and 334px at 375 (y 649 to 983 of 812, off the window) u | fixed 7c5956e |
| 38-84 | C | config > Credentials, after Install, Rotate or Remove | The receipt speaks in code: | fixed 7c5956e |
| 38-85 | C | config > Credentials, receipt, 375 | The dots and the four characters come apart over two lines: | fixed 7c5956e |
| 38-86 | C | config > Credentials, after Install, Rotate, Remove, and after Make on | Focus drops to the page: | fixed 7c5956e |
| 38-87 | C | config > Credentials, Remove, 1440 | After the dialog closes, "Removed ..." is under the bottom of the window (y 911 of 900). | fixed 7c5956e |
| 38-88 | C | voices, Refresh | The grey notice "The voice platform was re-read. | fixed 9215087 |
| 38-89 | C | voices, voice drawer, Name clients see and How clients find it, 375 | The toast ("Name saved") covers the drawer's title and its Close button for its whole stay, and the title is what just changed. | fixed 9215087 |
| 38-90 | C | voices, Add voices, after Add 2 voices, 375 and 1440 | The answer "Added Kavya 28, Meera 29. | fixed 9215087 |
| 38-91 | C | voices, voice drawer, Archive and Restore | The outcome is said twice in different words: | fixed 9215087 |
| 38-92 | C | voices, voice drawer, upload a preview | "Preview saved." comes in under the box and moves the rest of the drawer down 28px; a preview that was generated says nothing there | fixed 9215087 |
| 38-93 | C | voices, voice drawer, preview box, 1440 | Two lines both begin with "or": | fixed 9215087 |
| 38-94 | C | voice comparison, Finish and show providers | Works: | fixed 607dcf9 |
| 38-95 | C | how agents speak, Words agents use, after Add or Save | Focus drops to the page and the form closes; with a long list the reader has to find the word again. | fixed bef2ea6 |
| 38-96 | C | call mistakes, Take it out, 375 and 1440 | The red button turns to a tick and "Done" on red: | fixed 762d486 |
| 38-97 | C | review a language, everything checked | "Undo" stands alone and grey under "All of Telugu is checked. | fixed bef2ea6 |
| 38-98 | C | review a language, publish with nothing new | The card holds only "Nothing new to publish": | fixed bef2ea6 |
| 38-99 | C | review a language, Publish to live agents, after it worked | Good words in place, but focus drops to the page | fixed bef2ea6 |
| 38-100 | C | a person without the right, /admin/ops/config | Six lines to say one thing: | fixed 73695a29e |
| 38-101 | C | engine set-up, Phone carrier, Show our addresses | The button is replaced by the two addresses and focus drops to the page. | fixed f909ef5 |
| 38-102 | C | engine set-up, Phone carrier, addresses, 1440 and 375 | The secret tail breaks in the middle, "...0190a1b" / "2c3d47e5f8a9b"; at 375 over three to four lines | fixed f909ef5 |
| 38-103 | C | call mistakes, after Use this rule, Take it out, Dismiss | Focus drops to the page | fixed 762d486 |
| 38-104 | C | voices, Offered switch in the list, refused (403) | The reason opens inside the row and pushes the switch down 32px (1440) and 43px (375); at 375 it opens under the window (y 841 of 812), so the switch  | fixed 9215087 |
| 38-105 | C | voices, Offered switch, while saving, 375 and 1440 | The switch fades at once and nothing says it is saving or that it was saved; the count "28 offered" above it does not move until the list is read agai | fixed 9215087 |
| 38-106 | C | voices, voice drawer, Record consent | Works: | fixed 9215087 |
| 38-107 | C | voices, voice drawer, Remove the mark | Works, but nothing says so: | fixed 9215087 |
| 38-108 | C | voices, voice drawer, "Agents on this voice" | "Not in use across every client." stands under a list of three agents, one Live (the count is sample data; the sentence itself is broken: | fixed 9215087 |
| 38-109 | C | engine set-up, Where our call loop runs, Move calls here | "Move calls" is grey with every check green and nothing says that a reason is missing; the box is titled only "Why" | fixed f909ef5 |
| 38-110 | C | engine set-up, Where our call loop runs, after Move calls and after Ch | Focus drops to the page (the pressed button is gone); after Check again this happens inside the open drawer | fixed f909ef5 |
| 38-111 | C | engine set-up, Where our call loop runs, 1440 | The buttons "Check, Move calls here" stand at the right of the first place and under the words of the second, because its address is longer | fixed f909ef5 |
| 38-112 | C | engine set-up, Clear voices, a voice switched | The whole list fades while one voice saves (both switches and the select), and nothing says it was saved but the switch | fixed f909ef5 |
| 38-113 | C | config, "Calling numbers must be confirmed from" (date), 375 and 1440 | The date box writes 12/24/2026 (it follows the browser) while every other date on the page, its own "What changes" line and the word to type are "24 D | fixed 7c5956e |
| 38-114 | C | config, "Chance of naming the wrong best campaign", on opening | Because its own value is refused, the drawer opens as if something had been changed: | fixed 7c5956e |
| 38-115 | C | ops, Webhooks, Connect Resend | Success is a plain line above the button that pushes it down 32px, with no tick; the row's own mark still reads "Nothing heard yet" and "Still to save | fixed 7c5956e |
| 38-116 | C | ops, Our telemarketer registration, receipt | "Recorded as not live. | fixed 7c5956e |
| 38-117 | C | ops, Our telemarketer registration form, 375 | The registrar's number is cut in its box; times read "11:30 PM" in the box and "11:30 pm" beside it | fixed 7c5956e |
| 38-118 | C | ops, Webhooks, Test the address, 375 | The answer opens under the window (y 820 of 812) while the button says "Tested": | fixed 7c5956e |
| 38-119 | C | config, every row, "Changed by <long e-mail>", 375 | Same missing break in the row: | fixed 7c5956e |
| 38-120 | C | config, rows with a long value | Nothing limits a value: | fixed 7c5956e |
| 38-121 | C | config, rows with a value and two buttons, 1024 | The value and the buttons drop to a second and a third line and leave a hole: | fixed 7a5fa0ecd |
| 38-122 | C | config, a setting that lost its value (0 seconds, limits 60 to 3,600) | The drawer says only "Nothing to save yet." and shows a value outside its own limits with no word about it (stand-in value) | fixed 7c5956e |
| 38-123 | C | config, phone settings | "Support number" shows a pale "+91" in the box; "WhatsApp number for alarm pages" is the same kind of thing with a plain box and the +91 rule only in  | fixed 7c5956e |
| 38-124 | C | config, free text settings | "Release name", "Storage bucket", "Object storage URL", "Webhook base URL", and the e-mail settings show an empty box with no example, while others (T | fixed 7c5956e |
| 38-125 | C | ops, status strip, 1024 | "Running normally" breaks into two lines inside its chip (the chip is 44px high beside 24px ones) and "Protective slowdown", "Telemarketer registratio | fixed d045531cd |
| 38-126 | C | voices list, engine set-up > voices, 1440 | Same hidden words: | fixed c7fa5d0 |
| 38-127 | C | config, "Voice of the first agent", 1440 and 375 | Same hidden words make the form wider than its drawer (491px in 471; 351 in 343) | fixed f909ef5 |
| 39-26 | C | About 147 routes walked: the Wide / Mobile switch (62 pages), every sc | Tab draws the browser's own hard black line, tight against the letters, where the next control has our green ring. | fixed d07d8df |
| 39-27 | C | Kit and pages, focus rings | Eight ring recipes in use: | fixed 1ffda65 |
| 39-28 | C | 128 places: every table or strip that could scroll | Tab stops on an empty frame even when nothing scrolls. | fixed c7fa5d0 |
| 39-29 | C | /inbound/[id], /calls, /settings/business, /leads, /integrations, /cam | 171, 168, 161, 149, 145, 139, 135, 113, 101 and 100 Tab stops on one page. | fixed addf23417 |
| 39-30 | C | T/campaign-setup, 'Template wording', 1440 | Focus lands on it with 3/5 of the box below the window. | fixed 339c24d78 |
| 39-31 | C | /admin/ops/kit, 1440 | With rows chosen, Tab reaches rows hidden under the pinned selection bar. | fixed 307472491 |
| 39-32 | C | Drawers, Notifications, 'Waiting on us' | Open with focus on the close cross, so Enter shuts what was just opened. | fixed 307472491 |
| 39-33 | C | /leads, /make-a-call 'Booked for later', /settings/phone-numbers, 320 | Phone numbers break in two: | fixed c7fa5d0 |
| 39-34 | C | /settings/alerts, 'I agree, send me WhatsApp alerts', 320 | The words sit 12px from the left edge and 4px from the right. | fixed 79e60af |
| 39-35 | C | Lead details, campaign screens, inbound line, 320 | Fold titles take 3 lines ('Lead / fields / job 1'); the suggested change text is about 45px wide. | fixed 123b618b5 |
| 39-36 | C | /inbound/[id]/callers, 320 | The badge touches the date: | fixed 875fce7 |
| 39-37 | C | Campaign page head, 320 | The buttons wrap to rows that end at the right with a ragged left edge. | fixed 123b618b5 |
| 39-38 | C | T/* section strip, 320 (20+ pages) | The strip scrolls 302px sideways and nothing says so but an edge shade; the open section can be out of view. | fixed f66cd78ea |
| 39-39 | C | Billing tabs, lead-sources period, /admin/ops/alerts, reply-times, 320 | Switches are cut at the right by 24, 55 ('90…'), 7 and 123px. | fixed f9bb60235 |
| 39-40 | C | /admin/ops/maintenance 'Recent windows', 320 | Times cut at the right; scrolls 45px. | fixed b02c799 |
| 39-41 | C | T/spend 'By agent', 320 | A row's words are cut 13px ('trial coven'). | fixed, seen at 320 with no word cut |
| 39-42 | C | Operator sidebar, every width | 'superadmin · all clients' ends in dots, 5px short. | fixed 307472491 |
| 39-43 | C | /admin/operators, 320 | The email address breaks in the middle of a word. | fixed 8accd66c6 |
| 39-44 | C | /admin/ops/how-agents-speak, voice list, 320 | The choice is cut: | fixed bef2ea6 |
| 39-45 | C | /admin/ops/engine/bolna, all widths | An empty white box stands under the title. | fixed 2ae87ef51 |
| 39-46 | C | /roi, the calculator, 320 | The card ends 9px past its column (309 against 300) and labels are about 70px wide: | fixed 7c62be059 |
| 39-47 | C | /pricing, 320 | 'Clear voice' and 'Studio voice' pills touch (0px), the best-price row's words are flush with its fill, and the drawing's tabs are cut 10px. | fixed 8eaf5cb01 |
| 39-48 | C | /solutions, drawing of the lead search, 320 | Its words end 12px past the window. | fixed 3f106ea13 |
| 39-49 | C | Operator tables, 768 and 1280 | Sideways by: | fixed 75e4ab6bd f66cd78ea |
| 39-50 | C | /performance, 768 | The 'Both ways' filter stands alone on the second row. | fixed 16d72db |
| 39-51 | C | /jobs/* and /partners, 768 | Three cards of about 200px, 14 letters to a line. | fixed 3f106ea13 |
| 39-52 | C | Rows that mix kinds of control, all widths | Heights differ side by side: | fixed f6de1cf |
| 39-53 | C | Title line under page names, loading: announcements, new-numbers, oper | One grey line becomes two lines of words and the page drops 22px (shift .10 to .66 on operator pages). | fixed 8fdd4b7ed |
| 39-54 | C | /calls/<id>, /leads/<id>, /inbound/<id>, /follow-ups/<id>, /agents/<id | Three pages in a row: | fixed 494e01d |
| 39-55 | C | Most client pages, loading | Two grey shapes one after the other: | fixed 494e01d |
| 39-56 | C | new-numbers, whatsapp, voices, reply-times, pip-quality, balances, qa- | Grey shape unlike the page: | fixed f9bb60235 |
| 39-57 | C | /settings/alerts, /lead-sources, /improve, /knowledge, /inbound/<id>,  | Panels arrive one by one and push the rest down: | fixed caf22b8b0 |
| 39-58 | C | /performance, /settings/alerts, /knowledge, loading | General words show first and are replaced: | performance fixed d88f8d2; /settings/alerts and /knowledge are their own fixers' |
| 39-59 | C | Client sidebar and bar, loading | The footer shows '?' and two dashes; the credit and live-call chips, 'New agent' and 'Add credit' arrive later and push the bar's other buttons left. | fixed eeb673d82 |
| 39-60 | C | /auth/accept-invitation and /auth/admin/bootstrap without a code, load | The whole form shows for a moment (Accept with Google, password boxes), then is swapped for 'This invitation link is missing its code'; the card jumps | fixed 7670f16c7 |
| 39-61 | C | /auth/account, loading | After 'Checking your session' it goes on to /c/<business>/account by way of three different frames. | fixed 7670f16c7 |
| 39-62 | C | Privacy notice, printed | The tilted red 'Draft for your advocate's review' stamp has its top and right edges cut off by the paper margin. | fixed 83837e2 |
| 39-63 | C | Legal pages, printed | 28 sheets. | fixed 277cd2ad1 |
| 39-64 | C | /roi, printed | The calculator and result cards are split over pages 1 to 3; Sign in, Get started, the menu and the footer's links print. | fixed 8eaf5cb01 |
| 39-65 | C | Both consoles, 639px and under | The logo leaves the bar, so no phone page carries our name until the drawer opens. | fixed b1b172d |
| 39-66 | C | Client and operator top bars, all widths | The same search stands at the left as 'Find' in one console and at the right as 'Search' in the other; it folds to an icon at 1279 in one and at 639 i | fixed b1b172d |
| 39-67 | C | /leads, 720px (also 200% zoom) | 'Name or last digits' sits 18px lower than the box beside it, 'Columns' stands alone at the right, 'Not coming' alone on a second line: | fixed 02da7fa |
| 39-68 | C | / (dashboard), 720px | Four figures in a row of three: | fixed 25ddc83 |
| 39-69 | C | /integrations, 320 (seen with our own set of answers, as the sample da | Email addresses break as 'gmail.c / om'; Test, Disconnect and Connect another stack in three rows per account while Keys puts Test and Disconnect in o | fixed 176a9ac23 |
| 39-70 | C | /data-rights, 'Why?' beside the title, 1366 | Two bubbles open at once: | fixed a9c95f86f |
| 39-71 | C | Client console, phone on its side (812x375) | The notice and bar hold the top 97px and one failure notice the bottom 110px, so 168px of the page is left. | fixed a9c95f86f |
| 39-72 | C | T/* section strips and /admin/ops/config groups, 375 and 768 | The focused link stays half out of view: | fixed f66cd78ea |
| 39-73 | C | /settings/business 'Your rules', /settings/lead-details 'Outcome meani | A box reached by Tab stops half under the phone's bottom bar (2/5 and 3/5 hidden). | fixed c7fa5d0 |
| 39-74 | C | /admin, T overview, T/credits, 375 and 768 | Focus lands under Pip's round button: | fixed c7fa5d0 |
| 39-75 | C | Some links and folds give no sign under the mouse: the lead's name and | Hovering changes nothing, or a 2% grey nobody can see, while the same kind of link beside it underlines or turns grey. | fixed addf23417 |
