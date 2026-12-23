# Wave 1: the agents, one agent and its tabs, what the agents know

`s` = apps/web/src/app/c/[slug], `c` = apps/web/src/components. The lens: somebody uses it for the first time, for real work.

| # | Sev | Place, width, state | What is wrong | Cause | Result |
|---|---|---|---|---|---|
| 1 | A | /knowledge, Company training, every width | The training being edited (up to 6,000 letters) is gone when another tab is pressed, without a question | c/interior/tabs.tsx takes the panel away and never asks | fixed, for every `Tabs`: c/draftHold.tsx |
| 2 | A | /knowledge, every width | Words typed in Teach your agents, a pinned fact, a changed fact, a service, a question, a web address or a checked list of facts are lost when a link is pressed, without a question | no `useUnsavedGuard` in TeachBox, WhatItKnows, ProfileKnowledge, AddDocument | fixed |
| 3 | B | /knowledge, 375, "Add something they should know" pressed | The card is 726px tall and there is no way to close it again | s/knowledge/KnowledgeScreen.tsx | fixed: Close, what was typed is kept |
| 4 | B | Agents list, every width | "Ready, not taking calls" beside "60 · Nearly ready", and "Live" beside "70 · Nearly ready": two states that contradict each other | s/agents/AgentReadiness.tsx `ReadinessScore` | fixed: "60 of 100 ready" |
| 5 | B | One agent, What it knows, Mistakes on real calls | The button says "Undo", beside "Gone · not seen in the last 21 calls": undo what? One press takes our fix out | c/improvement/CallMistakes.tsx | fixed: "Undo our fix" |
| 6 | B | One agent, What it knows, Facts and answers opened | The same facts stand twice, under "Every agent knows" and again under "Knows by heart" | s/agents/[agentId]/sections/training.tsx | fixed: the first list holds only the pinned ones, which the others leave out |
| 7 | B | One agent, Settings, staff | "Remember callers and book their call-backs" can be pressed and is then refused; every other switch is off for them | s/agents/panels/callerContinuity.tsx | fixed |
| 8 | B | One agent, Settings, How it handles calls, 1440 and 375 | "Give callers time" stands 4px under its line, "Check after an unanswered question" 11px over the last one; the other rows have 14 | look.css takes the room off a list's first and last row; this list goes on from another | fixed |
| 9 | B | /knowledge, "1 not working", "1 waiting" | The chips cannot be pressed: the owner looks for the row through eight panels | s/knowledge/WhatItKnows.tsx `NeedsYouTally` | fixed: each leads to its first row's group |
| 10 | B | /knowledge, while loading (39-58) | "What you offer" turns into "Service and price", and the example buttons change, as they are about to be pressed | AddArea.tsx, TeachBox.tsx | fixed 8540bbaeb |
| 11 | C | Agents list | "Let Pip do this" at the top of a list: do what? | s/agents/page.tsx uses the button's general words | fixed: "Improve with Pip" |
| 12 | C | One agent, Actions, Details | After a number or a time is typed to try it, closing asks "What you typed here will be lost" | s/agents/actions/AgentIntegrationDrawer.tsx | fixed |
| 13 | C | One agent, Actions, Details, Try it | The boxes are named by their machine names ("start_time") | s/agents/actions/TryIt.tsx | fixed |
| 14 | C | One agent, What it knows, Chat | A short line you typed gets a bubble as wide as a long one (280px) with its words at the left | c/improvement/TryChat.tsx | fixed |
| 15 | C | One agent, What it knows, Call, 375 | The number breaks over two lines, "+91 80000 / 00010" | s/agents/[agentId]/sections/tryIt.tsx | fixed |
| 16 | C | One agent, What it knows, "Save a test from a call" | Opens the calls of every agent | c/improvement/SavedTests.tsx | fixed: this agent's |
| 17 | C | One agent, What it notes and How well it thinks, a failed read | The notice does not name what failed (4 places) | `ProblemNotice` without `what` | fixed |
| 18 | C | Settings, "How long it stays quiet before a line" | A "line" is a phone line on every other screen | c/callHandlingRows.tsx | fixed: "How long it stays quiet while it looks something up" |
| 19 | C | Pip, on What it is | Tells Pip that only the owner sees the name; the field says "Callers hear this name." | s/agents/AgentIdentity.tsx | fixed |
| 20 | C | /knowledge, Company training or Questions, then reload or Back | Opens on What they know again | the tab was not in the address | fixed |
| 21 | C | /knowledge, Pin a fact | The form's button says "Add" | s/knowledge/WhatItKnows.tsx | fixed: "Pin it" |
| 22 | C | /knowledge, add a service | "Note" does not say it may be left empty; the pinned fact's own field does | s/knowledge/ProfileKnowledge.tsx | fixed |
| 23 | C | /knowledge, "Edit", "Open Inbound" | Thin green words, where the same kind of action is semibold with a pressed ground on every other screen | s/knowledge BusinessBasics, ProfileKnowledge, AgentScripts | fixed |
| 24 | C | How this works (tests) | "Sometimes OK means right only some times." | s/agents/[agentId]/test/TestSummary.tsx | fixed |
| 25 | B | /knowledge, files, business details or notes not read | "0 things your agents know", over the three facts it lists | s/knowledge/WhatItKnows.tsx counts what has not answered as none | fixed: no number until all have answered |
| 26 | B | One agent, What it knows, suggested fixes | An answer typed for a fact is lost when a link or a tab is pressed, without a question | s/agents/[agentId]/script/ImprovementReview.tsx | fixed |
| 27 | C | The same, facts and script fixes together | Two filled buttons, "Review it" and "Keep 3 facts" | the same file | fixed: keeping the facts leads |
| 28 | C | /knowledge, a note "Not accepted" or "In review" | A red word and nothing else: do agents use it, and what now? | s/knowledge/NotesList.tsx | fixed: one line each |
| 29 | C | One agent, Voice, Clear voices without a sample | "A Clear voice plays a short sample" over cards with nothing to press | c/engineCatalogueList.tsx | fixed |
| 30 | C | One agent, What it notes, a job without a list | "Nothing noted yet." reads as if no call had come | s/agents/[agentId]/sections/notesTab.tsx | fixed |
| 31 | C | Test your agent, results, 375 and 1440 | "Why?" stands 8px in: under the other buttons on a phone, and off the panel's edge on a computer; so does "Add prices" | s/agents/[agentId]/test | fixed |
| 32 | C | A deleted agent, while loading, 1440 | Two columns of grey, 12 bars tall, then one folded line | s/agents/[agentId]/AgentWorkspace.tsx | fixed |
| 33 | C | Agents, none yet | "Improve with Pip" (was "Let Pip do this") asks Pip to look over agents that are not there | s/agents/page.tsx | fixed |
| 34 | C | One agent, Settings, while loading | Two grey bars touch, with a line between them | s/agents/panels/callHandling.tsx | fixed |
| 35 | C | One agent, Voice, 1024 | The sliders and the emotion box end 87px before the panel's edge | s/agents/panels/voiceTuning.tsx `max-w-xl` | fixed |
| 36 | C | Rehearse | Your own line is grey and as wide as a long one; in the agent's chat it is green | c/rehearse/RehearsePanel.tsx | fixed: one look |

Commits: 8540bbaeb, 1b09dc9ce, cbb55de66, 6af0ff8a7, 1bb9d37af.

Seen and left: "Ready, not taking calls" stays (the founder's words, D-838). "Callers are not told on calls. Your privacy notice says so." can be read two ways, but it is notice wording.
The sample answers hold no agent voice of ours with a name, no pinned fact and no saved-test result, so those were looked at with made-up answers.
