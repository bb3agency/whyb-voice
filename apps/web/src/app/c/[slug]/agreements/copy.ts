/**
 * The words this screen writes itself, one short line each. The server's verdict, each
 * blocker's reason, the drafts notice and the acceptance statement are NOT here: they are
 * server-owned (and the statement is legal text), so they are rendered as sent.
 * `tests/simpleCopyLegal.test.ts` holds every line here to the short-line budget.
 */
export const AGREEMENTS_COPY = {
  ready: "Ready to make calls",
  blocked: "Outgoing calls blocked",
  todoHeading: "Before calls can start",
  yourMove: "Your move",
  ownersMove: "The owner's move",
  oursToDo: "Ours to do",
  notYet: "Not available yet",
  reviewAndAccept: "Review and accept",
  verifyBusiness: "Verify your business",
  acceptPledge: "Accept the pledge",
  confirmNumbers: "Confirm numbers",
  comingUp: "Coming up",
  inboundFine: "Incoming calls still work.",
  campaignChecks: "Campaigns can have their own checks, shown there.",
  sectionTitle: "Agreements to accept",
  acceptedTitle: "Your agreements",
  sectionReadAgain: "Tap one to read it again.",
  sectionAccept: "Read each one, then accept below.",
  alsoTitle: "Also published",
  alsoNote: "To read only. Nothing to accept.",
  askAgain: "We will ask again if one changes in a way that needs it.",
  agreeHeading: "What you agree to",
  tickFirst: "Tick the box above first.",
  staleTitle: "This changed",
  staleBody: "Read it and tick again.",
  recordNote: "We save what you accepted, and when.",
  pending: "Saving…",
  success: "Accepted",
  noDate: "No start date yet",
} as const;

export const acceptLabel = (count: number): string =>
  `Accept ${count} agreement${count === 1 ? "" : "s"}`;

export const inForceFrom = (day: string): string => `In force from ${day}`;
