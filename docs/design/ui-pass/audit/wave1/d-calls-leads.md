# Wave 1, d-calls-leads: Call logs, one call, Leads, Follow-ups, Call-backs, Call outcomes, Lead details, Leads & hours, saved views

Looked at with the sample account as owner, staff, empty, failing and after a save, at 1440, 1024 and 375, and by reading every screen of the area.

| # | A/B/C | place, width, state | what is wrong | cause | fixed in, or why not |
|---|---|---|---|---|---|
| d-1 | A | /leads, table on "Interested", then Desk | the desk shows all six stages (12 people) while the top says "2 people at Interested" and Export CSV and the bulk bar take those 2 only; nothing on the desk shows a stage is chosen | LeadsScreen: one lens for both views | 4922c716d |
| d-2 | A | /leads?follow_up=… ("Start for leads"), when the desk was used last | "Tick the people…" over a desk that has no tick boxes: a dead end | LeadsScreen `readView` | 4922c716d |
| d-3 | B | /leads?status=… from a chart, when the desk was used last | the link's stage is ignored | the same | 4922c716d |
| d-4 | B | /leads desk, list failing | "We could not load this" seven times, no Try again in six of them | LeadDesk per stage | 4922c716d |
| d-5 | C | /leads desk 1440 | the column with the tick chip ("Visited") stands 2px lower than the five others | LeadDesk `h3` baseline | 4922c716d |
| d-6 | B | /leads, ticks made, then Desk | the bulk bar goes on for people nobody can see ticked | LeadsScreen: ticks outlived the view | 4922c716d |
| d-7 | B | /leads, one lead, every width | after a stage, owner or name is saved the control falls back to the old value until the list is read again: a save that looks refused | lib/api/leads `useEditLead`: only asked for a re-read | 4fa42524c |
| d-8 | B | one lead, 375 and 1024 | a wrong name cannot be corrected on a phone or a tablet: the pencil is only in the table, which starts at 1024 | LeadDetailScreen had no edit | 4fa42524c |
| d-9 | B | /leads and one lead, stage New | "Set after a call" beside the New stage of a lead no call has reached | leadLabels `stageSetBy` | 4fa42524c |
| d-10 | B | /calls summary | calls the team marked "needs you" are not counted ("3 to call back." over four such rows); Needs attention counts them | CallsScreen `needYou` | ef4246508 |
| d-11 | B | /callbacks, a late or missed call-back | nothing on the row or in its menu rings the person; the hint says "call them yourself" | CallbacksScreen menu | ef4246508 |
| d-12 | C | /callbacks | one thing, three names: "still to come", "Waiting", "Upcoming"; "3 still to come, 3 overdue" | CallbacksScreen | ef4246508 (waiting; "all overdue") |
| d-13 | B | /calls and /leads filters | the mark is "Done" and "Marked done", its filter "Handled?" and "Not handled yet" | lib/callFilters | ef4246508 |
| d-14 | C | /leads Filters | "Last called" beside "Last call", and "Direction" where the log says "Which way" | MoreFilters | ef4246508 |
| d-15 | C | row menu, staff | the same reason three times, and for WhatsApp the reason about calling | followUpActions | ef4246508 |
| d-16 | C | one call | "Your agent picks up where this call stopped." stands far from Call back and says nothing alone | CallBackAction | ef4246508 |
| d-17 | C | /calls 1024 | "Include test calls" wraps and stands 4px in from the row above and below | CallsScreen | ef4246508 |
| d-18 | B | a Follow-up, Change the message, when the step's message is no longer approved (and Change who calls, when its agent is gone) | Save closes the dialog and changes nothing | StepEditDialog | 85da372a6 |
| d-19 | C | the same dialog | a message is chosen by its name alone, with a language code | StepEditDialog | 85da372a6 (its words under the list, the language's name) |
| d-20 | C | /follow-ups, "Connect WhatsApp" on a ready-made one | opens the top of Integrations, not WhatsApp | followUpCopy `NEED_FIXES` | 85da372a6 |
| d-21 | B | /lead-sources, 1440 and 375 | the hours, half of the page's name, are in a closed row three panels down (1,470px; 2,900px on a phone), and "Change them" on a campaign and on an agent opens the page's top | no anchor | 286c27bc8, campaign links in 467482db2 |
| d-22 | A | /lead-sources, hours changed, then a link | the change is thrown away without a word | CallingPlan had no leave question | 286c27bc8 |
| d-23 | B | /lead-sources, holidays | choosing a day does not add it: a second button does, and Save stays grey or leaves the day out | CallingPlan | 286c27bc8 |
| d-24 | C | /lead-sources, closed "When to call" | "9am to 9pm" though some days are off | CallingPlan | 286c27bc8 |
| d-25 | C | /lead-sources, Call-backs | "After that it shows as missed": the Call-backs page says "Ran out of time" | CallingPlan | 286c27bc8 |
| d-26 | B | /lead-sources, Waiting for you | "No name given" with Call now and no way to see who it is | HeldLeads | 286c27bc8 (opens the person) |
| d-27 | C | the same at 375 | "Lakshmi will / call" breaks, and a dot hangs at the line's end | HeldLeads | 286c27bc8 |
| d-28 | C | Recent deliveries, screen reader | the table is read out as "Ingest activity" | DeliveryLog | 286c27bc8 |
| d-29 | B | /settings/lead-details | "Every call becomes a lead. These are its columns.": untrue (a lead is somebody who showed interest) and a developer's word | LeadDetailsView | 64b4753e5 |
| d-30 | B | the same, Rename and Rename stages | names typed there are lost without a question when a link is pressed | no leave question | 64b4753e5 |
| d-31 | B | Save this view (/calls, /leads) | the name box opens without the cursor: what is typed goes nowhere; Cancel drops the keyboard at the page's start | SavedViewBar | a50ee169b |
| d-32 | B | /leads 375, Add to a campaign and Run a Follow-up | the campaign chosen by itself reads "New year gree", so people can be added to the wrong one | AddToCampaign, StartFollowUp | a50ee169b |
| d-33 | B | the sample answers | the leads list always sent ten columns under names the real server does not have: Phone and Last call were dashes in every picture, and 39-12 was judged by it | preview/data.cjs, mock.cjs | d14f8cfaa |
| 39-12 | B | tables, founder 23 Dec | below | leadsTable, useLeadRowKit, callColumns | 10c44fd2c, d27718ae3 |

## The tables (39-12), measured

Every table: cells keep 12px at both sides, heads and words start on one line, the first words stand 20px from the panel's edge and the last mark the same, and the page itself never scrolls sideways.
That was right before and is not changed (`components/console/dataTable.tsx` is untouched). What was wrong is how the columns shared the room.
Rows are the sample's twelve leads; "cut" counts last-call sentences that end in "…".

| Table, width | before | after |
|---|---|---|
| Leads, 5 columns, 1920 | rows 74 to 96, 2 cut, room beside the words 57 to 165px | rows 70 to 74, none cut, 45 to 103px |
| 5, 1440 | name to stage all 183px; 8 cut | 171, 149, 161, 264, 168; none cut |
| 5, 1366 | 9 cut, rows 92 to 116 | 2 cut, rows 74 to 96 |
| 5, 1280 | 9 cut, half the chips in two lines, the name's pencil 2px from the next column | 2 cut (three lines there), one chip in two lines, 12px |
| 5, 1024 (scrolls) | 9 cut, rows 92 to 116 | none cut, rows 74 to 96 |
| 8, 1920 | 1,742px in 1,582: scrolls 160 | fits |
| 8, 1440 | scrolls 383, 8 cut | scrolls, none cut |
| 14 (all), 1920 | 2,743px: a Yes or No and a date took 232px each | 2,264px: 109 and 119px |
| 14, 1440 | 8 cut, "Incoming call" in two lines | none cut, one line |
| Owner's words | 9px right of their column's name, the browser's own black arrow | on its line, the arrow of every other choice |
| Call logs, 1366 | caller 279px, rows 68 to 110 | 297px or more, rows 66 to 88 |
| Call logs, 1280 | caller 192px, 4 sentences cut, rows to 132 | 242px, none cut, rows to 110 |
| Call logs, 1024 | 11 campaign names cut | none: a name that does not fit goes under the agent |
| Call-backs, 1024 to 1920 | even; the status takes what is over | not changed (its name column is another helper's) |
| Follow-ups, 1366 to 1920 | rows all 48, nothing cut | not changed |

At 375 the leads and the calls are lists and the other two are cards, all 16px from the panel's edge. With more columns than fit, the ticks and the name are held at the left, Call at the right, each with its line.
Left: two sentences of twelve are still cut at 1280, whole when pointed at and on the person's page.
