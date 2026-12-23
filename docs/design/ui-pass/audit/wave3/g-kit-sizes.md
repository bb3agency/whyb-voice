# Wave 3, g-kit-sizes: the shared pieces as one family

How it was measured: all 123 pages of both consoles in Chromium at 320, 375, 768, 1024, 1440 and 1920 (paying account), the client's pages on a trial at 1440 (all) and 320 (7),
62 pages of an empty account at 1440, and all 123 at 375px with the browser's own text size at 32px (200%). For every page: padding, radius, border, shadow, text size, weight, line height and
icon size of each panel, chip, button, tab, field, heading, table head, fold and tick box; cards of one row; edges that miss by 1 to 8px; words cut, over each other or past the edge; contrast.
`s` = apps/web/src/app/c/[slug], `a` = apps/web/src/app/admin, `k` = apps/web/src/components.

| # | Sev | Place, width, state | What is wrong, with numbers | Cause | Result |
|---|---|---|---|---|---|
| 1 | B | Client bar, 320, on a trial | Pip's button stands at 285 to 329 on a 320 screen | s/ClientTopHeader.tsx: five controls and the trial's days | fixed 002a3aee8: beside the trial the live calls give way; everything ends at 304 |
| 2 | B | Client bar, 375, text at 200% | The bar was 475 wide on a trial, the bell cut at 426 | controls of 88px each | fixed 002a3aee8: on a phone the controls keep their 44px and the words grow |
| 3 | B | Operator bar, 375, text at 200% | Find (200 to 288) lay over the bell (151 to 239) | a/layout.tsx | fixed 002a3aee8 |
| 4 | B | Operations, 375, text at 200% | "Halt all outbound calling" ran 41 and 57px out of its button, "Resend stuck messages" 39 and 55 | k/arc/feedback.tsx keeps a label under 37 letters on one line | fixed 002a3aee8 |
| 5 | B | Leads stages, Needs attention, a client's Activity and Credits, New numbers, Campaigns, from 640px | The chosen filter had a black outline and no green, and in the group beside it the chosen one was green | k/interior/segmented-control.tsx: 1edc02af0 wrote the phone's face of another control over it | fixed f07bf6371, with a test |
| 6 | B | 53 files, text set larger | 104 text sizes in px (table heads, fold titles, counts, chips' numbers) and the inputs of a phone stayed as small as before while the rest grew | `text-[12px]` and the like; app/globals.css `16px` | fixed 275bda466 and the commit after it: the same sizes in rem |
| 7 | B | 32 of 123 pages, 375, text at 200% | The page slid sideways, 89 things past the edge; names stood a letter to a line ("Ash / a", "Telug / u"), 228 broken words | margins, gaps and icons doubled too, labels held to one line | fixed in app/globals.css and app/look.css. Measured before the last two changes: 24 pages (most by 2 to 25px), 33 things, 73 words. The rest is row 23 |
| 8 | C | Side menu, text at 125% and 150% on a computer | The panel kept 255px, so names were cut | k/sidebarCollapse.tsx | fixed 002a3aee8: its width follows the text |
| 9 | C | Bar at the foot, 375, text at 200% | "Leads" and longer names ran into each other | s/PhoneBar.tsx | fixed 002a3aee8: they stop at 4.25% of the width |
| 10 | C | 28 files | The icon in a button was 14 or 16px, 6 or 8px from the words, in the same kind of button | call sites, and ActionButton's own 8px gap | fixed 9a2ee736c: 16 and 8 in a full button, 14 and 6 in a small one or a text action |
| 11 | C | A client's Commercials, Balances, 1440 | Two cards of one row 418 and 354px tall, 458 and 408 | `items-start` | fixed 9a2ee736c |
| 12 | C | Billing (three tables), Operations, Exchange rate, the call loop, Improve, one call | Column names 13.5px muted, in three weights, beside every other table's 12px faint; rows 14px padded against 12 | tables made by hand | fixed ffecc7851: `CARD.headRow` |
| 13 | C | Messaging consent, Call notices, one call | A folded panel 74px tall with a 15px title, beside every other's 60 and 17 | `Disclosure` in its inline form | fixed ffecc7851 |
| 14 | C | Line protection, 320 | "Ring back, called 12 Dec, 9:30 am" on two lines, its icon 60px from the words | s/settings/line-protection/LineProtectionScreen.tsx | fixed ffecc7851: on a phone the time alone, under "Ring back · 3" |
| 15 | C | Every campaigns page, 320 | "Campaign / s" in the bar | s/ClientTopHeader.tsx | fixed ffecc7851: a step smaller there |
| 16 | C | Operations, 375, text at 200% | "Runn / ing", "Unkn / own" in the five states | a/ops/OpsStatusStrip.tsx, two columns | fixed ffecc7851: one column |
| 17 | C | Switch engine, 1440 | A 36px button in a panel's head, where every other is 34 | a/ops/engine/EngineSwitchScreen.tsx | fixed ffecc7851 |
| 18 | C | Operator menu; tabs of Knowledge, Follow-ups and Pip | The open page was not bold, the open tab was black, where the client's menu, the agent's tabs and a client's tabs are bold green | a/layout.tsx, k/interior/tabs.tsx | fixed 275bda466 and 868020dea (the frame drawn while the console opens too) |
| 19 | C | Integrations' tiles, first agent | Icons with a thinner line (1.75) than all others (2) | k/console/iconTile.tsx, s/agents/first/JobChoice.tsx | fixed 275bda466 |
| 20 | C | An agent's prompt page | The chosen copy was grey, not the selected green | a/tenants/[tenantId]/agents/[agentId]/prompt/sections/told.tsx | fixed |
| 21 | C | Leads, 375, text at 200% | The stage picker showed nothing but its arrow | s/leads/LeadsScreen.tsx, on one line with List and Desk | fixed: it has its own line |
| 22 | C | Both bars | 12 and 16px between the operator's controls, 6 to 12 between the client's | a/layout.tsx | fixed 002a3aee8 |
| 23 | C | 375, text at 200% | Some pages still slide by 2 to 25px, and a long word in a row with a button still breaks | rows laid out per screen | fixed 23 Dec: 34 of 123 console pages had something, now none; one rule in `globals.css` for screens under 18rem, and eight small ones where a row needed its own |
| 24 | C | Spending, What each result cost, 1440 | The title stands 4px lower than in the panels round it, because the switch beside it is 40px tall | k/console/section.tsx | fixed 23 Dec: every title at 23px, beside a switch too; nothing laps at 375 to 1440 |
| 25 | C | Wrapped button with an icon, 320 | The icon stands at the left edge and the words in the middle | a wrapped line takes the whole width in CSS | fixed 23 Dec: that button drops its icon on a phone |

## Dark
Nobody can reach it (D-471: nothing sets `.dark`). In a sample of 16 console pages the chosen row and the chosen filter were 2.3:1 there; both now take the light green as other pieces do.
The rest of the consoles in dark was not brought to 4.5:1. In light no words under 4.5:1 were found on any page.

## Checked and right
On 1440: 240 client and 288 operator panels with one padding (18 and 20px), radius and border; 434 chips of one size; fields 36px and full buttons 36px in one row; small buttons 34px everywhere;
20px between panels; page titles at one height; every dialog and drawer opened (20) with the title, the cross and the foot in one place. No words over words, no control past the edge and no
near-missing edges at 320 to 1920 at the usual text size, apart from the rows above.
