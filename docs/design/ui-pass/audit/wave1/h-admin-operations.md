# Wave 1, admin: operations, platform configuration, voices, words, quality, alerts, maintenance, team

Seen at 1440 and 375 with sample data, after a press and after a save, and read in the code. RateCardPanel.tsx is with its own fixer.

| # | | place, width, state | what is wrong | cause | fixed in, or why not |
|---|---|---|---|---|---|
| 1 | B | every price form (per-minute rates, fees, number price, plan fee), all widths | "one rupee" or 0 as a price was sent to the server: the shape each field states was never checked, so its own sentence ("like 1.00 or 2.50") was never said | components/formValidation.tsx fieldProblem | 316819ef1 |
| 2 | B | Model prices, all three price forms | no shape on any amount: "abc", 0 or 1,250 went to the server and came back as a general refusal | ops/ModelPricingPanel.tsx Amount | 316819ef1 |
| 3 | B | Voice comparison, an open round | not in the address: a reload lost it and the browser's Back left the page; the way back was a button on the right, where every other page has a link above the title | ops/voice-comparison/page.tsx | 5af574031 |
| 4 | B | Voice comparison, New round | choosing another language threw away the name, the voices ticked and the sentences typed; Cancel and a link threw them away without a word | VoiceComparisonScreen.tsx NewRoundCard | 5af574031 |
| 5 | B | Voice comparison, rating a pair | the scores of a pair were lost when another pair was opened before Save | VoiceComparisonScreen.tsx PairCard | 5af574031 |
| 6 | B | Voices: "agents need another voice", "agents stay with Sarvam", "Agents on this voice" | the agent's name opened the client's list of agents; the voice is two presses further | voices/hosted/*.tsx | 24a1549d7 |
| 7 | C | Voice response time, By agent and Where the wait goes | the agent's name opened the list of agents, not the agent | reply-times/columns.tsx | 05326f79f |
| 8 | C | Voice response time, "Change the targets" | opened the first group of a long section, not the targets | reply-times/ReplyTimesReport.tsx | 05326f79f |
| 9 | B | Operations, Webhooks, one not set up | names the missing keys, then "Open Platform configuration" at its first section: the operator has to search for each | ops/WebhooksPanel.tsx | f88431189 |
| 10 | B | Operations, Carrier recordings and Call loop, keys not saved | says a key is missing and offers no way to it | CarrierRecordingsPanel.tsx, PipecatCloudPanel.tsx | f88431189 |
| 11 | B | Auto-healer, "Alarm pages reach nobody" with no alert email; paused list with a wrong name; repairs that only record; repairs switched off | says what is wrong with no way to change it | healer/HealerScreen.tsx | f88431189 |
| 12 | B | Operations, Our telemarketer registration | recording "Submitted" while we are not registered asks for the word WITHDRAW; a changed status or date was lost without a question | ops/TmRegistrationPanel.tsx | 31713341b |
| 13 | B | Announcements, changing a scheduled one | "Leave empty to show it at once", but an emptied start said "Nothing has changed yet" and could not be saved | announcements/announcementDraft.ts updateInput | ffba76ea8 |
| 14 | B | Announcements, taking down a scheduled one | "End now", "stops showing", "Keep it showing" for one no client has seen | announcements/AnnouncementsScreen.tsx | ffba76ea8 |
| 15 | C | Announcements, changing a scheduled one | "Nothing is shown until you publish", with no Publish on the form | same | ffba76ea8 |
| 16 | B | Planned maintenance, Schedule a window | an opening in the past, under 5 minutes or over 90 days ahead looked ready and was refused after the press | maintenance/windowForms.tsx timesProblem | 74c6945f6 |
| 17 | B | Do-not-call, Suppress numbers, 375 | 87 words of warning before the first field | dnc/dncDrawers.tsx | 31713341b |
| 18 | C | Do-not-call (both drawers), How agents speak: Publish, Admin accounts (five questions) | the button is grey and nothing says why | dncDrawers.tsx, PublishForm.tsx, rowConfirmations.tsx | 31713341b, 74c6945f6 |
| 19 | C | Admin accounts, every question | the example reason is "left the company on Friday", also when making somebody a super admin | operators/rowConfirmations.tsx | 74c6945f6 |
| 20 | C | Call loop on Pipecat Cloud, a session that has ended | still offers "Stop this session" | PipecatCloudPanel.tsx | f88431189 |
| 21 | C | Clients' WhatsApp | the client's name twice when WhatsApp shows the same name; the name is not a way to the client | whatsapp/WhatsAppAdminScreen.tsx | 335459c09 |
| 22 | C | An engine's set-up page, 1440 | 43px between the page's head and the first box, 23px on every other page; after a switch the keyboard's place was an empty box | engine/[engine]/EngineSetupScreen.tsx | 335459c09 |
| 23 | C | How agents speak, no language on offer | "Clients cannot choose a language yet." and "Clients cannot choose Telugu yet." | how-agents-speak/HowAgentsSpeakScreen.tsx | 31713341b |
| 24 | C | Review of a language, 1440 | 8px between Keep and Change, 6px between the others | review/ReviewCard.tsx SIDE_ROW | 31713341b |
| 25 | C | Voice plan fee | "Studio voice (cartesia)": the vendor's name as a code word | TtsPlanFeePanel.tsx | 31713341b |
| 26 | C | Tamper check, a break; Webhooks with one event; Slowdown back to Normal | ". its own fields…" after a full stop; "1 events to tick"; the example reason "Database under heavy load" | AuditChainPanel.tsx, WebhooksPanel.tsx, LoadShedPanel.tsx | 31713341b, f88431189 |
| 27 | C | Planned maintenance, Schedule, 375 | 66px between "Change how far ahead" and the next field, 28px between the others | windowForms.tsx | 60b48ee25 |
| 28 | C | Operations, "Compare the agent with the voice platform" | 26 agents drifted and no list of which | the server sends counts only | fixed by D-1187: the panel names the agents |
| 29 | B | Voice response time, Alerts, Reply speed, Pip quality, Voices | the days, the view, which Pip and the filters were back at the start after opening a client, an agent or a call and coming back | plain state in each screen | 05326f79f |
| 30 | C | Call loop figures, a new build, the Resend key, Publish a language | typed words lost without a question on a link or a reload | PipecatCloudPanel.tsx, WebhooksPanel.tsx, PublishForm.tsx | f88431189, 31713341b |
| 31 | C | Switch engine and the set-up pages, a failed read | "We could not load this." nine times, naming nothing | engine/**: ProblemNotice without `what` | 335459c09 |
| 32 | C | Operations, the switches unread | the same thing said four ways ("treat as unknown", "unknown too", "neither is offered", "disabled because") | UnknownStatePanel.tsx | 335459c09 |
| 33 | C | Reply speed with no calls; Pip quality with no tool used | a row of column heads over nothing | ReplySpeedScreen.tsx, PipQualityScreen.tsx | 05326f79f |
| 34 | C | Model prices, a model not offered though its key and price are in place | the mark reads "Needs", and nothing after it | ModelPricingPanel.tsx verdict | 60b48ee25 |
| 35 | C | Voice response time, 375 | "Expand all" 12px higher than the list beside it, whose label stands above it | ReplyTimesReport.tsx | 05326f79f |
| 36 | C | Alerts, an alarm opened | "openworkers" read out as one word | AlertsScreen.tsx EpisodeDetail | 05326f79f |
