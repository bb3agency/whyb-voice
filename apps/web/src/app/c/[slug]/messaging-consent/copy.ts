import { say } from "@/lib/words/say";

/**
 * The words this screen writes itself, one short line each (`tests/simpleCopyLegal.test.ts`).
 * The five rules under "How this record works" are compliance wording (SEC-COMP §4) and
 * stay in `HowItWorks.tsx`, inside its disclosure, with their words.
 */
export const CONSENT_COPY = {
  description: "Who agreed to get your WhatsApp messages.",
  separate: "This is a separate permission from calling.",
  descriptionTip: "Follow-ups go only to people recorded here. Calling follows the do-not-call list.",
  recordAnswer: "Record an answer",
  drawerTitle: "Record an answer",
  recordAnother: "Record another",
  recordTheirs: "Record their answer",
  checkCalls: "Check it for calls",
  phoneExample: "98765 43210",

  lookupHeading: "Can we message this number?",
  lookupTip: "Asks the same question the system asks before it sends a follow-up.",
  lookupLabel: "Phone number to check",
  lookupMissing: "Enter the number to check.",
  check: "Check",
  checked: "Checked",

  /** The verdict in a word, on its chip. */
  chipYes: "Yes",
  chipExpired: "Expired",
  chipNo: "No",
  chipNone: "Not asked",
  chipUnknown: "Unknown",
  yes: "You may send this person WhatsApp messages.",
  until: "Current until",
  expired: "Not messageable: their opt-in has expired.",
  askAgain: "Ask again before messaging them.",
  stopped: "Not messageable: they asked us to stop.",
  declined: "Not messageable: they were asked and said no.",
  none: "Not messageable: nobody has asked them yet.",
  noneSkip: "Campaign follow-ups will skip this number.",
  noneHow: "Record their own answer, not an assumption.",
  unknown: "Not messageable: this record is one we cannot read.",
  unknownQuote: "The system will not message this number. Quote",
  unknownTail: "to us and we will explain.",

  recordIntro: "Nothing is edited or deleted. A new answer replaces the old.",
  numberLabel: "Their number",
  get numberMissing() {
    return say("Enter their number.");
  },
  saidLabel: "What did they say?",
  saidYes: "They agreed to be messaged",
  saidNo: "They do not want messages",
  saidNoHint: "No proof needed.",
  whichNo: "Which kind of no?",
  howKnow: "How do you know?",
  notOnBehalf: "Not from staff: an opt-in has to come from the customer.",
  whichCall: "Which call?",
  callChoose: "Choose the call",
  callNeedsNumber: "Enter their number first, then choose the call here.",
  callsLoading: "Finding their calls…",
  callsUnread: "Their calls did not load.",
  callsNone: "No calls with this number.",
  callTyped: "The call's ID, from someone who can see your calls.",
  theyCalled: "They called",
  weCalled: "We called",
  callRequired: "Required for a spoken opt-in.",
  callOptional: "Optional for a refusal.",
  optionalHere: "Optional for a refusal.",
  recordYes: "Record their opt-in",
  recordNo: "Record their refusal",
  recorded: "Recorded",
  notRecorded: "Their answer was not recorded",
  nowStands: "Recorded. This number now:",
} as const;

export const lapsedOn = (day: string): string => `Lapsed on ${day}.`;
