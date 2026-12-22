# Every fault found in the UI audit

One row per fault, none left out. The number leads to its file: `02-7` is fault 7 in `02-kit.md`, with the measurement, the cause and the fix.
Status: open, fixed (with the commit), not a fault (with the reason), or waiting (for whom). A row is never deleted.

**90 faults: 4 A (broken or unreadable), 29 B (clearly wrong), 57 C (polish).** 2 of 21 areas are in.

| File | Area | A | B | C |
|---|---|---|---|---|
| [02-kit](02-kit.md) | The shared kit (key 02-kit) | 1 | 11 | 22 |
| [03-dashboard-results](03-dashboard-results.md) | Dashboard and results: /c/sri-clinic, /attention, /improve, /performance, /quality; components/improve, compon | 3 | 18 | 35 |

| # | Severity | Where | What is wrong | Status |
|---|---|---|---|---|
| 02-4 | A | A drawer with a form: 1440 and 375 | Typing is thrown away without a word when the person presses Escape, taps beside the drawer, or drags the sheet down. | open |
| 03-1 | A | /c, staff, all widths | "Add credit" in Credit and spend is offered to staff, and leads to a page that only says "Only the account owner can see spending." The page head hide | open |
| 03-2 | A | /performance, phone | Three tables lose a fact on a phone with nothing in its place: | open |
| 03-5 | A | /c, pinned card, renaming | On a phone the name field is left 73px wide (28 high): | open |
| 02-1 | B | Every button, chip, pill and field, all widths | Words sit 1.5 to 2.3 px above the middle. | open |
| 02-2 | B | Any row with two kinds of control, desktop | Heights never match: | open |
| 02-3 | B | Every confirm dialog and every ActionButton, desktop | A short label floats in a wide button: | open |
| 02-5 | B | Labels, table heads, small buttons, all widths | Every "medium" weight shows as ordinary text, because Nilo has only 200, 400 and 600. | open |
| 02-6 | B | Every form, all widths | Labels, help and error sentences are 12 px, while the look's small text is 13.5 and table text 15. | open |
| 02-7 | B | Disabled text fields, all widths | A switched-off text field looks exactly like a live one: | open |
| 02-9 | B | Tick boxes and round buttons, desktop and phone | 88 hand-made ones in 12, 13, 14, 16 and 20 px; about 25 name no colour, so the browser draws them blue; the rest come in two greens. | open |
| 02-10 | B | Lists with tick boxes on a phone (Leads, Callbacks) | In a card the first value stops 44 px short of the edge ("Hot" at 688, "3:12" at 732 under it), so the right column is ragged | open |
| 02-11 | B | Copy button with words, 1024 and 375 | "Copy phone number" breaks in two: | open |
| 02-12 | B | Calendar and date range, all widths | Day columns are uneven: | open |
| 02-13 | B | Pointer over any button, desktop | The arrow stays an arrow on all buttons, menus, tabs and chips, but turns into a hand on links with the same look. | open |
| 03-3 | B | /c, /attention, /improve, /performance, broken | A server failure reads "We could not load this. | open |
| 03-4 | B | /improve, broken | Seven of the nine cards share one read, so one failure prints seven identical red notices (nine in all; the page is 2,178px long on a phone). | open |
| 03-6 | B | /c pinned cards, wide | Up and down arrows move a card, but at 1440 the cards stand side by side, so "down" moves it right. | open |
| 03-7 | B | /c, /performance, all widths | "vs the previous 7 days" is printed under every figure (4 on the dashboard, 6 on Performance). | open |
| 03-8 | B | /c, Credit and spend, 1440 | "Calling credit left" then "About 171 to 240 minutes left" at 26px: | open |
| 03-9 | B | /performance, wide and phone | Five charts are a panel with the chart inside it with its title hidden, which the HOW-TO tells us not to do. | open |
| 03-10 | B | /performance, filter panel | The switch "Include my test calls" stands on the label line of Dates, at the far right, 58px above the row of controls it belongs with. | open |
| 03-11 | B | /performance, "Day by day, week by week", 1440 | The panel is stretched to the height of the two chart panels beside it, leaving 112px of white under the last row (68px over 26px in the staff view, a | open |
| 03-12 | B | /performance, How fast your agent answered | Words in the figure's place: | open |
| 03-13 | B | /performance, busy hours, Show as table | The table is 25 columns: | open |
| 03-14 | B | /performance dates on a phone | The date box is cut at its foot: | open |
| 03-15 | B | /quality head | One chip for each report stands in the page head for ever: | open |
| 03-16 | B | /attention | Buttons say "Add credits"; everywhere else (dashboard head, tile, billing) it is "Add credit". | open |
| 03-17 | B | /attention, empty | "No problems right now. | open |
| 03-18 | B | /improve, Compare your campaigns | Its own hand-made table: | open |
| 03-19 | B | /improve and campaign / line Improve, phone and side column | When a card's small line wraps, its i jumps to the far right edge and hangs between the two lines, away from the words (4 of 9 cards at 375, two at 14 | open |
| 03-20 | B | Fields in a row: What it knows chat, performance filters, answer forms | A field meant to have no top margin keeps 4px: | open |
| 03-53 | B | What it knows and /knowledge, answering a question | One row of three buttons at three heights and two word sizes: | open |
| 02-8 | C | Switch, all widths | An off switch is a white track with a 1 px pale line on a white panel, so only the grey knob shows; when it cannot be used it is half see-through and  | open |
| 02-14 | C | Menus with one icon | Words do not line up: | open |
| 02-15 | C | NumberField with a unit | "600" sits left of the middle and "seconds" hangs by the + sign, while a plain number is centred | open |
| 02-16 | C | Date fields | The field shrinks (208 against 256) when it gets a clear button, so two dates in one form have different right edges; the x hangs outside the box | open |
| 02-17 | C | Search box, phone | The hint is 12 px but typed text is 16, beside other fields whose hint is 16: | open |
| 02-18 | C | Drawer, phone and desktop | Title 16 against the dialog's 17; description 13 against 15; on a phone its buttons sit small at the right while a dialog's fill the width | open |
| 02-19 | C | Selection bar and filter tags, phone | "Clear selection" drops alone to a second line, 8 px in from the text above; "Clear all" 6 px in; both look out of line | open |
| 02-20 | C | Announcement bar, phone | A 14-word title is cut to "Calls on 26 October may..." although half the width is free: | open |
| 02-21 | C | Stat band, phone and 1024 | The small trend line sits beside the figure for "292" and drops under it for "Rs 2,882.00", so four figures have two shapes | open |
| 02-22 | C | Clear against Studio cards | Same lines, 2 px apart: | open |
| 02-23 | C | Confirm dialog after it worked | "Cancel" comes back to life beside "Removed" for about a second, offering to cancel what is done | open |
| 02-24 | C | Large and red buttons told to fill the width | Their words go to the left unless the screen adds its own centring by hand | open |
| 02-25 | C | A `select` with an icon, desktop | 30 high beside 35.4 fields | open |
| 02-26 | C | Tiny writing | Below the look's 13.5: | open |
| 02-27 | C | Focus ring on the page ground | A white band between button and ring on the green-grey page; six ring styles in the kit | open |
| 02-28 | C | Press, with reduced motion on | Filled, bordered and red buttons show nothing when pressed | open |
| 02-29 | C | Config search results | No hover at all | open |
| 02-30 | C | InlineEdit, phone | Editing box about 34 high between 44 px tick and x | open |
| 02-31 | C | Chart captions | "Show as table" floats between the title and the line under it when there are two lines; legend marks are a dash (lines), a dot (ring) and a square (b | open |
| 02-32 | C | Pieces from the older set | Corners 7, 9, 10, 11, 13, 14 px and brown-tinted shadows and bevels, against 8/12 and no resting shadow | open |
| 02-33 | C | Campaign-step number badge | White on blue 4.4 to 1, needs 4.5 (12 px) | open |
| 02-34 | C | The kit page itself | Its drawer note says "Unsaved typing asks before it closes"; it does not. | open |
| 03-21 | C | Page heads | The filled button is 37 high with 16px sides, the bordered ones beside it 35 with 12px. | open |
| 03-22 | C | /c, Latest calls and others | Cards end with more white than they begin with: | open |
| 03-23 | C | /c, pinned charts | Charts in Pip's cards start their numbers 20px in from the title's edge and stop 8px short of the right edge; the panel charts above run edge to edge. | open |
| 03-24 | C | /performance Activity chart | Same: | open |
| 03-25 | C | Date range picker | The chosen stretch is drawn as loose squares with gaps of 4 to 9px, uneven because each column takes its heading's width. | open |
| 03-26 | C | All charts | Axis words are 11px, the hour words on the busy chart 10px and pale. | open |
| 03-27 | C | Charts, "Show as table" | Numbers stand at the left of their column, headings bold; the tables elsewhere put numbers at the right. | open |
| 03-28 | C | /c, This week | The Calls figure stands 2px lower than the three beside it (540 against 538), because of its small line. | open |
| 03-29 | C | /c, pinned cards on a phone | The title's middle is 9px lower than the arrows and X beside it (350 against 341). | open |
| 03-30 | C | /c, Needs you | "Ready to book" chip, then "6 caller nouns at Ready to book": | open |
| 03-31 | C | /c, Agents now | A line starts with a small letter: | open |
| 03-32 | C | /c, notices | Rows in the notice panel start 34px in (coloured bar), every other panel 20; "Details" ends 3px before the buttons under it. | open |
| 03-33 | C | /c, How callers sounded | The ring sits at the left of its panel with 190px of empty white beside it; at 1024 the same. | open |
| 03-34 | C | /c, trial | Free minutes: | open |
| 03-35 | C | /c, trial, last test calls | The length is in the machine typeface ("3:09"), every other call length in the page's own. | open |
| 03-36 | C | /c, removing a pinned card fails | The toast says one sentence twice ("The sample API saves nothing" / "The sample API saves nothing. | open |
| 03-37 | C | /attention | The filter chips stand in another order (Ready to book, Needs you, Delivery failed) than the rows (Needs you first), though the page says "Most urgent | open |
| 03-38 | C | /attention, wide | Chips sit in a fixed 192px column, so titles begin 78 to 130px after a short chip. | open |
| 03-39 | C | /attention | A WhatsApp row's red chip just says "WhatsApp", not what is wrong. | open |
| 03-40 | C | /improve | Three ways to write the same hours: | open |
| 03-41 | C | /improve | "What works" form: | open |
| 03-42 | C | /performance | The page and its funnel call them by the business's own word ("Interested ..."), the tables and the busy switch say "New leads" for the same count (34 | open |
| 03-43 | C | /performance | The last-hour line has no words or scale: | open |
| 03-44 | C | /performance 1024 | Six figures stand four and two, leaving half a row empty. | open |
| 03-45 | C | /performance phone | 6,258px long; Day by day is one card of five lines for each day, seven of them (1,070px). | open |
| 03-46 | C | /performance, narrowed | "The two panels below count every call." stands loose on the tint above two panels. | open |
| 03-47 | C | /performance titles | "Day by day, week by week", "How calls went, week by week", "Who was on the call, and how it went": | open |
| 03-48 | C | /quality, 1440 | What we tested ends 34px above Known limits beside it (698, 732). | open |
| 03-49 | C | /quality | "Problems found 23" under a red chip that says the same; "Since last month: | open |
| 03-50 | C | /quality folds | Bullets' words begin 4px left of the fold's title; the two folds are 12px apart where every other block is 20. | open |
| 03-51 | C | What it knows, chat | The agent's answers have the 12px side padding of a bubble but no bubble, so they stand 12px in from the field under them. | open |
| 03-52 | C | What it knows, Mistakes on real calls | Three quiet actions on one mistake: | open |
| 03-54 | C | /c, trial, test call | Half a number (98765) is answered with "Tick that this number is your own.", not "Finish the number". | open |
| 03-55 | C | /improve, Past weeks | "Past weeks" is offered with none to show; pressed, it says "No earlier weeks yet." 4px under the button. | open |
| 03-56 | C | An Inbound line's Improve fold, 1440 | Cards side by side end at different heights: | open |
