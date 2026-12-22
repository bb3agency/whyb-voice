# The shared kit (key 02-kit)

Pictures are in `audit/shots/02-kit/`. Code paths are under `apps/web/src/`. "Button session" = the other session already has this in hand; reported for completeness.
One fault = one row; every row marked "yes" under Shared repairs many screens at once.

## Map

| Route | Purpose | Main action | Drawn by |
|---|---|---|---|
| `/admin/ops/kit` | Every shared piece in every state, for the people who build screens | None (nine section links at the top) | `app/admin/ops/kit/KitScreen.tsx`, `kitLayout.tsx`, `sections/{feedback,overlays,inputs,charts,structure,content,pipLive,callFlow}.tsx` |
| `/look-kit` | The old look beside the new one | None | `app/look-kit/LookKit.tsx` |

Opened and pressed, at 1440 and at 375 with touch (pictures `ov-<name>-<width>.png`; contact sheets `sA` `sB` `sC` `sD` desktop, `pA` `pB` phone):
InfoTip, Popover, RowMenu, Menu, Tooltip, ModalDialog (two), ConfirmDialog (two: rest, busy, done), Drawer (two, one with a menu open inside), NotificationCenter (items, empty, failed), HoverCard, SplitButton menu, toasts (success with Undo, info, warning, error with code), Combobox, MultiSelect, DatePicker, DateRangePicker, TagInput, InlineEdit, command palette, a save that fails inline, a save that succeeds. The whole page was read at 1440, 1024 and 375.

What draws each floating piece: dialog `components/modalDialog.tsx`; confirm `components/confirmDialog.tsx`; drawer `components/console/drawer.tsx`; phone menu `components/navDrawer.tsx`; menu `components/arc/menu.tsx`; popover `components/arc/popover.tsx`; toast `components/arc/toast.tsx`; button and field class strings `components/ui.tsx:1194-1300`; text actions `components/console/section.tsx:100-121`; pressed/busy/done/failed button `components/arc/feedback.tsx`.

## Exact measures

### Buttons (px; WHYB look at 1440, phone 375 touch, old look at 1440)
| Kit piece | 1440 | Phone | Old look | Side gap | Radius | Text |
|---|---|---|---|---|---|---|
| PRIMARY_BUTTON_LG | 48 | 48 | 48 | 20 | 8 (old 6) | 16/600 |
| PRIMARY_BUTTON | **37.4** | 44 | 36 | 16 | 8 | 15/600 (old 14) |
| PRIMARY_BUTTON_SM | **28** | 44 | 28 | 12 | 8 | 12/600 |
| SECONDARY_BUTTON | **35.4** | 44 | 34 | 13 (12 + line) | 8 | 15/600 (old 14/500) |
| SECONDARY_BUTTON_SM | **30** | 44 | 30 | 13 | 8 | 12/600 |
| DANGER_BUTTON | 37.4 | 44 | 36 | 16 | 8 | 15/600 |
| TEXT_ACTION, TEXT_ACTION_DANGER | 32 | 44 | 32 | 8 | 8 | 15/**500, drawn as regular** |
| TEXT_ACTION_SM | 32 | 44 | 32 | 8 | 8 | 13.5/500, drawn as regular |
| QUIET_ICON_BUTTON | 32 x 32 | 44 x 44 | 32 x 32 | - | 8 | - |
| ActionButton "Cancel" in a confirm | 37.4, **116 wide** | 44 | | **32.8** | 8 | 15/600 |
| the same word as a plain button | 37 (stretched beside a primary), 76 wide | 44 | | 13 | 8 | 15/600 |
| Toast button | 32 | 44 | | 11 | 8 | 13.5/600 |
| Bell, "more" trigger | 36 x 36 | 44 x 44 | | - | 8 | - |
| CopyButton icon / words | 28 x 28 / 32 | 44 / 44 | | - / 13 | 8 | - / 13/600 |
Up and down: 11.0 over and 12.4 under the line of text (37.4 button), 9/10 (30), 14.3/15.7 (44 on a phone). The drawn letters sit higher still: see fault 1.

### States
| State | What is drawn |
|---|---|
| Hover | Primary #004a2d; secondary 5% ink; danger 90% red; text action 10% green; icon 5% ink. Pointer stays an **arrow** on every `<button>` and is a hand on the same class on a link |
| Focus | 2px ring #17904f. Filled and bordered: 2px **white** gap even on the green-grey page. Text and icon: no gap. Danger: red ring. Fields: 25% green ring + green line |
| Pressed | Text action 15% green. All others have no colour, only a 3% shrink, which goes away with reduced motion: then **nothing** shows a press |
| Busy | Spinner + word, same width, full colour |
| Done | Tick + word, same width |
| Failed | "Try again" with an arrow and a thin red line round a green button |
| Disabled | Three ways: fills go 8% ink; bordered 4% ink; text actions 50% see-through |

### Fields and small pieces
| Piece | 1440 | Phone | Note |
|---|---|---|---|
| FIELD, FIELD_INLINE, FIELD_GROUP | 35.4 | 44 | side gap 13, text 15 (16 on a phone) |
| FIELD_INLINE_ICON on a `<select>` | **30** | 44 | the other field strings carry a least height, this one does not |
| Label, help, error | 12/16 | 12/16 | label 500, drawn as regular |
| FilterChip / filter tag with x | 30 / 28 | 44 / 44 | |
| Segmented control, period toggle | 36 | 48 | |
| TagInput | 38 | 70 with two tags | second row is empty |
| InlineEdit box | 32 | **about 34** beside 44 buttons | |
| Checkbox | 12, 13, 14, 16 or 20 by screen | 24 | |
| Dialog | radius 12, pad 24 | sheet: radius 16, pad 16 | title 17/600 |
| Drawer | radius 0, pad 20/16 | sheet: radius 16 | title **16**/600 |
| Popover, menu, bell / Combobox list / tooltip | radius 10 / 8 / 8 | same | card radius is 12 |

## Faults

