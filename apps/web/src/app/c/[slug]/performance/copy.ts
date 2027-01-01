/**
 * The words this screen writes itself, one short line each (`tests/simpleCopyLegal.test.ts`).
 * What each card's figures mean stays behind its ⓘ (`PerformanceCharts.tsx`).
 */
export const PERFORMANCE_COPY = {
  refused: "You need access to call records. Ask the account owner.",
  dates: "Dates",
  testCalls: "Include test calls",
  /** Beside "Your own test calls are not counted.", where there is no other call to show. */
  countTests: "Count them",
  glance: "This period at a glance",
  loadingFigures: "Loading the figures",
  activityTitle: "Calls each day",
  activityNote: "India time. Drag the window below to look closer.",
  activityZone: "India time.",
  activityEmpty: "No calls in this period yet.",
  activityError: "Your calls over time did not load.",
  detailTitle: "In detail",

  tilesTitle: "Calls, answered and interested",
  tilesError: "These calls did not load.",
  tilesNone: "None in these dates",
  /** Under `n people interested`: counted over everyone reached, whenever they first showed it. */
  interestedOf: "Of everyone we talked to in these dates",

  outcomesTitle: "How calls ended",
  outcomesEmpty: "No calls in this period yet.",
  notAnswered: "Nobody picked up",
  answered: "Answered",
  running: "Still running",
  /** The ending a call log names "Answered", under a heading that already says so. */
  nothingToDo: "Nothing more to do",
  /** A call tagged "missed" that somebody did pick up, under "Answered". */
  markedMissed: "Marked as missed",

  lengthTitle: "Call length",
  lengthCompare: "Compare by",
  lengthError: "Your call lengths did not load.",
  lengthEmpty: "No completed calls in this period.",
  lengthOnly: "The only completed call in these dates",

  busyTitle: "Busy hours",
  busyShow: "Show",
  busyCalls: "Calls",
  /** For "Interested patients" and the like, which a phone cuts on a switch. */
  busyInterested: "Interested",
  busyError: "Your busy hours did not load.",
  busyNone: "No one busiest hour",
  busyOnly: "The only one in these dates",

  periodNote: "India time. Weeks start on Monday.",
  periodGroup: "Group by",
  periodError: "Your totals did not load.",
  periodEmpty: "Nothing in this period yet.",
  newlyInterested: "newly interested",
  spendNoAccess: "Spend is shown to people who can see billing.",
  spendWholeAccount: "Spend covers the whole account.",
  spendLink: "See spend in Usage",

  groupsRepeat: "Called more than once",
  groupsEveryone: "Everyone on a call",
  groupsOutcome: "Calls by outcome",
  groupsAgent: "Calls by agent",
  groupsNote: "Your own test calls are not counted.",
  groupsCountBy: "Count by",
  repeatOnly: "Only people with more than one call",
  groupsError: "The list of who called did not load.",
  groupsLoading: "Counting calls",
  groupsNone: "No calls in this period.",
  groupsNoRepeat: "Nobody had more than one call in this period.",
  /** Calls with no outcome tag, whatever became of them. `endingLabel`'s "Not recorded" is only the
   *  completed ones, so the two would be two figures under one name. */
  groupsUntagged: "No outcome yet",
  seeEveryone: "See everyone",
  seeAll: "See them all",
  seeFewer: "Close the list",

  spendNarrowed: "Spend is shown for the whole account, without filters.",
  /** Under figures the filters do not reach. */
  everyCall: "Every call, not filtered",
  notFiltered: "Not filtered",
  asTable: "Show as table",
  hideTable: "Hide table",
  download: "Download",
} as const;

/** The period card's name, by what its rows are. */
export const PERIOD_TITLE = { day: "Day by day", week: "Week by week", month: "Month by month" } as const;
