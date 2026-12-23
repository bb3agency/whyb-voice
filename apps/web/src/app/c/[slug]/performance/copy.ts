/**
 * The words this screen writes itself, one short line each (`tests/simpleCopyLegal.test.ts`).
 * What each chart's figures mean stays behind its ⓘ (`PerformanceCharts.tsx`).
 */
/** The funnel's title, naming the business's callers ("From calls to users"). */
export const funnelTitle = (callers: string) => `From calls to ${callers}`;

export const PERFORMANCE_COPY = {
  refused: "You need access to call records. Ask the account owner.",
  dates: "Dates",
  testCalls: "Include my test calls",
  /** Beside "Your own test calls are not counted.", where there is no other call to show. */
  countTests: "Count them",
  glanceTitle: "This period",
  glance: "This period at a glance",
  loadingFigures: "Loading the figures",
  activityTitle: "Calls each day",
  activityNote: "India time. Drag the window below to look closer.",
  activityZone: "India time.",
  activityEmpty: "No calls in this period yet.",
  activityError: "Your calls over time did not load.",
  outcomesTitle: "How calls ended",
  busyTitle: "When it gets busy",
  busyShow: "Show",
  busyCalls: "Calls",
  /** For "Interested patients" and the like, which a phone cuts on a switch. */
  busyInterested: "Interested",
  busyError: "Your busy hours did not load.",
  lengthTitle: "How long calls last",
  lengthCompare: "Compare by",
  lengthError: "Your call lengths did not load.",
  lengthEmpty: "No completed calls in this period.",
  funnelEmpty: "No calls in this period yet.",
  outcomesEmpty: "No call results yet.",

  periodTitle: "Totals",
  periodNote: "India time. Weeks start on Monday.",
  periodGroup: "Group by",
  periodError: "Your totals did not load.",
  periodEmpty: "Nothing in this period yet.",
  spendNoAccess: "Spend is shown to people who can see billing.",
  spendWholeAccount: "Spend covers the whole account.",
  spendLink: "See spend in Usage",

  groupsTitle: "Who called",
  groupsNote: "Your own test calls are not counted.",
  groupsCountBy: "Count by",
  repeatOnly: "Only people with more than one call",
  groupsError: "The list of who called did not load.",
  groupsLoading: "Counting calls",
  groupsNone: "No calls in this period.",
  groupsNoRepeat: "Nobody had more than one call in this period.",
  spendNarrowed: "Spend is shown for the whole account, without filters.",
  /** Under a panel whose figures the filters do not reach. */
  everyCall: "Every call, not filtered",
  download: "Download",
} as const;

export const periodHeadline = (range: string): string => `How your agents did, ${range}.`;
