# Wave 3, theme e: the keyboard alone, and a screen reader

How it was looked at, by script in a real browser with the sample data (paying business unless said):

- Every address of both consoles, the sign-in pages and the public site at 1440 (169), 28 of them again at 375: Tab from end to end (ring, ring cut, hidden or covered stop, order), the accessibility
  tree (names, headings, tables, live regions, language), and axe with every rule. Pages alike in kind were opened once.
- 110 of those pages, and five on a phone: one button of each kind pressed with Enter ("after a save"): what opens, where focus starts, Tab right round, axe inside it, Escape, where focus goes back, what is said.
- Tabs, segments, menu, combobox, slider, calendar, number box, fold, sorting, ticks and Find by their usual keys on the kit page.
- Failing reads on 28 pages, an empty business and a staff member on the first of them.
- The product has one look, light (D-471), so "dark" is the same page.

`P/` is `apps/web/src/`, `C/` is `P/app/c/[slug]/`, `A/` is `P/app/admin/`, `K/` is `P/components/`.

| # | Sev | Place, width, state | What is wrong | Cause | Fixed in, or why not |
|---|---|---|---|---|---|
| 1 | B | Pip's cards, Suggested changes ("Not now"), every row hidden while its removal is on the way, or button greyed by another row's save | The focus fell on nothing: after 272 ms the page itself had it, and the next Tab began at the top | `P/lib/mainFocus.ts`: looked only for controls taken away, and a greyed button loses the focus after the look | c646aabfa |
| 2 | B | Every list in both consoles (60 tables on 42 screens) | No row had a header: a screen reader said "Call, button" and "₹4.50" without saying whose | `K/console/dataTable.tsx` and 14 hand-made tables, among them the invoice, Usage, the legal pages and Pip's own | c646aabfa |
| 3 | B | 66 places in both consoles, all widths | Buttons and links with one name many times: "Call now" 12, "Change" 7 to 9, "Accept" and "Why?" 9, "Show as table" up to 10, "Archive" 5, "Move", "Cancel", "Forget", "Answer", "Try it", "Approve", "Reject…", "Remove access", "Open", "Copy", "Download", "Show all 3" | One label per row, the row unnamed | c646aabfa: each says whose or what it is. Nothing changes on the screen |
| 4 | B | Business profile, Opening hours | 7 boxes named "Opens", 7 named "Closes", 7 ticks named "Closed": no day | `K/businessProfile/HoursEditor.tsx` | 57fb6431e: "Monday, opens" |
| 5 | B | Business profile: staff, services, branches, contacts | "Name", "Role", "Price" of every person under one name | `K/businessProfile/fields.tsx` | each row is a group, "person 2"; 57fb6431e |
| 6 | B | Every save that a message announces, both consoles | Heard twice: "Done: Wrote to Vani Schools", then "Sent" | `K/arc/feedback.tsx`: the button's hidden words and the message both spoke | c646aabfa |
| 7 | B | Any message closed with the keyboard, or its Undo pressed | The focus went to the top of the page | `K/arc/toast.tsx` stands at the end of the page | c646aabfa: back to where it was |
| 8 | B | Back from a call, a lead, a client | The focus was at the top of the list, not on the row that was opened | `P/lib/mainFocus.ts` | c646aabfa: the link opened with the keyboard has it again |
| 9 | B | New numbers, "Put it right", "Send its documents" | A broken list for a screen reader: axe "definition-list" and "dlitem", 12 places | `A/new-numbers/PapersDrawer.tsx` | c646aabfa |
| 10 | B | Lead sources, "Send test lead" | Passed or failed was a green or red icon only: its name was on a plain span, which is not read | `C/lead-sources/TestLeadDrawer.tsx`; the same in the profile's step list, the WhatsApp key guide and Pipecat Cloud | c646aabfa, 57fb6431e |
| 11 | B | Quality review of a Telugu call, "The words so far", an agent's test chat, a rehearsal, questions, Pip's answers | Telugu and Hindi letters marked as English: an English voice skips them | no language came with the words | c646aabfa: `scriptLang` reads it from the letters |
| 12 | C | Phone view, 1024 and up | Escape did nothing: the focus is inside the page it shows | `K/MobilePreview.tsx` | c646aabfa |
| 13 | C | One call, lead, agent, campaign, Follow-up, line | The page's title stayed "Call logs", so opening a call sounded as if nothing had happened | `C/ClientPageTop.tsx` | c646aabfa: "One call". Never the person's name, which the browser keeps |
| 14 | C | Knowledge, Settings of the platform, Voice response time, Call quality queue | Headings went from 1 to 3 | each file | c646aabfa |
| 15 | C | Invoice and receipt | Two headings of the first level on one page | `K/billing/documentParts.tsx` | c646aabfa |
| 16 | C | Lead details, with several campaigns | Three parts with one id: the second and third were named by the first | `K/leadFields/LeadSuggestions.tsx` | c646aabfa |
| 17 | C | Lead details and every page of fold panels | "Save", "Import", "Add a detail" in each panel, and nothing said which panel | `K/console/foldPanel.tsx` | c646aabfa: the content is a group with the panel's name |
| 18 | C | Knowledge | ⓘ was "About this section" 8 times, wherever the title holds a count | `K/console/section.tsx` | c646aabfa |
| 19 | C | Both consoles | The menu had no name among the page's other navigations | `C/ClientSidebar.tsx`, `A/layout.tsx` | c646aabfa: "Main menu" |
| 20 | C | First agent, result of the call | "Reading your call" said twice, once while loading | `C/agents/first/ResultStep.tsx` | c646aabfa |
| 21 | C | Any page with several failed reads | "Try again" up to 7 times, and nothing said of what | `K/ui.tsx` ProblemNotice | 57fb6431e: described by the notice's first line |
| 22 | C | How agents speak: "Edit: ధన్యవాదాలు → thanks" and 12 like it | An English word and a Telugu one in one name | A name can have only one language | left: said by the voice of the page, and the Telugu stands beside it as text of its own, marked |
| 23 | C | Leads and calls on a phone | The buttons a swipe shows (4 a row) are also in the row's menu, so they are met twice | `K/arc/swipe-actions.tsx` | fixed 24 Dec: the swipe's buttons are for the finger only; the menu, which holds the same actions, is what a reader and the Tab key meet |

## Looked at and sound

No trap on any page or in any dialog. Every dialog has a name, takes the focus, keeps Tab inside and gives the focus back; Escape closes the top one only; typed words are asked about first. Pip's panel is no
dialog that holds the page, so Tab leaves it on purpose. A console page opens with the focus on its content, so the menu is behind it; on the public site the skip link is the first stop. No ring was missing or cut. Arrows, Home, End, Page Up and Down, Enter, Space and Escape do what they should in every kit
piece. Errors move the focus to the first wrong field and are tied to it. axe found nothing else at 1440 or 375, on a page or in a dialog.

Not tried: a real screen reader (NVDA, TalkBack, VoiceOver). What it would say was read from the accessibility tree and the live regions of Chromium.