| # | Severity | Route / state / width | What is wrong (measured) | Cause (file:line) | Smallest right fix | Shared? | Picture |
|---|---|---|---|---|---|---|---|
| 1 | B | Every button, chip, pill and field, all widths | **Words sit 1.5 to 2.3 px above the middle.** Measured on the drawn letters: primary 2.25, secondary 2.25, small primary 1.75, danger 1.75, large 1.6, chip 2.1, field 2.25. Icons are truly centred, so an icon beside a word (Rename, Saving, Try again, Show as table) looks lower than the word. This is the "words are not centred" complaint | Nilo's own font measures: 750 above, 200 below, capitals 700, so a capital's middle is 1.12 px high at 15 px; heights with a fraction (fault 2) add the rest. `app/layout.tsx:12` loads the font with no correction | Give `localFont` `declarations: [{prop:"ascent-override",value:"82%"},{prop:"descent-override",value:"13%"}]` (above minus below = 700 centres capitals exactly; 78/17 is the middle way for small letters), plus whole-pixel line heights. Not tried in a build: check headings and Telugu after it | yes, whole app | `ink-centring.png`, `kit-1440.png` |
| 2 | B | Any row with two kinds of control, desktop | Heights never match: primary 37.4, secondary 35.4, field 35.4, chips 30, small secondary 30, small primary 28, text action 32. Seen in the page header (38 beside 36), the filter row (36 beside 30), a script proposal (28 beside 30) | `ui.tsx:1256` (`py-2`, no line) against `:1280` (`py-1.5` + line); `:1275` has no line, `:1277` has one; `--text-sm` 15px keeps the 1.4286 line height, so 21.43 px (`app/look.css`) | One height per size: 36 and 30, by adding a transparent line and the same padding to the filled ones; set `--text-sm--line-height` to a whole pixel (22px or 20px) | yes; button session | `ov-popover-1440.png`, `k1440-5.png` |
| 3 | B | Every confirm dialog and every ActionButton, desktop | A short label floats in a wide button: "Cancel" is 116 px wide with 32.8 px each side; in the plain dialog the same word is 76 px with 13. The button is always as wide as its hidden "Try again" face, even when it can never fail | `arc/feedback.tsx`, all faces share one grid cell; `confirmDialog.tsx:114` uses ActionButton for Cancel, which has no status | Draw the hidden faces only when the button has a `status`; Cancel in ConfirmDialog a plain SECONDARY_BUTTON. 63 files use ConfirmDialog | yes; button session | `sA.png` (last two), `sD.png` |
| 4 | A | A drawer with a form: 1440 and 375 | **Typing is thrown away without a word** when the person presses Escape, taps beside the drawer, or drags the sheet down. The drawer can ask ("Keep editing"), but only if the screen tells it, and about 20 form drawers never do. **Pressed live**: `/c/sri-clinic/data-rights` (Log a request) and `/c/sri-clinic/messaging-consent` both closed on Escape with typed text and no question | `console/drawer.tsx` asks only for `dirty` or `useUnsavedGuard`. Text is **lost** where the form keeps its own words inside the drawer: data-rights, DNC, commercial terms, invite somebody, Pip routines (read in code). It closes without asking but keeps the words where the screen holds them (messaging-consent, AddSourceDrawer). Not told: `c/[slug]/data-rights/page.tsx:184,187,190`, `messaging-consent/page.tsx:96`, `lead-sources/{AddSourceDrawer:123,FieldsDrawer:136,TestLeadDrawer:51}`, `integrations/{AddDestinationDrawer:59,EditEndpointDrawer:102,developers/DevelopersScreen:302}`, `agents/actions/AgentIntegrationDrawer.tsx:46`, `billing/AddCredit.tsx:26`, `campaigns/JobIntegrations.tsx:200`, `components/copilot/workspace/Routines.tsx:168`, admin `ops/dnc/DncScreen.tsx:323,332`, `ops/VendorDeletionsPanel.tsx:149`, `ops/voices/hosted/VoiceDrawer.tsx:85`, `tenants/[tenantId]/{commercials/CommercialsScreen:121,members/PeopleScreen:261}`, `balances/ServiceDrawer.tsx:45` | In the Drawer itself: count any `input` event inside the body as a draft unless the screen says otherwise, cleared on close or success. One place, no screen changes | yes | `sB.png` (4th: closed with changed text) |
| 5 | B | Labels, table heads, small buttons, all widths | **Every "medium" weight shows as ordinary text**, because Nilo has only 200, 400 and 600. 487 places ask for it: the chosen option in a segmented control weighs the same as the others, field labels, status pills, setting names and text actions have no emphasis | `font-medium`: 388 in screens, 99 in the kit (`console/section.tsx:100-121`, `ui.tsx:1245`, `console/statusPill.tsx:35-58`, `console/metric.tsx:80`, `interior/segmented-control.tsx`, `interior/tabs.tsx`) | Decide each kit piece: 600 for chosen options and text actions, 400 for labels; then swap the word in the kit and sweep the screens. HOW-TO-CONVERT already says never write it | yes; text actions with the button session | `k1440-1.png` |
| 6 | B | Every form, all widths | Labels, help and **error sentences are 12 px**, while the look's small text is 13.5 and table text 15. An error is the smallest writing on the page | `ui.tsx:1245-1246`, `formValidation.tsx:343`; `--text-xs` was never raised in `look.css` | Set FIELD_LABEL, FIELD_HINT and the error to `text-meta` (13.5/20); FIELD already has its own top gap | yes | `k375-0.png` |
| 7 | B | Disabled text fields, all widths | A switched-off text field looks exactly like a live one: white, same line, same words. Combobox, number, money and date fields do go grey | `ui.tsx:1194-1213` have no `disabled:` part; 36 real fields can be disabled this way (InboundLineScreen:318,361; AlertTable:160,256; MemberRow:125; NumberRow:155,195; HowTheySpeak:121,424 ...) | Add `disabled:bg-surface-muted disabled:text-ink-faint disabled:cursor-not-allowed` to the three strings | yes | `k1440-0.png` ("SearchField, disabled") |
| 8 | C | Switch, all widths | An off switch is a white track with a 1 px pale line on a white panel, so only the grey knob shows; when it cannot be used it is half see-through and nearly vanishes. On is #17904f while every other chosen thing is #00603b | `ui.tsx:237` (SWITCH_TRACK) | Off track: a mid grey fill (3:1 against white); on: the action green | yes, 33 files | `k1440-1.png`, `k375-1.png` |
| 9 | B | Tick boxes and round buttons, desktop and phone | 88 hand-made ones in 12, 13, 14, 16 and 20 px; about 25 name no colour, so the browser draws them **blue**; the rest come in two greens. On the kit page alone, two greens (#17904f in Feedback, #00603b in MultiSelect) | No kit Checkbox; no `accent-color` in `globals.css` | `input[type=checkbox],input[type=radio]{accent-color:var(--color-action)}` in one rule, 16 px (24 touch), then drop local classes; one `CHECKBOX` string | yes | `pB.png` (5th against 10th) |
| 10 | B | Lists with tick boxes on a phone (Leads, Callbacks) | In a card the first value stops 44 px short of the edge ("Hot" at 688, "3:12" at 732 under it), so the right column is ragged | The tick box cell floats right, and the first lines are squeezed beside it: `console/dataTable.tsx:530` | Lay the card out as two columns (words, tick box) or give every value line the same right padding | yes | `kb10.png` |
| 11 | B | Copy button with words, 1024 and 375 | "Copy phone number" breaks in two: two lines of text in a 32 px button, touching top and bottom (146 x 32 at 1024; 142 x 44 at 375) | `interior/copy-button.tsx:113` has no `whitespace-nowrap`/`shrink-0`; the same is missing from every kit button string | Add both to the copy button and to the kit strings; let the row wrap | yes, 51 uses | `k1024-1.png`, `kb11.png` |
| 12 | B | Calendar and date range, all widths | Day columns are uneven: Mon to Thu 46 to 48 px, Fri to Sun 39 to 42. The chosen range shows as broken green blocks with white gaps of 2 to 5 px between them | `arc/calendar.tsx:150` table sizes its columns by the letters; the day button is narrower than its cell | `table-fixed` on the table, day button `w-full` inside a range | yes, 14 files | `ov-range-1440.png`, `ov-range-375.png` |
| 13 | B | Pointer over any button, desktop | The arrow stays an arrow on all buttons, menus, tabs and chips, but turns into a hand on links with the same look. Two pointer shapes for the same green button | Tailwind 4's base style; nothing in `globals.css` sets it back | `button:not(:disabled),[role=button],summary,label:has(input){cursor:pointer}` in the base layer | yes, whole app | not visible in a picture |
| 14 | C | Menus with one icon | Words do not line up: "Call back" starts 26 px in, its neighbours "Open lead" and "Rename" 0 | `arc/menu.tsx:118` draws the icon space only for the row that has one | If any row has an icon, keep the space in all; else none | yes | `ov-rowmenu-375.png` |
| 15 | C | NumberField with a unit | "600" sits left of the middle and "seconds" hangs by the + sign, while a plain number is centred | `arc/number-field.tsx:180-183` | Centre number and unit together | yes, 11 files | `k1440-1.png` |
| 16 | C | Date fields | The field shrinks (208 against 256) when it gets a clear button, so two dates in one form have different right edges; the x hangs outside the box | `arc/calendar.tsx:260,378` | Put the x inside the field, as SearchField does | yes, 14 files | `pB.png` (6th) |
| 17 | C | Search box, phone | The hint is 12 px but typed text is 16, beside other fields whose hint is 16: it jumps when you type | `arc/search-field.tsx:138` `max-sm:placeholder:text-[12px]` | Drop it and shorten the hints that do not fit | yes, 20 files | `ov-combobox-375.png` |
| 18 | C | Drawer, phone and desktop | Title 16 against the dialog's 17; description 13 against 15; on a phone its buttons sit small at the right while a dialog's fill the width | `console/drawer.tsx:206,210,233,245` | `text-heading`, `text-meta`, and the dialog's phone button rule | yes, 50 files | `pA.png` |
| 19 | C | Selection bar and filter tags, phone | "Clear selection" drops alone to a second line, 8 px in from the text above; "Clear all" 6 px in; both look out of line | `arc/filter-toolbar.tsx:132,183` side padding without the matching negative margin | Pull them back by their own padding; let the count and "Clear selection" share the first line | yes | `kb10.png` |
| 20 | C | Announcement bar, phone | A 14-word title is cut to "Calls on 26 October may..." although half the width is free: the action and x take 40%. The dot sits at mid height, away from the first line | `arc/announcement-bar.tsx:119-141` | On a phone put the action under the words; dot on the first line | yes, 3 files | `kb10.png` |
| 21 | C | Stat band, phone and 1024 | The small trend line sits beside the figure for "292" and drops under it for "Rs 2,882.00", so four figures have two shapes | `console/metric.tsx:81` wraps by width | Trend always under the figure below 1280 | yes, 25 files | `k375-1.png`, `k1024-0.png` |
| 22 | C | Clear against Studio cards | Same lines, 2 px apart: the heading row with a pill is 24 high, the other 22 | `arc/tier-comparison.tsx:109` | `min-h-6` on the heading row | one screen (Billing) | `k1440-6.png` |
| 23 | C | Confirm dialog after it worked | "Cancel" comes back to life beside "Removed" for about a second, offering to cancel what is done | `confirmDialog.tsx` turns it off only while pending | Also off on success | yes, 63 files | `sD.png` (5th) |
| 24 | C | Large and red buttons told to fill the width | Their words go to the left unless the screen adds its own centring by hand | `ui.tsx:1271,1298` lack `justify-center` | Add it; drop the local copies | yes; button session | - |
| 25 | C | A `select` with an icon, desktop | 30 high beside 35.4 fields | `ui.tsx:1213` lacks the least height its two neighbours have | Copy it over | yes | - |
| 26 | C | Tiny writing | Below the look's 13.5: 9 px bell count, 10 px sidebar count and heatmap hours, 11 px chart axes, calendar days, avatars, 12 px table heads and menu hints, 12.5, 13. About 150 pieces of 11 px on the kit page | `arc/notification-center.tsx:135`, `c/[slug]/ClientSidebar.tsx:187`, `arc/activity-heatmap.tsx:108`, `arc/calendar.tsx:154`, `console/dataTable.tsx:470`, `arc/menu.tsx:124` | Two sizes under body: `meta` 13.5 and one 12 for axes and counts | yes | `k1440-3.png` |
| 27 | C | Focus ring on the page ground | A white band between button and ring on the green-grey page; six ring styles in the kit | `ring-offset-2` with the default white in `ui.tsx:1256-1298`; `ring-brand/25`, `ring-brand-strong`, `ring-offset-app`, inner shadow in `interior/*` | Offset colour = page; one ring string | yes | `sB.png` (4th) |
| 28 | C | Press, with reduced motion on | Filled, bordered and red buttons show nothing when pressed | `globals.css:510` only shrinks | Add an `active:` colour (filled darker, bordered 10% ink) | yes; button session | - |
| 29 | C | Config search results | No hover at all | `app/admin/ops/config/ConfigSearch.tsx:244` uses `bg-surface-sunken`, which does not exist | `hover:bg-ink/[0.04]` | no | - |
| 30 | C | InlineEdit, phone | Editing box about 34 high between 44 px tick and x | `arc/inline-edit.tsx:203` | `touch:min-h-11` | yes | `pB.png` (9th) |
| 31 | C | Chart captions | "Show as table" floats between the title and the line under it when there are two lines; legend marks are a dash (lines), a dot (ring) and a square (bars) | `arc/chart-core.tsx:200` (`items-center`), `:118` | Align to the first line; one mark for all but lines | yes | `k375-1.png` |
| 32 | C | Pieces from the older set | Corners 7, 9, 10, 11, 13, 14 px and brown-tinted shadows and bevels, against 8/12 and no resting shadow | `interior/live-activity.tsx`, `progress-bar.tsx`, `new-items-pill.tsx`, `command-palette.tsx:165`, `dropdown.tsx`, `collapsible-banner.tsx`, `sticky-header.tsx`, `tree-view.tsx`, `floating-label.tsx`, `streaming-text.tsx` | Used ones (first four): move to tokens. The other six are not used by any screen (below) | yes | `k1440-0.png` |
| 33 | C | Campaign-step number badge | White on blue 4.4 to 1, needs 4.5 (12 px) | call-flow step badge, `sections/callFlow.tsx` draws the campaign piece | Colour is the campaigns' own: see "Not ours to change" | campaigns | `kb21.png` |
| 34 | C | The kit page itself | Its drawer note says "Unsaved typing asks before it closes"; it does not. Its sample leads go below zero, so the brush chart dips under its axis (sample only, not a chart fault). The page says it shows "every shared component" but leaves out 20: StatusPill, NoticeBox, Skeleton, Disclosure, Tabs, Pagination, LoadMore, SettingsLayout, StepFlow, SaveBar, ProgressBar, TaskSteps, choice cards, OTP, FileDrop, PasswordInput, TypedConfirmation, StatTile, routeLoading, WizardSteps | `sections/structure.tsx:154`, `sections/charts.tsx:41` | Wire it; clamp the sample at 0; add the missing pieces | no | `sB.png` |

## Two pieces for one job
| Job | Pieces today | Keep |
|---|---|---|
| Page title | `console/pageHeader.tsx`, `console/pageTop.tsx` (with two back links, BACK and BACK_CLASS) | PageTop |
| Box | `Card` (`ui.tsx:41`), `Section` panel, `console/panel.tsx` | Section/Panel |
| Figure | `StatTile` (`ui.tsx:513`, bold 700, 11 and 13 px; 1 user), `Metric`/`StatsBand` | Metric |
| Fold | `Disclosure` (3 styles), `Accordion`, `FoldPanel`, `HowItWorks` | Disclosure + FoldPanel |
| Pick one of a few | `SegmentedControl`, `PeriodToggle`, `Tabs` pills, `ChipGroup`, `FilterChip`, MoneyInput amounts (black line when chosen, others green ground) | SegmentedControl, FilterChip |
| Tabs | `interior/tabs.tsx`, SettingsLayout's own, TenantShell's own | one |
| Menu | `arc/menu.tsx` (13 px text), `interior/dropdown.tsx`, Combobox list (15 px) | arc menu |
| Message | `NoticeBox`, `AnnouncementBar`, `CollapsibleBanner`, 63 hand-made side-rule boxes, `ProblemNotice` | NoticeBox + AnnouncementBar |
| Progress | `ProgressBar`, `UsageMeter`, Checklist's own bar | UsageMeter |
| Steps | `Checklist`, `TaskSteps`, `WizardSteps` (unused), `StepFlow` | Checklist, StepFlow |
| Icon button | QUIET_ICON_BUTTON 32, CopyButton 28, InfoTip 24, close 32, more 36, bell 36 | one string, two sizes |
| Saved mark | `SavedNote` (`admin/kit.tsx`), `SavedTick` | SavedTick |
| Next page | `Pagination`, `LoadMore`, admin Pager | two at most |
| Choice cards | `choiceCard.ts`, `choiceCards.tsx` | one |
| Tag | `StatusPill`, `resultChip`, changelog tag, tier badge, script chip | StatusPill |
| Loading | `Skeleton`, `routeLoading` bars, chart skeleton | Skeleton |

**Built but used by no screen** (only the kit page or tests name them): `interior/{collapsible-banner,dropdown,floating-label,sticky-header,streaming-text,tree-view,wizard-steps}.tsx`, `arc/{changelog-feed,countdown,multi-select,script-editor,tag-input}.tsx`. `tests/componentConsumers.test.ts` names six of them, so read that before deciding. ScriptEditor also cuts its last line in half on a phone (`kb10.png`, fixed rows): repair if it is ever used.

## Sizes, weights, corners, gaps and greys really in use, against the tokens
- **Type**. Tokens: page 27, title 22, heading 17, body 15, meta 13.5, figure 26, transcript 16. In screens: meta 1532, body 929, `text-xs` 147, `text-sm` 93, heading 78, title 23, then 16 px 10, 12 px 9, 13 px 8, `text-2xl` 8, transcript 5, 11 px 4, 15 px 3, 1.125rem 3, and one or two each of 10, 14, 18, 19, 22, 26, 28 px, 0.6875, 1.25, 1.625, 2.25rem, `text-5xl`. In the kit: 13 px 36, 12 px 23, `text-xs` 20, 11 px 15, 12.5 px 9, and 9, 10, 10.5, 11.5, 14, 16, 17, 18, 20 px.
- **Weight**. Real: 400, 600. Asked for: semibold 605, medium 388 (kit 99), normal 42, bold 4.
- **Corners**. Tokens: 8 (md), 12 (card), full. In screens: md 123, full 94, sm 67, card 42, plain `rounded` 24, lg 13, xl 5, 2xl 3, and 3, 5, 7, 8, 10 px. Kit adds 2, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14 px.
- **Gaps**. `gap-2` 496, `gap-3` 291, `gap-1` 143, `gap-1.5` 113, `gap-4` 63, `gap-2.5` 16 and 5, 6, 0.5, 8, 10, 12; `space-y` 3 343, 2 236, 4 227, 1 141, 5 58, 1.5 42, 6 33, 0.5 33, 8 12. The decided 20 between panels is `space-y-5`, written 58 times; 16 and 24 do the same job.
- **Greys**. Tokens: ink, muted, faint, line, surface-muted. Written as see-through ink at 14 strengths: 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 10, 20, 25, 30, 60%. Hover alone uses 3, 4, 5, 6 and 8%. Also black 5/10%, white 5%, `slate-*` in documents, one `rose-400`.
- **Shadow**. shadow-card 4, shadow-sm 2, raised and overlay for floating pieces (as decided).

## Hand-made instead of kit: counts (full file:line lists in the annex)
| Kind | Client | Admin | Worst |
|---|---|---|---|
| Underlined links | 42 | 23 | six link styles |
| Green text links | 35 | 13 | |
| Bordered or padded or icon buttons | 40 between them | | first/shell:98, new/setupStep:68, FillPanel:64, CopilotPanel:455,532,954, VoiceComparisonScreen:700, ViewAsBanner:40, TeachBox:235, Routines:271,333, UpdateWatcher:316 (filled) |
| Panels | 35 | 2 | TopUp:270,463, MessageFields:156,295,332, PinnedCards:114 |
| Tables | 10 | 8 | RateCardPanel:226,554,1074, SpendPanel:160,205 |
| Chips | 23 | 2 (kit 7) | ClientSidebar:187 (10 px), BriefStep:416 (11 px) |
| Notices | 27 | 36 | one string copied 14 times: `flex gap-3 border-l-2 border-danger py-1 pl-4 text-body` (AddOperatorDrawer:138, LoadShedPanel:205, NumberPricePanel:208, OutboundHaltPanel:101, OutboxReplayPanel:401, TmRegistrationPanel:270, dncDrawers:94,273, CorrectionForm:266, EndTrialForm:120, RecordForm:311, RestatementForm:246, StartTrialForm:256, PaidStatusPanel:238) |
| Fields with no kit string | 2 real | 0 | script/GeneratePart:65,94 (about 25 high), leads/InlineName:87 |
| Kit field + local class | 48 | 40 | `font-mono` about 55 (money, phones, ids), `text-[16px]` 8 in agents/first, `h-9` TrialCallPanel:293,312, `min-h-9` QaQueueScreen:346,364, `py-1` BriefStep:246 |
| Kit button + local width/centring | 47 | | `w-full justify-center` 15, `max-sm:w-full max-sm:justify-center` 13, `w-full justify-center sm:w-auto` 13, `max-sm:w-full` 6 |
| Kit button + local height, padding, size | about 30 | | `TEXT_ACTION text-meta` 10 (should be TEXT_ACTION_SM), `max-sm:min-h-11` 5, `touch:min-h-12` 3, `py-2.5` 3, `h-10` QaQueueScreen:329, `text-[1.125rem]!` Helps:73, `px-2!` ReviewCard:393 |

## Better, not broken
1. A "full width on a phone" button string would replace 47 local copies in one go.
2. A kit `Notice` with a small size for inside drawers would absorb the 63 hand-made side-rule boxes.
3. A kit `Link` with two looks (in a sentence, on its own) would end six link styles.
4. A phone-number and money input without the code font: Nilo already has equal-width figures.
5. Dialog, drawer and popover titles all at `heading`, one close button, one corner: 12.
6. "Choose all / Clear" in MultiSelect in the same green as "Clear all" in the filter row.
7. Load only one hover grey (5%) and one pressed grey (10%) as named tokens.
8. A lint line that refuses `font-medium`, `text-[..px]` and `rounded-[..]` in `src/app`: most of the drift above came in that way.

## Not ours to change
- Campaign screens' folds, colours and old look (fault 33, the blue and green step rails).
- The "Calls have stopped" strip, notices about recording and AI, legal words, rates on the Clear/Studio cards.
- Odd sample names and dates in the kit page.

## Not checked
- Fault 1's fix in a running build (no builds allowed): the numbers come from the font file and from 4x pictures.
- Swipe on rows and dragging a sheet with a finger; the hover card with a real mouse; Safari and Firefox.
- SettingsLayout, StepFlow, FileDrop, PasswordInput, TypedConfirmation, OTP and NavDrawer were read in code; they are not on the kit page and were seen only where the screen auditors open them.
- The 1024 kit page below 15,000 px (Pip at work, call flow) was read in measures, not by eye.
- Fault 4's list comes from reading imports one level deep; two drawers were pressed live, the add-a-lead-source one could not be filled by my script. Whether the words survive a reopening was read only for the drawers named.


# Annex: every place, file:line

Prefixes: `a/` = src/app, `c/` = src/app/c/[slug], `admin/` = src/app/admin, `co/` = src/components. Lanes: client, admin, campaign (keeps the old look), site, kit.

## A. Kit button string with local classes
```
{
  client: 12938,
  site: 2049,
  admin: 7739,
  kitpage: 463,
  campaign: 1890,
  doc: 132,
  kit: 1588
}

## BUTTON const + local classes
15 justify-center w-full
      client|a/(auth)/auth/accept-invitation/page.tsx:107 PRIMARY_BUTTON; client|a/(auth)/auth/admin/bootstrap/page.tsx:63 PRIMARY_BUTTON; client|a/(auth)/auth/admin/reset-password/page.tsx:67 PRIMARY_BUTTON; client|a/(auth)/auth/google/callback/page.tsx:83 PRIMARY_BUTTON; client|a/(auth)/auth/google/callback/page.tsx:92 PRIMARY_BUTTON; client|a/(auth)/auth/google/callback/page.tsx:103 PRIMARY_BUTTON; client|a/(auth)/auth/reset-password/page.tsx:63 PRIMARY_BUTTON; admin|a/admin/qa-sampling/[sampleId]/QaReviewScreen.tsx:453 PRIMARY_BUTTON; admin|a/admin/qa-sampling/[sampleId]/QaReviewScreen.tsx:475 SECONDARY_BUTTON; client|a/c/[slug]/TrialBanner.tsx:303 PRIMARY_BUTTON; client|a/oauth/callback/[provider]/page.tsx:93 PRIMARY_BUTTON; client|a/oauth/callback/[provider]/page.tsx:101 PRIMARY_BUTTON
13 max-sm:justify-center max-sm:w-full
      admin|a/admin/new-numbers/PapersDrawer.tsx:156 ActionButton=primary; admin|a/admin/ops/VendorDeletionsPanel.tsx:210 ActionButton=primary; admin|a/admin/ops/VendorDeletionsPanel.tsx:261 ActionButton=primary; admin|a/admin/tenants/[tenantId]/TenantShell.tsx:169 SECONDARY_BUTTON; admin|a/admin/tenants/[tenantId]/dnd-scrub/ScrubForm.tsx:192 ActionButton=primary; admin|a/admin/tenants/[tenantId]/kyc/KycRecordForm.tsx:333 ActionButton=secondary; admin|a/admin/tenants/[tenantId]/numbers/AddNumber.tsx:298 ActionButton=primary; admin|a/admin/tenants/[tenantId]/numbers/AddNumber.tsx:393 ActionButton=primary; client|a/c/[slug]/ai-assist/notices.tsx:75 PRIMARY_BUTTON; client|a/c/[slug]/data-rights/Erasure.tsx:195 ActionButton=danger; client|a/c/[slug]/data-rights/SubjectExport.tsx:111 ActionButton=primary; client|a/c/[slug]/messaging-consent/ConsentLookup.tsx:69 ActionButton=primary
13 justify-center sm:w-auto w-full
      admin|a/admin/tenants/[tenantId]/readiness/ReadinessScreen.tsx:235 PRIMARY_BUTTON_SM; client|a/c/[slug]/billing/TopUp.tsx:280 SECONDARY_BUTTON; client|a/c/[slug]/billing/UnfinishedPayments.tsx:95 SECONDARY_BUTTON; client|a/c/[slug]/billing/UsageTab.tsx:132 SECONDARY_BUTTON; client|a/c/[slug]/billing/VoiceTiers.tsx:111 SECONDARY_BUTTON_SM; campaign|a/c/[slug]/campaigns/LaunchConfirm.tsx:49 ActionButton=primary-lg; client|a/c/[slug]/phone-number/ExistingNumber.tsx:91 PRIMARY_BUTTON; client|a/c/[slug]/phone-number/ExistingNumber.tsx:95 PRIMARY_BUTTON; client|a/c/[slug]/phone-number/OwnNumbers.tsx:231 PRIMARY_BUTTON; client|a/c/[slug]/phone-number/SpamLabels.tsx:59 SECONDARY_BUTTON_SM; client|a/c/[slug]/settings/team/InviteForm.tsx:109 ActionButton=primary; client|a/c/[slug]/verify-business/CallingNumbers.tsx:292 ActionButton=primary
10 text-meta
      client|a/c/[slug]/agents/[agentId]/script/GeneratePart.tsx:55 TEXT_ACTION; client|a/c/[slug]/agents/[agentId]/script/GeneratePart.tsx:79 TEXT_ACTION; client|a/c/[slug]/agents/[agentId]/script/ProposalReview.tsx:79 TEXT_ACTION; client|a/c/[slug]/agents/[agentId]/script/ProposalReview.tsx:506 TEXT_ACTION; client|a/c/[slug]/agents/[agentId]/script/ProposalReview.tsx:513 TEXT_ACTION; client|a/c/[slug]/agents/[agentId]/script/ProposalReview.tsx:525 TEXT_ACTION; client|a/c/[slug]/agents/[agentId]/script/StepExamplesEditor.tsx:120 TEXT_ACTION; client|a/c/[slug]/agents/[agentId]/script/StepExamplesEditor.tsx:188 TEXT_ACTION; campaign|a/c/[slug]/campaigns/PipScriptAsk.tsx:82 TEXT_ACTION; campaign|a/c/[slug]/campaigns/PipScriptAsk.tsx:136 TEXT_ACTION
6 max-sm:w-full
      admin|a/admin/ops/dnc/dncDrawers.tsx:210 ActionButton=primary; admin|a/admin/tenants/[tenantId]/closure/ClosureScreen.tsx:406 ActionButton=danger; admin|a/admin/tenants/[tenantId]/closure/ErasurePanel.tsx:194 ActionButton=danger; client|a/c/[slug]/agents/panels/publishing.tsx:49 SECONDARY_BUTTON_SM; client|a/c/[slug]/agreements/AcceptPanel.tsx:113 ActionButton=primary; client|a/c/[slug]/messaging-consent/page.tsx:86 SECONDARY_BUTTON
5 max-sm:min-h-11
      client|a/c/[slug]/callbacks/CallbacksScreen.tsx:354 ActionButton=secondary-sm; client|a/c/[slug]/callbacks/CallbacksScreen.tsx:367 ActionButton=secondary-sm; client|a/c/[slug]/follow-ups/[followUpId]/RunsTab.tsx:113 SECONDARY_BUTTON_SM; client|c/calls/callbackDialogs.tsx:168 ActionButton=secondary-sm; client|c/calls/callbackDialogs.tsx:176 ActionButton=secondary-sm
5 touch:min-h-11
      campaign|a/c/[slug]/campaigns/CampaignReceipt.tsx:67 TEXT_ACTION; campaign|a/c/[slug]/campaigns/NewCampaignSteps.tsx:131 TEXT_ACTION; campaign|a/c/[slug]/leads/AddToCampaign.tsx:229 TEXT_ACTION; client|a/c/[slug]/leads/StartFollowUp.tsx:224 TEXT_ACTION; kit|c/arc/announcement-bar.tsx:127 TEXT_ACTION
4 sm:w-auto w-full
      client|a/c/[slug]/agents/[agentId]/test/TestSummary.tsx:166 ActionButton=primary; client|a/c/[slug]/agents/[agentId]/test/TestSummary.tsx:353 ActionButton=primary; client|a/c/[slug]/settings/line-protection/LineProtectionScreen.tsx:268 ActionButton=primary; client|c/forwarding/TestPanel.tsx:84 ActionButton={primary ? "primary" : "secondary"}
3 touch:min-h-12
      admin|a/admin/ops/how-agents-speak/review/ReviewCard.tsx:162 ActionButton=secondary; admin|a/admin/ops/how-agents-speak/review/ReviewCard.tsx:298 ActionButton=primary; admin|a/admin/ops/how-agents-speak/review/ReviewCard.tsx:309 ActionButton=secondary
3 justify-center
      admin|a/admin/qa-sampling/QaQueueScreen.tsx:259 PRIMARY_BUTTON; client|a/c/[slug]/agents/[agentId]/sections/agentHeader.tsx:224 SECONDARY_BUTTON; kit|c/arc/button-group.tsx:79 SECONDARY_BUTTON
3 gap-1.5 inline-flex
      client|a/c/[slug]/agents/[agentId]/sections/training.tsx:244 TEXT_ACTION; client|a/c/[slug]/follow-ups/Starters.tsx:38 PRIMARY_BUTTON; client|c/copilot/AskAssistant.tsx:43 SECONDARY_BUTTON
3 inline-flex
      campaign|a/c/[slug]/campaigns/CampaignBoosters.tsx:444 SECONDARY_BUTTON_SM; client|a/c/[slug]/knowledge/HowTheySpeak.tsx:393 SECONDARY_BUTTON_SM; client|a/c/[slug]/settings/call-notices/CallNoticesScreen.tsx:197 SECONDARY_BUTTON_SM
2 w-full
      admin|a/admin/qa-sampling/[sampleId]/QaReviewScreen.tsx:362 ActionButton=primary; kit|c/arc/tier-comparison.tsx:152 ActionButton=secondary
2 gap-1 inline-flex
      client|a/c/[slug]/agents/[agentId]/script/ProposalEditors.tsx:132 TEXT_ACTION; client|a/c/[slug]/knowledge/SaidNames.tsx:141 TEXT_ACTION
2 min-h-8 text-meta
      client|a/c/[slug]/agents/actions/Actions.tsx:255 ActionButton=text; campaign|a/c/[slug]/campaigns/JobIntegrations.tsx:151 ActionButton=text
2 gap-1 inline-flex touch:min-h-11
      campaign|a/c/[slug]/campaigns/CampaignReceipt.tsx:49 TEXT_ACTION; campaign|a/c/[slug]/campaigns/campaignSummary.tsx:139 TEXT_ACTION
2 justify-center max-sm:w-full
      campaign|a/c/[slug]/campaigns/CampaignsListScreen.tsx:436 PRIMARY_BUTTON_LG; client|a/c/[slug]/make-a-call/MakeCallScreen.tsx:362 ActionButton=primary
2 border-danger text-danger
      campaign|a/c/[slug]/campaigns/ScenarioFlow.tsx:2053 SECONDARY_BUTTON_SM; campaign|a/c/[slug]/campaigns/TestCallList.tsx:178 SECONDARY_BUTTON_SM
2 enabled:text-danger
      client|a/c/[slug]/data-rights/RememberedCallers.tsx:90 SECONDARY_BUTTON_SM; client|a/c/[slug]/data-rights/page.tsx:134 SECONDARY_BUTTON
2 aria-expanded:bg-ink/[0.06]
      client|a/c/[slug]/leads/LeadsToolbar.tsx:131 SECONDARY_BUTTON; kit|c/arc/filter-toolbar.tsx:77 SECONDARY_BUTTON
2 py-2.5 w-full
      client|c/authn/resetRequestForm.tsx:107 ActionButton=primary; client|c/authn/setPasswordForm.tsx:227 ActionButton=primary
2 text-xs
      client|c/leadFields/ApplyToJobs.tsx:68 TEXT_ACTION; client|c/leadFields/LeadSuggestions.tsx:110 ActionButton=text
1 min-w-21
      admin|a/admin/balances/BalancesScreen.tsx:217 SECONDARY_BUTTON_SM
1 hover:text-ink! text-ink-muted!
      admin|a/admin/ops/config/ConfigRow.tsx:251 TEXT_ACTION
1 text-meta!
      admin|a/admin/ops/config/ConfigRow.tsx:484 TEXT_ACTION
1 justify-start! leading-[1.6] text-[1.125rem]! text-left
      admin|a/admin/ops/how-agents-speak/review/Helps.tsx:73 SECONDARY_BUTTON
1 px-2! sm:px-3! touch:min-h-12
      admin|a/admin/ops/how-agents-speak/review/ReviewCard.tsx:393 ActionButton={main ? "primary" : "secondary"}
1 max-sm:[&_span]:justify-start max-sm:h-auto max-sm:py-1.5 max-sm:text-left
      admin|a/admin/payments/PaymentsScreen.tsx:469 TEXT_DANGER_LOOK
1 h-10
      admin|a/admin/qa-sampling/QaQueueScreen.tsx:329 TEXT_ACTION
1 border-warn-line! max-sm:justify-center max-sm:w-full text-warn!
      admin|a/admin/tenants/[tenantId]/lifecycle/MovePanel.tsx:121 ActionButton={status === "suspended" ? "secondary" : "primary"}
1 text-ink-muted
      client|a/c/[slug]/agents/[agentId]/test/TestSummary.tsx:88 TEXT_ACTION_SM
1 gap-0.5 inline-flex justify-center touch:min-w-11
      client|a/c/[slug]/agents/actions/ActionRow.tsx:78 TEXT_ACTION
1 lg:w-auto w-full
      client|a/c/[slug]/agents/first/shell.tsx:120 ActionButton=primary-lg
1 hover:bg-ink/[0.06] hover:text-ink justify-end! p-1 rounded text-ink-muted
      client|a/c/[slug]/agents/panels/voiceNotes.tsx:64 ActionButton=text
1 bg-brand-soft! border-transparent! text-brand-strong!
      client|a/c/[slug]/caller-notice/ShortNotice.tsx:47 SECONDARY_BUTTON_SM
1 bg-ink/[0.04] border-ink
      campaign|a/c/[slug]/campaigns/AddSource.tsx:94 SECONDARY_BUTTON_SM
1 hover:bg-transparent! min-h-0! pl-1! pr-2.5! py-1! rounded-full! text-inherit! touch:min-h-11 touch:min-w-11
      campaign|a/c/[slug]/campaigns/CampaignBoosters.tsx:248 ActionButton=text
1 justify-center touch:min-w-11
      campaign|a/c/[slug]/campaigns/ContactResults.tsx:133 TEXT_ACTION_SM
1 min-h-8 px-2.5 text-meta
      client|a/c/[slug]/leads/LeadNotes.tsx:220 ActionButton=danger
1 rounded-r-none
      kit|c/arc/button-group.tsx:187 ActionButton={variant}
1 h-8 min-h-0! px-0! touch:h-11 touch:w-11 w-8
      kit|c/arc/inline-edit.tsx:238 ActionButton=text
1 h-8 hover:text-ink! min-h-0! px-0! text-ink-muted! touch:h-11 touch:w-11 w-8
      kit|c/arc/inline-edit.tsx:248 ActionButton=text
1 [&:not(:disabled)]:active:bg-danger/15! [&:not(:disabled)]:hover:bg-danger/10! dark:text-rose-400! text-danger!
      client|c/authn/accountSections.tsx:151 ActionButton=text
1 py-2.5 text-ink w-full
      client|c/authn/googleSignIn.tsx:93 ActionButton=secondary
1 font-medium gap-1 inline-flex rounded-sm text-[13px] text-brand-strong touch:min-h-11
      kit|c/console/checklist.tsx:96 PRIMARY_BUTTON_SM
1 aria-disabled:hover:bg-transparent aria-disabled:text-ink-faint
      client|c/copilot/Attachments.tsx:284 QUIET_ICON_BUTTON
1 justify-start! text-meta!
      client|c/improvement/QuestionsToAnswer.tsx:399 ActionButton=text
```

## B. Hand-made buttons and links
```

### other: 137 {"client":77,"admin":11,"campaign":11,"kit":38}

### underlined link: 73 {"admin":23,"client":42,"campaign":7,"kit":1}
  admin admin/health/page.tsx:245 <Link> block rounded-sm text-body font-semibold text-ink [overflow-wrap:anywhere] hover:underline touch:-my-2.5 touch:py-2.5
  admin admin/holds/HoldsScreen.tsx:202 <Link>  max-w-full rounded-sm text-body font-semibold text-ink [overflow-wrap:anywhere] hover:underline touch:-my-2.5 touch:min-h-11
  admin admin/new-numbers/NewNumbersScreen.tsx:304 <Link> text-body font-semibold text-ink underline-offset-4 [overflow-wrap:anywhere] hover:underline
  admin admin/ops/EngineMinutePricePanel.tsx:342 <a> underline
  admin admin/ops/EngineMinutePricePanel.tsx:449 <a> underline
  admin admin/ops/OpsStatusStrip.tsx:115 <a>  max-w-full rounded-sm hover:underline touch:min-h-11
  admin admin/ops/engine/SwitchDrawer.tsx:152 <Link> font-medium text-ink underline underline-offset-4
  admin admin/ops/engine/[engine]/LoopHome.tsx:341 <Link> font-medium underline underline-offset-4
  admin admin/ops/healer/Problems.tsx:196 <Link> rounded-sm hover:underline
  admin admin/ops/voices/hosted/HostedVoiceList.tsx:204 <button> group max-w-full gap-1 rounded-sm text-left text-body font-medium text-ink hover:underline touch:min-h-11
  admin admin/page.tsx:521 <Link> block rounded-sm text-body font-semibold text-ink [overflow-wrap:anywhere] hover:underline touch:flex touch:min-h-11 touch:
  admin admin/page.tsx:567 <Link> rounded-[7px] hover:underline touch: touch:min-h-11 touch:
  admin admin/spend/FleetSpendScreen.tsx:293 <Link> rounded-sm font-semibold text-ink underline-offset-2 after:absolute after:inset-0 hover:underline
  admin admin/spend/FleetSpendScreen.tsx:444 <Link> font-semibold text-ink underline underline-offset-2
  admin admin/spend/FleetSpendScreen.tsx:473 <Link>  max-w-full rounded-sm text-body font-semibold text-ink underline-offset-2 [overflow-wrap:anywhere] hover:underline touch:min-h-11
  admin admin/tenants/[tenantId]/agents/[agentId]/prompt/sections/model.tsx:21 <Link> font-semibold underline underline-offset-2 hover:text-ink
  admin admin/tenants/[tenantId]/dnd-scrub/ScrubScreen.tsx:74 <Link> font-medium underline
  admin admin/tenants/[tenantId]/feature-flags/page.tsx:181 <Link> font-medium underline
  admin admin/tenants/[tenantId]/kyc/KycReviewPanel.tsx:188 <a> underline
  admin admin/tenants/[tenantId]/numbers/AddNumber.tsx:107 <Link> underline underline-offset-4
  admin admin/tenants/[tenantId]/numbers/AddNumber.tsx:154 <Link> font-medium text-ink underline underline-offset-4
  admin admin/tenants/[tenantId]/numbers/AddNumber.tsx:169 <Link> underline underline-offset-4
  client c/CallingCreditTile.tsx:105 <Link> underline decoration-ink/30 underline-offset-2 hover:text-ink touch:-my-3 touch: touch:min-h-11 touch:
  client c/CostPerLead.tsx:95 <Link> underline decoration-ink/30 underline-offset-2 hover:text-ink touch:-my-3 touch: touch:min-h-11 touch:
  client c/SpendThisMonth.tsx:49 <Link> underline decoration-ink/30 underline-offset-2 hover:text-ink touch:-my-3 touch: touch:min-h-11 touch:
  client c/agents/[agentId]/test/TestSummary.tsx:157 <Link> text-meta font-medium text-ink underline underline-offset-2
  client c/agents/actions/AgentIntegrationDrawer.tsx:73 <Link> underline underline-offset-2 [overflow-wrap:anywhere]
  client c/agents/first/HearItStep.tsx:506 <Link> font-medium underline underline-offset-2
  client c/billing/CostPerResult.tsx:113 <Link> underline decoration-ink/30 underline-offset-2 hover:text-ink touch: touch:min-h-11 touch:
  client c/billing/WalletLedgerPanel.tsx:218 <button> rounded-sm text-left underline decoration-dotted underline-offset-4 outline-none hover:text-ink
  client c/calls/callSource.tsx:67 <Link> relative z-raised min-w-0 max-w-full rounded-sm text-meta text-ink-muted hover:text-ink hover:underline touch:min-h-11
  campaign c/campaigns/CampaignResults.tsx:215 <Link> min-w-0 text-body font-medium text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline
  campaign c/campaigns/CampaignSettings.tsx:208 <Link> rounded-sm font-medium text-ink underline decoration-ink-faint underline-offset-2 hover:decoration-ink
  campaign c/campaigns/CampaignStateNotice.tsx:177 <Link> underline underline-offset-2
  campaign c/campaigns/CampaignsListScreen.tsx:223 <button> rounded-sm font-medium text-ink underline-offset-2 hover:underline touch:min-h-11
  campaign c/campaigns/CampaignsListScreen.tsx:319 <Link> block rounded-sm text-[15px] font-semibold leading-snug text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline
  campaign c/campaigns/ScenarioFlow.tsx:1891 <button> text-meta text-danger hover:underline
  campaign c/campaigns/StartCampaign.tsx:75 <button> text-meta text-ink-muted underline decoration-line underline-offset-4 hover:text-ink touch:min-h-11
  client c/follow-ups/FollowUpsScreen.tsx:87 <Link> font-semibold text-ink underline-offset-2 after:absolute after:inset-0 hover:underline
  client c/follow-ups/[followUpId]/RunsTab.tsx:52 <Link> font-semibold text-ink underline-offset-2 hover:underline
  client c/go-live/GoLiveGuide.tsx:530 <Link> block break-words text-body font-semibold text-ink hover:underline
  client c/inbound/InboundLineScreen.tsx:1032 <Link> text-body font-semibold text-ink after:absolute after:inset-0 hover:underline
  client c/inbound/InboundListScreen.tsx:160 <Link> min-w-0 rounded-sm text-body font-semibold text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline
  client c/inbound/LineCallersScreen.tsx:176 <Link> rounded-sm hover:underline
  client c/integrations/IntegrationsScreen.tsx:200 <Link> underline
  client c/integrations/developers/DevelopersScreen.tsx:147 <Link> underline
  client c/integrations/whatsapp/AccountControl.tsx:327 <Link> underline-offset-2 hover:underline
  client c/integrations/whatsapp/WhatsAppSection.tsx:472 <a> underline underline-offset-2
  client c/knowledge/UploadList.tsx:105 <button> min-w-0 break-words text-left text-sm font-medium text-ink underline-offset-2 hover:underline touch:min-h-11
  client c/knowledge/WhatItKnows.tsx:439 <Link> underline underline-offset-2 touch: touch:min-h-11 touch:
  client c/knowledge/WhatItKnows.tsx:808 <a> text-meta tabular-nums text-ink-muted underline-offset-2 hover:text-ink hover:underline touch: touch:min-h-11 touch:
  client c/leads/BulkActionBar.tsx:385 <button> rounded-sm text-xs font-medium underline touch:min-h-11
  client c/leads/InlineName.tsx:126 <Link> hover:underline whitespace-nowrap tabular-nums
  client c/leads/LeadDesk.tsx:214 <Link> block rounded-sm font-semibold text-ink [overflow-wrap:anywhere] hover:underline
  client c/leads/[leadId]/LeadTimeline.tsx:203 <Link> font-medium text-ink-muted hover:underline touch: touch:min-h-11 touch:
  client c/leads/useLeadRowKit.tsx:140 <Link> block rounded-sm hover:underline
  client c/performance/Breakdowns.tsx:228 <Link> font-semibold underline-offset-2 hover:underline [overflow-wrap:anywhere] after:absolute after:inset-0
  client c/phone-number/PhoneNumberScreen.tsx:314 <Link> underline
  client c/settings/models/OrganizationDefault.tsx:107 <Link> font-medium underline underline-offset-2 hover:text-ink touch:py-3.5
  client c/settings/models/OrganizationDefault.tsx:119 <Link> font-medium underline underline-offset-2 hover:text-ink touch:py-3.5
  client c/settings/team/TeamScreen.tsx:393 <button> font-medium text-ink underline underline-offset-2 touch:min-h-11
  client co/UpdateWatcher.tsx:323 <button> text-xs text-ink-muted underline
  admin co/admin/balances.tsx:136 <Link> font-semibold underline underline-offset-2 hover:text-ink-muted
  kit co/arc/calendar.tsx:173 <button> relative mx-auto grid h-9 w-full max-w-10 place- rounded-md text-sm tabular-nums touch:h-11 bg-brand-strong font-semibold text-white rounded-none bg-brand-soft text-ink c
  client co/authPage.tsx:90 <Link>  py-1 underline-offset-2 hover:underline touch:min-h-11
  client co/authPage.tsx:93 <Link>  py-1 underline-offset-2 hover:underline touch:min-h-11
  client co/copilot/PlanCard.tsx:359 <button>  gap-1 rounded-sm text-xs font-medium text-ink-muted underline-offset-2 hover:underline touch:min-h-11
  client co/copilot/PlanCard.tsx:407 <button> rounded-sm font-medium underline touch:min-h-11
  client co/copilot/PlanCard.tsx:416 <button> rounded-sm font-medium underline touch:min-h-11
  client co/copilot/StepRow.tsx:95 <Link> font-medium text-ink underline decoration-line underline-offset-2 [overflow-wrap:anywhere] hover:decoration-ink
  client co/improve/account/CompareCard.tsx:109 <Link> text-ink underline-offset-2 hover:underline [overflow-wrap:anywhere]
  client co/leadFields/LeadSuggestions.tsx:232 <button> text-ink-muted underline decoration-line underline-offset-2 hover:text-ink
  client co/phoneService.tsx:71 <button> font-medium text-ink underline underline-offset-2 hover:text-ink-muted

### green link: 58 {"client":35,"admin":13,"campaign":5,"kit":5}
  client app/(auth)/auth/accept-invitation/page.tsx:112 <Link> text-brand-strong underline underline-offset-2
  client app/(auth)/auth/admin/forgot-password/page.tsx:25 <Link>  text-brand-strong underline underline-offset-2 touch:min-h-11
  client app/(auth)/auth/admin/reset-password/page.tsx:79 <Link> text-brand-strong underline underline-offset-2
  client app/(auth)/auth/forgot-password/page.tsx:26 <Link>  text-brand-strong underline underline-offset-2 touch:min-h-11
  client app/(auth)/auth/reset-password/page.tsx:75 <Link> text-brand-strong underline underline-offset-2
  client app/(auth)/auth/sign-in/page.tsx:63 <Link> font-medium text-brand-strong underline underline-offset-2
  admin admin/layout.tsx:248 <Link>  bg-brand-soft text-brand-strong text-ink-muted hover:bg-ink/[0.04] hover:text-ink
  admin admin/new/NextSteps.tsx:25 <Link> rounded-sm font-medium text-brand-strong hover:underline
  admin admin/new/NextSteps.tsx:41 <a> rounded-sm font-medium text-brand-strong hover:underline
  admin admin/new/NextSteps.tsx:52 <Link> rounded-sm font-medium text-brand-strong hover:underline
  admin admin/new/NextSteps.tsx:64 <Link> rounded-sm font-medium text-brand-strong hover:underline
  admin admin/ops/config/ConfigSearch.tsx:159 <button> font-medium text-brand underline underline-offset-2
  admin admin/ops/engine/SwitchProgress.tsx:143 <Link> font-semibold text-brand-strong underline-offset-4 hover:underline
  admin admin/ops/how-agents-speak/HowAgentsSpeakScreen.tsx:188 <Link> font-medium text-brand-strong underline-offset-2 hover:underline
  admin admin/payments/PaymentsScreen.tsx:352 <Link> rounded-sm text-brand-strong underline-offset-2 hover:underline
  admin admin/tenants/[tenantId]/NoOwnerBanner.tsx:37 <Link> font-semibold text-brand-strong hover:underline
  admin admin/tenants/[tenantId]/TenantShell.tsx:235 <Link> -mb-px flex h-10 whitespace-nowrap border-b-2 text-body outline-none touch:h-11 border-brand-strong font-semibold text-brand-strong border-brand-strong font-medium text-i
  admin admin/tenants/[tenantId]/profile/BusinessTypeMoved.tsx:46 <Link> font-semibold text-brand-strong hover:underline
  admin admin/view-as/page.tsx:65 <Link> font-semibold text-brand-strong underline-offset-2 hover:underline
  client c/ChartRetry.tsx:12 <button>  rounded-sm font-medium text-ink underline underline-offset-2 hover:text-brand-strong touch:min-h-11
  client c/ViewAsBanner.tsx:79 <Link> font-medium text-brand-strong underline
  client c/agents/[agentId]/script/StepExamplesEditor.tsx:335 <button> rounded-sm py-0.5 font-medium text-brand-strong underline-offset-2 hover:underline touch:py-2
  client c/agents/[agentId]/tour/AgentTour.tsx:102 <button> text-brand-strong text-ink-muted hover:text-ink
  client c/agents/first/AgreementsTick.tsx:92 <a> mt-1 min-h-8 gap-1 text-meta font-medium text-brand-strong underline underline-offset-2 touch:min-h-11
  client c/agents/first/HearItStep.tsx:494 <summary>  min-h-8 cursor-pointer touch:min-h-11 rounded-md text-meta font-medium text-brand-strong
  client c/agents/panels/handover.tsx:208 <Link> font-medium text-brand-strong hover:underline
  client c/billing/PartnerLinkPanel.tsx:43 <Link> font-medium text-brand-strong underline underline-offset-2
  client c/callbacks/CallbacksScreen.tsx:332 <Link> rounded-sm font-semibold text-brand-strong underline-offset-2 hover:underline
  campaign c/campaigns/CampaignBoosters.tsx:352 <Link>  text-brand-strong underline touch:min-h-11
  campaign c/campaigns/FlowAgentBar.tsx:35 <button> font-medium text-brand-strong underline
  campaign c/campaigns/JobIntegrations.tsx:193 <Link> font-medium text-brand-strong underline underline-offset-2
  campaign c/campaigns/ScenarioFlow.tsx:221 <button> pointer-events-auto -my-0.5 flex h-6 gap-1 rounded-full font-medium text-brand-strong underline-offset-2 hover:underline
  campaign c/campaigns/TestCallList.tsx:190 <Link>  text-meta text-brand-strong underline touch:min-h-11
  client c/do-not-call/RestoreDialog.tsx:140 <Link> mt-1 inline-block font-medium text-brand-strong underline-offset-2 hover:underline
  client c/follow-ups/[followUpId]/StepEditDialog.tsx:204 <Link> font-medium text-brand-strong underline
  client c/knowledge/AgentScripts.tsx:40 <Link> text-meta text-brand-strong underline-offset-2 hover:underline touch: touch:min-h-11 touch:
  client c/knowledge/BusinessBasics.tsx:68 <Link> text-meta text-brand-strong underline-offset-2 hover:underline touch: touch:min-h-11 touch:
  client c/knowledge/ProfileKnowledge.tsx:113 <Link> text-meta text-brand-strong underline-offset-2 hover:underline touch: touch:min-h-11 touch:
  client c/leads/BulkActionBar.tsx:225 <button> rounded-sm font-semibold text-brand-strong underline touch:min-h-11
  client c/leads/ColumnChooser.tsx:109 <button>  rounded-sm text-xs font-medium text-brand-strong hover:underline touch:min-h-11
  client c/leads/ColumnChooser.tsx:116 <button>  rounded-sm text-xs font-medium text-brand-strong hover:underline touch:min-h-11
  client c/settings/business/BusinessProfileScreen.tsx:234 <Link> font-medium text-brand-strong hover:underline touch: touch:min-h-11 touch:
  client app/signup/page.tsx:160 <Link> font-medium text-brand-strong underline underline-offset-2
  client app/signup/page.tsx:222 <a> font-medium text-brand-strong underline underline-offset-2
  client app/signup/page.tsx:613 <button> font-medium text-brand-strong underline underline-offset-2 touch:min-h-11
  client app/signup/page.tsx:661 <button>  min-h-8 rounded-md text-meta font-medium text-brand-strong underline underline-offset-2 touch:min-h-11
  kit co/arc/changelog-feed.tsx:64 <Link>  min-h-7 gap-1 rounded-sm text-meta font-medium text-brand-strong hover:underline touch:min-h-11
  kit co/arc/expandable-text.tsx:88 <button> mt-1 min-h-7 rounded-sm text-meta font-medium text-brand-strong hover:underline touch:min-h-11
  kit co/arc/json-viewer.tsx:168 <button>  min-h-7 rounded-sm text-meta font-medium text-brand-strong hover:underline touch:min-h-11
  kit co/arc/notification-center.tsx:200 <Link>  min-h-8 rounded-sm text-meta font-semibold text-brand-strong hover:underline touch:min-h-11
  client co/businessProfile/HoursEditor.tsx:97 <button>  rounded-sm text-meta font-medium text-brand-strong hover:underline disabled:opacity-50 touch:min-h-11
  client co/copilot/Attachments.tsx:321 <button> rounded-sm font-medium text-brand-strong hover:underline touch:min-h-11
  client co/copilot/CopilotPanel.tsx:574 <button> rounded-sm font-medium text-brand-strong hover:underline touch:min-h-11
  client co/copilot/PipConsent.tsx:88 <a> font-medium text-brand-strong underline-offset-2 hover:underline
  client co/leadFields/LeadDetailsView.tsx:707 <Link> font-medium text-brand-strong hover:underline
  client co/scriptChecks/ScriptNeedsFix.tsx:139 <button> font-medium text-brand-strong hover:underline
  kit co/sheetChooser.tsx:62 <Link> font-medium text-brand-strong underline underline-offset-2
  client co/spreadsheetField.tsx:218 <a>  gap-1 font-medium text-brand-strong underline underline-offset-2

### padded text: 35 {"admin":4,"client":19,"campaign":2,"kit":10}
  admin admin/ops/opsLanguage.tsx:518 <button> absolute inset-y-0 right-0 flex rounded-r-md px-3 text-ink-muted ease-out enabled:hover:text-ink-muted disabled:opacity-50
  admin admin/qa-sampling/QaQueueScreen.tsx:553 <Link> group -mx-2 flex gap-3 rounded-md px-2 py-3 hover:bg-ink/[0.03] touch:min-h-11
  admin admin/tenants/[tenantId]/TenantShell.tsx:260 <Link>  flex h-8 whitespace-nowrap rounded-md rounded-full px-3 text-meta font-medium touch:min-h-11 text-ink-muted hover:bg-ink/[0.05] hover:text-ink
  admin admin/tenants/[tenantId]/agents/AgentsScreen.tsx:83 <Link> group -mx-3 grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 rounded-md px-3 py-2.5 hover:bg-ink/[0.03] touch:min-h-11 @3xl:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.4fr)_
  client c/PipNotes.tsx:123 <button> mt-2 rounded-md px-1 text-meta font-medium text-ink-muted hover:text-ink touch:min-h-11
  client c/agents/Roster.tsx:335 <Link> -mx-3 grid min-w-0 basis-[calc(100%+1.5rem)] grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-md px-3 py-2.5 ease-out hover:bg-ink/[0.03] @xl:flex-1 @3xl:grid-cols-
  client c/agents/[agentId]/test/TestConversation.tsx:58 <button>  min-h-8 touch:min-h-11 gap-1.5 rounded-[7px] px-3 text-meta bg-surface font-medium text-ink shadow-card ring-1 ring-ink/[0.06] text-ink-muted hover:text-ink
  client c/agents/first/AgreementsTick.tsx:67 <button>  min-h-8 gap-1 rounded-md px-2 text-meta font-medium text-brand-strong hover:bg-brand/10 touch:min-h-11
  client c/agents/first/BriefDocuments.tsx:214 <button>  min-h-8 gap-1 rounded-md px-2 text-meta font-medium text-ink-muted hover:bg-ink/[0.04] hover:text-ink aria-disabled:cursor-progress aria-disabled:text-ink-faint touch:mi
  client c/agents/first/shell.tsx:98 <button>  -ml-2 -mt-1.5 mb-1 min-h-8 gap-1.5 rounded-md px-2 text-meta font-medium text-ink-muted hover:bg-ink/[0.04] hover:text-ink touch:min-h-11
  client c/agents/first/shell.tsx:214 <button>  gap-2.5 rounded-md px-1 py-1 text-left hover:bg-ink/[0.03] touch:min-h-11
  client c/agents/new/setupStep.tsx:68 <button>  -ml-2 mb-2 min-h-8 gap-1.5 rounded-md px-2 text-meta font-medium text-ink-muted hover:bg-ink/[0.04] hover:text-ink touch:min-h-11
  client c/agreements/_ui/WhyTip.tsx:38 <button>  min-h-11 gap-1 rounded-md px-1.5 text-meta font-medium text-ink-muted hover:bg-ink/[0.05] hover:text-ink data-[state=open]:bg-ink/[0.05] data-[state=open]:text-ink
  client c/caller-notice/FillPanel.tsx:64 <button>  rounded-md px-2 py-1 text-meta font-medium text-brand-strong hover:bg-brand-soft touch:min-h-11
  campaign c/campaigns/ContactEditor.tsx:227 <button>  gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-ink-muted hover:text-ink touch:min-h-11
  campaign c/campaigns/ScenarioFlow.tsx:896 <button>  gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-brand-strong hover:bg-brand/10 disabled:opacity-40
  client c/do-not-call/SuppressedList.tsx:277 <button>  gap-1.5 rounded-md px-2 py-1 text-meta font-medium text-ink-muted enabled:hover:bg-ink/[0.05] enabled:hover:text-ink touch:min-h-11
  client c/do-not-call/SuppressedList.tsx:298 <button>  gap-1.5 rounded-md px-2 py-1 text-meta font-medium text-ink-muted enabled:hover:bg-ink/[0.05] enabled:hover:text-danger disabled:cursor-not-allowed disabled:opacity-50 t
  client c/follow-ups/[followUpId]/PublishPanel.tsx:73 <button>  w-full items-start gap-2 rounded-md border-l-2 border-chart-warn px-3 py-2 text-left text-body text-ink hover:bg-ink/[0.03] touch:min-h-11
  client c/leads/[leadId]/LeadTimeline.tsx:242 <Link> -mx-1.5 flex items-baseline gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-ink/[0.03] touch:min-h-11 touch:
  client c/settings/business/StepList.tsx:33 <button>  flex min-h-9 w-full gap-2 rounded-md px-2 py-1.5 text-left text-body bg-brand-soft font-semibold text-brand-strong text-ink hover:bg-ink/[0.04]
  client app/c/page.tsx:175 <a> flex justify-between gap-3 rounded-md px-3 py-3 text-ink hover:bg-ink/[0.03]
  client co/MobilePreview.tsx:59 <button>  gap-1 rounded-full px-2.5 py-1 text-meta font-medium bg-ink/[0.08] text-ink text-ink-muted hover:text-ink
  kit co/arc/filter-toolbar.tsx:129 <button>  min-h-7 rounded-md px-1.5 text-meta font-medium text-brand-strong hover:bg-brand/10 touch:min-h-11
  kit co/arc/filter-toolbar.tsx:180 <button>  min-h-8 rounded-md px-2 text-meta font-medium text-ink-muted hover:bg-ink/[0.05] hover:text-ink touch:min-h-11
  kit co/arc/gauge.tsx:178 <Link> -mx-2 flex min-h-11 gap-3 rounded-md px-2 py-2 hover:bg-ink/[0.03]
  kit co/arc/inline-edit.tsx:165 <button>  min-w-0 max-w-full gap-1.5 rounded-md px-1 text-left text-ink hover:bg-ink/[0.04] disabled:cursor-default disabled:hover:bg-transparent touch:min-h-11 touch:min-w-11
  kit co/arc/multi-select.tsx:149 <button>  rounded-md px-2 py-1 text-meta font-medium text-ink hover:bg-ink/[0.05] touch:min-h-11
  kit co/arc/multi-select.tsx:156 <button>  rounded-md px-2 py-1 text-meta font-medium text-ink hover:bg-ink/[0.05] disabled:text-ink-faint touch:min-h-11
  kit co/console/settingsLayout.tsx:401 <button> -mb-px flex h-11 justify-center gap-1.5 border-b-2 px-0.5 touch:min-w-11 text-body outline-none border-brand-strong font-semibold text-brand-strong border-transparent tex
  client co/copilot/CopilotPanel.tsx:455 <button> rounded-md px-2 py-1 text-meta font-medium text-ink-muted hover:bg-ink/[0.05] hover:text-ink disabled:opacity-40 touch:min-h-11
  client co/copilot/workspace/AssistantWorkspace.tsx:304 <button>  min-w-0 rounded-md px-2 py-2 text-left hover:bg-ink/[0.03]
  kit co/interior/load-more.tsx:302 <button> group relative h-8 touch:h-11 select-none justify-center rounded-[9px] px-3 text-[12.5px] font-medium outline-none cursor-default cursor-pointer hover:bg-ink/[0.04] activ
  kit co/interior/segmented-control.tsx:243 <button> relative z-raised flex justify-center gap-1.5 text-center max-sm:whitespace-normal sm:whitespace-nowrap whitespace-nowrap rounded-[7px] px-3 py-1.5 text-[13px] leading-[1
  kit co/ui.tsx:375 <summary> flex cursor-pointer list-none items-start gap-3 rounded-card px-4 py-3.5 touch:min-h-11 sm:px-5 [&::-webkit-details-marker]:hidden

### bordered: 26 {"admin":2,"client":9,"campaign":4,"kit":11}
  admin admin/AdminCommandPalette.tsx:61 <button>  flex h-9 gap-2 rounded-md border border-line bg-surface px-2.5 text-body text-ink-muted hover:bg-ink/[0.04] touch:h-11 touch:min-w-11 justify-center sm:w-56 sm:justify-s
  admin admin/ops/voice-comparison/VoiceComparisonScreen.tsx:700 <button> h-9 min-w-9 rounded-md border px-2 text-meta touch:h-11 touch:min-w-11 border-brand text-ink border-line bg-ink/[0.05] text-ink-muted border-line text-ink
  client c/ViewAsBanner.tsx:40 <button>  rounded border border-white/50 px-2 py-0.5 font-semibold underline-offset-2 hover:bg-white/10 hover:underline touch:min-h-11
  client c/agents/first/BriefStep.tsx:339 <button>  flex h-full w-full items-start gap-2.5 rounded-md border px-3 py-2 text-left disabled:cursor-default border-line bg-surface-muted border-line bg-surface hover:border-ink
  campaign c/campaigns/FoldSection.tsx:119 <button> rounded-full border border-line bg-surface px-3 py-1.5 text-meta font-medium text-ink hover:bg-surface-muted touch:min-h-11
  campaign c/campaigns/FoldSection.tsx:129 <button> rounded-full border border-line bg-surface px-3 py-1.5 text-meta font-medium text-ink hover:bg-surface-muted touch:min-h-11
  campaign c/campaigns/NewCampaignSteps.tsx:248 <button>  min-w-0 text-left [overflow-wrap:anywhere] rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-muted hover:bg-black/5 touch:min-h-11
  campaign c/campaigns/ScenarioFlow.tsx:923 <button> absolute gap-1 rounded-card border border-dashed border-line bg-surface px-3 py-2 text-meta text-ink-muted hover:border-ink-faint hover:text-ink disabled:opacity-40
  client c/knowledge/TeachBox.tsx:235 <button>  max-w-full gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-left text-meta text-ink [&:not(:disabled)]:hover:border-brand/40 [&:not(:disabled)]:hover:
  client c/leads/MoreFilters.tsx:351 <button>  max-w-full gap-1.5 rounded-full border border-ink bg-ink/[0.06] px-3 py-1.5 text-xs font-medium text-ink touch:min-h-11
  client co/MobilePreview.tsx:109 <button>  gap-1 rounded-full border border-line px-2 py-0.5 font-medium hover:bg-surface-muted
  kit co/arc/calendar.tsx:400 <button>  rounded-md border border-line px-2.5 py-1.5 text-left text-meta font-medium text-ink hover:bg-ink/[0.04] touch:min-h-11 sm:border-0
  kit co/arc/money-input.tsx:201 <button>  rounded-full border px-3 py-1 text-meta font-medium tabular-nums touch:min-h-11 border-ink bg-ink/[0.06] text-ink border-line bg-surface text-ink-muted hover:bg-ink/[0.0
  kit co/arc/notification-center.tsx:160 <button>  min-h-8 gap-1.5 rounded-md border border-line px-2.5 text-meta font-semibold text-ink hover:bg-ink/[0.04] touch:min-h-11
  kit co/arc/script-editor.tsx:224 <button>  min-h-7 gap-1 rounded-full border border-line px-2.5 text-meta text-ink hover:bg-ink/[0.04] touch:min-h-11
  kit co/arc/toast.tsx:385 <button>  mt-2 min-h-8 rounded-md border border-line bg-surface px-2.5 text-meta font-semibold text-ink hover:bg-ink/[0.04] touch:min-h-11 touch:px-4
  client co/copilot/CopilotPanel.tsx:532 <button>  whitespace-nowrap rounded-full border border-line px-3 py-1.5 text-left text-meta text-ink hover:bg-ink/[0.04] disabled:cursor-not-allowed disabled:text-ink-faint touch:
  client co/copilot/CopilotPanel.tsx:954 <button>  rounded-full border border-line px-3 py-1.5 text-left text-meta text-ink hover:bg-ink/[0.04] disabled:cursor-not-allowed disabled:text-ink-faint touch:min-h-11
  client co/copilot/workspace/Routines.tsx:271 <button>  rounded-full border border-line px-3 py-1 text-xs text-ink hover:bg-ink/[0.04] touch:min-h-11
  client co/copilot/workspace/Routines.tsx:333 <button>  h-9 min-w-11 rounded-md border px-2 text-sm touch:h-11 border-brand bg-brand-soft font-medium text-brand-strong border-line text-ink-muted hover:bg-ink/[0.04]
  kit co/interior/copy-button.tsx:162 <button>  h-7 w-7 justify-center rounded-md text-ink-faint hover:bg-ink/[0.06] hover:text-ink disabled:opacity-50 touch:h-11 touch:w-11 h-8 gap-2 rounded-md border border-line bg-
  kit co/interior/dropdown.tsx:305 <button> flex h-9 select-none gap-2 whitespace-nowrap rounded-[9px] border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none disabled:opacity-50 shadow-[in
  kit co/interior/live-activity.tsx:356 <button>  h-[24px] select-none whitespace-nowrap rounded-[6px] border border-line bg-surface px-2 text-[11px] font-medium text-ink shadow-[inset_0_1.5px_0_rgba(255,255,255,0.95),i
  kit co/interior/segmented-control.tsx:163 <button>  gap-1.5 whitespace-nowrap rounded-md border px-3 py-1.5 text-[13px] leading-[18px] touch:min-h-11
  kit co/interior/streaming-text.tsx:232 <button> inline-grid h-7 touch:h-9 place- rounded-[6px] border border-line px-2.5 text-[11.5px] font-medium text-ink-muted hover:text-ink
  kit co/ui.tsx:1606 <button>  rounded-full px-3 py-1.5 text-xs touch:min-h-11 border border-ink bg-ink/[0.06] font-medium text-ink border border-line bg-surface font-medium text-ink-muted hover:bg-in

### icon only: 21 {"admin":1,"client":4,"campaign":3,"kit":13}
  admin admin/layout.tsx:605 <button>  flex h-9 w-9 justify-center rounded-md text-ink-muted hover:bg-ink/[0.04] touch:h-11 touch:w-11 lg:hidden
  client c/ClientFind.tsx:64 <button>  flex h-9 w-9 justify-center gap-2 rounded-md text-ink-muted hover:bg-ink/[0.04] touch:h-11 touch:w-11 xl:w-52 xl:min-w-28 xl:shrink xl:justify-start xl:border xl:border-
  client c/ClientTopHeader.tsx:77 <button>  flex h-9 w-9 justify-center rounded-md text-ink-muted hover:bg-ink/[0.04] touch:h-11 touch:w-11 lg:hidden max-sm:hidden
  campaign c/campaigns/ScenarioFlow.tsx:240 <button> pointer-events-auto -my-0.5 flex h-6 w-6 justify-center rounded-full text-ink-faint ease-out hover:bg-ink/[0.06] hover:text-danger active:scale-[0.97] motion-reduce:
  campaign c/campaigns/ScenarioFlow.tsx:1403 <button> relative -my-0.5 ml-0.5 flex h-6 w-6 justify-center rounded-full text-ink-faint ease-out before:absolute before:-inset-1 before:content-[''] hover:bg-ink/[0.06] hover:tex
  campaign c/campaigns/ScenarioFlow.tsx:1435 <button> relative -my-0.5 ml-0.5 flex h-6 w-6 justify-center rounded-full text-ink-faint ease-out before:absolute before:-inset-1 before:content-[''] hover:bg-ink/[0.06] hover:tex
  kit co/arc/announcement-bar.tsx:147 <button>  -mr-2 flex h-8 w-8 justify-center rounded-md text-ink-muted hover:bg-ink/[0.06] touch:h-11 touch:w-11
  kit co/arc/calendar.tsx:290 <button> grid h-8 w-8 place- rounded-md text-ink-muted hover:bg-ink/[0.05] hover:text-ink touch:h-11 touch:w-11
  kit co/arc/calendar.tsx:431 <button> grid h-8 w-8 place- rounded-md text-ink-muted hover:bg-ink/[0.05] hover:text-ink touch:h-11 touch:w-11
  kit co/arc/combobox.tsx:183 <button> absolute inset-y-0 right-7 my-auto flex h-7 w-7 justify-center rounded text-ink-muted hover:bg-ink/[0.05] hover:text-ink touch:h-11 touch:w-11
  kit co/arc/menu.tsx:180 <button>  relative z-raised h-8 w-8 justify-center rounded-md text-ink-muted hover:bg-ink/[0.06] hover:text-ink data-[state=open]:bg-ink/[0.06] data-[state=open]:text-ink touch:h-
  kit co/arc/notification-center.tsx:180 <button> mr-1 mt-2 grid h-8 w-8 place- rounded-md text-ink-faint hover:bg-ink/[0.05] hover:text-ink touch:h-11 touch:w-11
  kit co/arc/search-field.tsx:146 <button> absolute inset-y-0 right-0.5 my-auto grid h-7 w-7 place- rounded text-ink-muted hover:bg-ink/[0.05] hover:text-ink touch:h-11 touch:w-11
  kit co/arc/tag-input.tsx:126 <button> grid h-6 w-6 place- rounded-full text-ink-muted hover:bg-ink/[0.08] hover:text-ink touch:-my-2.5 touch:h-11 touch:w-11
  kit co/arc/toast.tsx:397 <button> -mr-1 -mt-1 grid h-8 w-8 place- rounded-md text-ink-faint hover:bg-ink/[0.05] hover:text-ink touch:h-11 touch:w-11
  client co/businessProfile/fields.tsx:85 <button>  absolute right-1.5 top-1.5 h-8 w-8 justify-center rounded-md text-ink-faint enabled:hover:bg-ink/[0.05] enabled:hover:text-danger disabled:opacity-50 touch:h-11 touch:w-
  client co/callAudioPlayer.tsx:263 <button>  h-10 w-10 justify-center rounded-full bg-action text-on-action hover:bg-action-hover touch:h-11 touch:w-11
  kit co/console/drawer.tsx:215 <button>  -mr-1.5 flex h-8 w-8 justify-center rounded-md text-ink-muted hover:bg-ink/[0.05] hover:text-ink touch:h-11 touch:w-11
  kit co/console/infoTip.tsx:41 <button>  h-6 w-6 justify-center rounded-full align-middle text-ink-faint hover:bg-ink/[0.06] hover:text-ink data-[state=open]:bg-ink/[0.06] data-[state=open]:text-ink touch:-my-2
  kit co/console/stepFlow.tsx:123 <button>  flex h-9 w-9 justify-center rounded-md text-ink-muted hover:bg-ink/[0.05] touch:h-11 touch:w-11
  kit co/fileDrop.tsx:192 <button>  flex h-8 w-8 justify-center rounded-md text-ink-muted hover:bg-black/5 hover:text-ink disabled:opacity-50 touch:h-11 touch:w-11

### bordered icon: 5 {"client":1,"campaign":1,"kit":3}
  client c/HelpMenu.tsx:81 <button>  relative flex h-9 w-9 justify-center rounded-md border border-line bg-surface text-ink-muted hover:bg-ink/[0.04] data-[state=open]:bg-ink/[0.04] data-[state=open]:text-i
  campaign c/campaigns/ScenarioFlow.tsx:1153 <button> absolute flex h-6 w-6 scale-90 justify-center rounded-full border border-line bg-surface text-ink-muted opacity-0 shadow-raised ease-out pointer-events-none before:absolu
  kit co/arc/button-group.tsx:202 <button>  w-9 justify-center rounded-r-md disabled:cursor-not-allowed disabled:opacity-60 touch:min-h-11 touch:w-11 border-l border-on-action/25 bg-action text-on-action hover:bg-
  kit co/arc/notification-center.tsx:114 <button>  relative flex h-9 w-9 justify-center rounded-md border border-line bg-surface text-ink-muted hover:bg-ink/[0.04] data-[state=open]:bg-ink/[0.04] data-[state=open]:text-i
  kit co/arc/search-field.tsx:187 <button>  h-9 w-9 place- rounded-md border border-line bg-surface text-ink-muted hover:bg-ink/[0.04] hover:text-ink touch:h-11 touch:w-11 sm:hidden hidden grid

### filled: 4 {"client":2,"kit":2}
  client co/UpdateWatcher.tsx:316 <button> rounded-md bg-action px-3 py-1.5 text-xs font-semibold text-on-action hover:bg-action-hover
  kit co/console/settingsLayout.tsx:257 <Link>  flex min-h-9 justify-center gap-2 whitespace-nowrap lg:py-1.5 rounded-full px-3.5 text-[13px] font-medium touch:min-h-11 touch:min-w-11 lg:justify-between lg:rounded-md
  client co/copilot/CopilotDock.tsx:251 <button>  relative h-9 gap-1.5 rounded-md border border-line bg-surface px-2.5 text-body font-medium text-ink hover:bg-ink/[0.04] aria-expanded:bg-ink/[0.06] touch:h-11 touch:min-
  kit co/interior/tabs.tsx:232 <button> flex h-9 rounded-full border px-4 text-body outline-none touch:h-11 cursor-default border-line text-ink-faint border-transparent font-semibold shadow-card bg-brand-strong
```

## C. Fields, tick boxes, panels, tables
```

### fields without FIELD: 32 {"admin":4,"client":16,"campaign":1,"kit":8,"site":1,"doc":2}
  admin/ops/voices/hosted/AddVoicesDrawer.tsx:151 <select>
  admin/ops/voices/hosted/AddVoicesDrawer.tsx:166 <select>
  admin/ops/voices/hosted/HostedVoicesScreen.tsx:284 <select>
  admin/tenants/[tenantId]/BusinessTypeBanner.tsx:86 <select> mt-1 w-full min-w-0 max-w-full flex-1 max-sm:basis-full sm:w-auto sm:min-w-48 sm:flex-none
  c/agents/[agentId]/script/GeneratePart.tsx:65 <select> rounded border border-line bg-surface px-1.5 py-0.5 text-meta text-ink
  c/agents/[agentId]/script/GeneratePart.tsx:94 <input> min-w-0 flex-1 basis-full rounded border border-line bg-surface px-2 py-1 text-meta text-ink sm:basis-0
  c/agents/actions/BookingSetup.tsx:201 <select>
  c/agents/actions/BookingSetup.tsx:233 <select>
  c/agents/actions/BookingSetup.tsx:248 <select>
  c/agents/first/shell.tsx:310 <input> sr-only
  c/integrations/LeadSquaredForm.tsx:108 <input>
  c/integrations/LeadSquaredForm.tsx:154 <input> font-mono
  c/integrations/LeadSquaredForm.tsx:170 <input> font-mono
  c/integrations/LeadSquaredForm.tsx:181 <select>
  c/integrations/WebhookForm.tsx:70 <input>
  c/knowledge/TeachBox.tsx:172 <textarea> block min-h-28 max-h-72 w-full resize-none rounded-t-card [field-sizing:content] bg-transparent px-4 pt-3 pb-2 text-body text-ink placeholder:text-ink-faint focus:outline
  c/leads/AssigneeSelect.tsx:62 <select>
  c/leads/InlineName.tsx:87 <input> w-full rounded-md border border-line bg-surface px-1.5 py-0.5 text-sm text-ink
  c/leads/StatusSelect.tsx:43 <select>
  co/copilot/CopilotPanel.tsx:984 <textarea> block w-full resize-none bg-transparent px-1 py-1 text-body text-ink placeholder:text-ink-faint focus:outline-none

### FIELD + override: 110 {"admin":40,"campaign":17,"client":48,"kit":5}
  admin/new/NewClientScreen.tsx:140 <input> font-mono
  admin/new/NewClientScreen.tsx:255 <input> font-mono
  admin/new-numbers/PapersDrawer.tsx:444 <input> font-mono
  admin/ops/DashboardDataUsePanel.tsx:396 <input> font-mono
  admin/ops/EngineMinutePricePanel.tsx:164 <input> font-mono
  admin/ops/EngineMinutePricePanel.tsx:491 <input> font-mono
  admin/ops/ModelPricingPanel.tsx:529 <input> font-mono
  admin/ops/ModelPricingPanel.tsx:552 <input> font-mono
  admin/ops/ModelPricingPanel.tsx:568 <input> font-mono
  admin/ops/ModelPricingPanel.tsx:846 <input> font-mono
  admin/ops/ModelPricingPanel.tsx:1128 <input> font-mono
  admin/ops/ModelPricingPanel.tsx:1408 <input> font-mono
  admin/ops/ModelPricingPanel.tsx:1422 <input> font-mono
  admin/ops/ModelPricingPanel.tsx:1433 <input> font-mono
  admin/ops/NumberPricePanel.tsx:168 <input> font-mono
  admin/ops/RateCardPanel.tsx:1104 <input> font-mono
  admin/ops/TmRegistrationPanel.tsx:225 <input> font-mono
  admin/ops/TtsPlanFeePanel.tsx:201 <input> font-mono
  admin/ops/config/ConfigInput.tsx:368 <input> font-mono tabular-nums pl-12 pl-7 pr-8
  admin/ops/dnc/dncDrawers.tsx:122 <textarea> w-full font-mono
  admin/ops/how-agents-speak/ListeningSection.tsx:102 <textarea> font-mono text-meta
  admin/ops/how-agents-speak/review/ReviewCard.tsx:245 <textarea> font-medium
  admin/ops/opsLanguage.tsx:492 <input> mt-0 pr-10 font-mono
  admin/ops/voice-comparison/VoiceComparisonScreen.tsx:314 <textarea> min-h-48 resize-y
  admin/ops/voices/hosted/AddVoicesDrawer.tsx:192 <input> font-mono
  admin/ops/voices/hosted/VoiceDrawer.tsx:773 <textarea> min-h-28
  admin/qa-sampling/QaQueueScreen.tsx:346 <select> min-h-9 disabled:cursor-not-allowed disabled:opacity-60
  admin/qa-sampling/QaQueueScreen.tsx:364 <select> min-h-9
  admin/tenants/[tenantId]/DltRegistrationPanel.tsx:165 <input> font-mono
  admin/tenants/[tenantId]/OwnerInvitePanel.tsx:136 <input> font-mono
  admin/tenants/[tenantId]/SpendCapPanel.tsx:246 <input> font-mono
  admin/tenants/[tenantId]/agents/[agentId]/prompt/sections/script.tsx:126 <textarea> font-mono text-meta leading-relaxed
  admin/tenants/[tenantId]/closure/ErasurePanel.tsx:172 <input> font-mono
  admin/tenants/[tenantId]/credits/RecordForm.tsx:209 <input> font-mono
  admin/tenants/[tenantId]/credits/RecordForm.tsx:234 <input> font-mono
  admin/tenants/[tenantId]/credits/TrialTestCall.tsx:111 <input> font-mono
  admin/tenants/[tenantId]/dnd-scrub/ScrubForm.tsx:116 <input> font-mono
  admin/tenants/[tenantId]/dnd-scrub/ScrubForm.tsx:149 <textarea> font-mono
  admin/tenants/[tenantId]/kyc/KycRecordForm.tsx:251 <input> font-mono
  admin/tenants/[tenantId]/numbers/NumberRow.tsx:195 <input> flex-1 basis-80 font-mono
  c/TrialCallPanel.tsx:293 <select> mt-1 h-9 w-full sm:w-auto sm:min-w-48
  c/TrialCallPanel.tsx:312 <input> mt-1 h-9 w-full font-mono max-sm:placeholder:text-[13px] sm:w-72
  c/agents/[agentId]/script/ProposalEditors.tsx:108 <textarea> field-sizing-content max-h-80 min-h-16
  c/agents/[agentId]/script/StepExamplesEditor.tsx:289 <textarea> mt-0.5 field-sizing-content min-h-10 resize-none
  c/agents/[agentId]/sections/tryIt.tsx:273 <input> mt-1 w-56 max-w-full font-mono
  c/agents/[agentId]/test/HolderPicker.tsx:28 <select> touch:min-h-11
  c/agents/first/AgentStep.tsx:169 <input> mt-2 w-full text-[16px] sm:max-w-xs
  c/agents/first/BriefStep.tsx:187 <textarea> mt-0 w-full resize-y text-[16px] leading-relaxed
  c/agents/first/BriefStep.tsx:246 <select> py-1 pr-7 text-[16px] sm:text-sm
  c/agents/first/OpeningLine.tsx:170 <textarea> w-full resize-y text-[16px] leading-relaxed
  c/agents/first/QuestionsStep.tsx:401 <textarea> resize-y text-[16px] leading-relaxed
  c/agents/first/QuestionsStep.tsx:490 <input> w-full text-[16px]
  c/agents/first/QuestionsStep.tsx:665 <input> text-[16px] tabular-nums
  c/agents/panels/extractionRow.tsx:196 <textarea> py-2
  c/data-rights/Erasure.tsx:117 <input> font-mono
  c/data-rights/SubjectExport.tsx:88 <input> font-mono
  c/do-not-call/NumberField.tsx:94 <textarea> mt-2 max-h-60 resize-none font-mono max-sm:placeholder:text-[13px] field-sizing-content touch:min-h-11
  c/inbound/InboundLineScreen.tsx:361 <textarea> min-h-36 w-full resize-y
  c/integrations/whatsapp/MessageFields.tsx:91 <textarea> min-h-44 leading-relaxed
  c/knowledge/HowTheySpeak.tsx:121 <textarea> min-h-36 w-full resize-y
  c/knowledge/HowTheySpeak.tsx:424 <textarea> min-h-72 w-full resize-y
  c/lead-sources/AddSourceDrawer.tsx:214 <PasswordInput> font-mono
  c/lead-sources/AddSourceDrawer.tsx:260 <input> w-full font-mono
  c/lead-sources/AddSourceDrawer.tsx:270 <input> w-full font-mono
  c/lead-sources/AddSourceDrawer.tsx:280 <input> w-full font-mono
  c/lead-sources/FieldsDrawer.tsx:117 <input> mt-1 block w-full font-mono
  c/lead-sources/FieldsDrawer.tsx:230 <input> block w-full font-mono
  c/lead-sources/FieldsDrawer.tsx:248 <input> block w-full font-mono
  c/lead-sources/RotateDrawer.tsx:113 <PasswordInput> font-mono
  c/lead-sources/TestLeadDrawer.tsx:109 <textarea> w-full font-mono text-meta
  c/lead-sources/styles.ts:13 <FIELD>  text-body
  c/leads/BulkActionBar.tsx:245 <select> touch:min-h-11
  c/leads/BulkActionBar.tsx:255 <select> touch:min-h-11
  c/leads/BulkActionBar.tsx:268 <select> touch:min-h-11
  c/leads/LeadNotes.tsx:79 <textarea> mt-0 min-h-16 resize-y [overflow-wrap:anywhere]
  c/leads/LeadNotes.tsx:164 <textarea> mt-0 min-h-16 resize-y [overflow-wrap:anywhere]
  c/leads/StartFollowUp.tsx:151 <select> mt-1 w-full touch:min-h-11
  c/messaging-consent/ConsentLookup.tsx:46 <input> w-80 max-w-full font-mono max-sm:placeholder:text-[13px] max-sm:w-full
  c/messaging-consent/RecordConsent.tsx:48 <input> w-full max-w-md font-mono max-sm:placeholder:text-[13px]
  c/messaging-consent/RecordConsent.tsx:122 <input> w-full max-w-md font-mono
  c/verify-business/Steps.tsx:410 <input> font-mono uppercase
  c/verify-business/Steps.tsx:691 <input> font-mono uppercase
  app/signup/page.tsx:632 <input> font-mono
  co/businessProfile/SectionEditor.tsx:67 <input> font-mono
  co/copilot/AnswerRating.tsx:170 <input> min-w-0 flex-1 text-xs
  co/improve/OpeningTestCard.tsx:101 <textarea> mt-1 min-h-20 w-full resize-y
  co/improve/RefusalReasonsCard.tsx:123 <textarea> min-h-20 w-full resize-y
  co/leadFields/CallOutcomesView.tsx:472 <textarea> field-sizing-content min-h-16 resize-none

### checkbox/radio by hand: 88 {"admin":18,"kitpage":2,"client":50,"campaign":9,"kit":6,"site":3}
  admin/calling-numbers/page.tsx:211 <input> h-4 w-4 shrink-0 accent-brand-strong touch:h-5 touch:w-5
  admin/new/NewClientScreen.tsx:312 <input> sr-only
  admin/ops/DashboardDataUsePanel.tsx:411 <input> mt-0.5 h-4 w-4
  admin/ops/DashboardDataUsePanel.tsx:426 <input> mt-0.5 h-4 w-4
  admin/ops/config/ConfigInput.tsx:138 <input> sr-only
  admin/ops/config/DefaultVoicePicker.tsx:94 <input> sr-only
  admin/ops/how-agents-speak/StyleEntries.tsx:176 <input>
  admin/ops/how-agents-speak/StyleEntries.tsx:184 <input> mt-1
  admin/ops/how-agents-speak/StyleEntries.tsx:241 <input>
  admin/ops/voice-comparison/VoiceComparisonScreen.tsx:142 <input>
  admin/ops/voice-comparison/VoiceComparisonScreen.tsx:500 <input> peer absolute inset-0 cursor-pointer opacity-0
  admin/ops/voice-comparison/VoiceComparisonScreen.tsx:589 <input>
  admin/ops/voices/hosted/AddVoicesDrawer.tsx:256 <input> h-4 w-4 shrink-0 accent-brand touch:h-5 touch:w-5
  admin/ops/voices/hosted/VoiceDrawer.tsx:474 <input> h-4 w-4 accent-brand-strong
  admin/payments/PaymentsScreen.tsx:296 <input>
  admin/tenants/[tenantId]/kyc/KycReviewPanel.tsx:216 <input> mt-1
  admin/tenants/[tenantId]/llm-model/page.tsx:638 <input> mt-0.5
  admin/tenants/[tenantId]/llm-model/page.tsx:779 <input> mt-0.5
  c/agents/AgentIdentity.tsx:295 <input>
  c/agents/DirectionChoice.tsx:72 <input> sr-only
  c/agents/PurposeChoice.tsx:49 <input> sr-only
  c/agents/[agentId]/script/ImprovementReview.tsx:255 <input> mt-1 h-4 w-4 shrink-0 cursor-pointer accent-[var(--brand-strong)] touch:h-5 touch:w-5
  c/agents/[agentId]/script/ProposalEditors.tsx:272 <input>
  c/agents/[agentId]/script/ProposalEditors.tsx:306 <input>
  c/agents/[agentId]/script/ProposalReview.tsx:464 <input> mt-1 h-4 w-4 shrink-0 cursor-pointer accent-[var(--brand-strong)]
  c/agents/first/AgentStep.tsx:246 <input> sr-only
  c/agents/first/AgreementsTick.tsx:43 <input> peer sr-only
  c/agents/first/BriefStep.tsx:399 <input> sr-only
  c/agents/first/QuestionsStep.tsx:610 <input> sr-only
  c/agents/first/WorkStep.tsx:193 <input> sr-only
  c/agents/first/shell.tsx:348 <input> peer sr-only
  c/agents/panels/callerContinuity.tsx:191 <input> mt-0.5
  c/agents/panels/teamAlerts.tsx:116 <input> mt-0.5 h-4 w-4 shrink-0 rounded border-line accent-brand-strong touch:-mt-0.5 touch:h-6 touch:w-6
  c/agreements/AcceptPanel.tsx:96 <input> mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-brand-strong focus-visible:outline-none focus-visible:ring-2 focus-visible
  c/calls/CallsScreen.tsx:725 <input> h-4 w-4 accent-brand-strong
  c/integrations/EditEndpointDrawer.tsx:156 <input> mt-0.5
  c/integrations/EndpointExtras.tsx:56 <input> mt-0.5
  c/integrations/EndpointExtras.tsx:74 <input> mt-0.5
  c/integrations/EndpointExtras.tsx:96 <input> mt-0.5
  c/integrations/EventChoices.tsx:72 <input>
  c/integrations/developers/DevelopersScreen.tsx:429 <input> mt-1
  c/integrations/developers/DevelopersScreen.tsx:456 <input>
  c/knowledge/AddArea.tsx:114 <input> sr-only
  c/knowledge/TeachBox.tsx:365 <input> mt-1 h-4 w-4 shrink-0 accent-brand-strong
  c/lead-sources/CallingPlan.tsx:292 <input> sr-only
  c/lead-sources/FieldsDrawer.tsx:196 <input> mt-1
  c/leads/ColumnChooser.tsx:98 <input> h-3.5 w-3.5
  c/leads/FacetPanel.tsx:104 <input> h-3 w-3
  c/phone-number/CallingNumberConfirm.tsx:50 <input> mt-0.5 h-4 w-4 shrink-0 accent-brand-strong touch:h-5 touch:w-5
  c/settings/alerts/AlertTable.tsx:223 <input> h-4 w-4 accent-action
  c/settings/alerts/TeamList.tsx:254 <input>
  c/settings/alerts/TeamList.tsx:258 <input>
  c/verify-business/CallingNumbers.tsx:263 <input> h-4 w-4 shrink-0 accent-brand-strong touch:h-5 touch:w-5
  c/verify-business/CallingNumbers.tsx:282 <input> mt-0.5 h-4 w-4 shrink-0 accent-brand-strong touch:h-5 touch:w-5
  c/verify-business/Steps.tsx:828 <input> mt-0.5 h-4 w-4 shrink-0 accent-brand-strong touch:h-5 touch:w-5
  app/signup/SignupTicks.tsx:52 <input>
  app/signup/SignupTicks.tsx:85 <input>
  co/businessProfile/HoursEditor.tsx:84 <input>
  co/businessProfile/SectionEditor.tsx:266 <input>
  co/callHandlingRows.tsx:130 <input>

### panels by hand: 91 {"admin":2,"kitpage":1,"client":35,"campaign":9,"site":28,"kit":16}
  admin/balances/ServiceDrawer.tsx:77 <div> mt-1 flex items-start justify-between gap-2 rounded-md border border-line px-3 py-2
  admin/operators/rowConfirmations.tsx:83 <div> mt-3 w-full space-y-3 rounded-card border px-4 py-4 outline-none focus-visible:ring-2 focus-visible:ring-brand border-danger-line bg-danger-soft/40 bo
  c/agents/[agentId]/test/TestConversation.tsx:125 <p> whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-body text-ink rounded-br-md bg-ink/[0.06] rounded-bl-md border border-line bg-surface
  c/agents/[agentId]/tour/AgentTour.tsx:245 <div> modal-enter pointer-events-auto fixed border border-line bg-surface p-4 text-ink shadow-overlay outline-none inset-x-0 bottom-0 rounded-t-2xl pb-[calc
  c/agents/first/AgreementsTick.tsx:86 <div> mt-2 ml-8 rounded-md border border-line bg-surface-muted/60 px-3 py-2.5
  c/agents/first/FirstWordsPlayer.tsx:139 <div> min-w-0 rounded-card border border-line bg-surface-muted/60 px-3 py-3 sm:px-4
  c/agents/first/LiveStage.tsx:27 <section> rounded-card border border-line bg-surface-muted p-4 sm:p-5
  c/agents/first/ResultStep.tsx:276 <section> rounded-card border border-line bg-surface px-(--panel-x) py-(--panel-y)
  c/agents/first/ResultStep.tsx:301 <section> flex items-start gap-3 rounded-card border border-line bg-surface px-(--panel-x) py-(--panel-y)
  c/billing/TopUp.tsx:270 <div> flex gap-3 rounded-card border border-line bg-surface-muted px-4 py-3 text-body
  c/billing/TopUp.tsx:463 <div> settings-enter rounded-card border border-line px-4 py-3.5 text-body text-ink-muted
  c/callbacks/CallbacksScreen.tsx:418 <li> rounded-md border border-line bg-surface px-2 py-0.5 text-ink
  c/calls/[callId]/TranscriptCard.tsx:325 <div> space-y-3 rounded-md border border-line px-4 py-4
  c/data-rights/_ui/CountChips.tsx:15 <div> flex flex-col-reverse rounded-md border border-line px-3 py-2
  c/do-not-call/RestoreDialog.tsx:128 <li> rounded-card border border-line bg-surface p-3 text-meta
  c/inbound/InboundLineScreen.tsx:640 <div> rounded-card border border-line bg-surface p-4
  c/integrations/whatsapp/MessageFields.tsx:156 <div> mt-3 grid gap-3 rounded-card border border-line p-3 grid-cols-1 sm:grid-cols-2
  c/integrations/whatsapp/MessageFields.tsx:295 <div> space-y-3 rounded-card border border-line p-3
  c/integrations/whatsapp/MessageFields.tsx:332 <div> space-y-3 rounded-card border border-line p-3
  c/integrations/whatsapp/MetaGuide.tsx:50 <div> flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-line px-2
  c/integrations/whatsapp/MetaGuide.tsx:341 <div> space-y-2 rounded-md border border-line p-3
  c/knowledge/CallInstructions.tsx:49 <div> space-y-3 rounded-lg border border-line p-4
  c/lead-sources/CallingPlan.tsx:337 <li> flex items-center gap-1 rounded-md border border-line px-2 py-0.5 text-xs text-ink
  c/leads/LeadDesk.tsx:128 <section> flex min-w-0 flex-col rounded-card border p-2 border-action bg-ink/[0.06] border-transparent bg-ink/[0.035]
  c/leads/LeadDesk.tsx:206 <li> rounded-md border border-line bg-surface px-3 py-2 opacity-60 cursor-grab active:cursor-grabbing
  app/security/page.tsx:294 <li> flex items-center gap-2 rounded-lg border border-line bg-app/60 px-4 py-2 text-base font-medium text-ink-muted
  co/authPage.tsx:111 <div> rounded-xl border border-line bg-surface p-5 sm:p-7
  co/authn/signedOutToast.tsx:78 <div> mb-4 flex items-start gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-sm
  co/copilot/Attachments.tsx:367 <li> flex max-w-[85%] shrink-0 snap-start items-center gap-2 rounded-md border py-1 pl-1 pr-1 text-meta border-chart-danger border-line
  co/copilot/ChartCard.tsx:49 <div> rounded-card border border-line bg-surface p-3
  co/copilot/CopilotPanel.tsx:979 <div> rounded-card border bg-surface p-2 transition-[border-color] duration-(--duration-fast) focus-within:border-brand border-brand border-line
  co/copilot/PinnedCards.tsx:114 <Panel> h-full rounded-card border border-line bg-surface p-4
  co/engineCatalogueList.tsx:398 <div> relative flex items-start gap-3 rounded-card border p-3 transition-colors
  co/improve/ImproveCard.tsx:63 <section> rounded-card border border-line p-4 sm:p-5
  co/leadFields/LeadSuggestions.tsx:88 <section> rounded-card border border-line p-4
  co/leadFields/LeadSuggestions.tsx:104 <section> rounded-card border border-line p-4
  co/rehearse/ToldView.tsx:23 <ScrollRegion> max-h-[60dvh] overflow-y-auto rounded-md border border-line bg-surface-muted p-3

### tables by hand: 29 {"site":5,"admin":8,"client":10,"campaign":2,"kit":3,"doc":1}
  admin/ops/EngineDriftPanel.tsx:119 <table> w-full text-left text-meta
  admin/ops/OutboxReplayPanel.tsx:282 <table> w-full text-left text-meta
  admin/ops/RateCardPanel.tsx:226 <table> w-full min-w-[640px] text-body
  admin/ops/RateCardPanel.tsx:554 <table> w-full min-w-[420px] text-meta
  admin/ops/RateCardPanel.tsx:1074 <table> w-full min-w-[560px] text-body
  admin/ops/engine/[engine]/LoopHome.tsx:308 <table> w-full text-meta tabular-nums
  admin/ops/voice-comparison/VoiceComparisonScreen.tsx:766 <table> w-full text-left
  admin/tenants/[tenantId]/agents/[agentId]/prompt/sections/experiment.tsx:196 <table> w-full text-left text-meta
  c/billing/LotsPanel.tsx:80 <table> w-full border-collapse text-body
  c/billing/PlatformFeeCard.tsx:259 <table> w-full text-left text-body
  c/billing/SpendPanel.tsx:160 <table> w-full text-body sm:min-w-[560px]
  c/billing/SpendPanel.tsx:205 <table> w-full text-body sm:min-w-[640px]
  c/billing/WalletLedgerPanel.tsx:130 <table> relative w-full border-collapse text-body sm:min-w-[32rem]
  c/calls/[callId]/CallQualityCard.tsx:179 <table> w-full text-meta tabular-nums
  c/integrations/DeliveryLog.tsx:314 <table> w-full text-body sm:min-w-[500px]
  co/copilot/ChartView.tsx:41 <table> w-full text-left text-sm
  co/improve/OpeningTestCard.tsx:180 <table> w-full text-meta
  co/improve/account/CompareCard.tsx:91 <table> w-full text-left text-meta sm:min-w-[36rem]
```

## D. Chips, notices, token counts
```

### chips by hand: 56 {"admin":2,"client":23,"campaign":7,"site":17,"kit":7}
  admin/ops/engine/[engine]/SetupStep.tsx:187 <code> min-w-0 max-w-full rounded-md bg-ink/[0.04] px-2.5 py-1.5 text-meta text-ink [overflow-wrap:anywhere]
  admin/ops/voice-comparison/VoiceComparisonScreen.tsx:507 <span> flex h-9 min-w-10 items-center justify-center rounded-md border border-line bg-surface px-3 text-body font-semibold tabular-nums text-ink peer-hover:b
  c/ClientSidebar.tsx:187 <span> flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 bg-danger-soft text-meta font-semibold text-danger text-[10px] font-bold tex
  c/WeekRecap.tsx:147 <li> rounded-full bg-surface-muted px-3 py-1 text-meta text-ink-muted
  c/agents/first/BriefStep.tsx:416 <span> inline-flex items-center gap-1 rounded-full border border-line bg-surface px-1.5 py-px text-[11px] leading-5 text-ink-muted
  c/agents/first/QuestionsStep.tsx:637 <p> flex items-center gap-2 rounded-md bg-surface-muted px-3 py-2 text-meta text-ink
  c/agents/first/WorkStep.tsx:223 <span> inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 text-[12px] leading-5 text-ink-muted
  c/caller-notice/FillPanel.tsx:134 <li> rounded-md bg-surface-muted px-2 py-0.5 text-meta text-ink [overflow-wrap:anywhere]
  c/calls/[callId]/CallHeader.tsx:65 <li> min-w-0 rounded-md bg-surface-muted px-2 py-0.5 text-meta tabular-nums text-ink-muted [overflow-wrap:anywhere]
  c/integrations/whatsapp/KeyGuides.tsx:82 <span> rounded-md border border-line px-1.5 py-0.5 font-medium text-ink
  c/integrations/whatsapp/MetaGuide.tsx:142 <span> rounded-md border border-line px-2.5 py-1 font-semibold
  c/integrations/whatsapp/MetaGuide.tsx:143 <span> rounded-md bg-info px-2.5 py-1 font-semibold text-surface
  c/integrations/whatsapp/MetaGuide.tsx:345 <span> rounded-md border border-line px-2.5 py-1 font-semibold
  c/lead-sources/CallingPlan.tsx:337 <li> flex items-center gap-1 rounded-md border border-line px-2 py-0.5 text-xs text-ink
  c/leads/[leadId]/LeadDetailScreen.tsx:288 <span> rounded-md border border-line bg-surface px-2 py-0.5 text-meta tabular-nums text-ink-muted
  app/signup/page.tsx:405 <code> rounded bg-black/5 px-1 font-mono text-ink [overflow-wrap:anywhere] dark:bg-white/10
  co/MobilePreview.tsx:106 <div> flex items-center gap-3 rounded-full bg-surface px-3 py-1.5 text-meta text-ink shadow-card
  co/arc/changelog-feed.tsx:56 <span> rounded-full bg-ink/[0.05] px-2 py-0.5 text-[12px] font-medium text-ink-muted
  co/arc/chart-core.tsx:320 <div> pointer-events-none absolute z-raised max-w-56 rounded-md border border-line bg-surface px-2.5 py-1.5 text-meta text-ink shadow-raised
  co/arc/notification-center.tsx:133 <span> absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full border-2 border-surface bg-danger px-1 text-[9px] font-bold text-wh
  co/arc/script-editor.tsx:243 <span> inline-flex items-center rounded-full px-2 py-0.5 text-meta font-medium bg-brand-soft text-brand-strong bg-danger-soft text-danger
  co/arc/tier-comparison.tsx:112 <span> rounded-full bg-brand-soft px-2 py-0.5 text-meta font-medium text-brand-strong
  co/callAudioPlayer.tsx:330 <span> pointer-events-none absolute bottom-full mb-1 hidden w-max max-w-56 rounded-md bg-ink px-2 py-1 text-left text-xs leading-snug text-surface shadow-sm
  co/calls/followUpActions.tsx:646 <p> mt-1 whitespace-pre-line break-words rounded-md bg-ink/[0.03] px-3 py-2 text-body text-ink
  co/console/settingsLayout.tsx:414 <span> rounded-full bg-warn/15 px-1.5 text-[12px] font-medium tabular-nums text-ink
  co/copilot/Attachments.tsx:445 <span> flex items-center gap-1 rounded-md border border-line px-2 py-1 text-xs text-ink-muted
  co/improvement/TryChat.tsx:144 <li> max-w-[85%] rounded-md px-3 py-2 text-sm [overflow-wrap:anywhere] ml-auto bg-brand-soft text-ink text-ink
  co/leadFields/LeadDetailsView.tsx:549 <li> rounded bg-ink/[0.06] px-2 py-0.5 text-sm text-ink
  co/leadFields/LeadSuggestions.tsx:216 <li> rounded px-1.5 py-0.5 text-xs bg-ink/[0.04] text-ink-muted line-through bg-ink/[0.06] text-ink
  co/rehearse/RehearsePanel.tsx:93 <li> ml-auto max-w-[85%] rounded-md bg-surface-muted px-3 py-2 text-sm text-ink [overflow-wrap:anywhere] max-w-[92%] space-y-1.5 text-sm text-ink [overflow
  co/sheetChooser.tsx:99 <span> inline-flex min-w-0 items-center gap-2 rounded-md border border-line bg-app px-3 py-2 text-sm text-ink
  co/whatsapp/CallerMessages.tsx:363 <p> mt-1 max-w-prose whitespace-pre-wrap rounded-md bg-ink/[0.04] px-3 py-2 text-body text-ink [overflow-wrap:anywhere]

### notices by hand (tone rule or soft box): 80 {"site":8,"admin":36,"client":27,"campaign":4,"kit":5}
  admin/operators/AddOperatorDrawer.tsx:138 <div> flex gap-3 border-l-2 border-danger py-1 pl-4 text-body
  admin/operators/rowConfirmations.tsx:83 <div> mt-3 w-full space-y-3 rounded-card border px-4 py-4 outline-none focus-visible:ring-2 focus-visible:ring-brand border-danger-line bg-danger-soft/40 bo
  admin/ops/CarrierRecordingsPanel.tsx:106 <div> mt-3 space-y-3 border-l-2 border-line pl-3
  admin/ops/DashboardDataUsePanel.tsx:389 <div> border-l-2 border-line py-1 pl-3
  admin/ops/LoadShedPanel.tsx:205 <div> flex gap-3 border-l-2 border-danger py-1 pl-4 text-body
  admin/ops/ModelPricingPanel.tsx:438 <p> mt-2 border-l-2 border-line py-1 pl-3 text-meta text-ink-muted
  admin/ops/ModelPricingPanel.tsx:771 <div> mt-2 border-l-2 border-line py-1 pl-3
  admin/ops/ModelPricingPanel.tsx:1060 <div> mt-2 border-l-2 border-line py-1 pl-3
  admin/ops/NumberPricePanel.tsx:208 <div> flex gap-3 border-l-2 border-danger py-1 pl-4 text-body
  admin/ops/OutboundHaltPanel.tsx:101 <div> flex gap-3 border-l-2 border-danger py-1 pl-4 text-body
  admin/ops/OutboxReplayPanel.tsx:401 <div> flex gap-3 border-l-2 border-danger py-1 pl-4 text-body
  admin/ops/PipecatCloudPanel.tsx:263 <div> mt-3 space-y-3 border-l-2 border-line pl-3
  admin/ops/RateCardPanel.tsx:219 <p> border-l-2 border-line py-1 pl-3 text-meta text-ink-muted
  admin/ops/RateCardPanel.tsx:466 <div> space-y-2 border-l-2 border-line py-1 pl-3 text-meta
  admin/ops/RateCardPanel.tsx:618 <div> space-y-2 border-l-2 border-line py-1 pl-3 text-meta
  admin/ops/RateCardPanel.tsx:629 <div> space-y-2 border-l-2 border-line py-1 pl-3 text-meta
  admin/ops/RateCardPanel.tsx:674 <div> space-y-1 border-l-2 border-line py-1 pl-3 text-meta
  admin/ops/RateCardPanel.tsx:955 <div> border-l-2 py-1 pl-3 text-meta text-ink-muted border-danger border-warn
  admin/ops/TmRegistrationPanel.tsx:270 <div> flex gap-3 border-l-2 border-danger py-1 pl-4 text-body
  admin/ops/WebhooksPanel.tsx:118 <div> mt-3 space-y-4 border-l-2 border-line pl-3
  admin/ops/config/ConfigRow.tsx:445 <div> mt-2 space-y-2 border-l-2 border-brand/40 py-0.5 pl-3
  admin/ops/dnc/dncDrawers.tsx:94 <div> flex gap-3 border-l-2 border-danger py-1 pl-4 text-body
  admin/ops/dnc/dncDrawers.tsx:273 <div> flex gap-3 border-l-2 border-danger py-1 pl-4 text-body
  admin/tenants/[tenantId]/credits/CorrectionForm.tsx:266 <div> flex gap-3 border-l-2 border-danger py-1 pl-4 text-body
  admin/tenants/[tenantId]/credits/EndTrialForm.tsx:120 <div> flex gap-3 border-l-2 border-danger py-1 pl-4 text-body
  admin/tenants/[tenantId]/credits/PaidStatusPanel.tsx:238 <div> flex gap-3 border-l-2 border-danger pl-3 text-body
  admin/tenants/[tenantId]/credits/RecordForm.tsx:311 <div> flex gap-3 border-l-2 border-danger py-1 pl-4 text-body
  admin/tenants/[tenantId]/credits/RestatementForm.tsx:246 <div> flex gap-3 border-l-2 border-danger py-1 pl-4 text-body
  admin/tenants/[tenantId]/credits/StartTrialForm.tsx:256 <div> flex gap-3 border-l-2 border-danger py-1 pl-4 text-body
  admin/tenants/[tenantId]/invoice/InvoiceScreen.tsx:172 <section> border-l-2 border-chart-warn pl-3 text-body
  admin/tenants/[tenantId]/kyc/KycRecordForm.tsx:355 <div> border-l-2 border-line py-1 pl-3 text-meta text-ink-muted
  admin/tenants/[tenantId]/llm-model/page.tsx:666 <div> border-l-2 border-line py-1 pl-3 text-meta text-ink-muted
  admin/tenants/[tenantId]/numbers/NumberRow.tsx:188 <div> max-w-xl space-y-2 border-l-2 border-warn pl-3
  admin/tenants/[tenantId]/spend/SpendScreen.tsx:335 <div> border-l-2 border-chart-warn pl-3 text-meta text-ink
  admin/tenants/[tenantId]/spend/SpendScreen.tsx:344 <div> border-l-2 border-chart-warn pl-3 text-meta text-ink
  admin/tenants/[tenantId]/spend/SpendScreen.tsx:352 <div> border-l-2 border-line pl-3 text-meta text-ink-muted
  c/agents/[agentId]/script/ProposalEditors.tsx:468 <div> border-l-2 border-line pl-3
  c/agents/[agentId]/script/ProposalReview.tsx:453 <li> flex items-start gap-3 py-3 transition-[opacity,background-color] duration-150 -mx-3 rounded-lg bg-brand-soft px-3 ring-1 ring-brand/40 dark:bg-brand-
  c/agents/[agentId]/script/ProposalReview.tsx:542 <div> border-l-2 border-brand pl-3
  c/agents/[agentId]/script/ProposalReview.tsx:707 <div> border-l-2 border-brand-strong pl-3 text-meta text-ink
  c/agents/[agentId]/script/ProposalReview.tsx:828 <div> border-l-2 pl-3 text-meta border-brand text-ink border-line text-ink-muted
  c/agents/[agentId]/script/StepExamplesEditor.tsx:98 <div> border-l-2 border-line pl-3
  c/agents/[agentId]/script/StepExamplesEditor.tsx:380 <div> space-y-2 border-l-2 border-brand pl-3
  c/agents/first/LiveStage.tsx:101 <p> mt-4 break-words border-l-2 border-brand/40 pl-4 text-[15px] leading-relaxed text-ink-muted
  c/follow-ups/[followUpId]/PublishPanel.tsx:85 <p> border-l-2 border-chart-warn px-3 py-2 text-body text-ink
  c/knowledge/NotesList.tsx:210 <p> break-words border-l-2 border-line pl-3 text-xs text-ink-muted
  c/knowledge/UploadList.tsx:341 <p> whitespace-pre-wrap break-words border-l-2 border-line pl-3 text-xs text-ink
  co/UpdateWatcher.tsx:307 <div> fixed inset-x-0 bottom-0 z-assistant flex flex-wrap items-center justify-center gap-3 border-t border-info-line bg-info-soft px-4 py-3 text-body text-
  co/arc/chart-core.tsx:237 <div> flex items-center border-l-2 border-danger py-2 pl-3 text-body text-ink
  co/businessProfile/fields.tsx:84 <div> relative border-l-2 border-line py-1 pl-3 pr-11
  co/callAudioPlayer.tsx:247 <p> flex flex-wrap items-center gap-x-2 border-l-2 border-chart-warn bg-surface py-1 pl-3 text-xs text-ink
  co/console/checklist.tsx:114 <li> flex gap-3 -mx-3 my-1 rounded-md bg-brand-soft/60 px-3 py-3 py-3 first:pt-0 last:pb-0 items-center items-start opacity-70
  co/console/checklist.tsx:366 <section> border-l-2 pl-3
  co/copilot/ActionReceipt.tsx:56 <div> border-l-2 border-brand pl-3
  co/copilot/CopilotPanel.tsx:833 <div> border-l-2 border-brand pl-3
  co/copilot/CopilotPanel.tsx:886 <div> border-l-2 border-line pl-3
  co/copilot/DiagnosisCard.tsx:45 <section> border-l-2 py-1 pl-3
  co/copilot/JobCard.tsx:51 <div> space-y-2 border-l-2 pl-3
  co/copilot/NavigationReceipt.tsx:30 <div> border-l-2 py-1 pl-3
  co/copilot/PlanCard.tsx:105 <div> border-l-2 py-1 pl-3
  co/copilot/PlanCard.tsx:170 <section> border-l-2 space-y-2 py-1 pl-3
  co/copilot/ProposalCard.tsx:211 <div> border-l-2 py-1 pl-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand
  co/improve/DropOffCard.tsx:93 <li> rounded-sm bg-warn-soft -mx-1.5 px-1.5 py-1
  co/improvement/TryChat.tsx:144 <li> max-w-[85%] rounded-md px-3 py-2 text-sm [overflow-wrap:anywhere] ml-auto bg-brand-soft text-ink text-ink
  co/scriptChecks/ScriptNeedsFix.tsx:27 <div> space-y-2 border-l-2 border-danger pl-3
  co/scriptDraft/ScriptDiff.tsx:77 <p> flex gap-2 rounded-sm border-l-2 py-1 pr-2 pl-2 text-sm text-ink [overflow-wrap:anywhere] border-success bg-success-soft border-danger bg-danger-soft
  co/ui.tsx:1097 <p> border-l-2 bg-surface py-1 pl-3 text-body text-ink-muted
  co/ui.tsx:1359 <div> flex flex-wrap items-center gap-x-4 gap-y-2 border-l-2 bg-surface py-1 pl-3 text-body text-ink

NOTICE_BASE/BAR users c/PipNotes.tsx:97, c/agents/AgentIdentity.tsx:285, c/agents/AgentIdentity.tsx:351, c/agents/AgentLifecycle.tsx:235, c/agents/panels/handover.tsx:234, c/agents/panels/handover.tsx:239, c/agents/panels/publishing.tsx:39, c/billing/LotsPanel.tsx:65, c/billing/SpendPanel.tsx:242, c/billing/UsageTab.tsx:125, c/billing/UsageTab.tsx:528, c/breach-playbook/page.tsx:46, c/caller-notice/ShortNotice.tsx:65, c/caller-notice/page.tsx:154, c/campaigns/CampaignStateNotice.tsx:62, c/campaigns/CampaignStateNotice.tsx:88, c/campaigns/CampaignStateNotice.tsx:97, c/integrations/DeliveryLog.tsx:174, c/lead-sources/MetaRecovery.tsx:104, c/lead-sources/MetaSetupDetails.tsx:48, c/lead-sources/MetaSetupDetails.tsx:53, c/lead-sources/TestLeadDrawer.tsx:71, c/leads/BulkActionBar.tsx:367, co/copilot/Attachments.tsx:315, co/copilot/DiagnosisCard.tsx:45, co/copilot/JobCard.tsx:51, co/copilot/NavigationReceipt.tsx:30, co/copilot/PlanCard.tsx:105, co/copilot/PlanCard.tsx:170, co/copilot/ProposalCard.tsx:211

== client+admin
TYPE text-meta 1532, text-body 929, text-xs 147, text-sm 93, text-heading 78, text-title 23, text-[16px] 10, text-[12px] 9, text-[13px] 8, text-2xl 8, text-transcript 5, text-[11px] 4, text-[1.125rem] 3, text-[15px] 3, text-lg 3, text-base 3, text-[1.25rem] 2, text-[0.6875rem] 2, text-figure 2, text-[10px] 2, text-xl 2, text-[1.625rem] 1, text-[28px] 1, text-[18px] 1, text-[19px] 1, text-[2.25rem] 1, text-5xl 1, text-[0.9em] 1, text-[22px] 1, text-[26px] 1, text-[14px] 1
WEIGHT font-semibold 605, font-medium 388, font-normal 42, font-bold 4
RADIUS rounded-md 123, rounded-full 94, rounded-sm 67, rounded-card 42, rounded 24, rounded-lg 13, rounded-xl 5, rounded-2xl 3, rounded-[7px] 2, rounded-[10px] 2, rounded-br-md 2, rounded-[5px] 2, rounded-none 2, rounded-b-card 1, rounded-r-md 1, rounded-bl-md 1, rounded-t-2xl 1, rounded-[30%] 1, rounded-bl-[10%] 1, rounded-[8px] 1, rounded-t-card 1, rounded-[3px] 1, rounded-[2.5rem] 1, rounded-tl-sm 1
GAP gap-2 496, gap-3 291, gap-y-1 148, gap-1 143, gap-x-4 117, gap-1.5 113, gap-x-3 110, gap-y-2 65, gap-4 63, gap-x-2 50, gap-x-6 34, gap-y-3 24, gap-y-0.5 20, gap-x-5 18, gap-x-1 18, gap-0.5 17, gap-2.5 16, gap-(--panel-gap) 15, gap-x-8 15, gap-(--panel-gap,1.25rem) 14, gap-y-1.5 14, gap-y-4 13, gap-6 13, gap-5 8, gap-x-2.5 7, gap-y-5 6, gap-x-1.5 4, gap-x-10 4, gap-(--panel-gap,2.5rem) 2, gap-y-6 2, gap-10 2, gap-12 2, gap-8 1, gap-y-8 1, gap-(--panel-gap,2rem) 1
SPACEY space-y-3 343, space-y-2 236, space-y-4 227, space-y-1 141, space-y-5 58, space-y-1.5 42, space-y-6 33, space-y-0.5 33, space-y-8 12, space-y-2.5 5, space-y-0 3, space-y-10 2
GREY text-ink-muted 1973, text-ink 1225, border-line 366, text-ink-faint 223, divide-line 214, bg-surface 73, bg-ink/[0.04] 37, bg-surface-muted 34, bg-ink/[0.03] 28, bg-ink/[0.06] 18, text-white 17, bg-ink/[0.05] 16, bg-white/5 14, bg-line 12, bg-surface-muted/60 7, border-ink/25 5, bg-black/5 5, bg-white/10 5, bg-app 4, border-ink/30 4, bg-ink/[0.08] 4, text-surface 4, bg-ink-faint 3, border-ink-faint 3, border-line/60 3, text-slate-600 3, bg-ink/[0.07] 2, bg-ink 2, border-ink 2, text-slate-900 2, border-slate-200 2, border-ink/60 1, bg-surface-sunken 1, bg-surface-muted/70 1, bg-ink/[0.02] 1, border-white/50 1, bg-ink/[0.025] 1, border-ink/20 1, bg-white/[0.1] 1, bg-ink/[0.035] 1, text-ink/25 1, bg-app/70 1, bg-app/60 1, bg-ink/30 1, bg-ink/60 1, bg-white 1, bg-slate-100 1, text-slate-700 1, text-black 1, bg-black/10 1, bg-white/15 1, bg-black/15 1, bg-white/20 1, bg-slate-900 1, bg-slate-700 1, bg-slate-200 1, bg-slate-400 1, bg-ink/15 1
RAW text-rose-400 1
SHADOW shadow-card 4, shadow-sm 2, shadow-[inset_0_0_0_1px_var(--line)] 1, shadow-overlay 1, shadow-[inset_0_0_0_1px_var(--brand-strong)] 1, shadow-[inset_0_0_0_1px_var(--text-faint)] 1, shadow-none 1, shadow-raised 1
HEIGHT h-4 359, h-3.5 245, min-h-11 147, h-5 57, h-3 27, h-11 22, h-9 21, min-h-8 13, min-h-0 12, h-7 12, h-2 9, h-8 9, h-1.5 9, h-6 9, h-10 8, min-h-12 6, min-h-9 5, h-1 5, h-2.5 5, h-14 4, min-h-16 4, h-16 4, h-12 4, h-[72px] 3, min-h-10 3, min-h-5 3, min-h-[1.625rem] 3, min-h-28 2, min-h-36 2, min-h-20 2, min-h-[19rem] 1, min-h-[19.5rem] 1, min-h-48 1, min-h-14 1, h-0.5 1, h-[6.5rem] 1, h-[4.25rem] 1, h-[1lh] 1, min-h-13 1, h-20 1, min-h-44 1, h-[24rem] 1, min-h-[4.25rem] 1, min-h-72 1, min-h-24 1, min-h-7 1, h-[18px] 1, h-[52px] 1, h-[1.375rem] 1, h-40 1
PXY py-3 123, py-1 93, py-2 91, px-3 81, py-2.5 68, px-4 49, py-4 46, px-2 40, py-0.5 38, py-3.5 37, py-1.5 35, px-1 28, p-3 23, px-2.5 14, px-1.5 13, p-4 11, px-0 10, px-5 8, px-(--panel-x) 7, px-8 6, py-0 5, p-0 5, p-5 5, py-6 4, py-(--panel-y) 4, p-1 4, p-6 3, px-0.5 3, px-3.5 3, p-7 3, py-10 3, px-(--panel-x,1rem) 2, p-0.5 2, p-2 2, px-6 2, py-12 2, px-[18px] 2, p-1.5 2, py-5 1, py-(--panel-y,1.125rem) 1, p-[3px] 1, py-px 1, py-16 1, py-8 1, px-10 1

== kit
TYPE text-meta 94, text-body 50, text-[13px] 36, text-sm 32, text-[12px] 23, text-xs 20, text-[11px] 15, text-heading 9, text-[12.5px] 9, text-[14px] 6, text-[10.5px] 6, text-[11.5px] 5, text-xl 4, text-[15px] 4, text-figure 3, text-base 3, text-transcript 2, text-title 2, text-[17px] 2, text-[13.5px] 2, text-[10px] 1, text-[9px] 1, text-[16px] 1, text-page 1, text-[18px] 1, text-[20px] 1, text-2xl 1
WEIGHT font-medium 99, font-semibold 51, font-normal 4, font-bold 3, font-(--button-weight) 2
RADIUS rounded-md 63, rounded-full 59, rounded-card 18, rounded-sm 15, rounded-[2px] 9, rounded-[7px] 8, rounded-[9px] 8, rounded 6, rounded-[4px] 6, rounded-[5px] 5, rounded-[11px] 5, rounded-[10px] 3, rounded-xl 3, rounded-[6px] 3, rounded-[8px] 3, rounded-r-md 2, rounded-none 2, rounded-t-2xl 2, rounded-lg 2, rounded-[3px] 1, rounded-e-[4px] 1, rounded-s-none 1, rounded-r-none 1, rounded-s-full 1, rounded-e-full 1, rounded-[30%] 1, rounded-bl-[10%] 1, rounded-b-card 1, rounded-[14px] 1, rounded-[13px] 1
GAP gap-2 71, gap-3 41, gap-1.5 34, gap-1 28, gap-x-3 13, gap-y-1 12, gap-x-4 9, gap-4 8, gap-2.5 8, gap-y-1.5 6, gap-x-6 4, gap-6 4, gap-0.5 3, gap-[2px] 2, gap-x-1.5 2, gap-y-4 2, gap-y-0.5 2, gap-x-2 2, gap-(--panel-gap,1.25rem) 2, gap-y-2 2, gap-x-5 1, gap-x-2.5 1, gap-y-3 1, gap-8 1
SPACEY space-y-2 19, space-y-1 7, space-y-4 5, space-y-3 4, space-y-6 3, space-y-1.5 3, space-y-0.5 2, space-y-2.5 1, space-y-5 1
GREY text-ink 194, text-ink-muted 180, border-line 106, text-ink-faint 93, bg-surface 69, bg-ink/[0.06] 28, bg-ink/[0.05] 26, bg-ink/[0.04] 21, bg-surface-muted 12, divide-line 12, text-white 10, bg-ink/[0.08] 8, bg-white/5 6, bg-line 5, bg-ink 5, border-surface 4, bg-ink-faint 4, text-surface 4, bg-white/10 4, bg-ink/[0.03] 3, text-app 3, bg-ink/40 3, bg-ink/20 2, text-ink-faint/60 2, border-ink 2, bg-ink/[0.07] 2, border-ink/25 2, border-ink-faint 2, border-ink/30 2, bg-white 2, text-surface/80 2, bg-app 2, border-ink/20 2, bg-ink-faint/50 1, bg-ink/[0.025] 1, text-page 1, bg-black/10 1, bg-black/5 1, bg-black/65 1, text-ink-muted/70 1, bg-ink/10 1, border-line/60 1
RAW text-rose-400 1
SHADOW shadow-raised 10, shadow-[inset_0_0_0_1px_var(--brand)] 6, shadow-[inset_0_0_0_1px_var(--brand-bright)] 6, shadow-overlay 4, shadow-[0_1px_2px_rgba(28,25,23,0.06),0_4px_10px_-8px_rgba(28,25,23,0.45)] 4, shadow-[0_1px_6px_rgba(0,0,0,0.45)] 3, shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)] 3, shadow-[0_2px_12px_rgba(0,0,0,0.6)] 2, shadow-[inset_0_1px_0_rgba(255,255,255,0.35),inset_0_-1px_0_rgba(28,25,23,0.2)] 2, shadow-[inset_0_1px_0_rgba(255,255,255,0.4),inset_0_-1px_0_rgba(0,0,0,0.25)] 2, shadow-card 2, shadow-[inset_0_0_0_1px_var(--text-faint)] 1, shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_6px_rgba(0,0,0,0.45)] 1, shadow-[inset_0_1px_2px_rgba(28,25,23,0.06)] 1, shadow-[inset_0_1px_2px_rgba(0,0,0,0.4)] 1, shadow-[0_1px_2px_rgba(28,25,23,0.07),0_28px_56px_-24px_rgba(24,22,20,0.5)] 1, shadow-[inset_0_1px_2px_rgba(28,25,23,0.09)] 1, shadow-[inset_0_1px_2px_rgba(0,0,0,0.5)] 1, shadow-[0_1px_2px_rgba(28,25,23,0.06),0_8px_18px_-12px_rgba(28,25,23,0.5)] 1, shadow-[0_1px_2px_rgba(28,25,23,0.08),0_10px_22px_-12px_rgba(28,25,23,0.55)] 1, shadow-[0_2px_10px_rgba(0,0,0,0.55)] 1, shadow-[0_1px_2px_rgba(28,25,23,0.06),0_16px_36px_-18px_rgba(28,25,23,0.5)] 1, shadow-[inset_0_1px_2px_rgba(28,25,23,0.07)] 1, shadow-[inset_0_1.5px_0_rgba(255,255,255,0.95),0_1px_2px_rgba(28,25,23,0.07),0_16px_36px_-18px_rgba(28,25,23,0.5)] 1, shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_2px_12px_rgba(0,0,0,0.55)] 1, shadow-[inset_0_1.5px_0_rgba(255,255,255,0.95),inset_0_-1px_0_rgba(28,25,23,0.06),0_1px_2px_rgba(28,25,23,0.08)] 1, shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_1px_2px_rgba(0,0,0,0.4)] 1, shadow-[inset_0_1px_2px_rgba(28,25,23,0.1)] 1, shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] 1, shadow-[0_1px_2px_rgba(28,25,23,0.08),0_6px_14px_-10px_rgba(28,25,23,0.45)] 1, shadow-[0_2px_4px_rgba(28,25,23,0.1),0_12px_22px_-12px_rgba(22,160,93,0.55)] 1, shadow-[0_2px_8px_rgba(0,0,0,0.5)] 1, shadow-[0_2px_10px_rgba(0,0,0,0.6),0_12px_22px_-12px_rgba(34,197,94,0.4)] 1, shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_22%,transparent)] 1, shadow-[inset_0_1px_2px_rgba(28,25,23,0.1),inset_0_0_0_1px_rgba(28,25,23,0.06)] 1, shadow-[inset_0_0_0_1px_var(--line)] 1, shadow-[0_6px_16px_-10px_rgba(28,25,23,0.4)] 1, shadow-[0_6px_16px_-10px_rgba(0,0,0,0.7)] 1, shadow-none 1
HEIGHT min-h-11 63, h-4 55, h-11 40, h-8 25, h-3.5 24, h-9 14, h-2 12, h-6 12, h-3 10, min-h-7 10, h-7 10, h-1.5 10, h-5 8, min-h-8 7, min-h-9 7, h-10 4, h-2.5 3, h-0.5 3, min-h-0 3, h-1 2, h-0 2, h-12 2, h-14 2, min-h-[calc(var(--text-sm)*var(--text-sm--line-height)+0.75rem+2px)] 2, min-h-5 1, h-[16px] 1, h-[24px] 1, h-[4px] 1, h-[8px] 1, h-[1.1em] 1, h-[3px] 1
PXY px-3 42, px-4 32, py-2 22, py-1.5 19, py-1 18, px-2 16, py-3 16, px-2.5 14, py-0.5 10, p-4 10, p-0 7, px-1.5 7, px-1 7, py-3.5 6, px-5 6, py-4 5, px-6 5, p-3 4, px-0 4, py-6 4, px-8 3, p-5 3, px-3.5 3, py-2.5 3, p-6 3, p-2 2, px-(--panel-x) 2, py-8 2, p-[5px] 2, p-[2px] 2, p-1 1, py-10 1, py-(--panel-y) 1, py-(--panel-y,1.125rem) 1, px-0.5 1, py-5 1, p-2.5 1, p-1.5 1, py-0 1, p-[3px] 1
```
