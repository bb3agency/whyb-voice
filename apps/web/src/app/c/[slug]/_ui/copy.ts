/**
 * THE DEFAULT-VIEW WORDS of the home, attention, go-live, setup and first-agent screens, in
 * one place so `tests/simpleCopy.test.ts` can hold every line to the short-line rule (about
 * 60 characters). Words behind a "Why?" tap are not here: they may run longer.
 *
 * Counts and names are filled in by the screen; a function here returns the line it shows.
 */

import { say, sayCount } from "@/lib/words/say";

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

export const HOME = {
  /** While the account is being set up the steps are in order; afterwards they are what waits. */
  get nextTitle() { return say("Next steps"); },
  get needsTitle() { return say("Needs you"); },
  onCalls: (n: number) => sayCount(n, "On {n} call", "On {n} calls", { n }),
  // The sentence under the page's name.
  callsToday: (n: number) => plural(n, "call", "calls"),
  get noCallsToday() { return say("No calls yet today."); },
  // The word on each row of the list, beside the sentence that says the rest.
  get chipStopped() { return say("Stopped"); },
  get chipCredit() { return say("Low credit"); },
  get chipMissed() { return say("Missed"); },
  get chipQuestion() { return say("Question"); },
  get chipToDo() { return say("To do"); },
  get chipFix() { return say("Fix"); },
  nextSummary: (n: number) => (n === 0 ? say("Nothing to do") : sayCount(n, "{n} thing to do", "{n} things to do", { n })),
  get nextCounting() { return say("Checking what needs you…"); },
  nextReady: (score: number) => say("{score}% set up", { score }),
  get nextShow() { return say("Show"); },
  get nextHide() { return say("Hide"); },
  get seeAll() { return say("See all"); },
  get groupNow() { return say("Needs you now"); },
  get groupBetter() { return say("Make your agents better"); },
  // `one`/`many` are the business's own word for a person (`useOwnWords`).
  /** `reached` is `goalReachedWords`: "reached a goal", or "at App installed" once named. */
  goalReached: (n: number, one: string, many: string, reached = say("reached a goal")) => `${plural(n, one, many)} ${reached}`,
  /** Beside the stage's own chip, so it does not name the stage again. */
  goalWaiting: (n: number, one: string, many: string) => say("{n} waiting", { n: plural(n, one, many) }),
  get goalReachedAction() { return say("Follow up"); },
  missed: (n: number) => sayCount(n, "missed call today", "missed calls today"),
  get missedAction() { return say("See missed calls"); },
  gaps: (n: number) => sayCount(n, "question not answered", "questions not answered"),
  gapsAction: (n: number) => (n === 1 ? say("Teach answer") : say("Teach answers")),
  get gapsFailed() { return say("Could not check unanswered questions"); },
  // D-551: say the INCOMING half too; an owner must not think only campaigns stopped.
  get creditStopped() { return say("Calls in and out stopped: no credit"); },
  get creditOut() { return say("Out of credit"); },
  get creditLow() { return say("Credit is low"); },
  get creditAction() { return say("Add credit"); },
  get creditOwner() { return say("Ask the account owner to add credit."); },
  get allClear() { return say("All clear. Nothing needs you."); },
  get tryAgain() { return say("Try again"); },
  /** A read the browser never sent. */
  get offline() { return say("You may be offline."); },
  queue: (n: number) => sayCount(n, "thing waiting", "things waiting"),
  get queueAction() { return say("Review all"); },
  get queueFailed() { return say("Could not check your to-do list"); },
  get goLiveFailed() { return say("Could not check what is left before you go live"); },
  get lineFailed() { return say("Could not check your phone lines"); },
  get lineAction() { return say("Check lines"); },
  lineMore: (n: number) => (n === 1 ? say("+1 more line") : say("+{n} more lines", { n })),
  get lineDetails() { return say("Details"); },
  get numbersFailed() { return say("Could not check your numbers"); },
  get liveFailed() { return say("Could not check which calls are on now"); },
  get meetTitle() { return say("Meet your agent"); },
  get meetSteps() { return [say("Pick its job"), say("Tell it about you"), say("Hear it call you")] as const; },
  get meetStart() { return say("Build my agent"); },
  get meetContinue() { return say("Continue building"); },
  get goLiveTitle() { return say("Go live"); },
  goLiveStepOf: (at: number, of: number) => say("Go live: step {at} of {of}", { at, of }),
  // The button names the step it opens, so no line under the row repeats it; only the
  // move, which the owner waits on rather than does, says what is happening.
  goLiveAction: {
    get move() { return say("See progress"); },
    get verify() { return say("Verify business"); },
    get number() { return say("Choose a number"); },
    get switch_on() { return say("Switch an agent on"); },
    get done() { return say("Open"); },
  },
  // Where the number stands before there is one to choose, in the words of the guide's own page.
  goLiveNumber: {
    get being_got() { return say("See progress"); },
    ask: "Ask for a number",
    send_certificate: "Send the certificate",
    get add_credit() { return say("Add credit"); },
  } as Partial<Record<string, string>>,
  get quietCalls() { return say("No calls on these dates"); },
  quietBefore: (n: number, shown = String(n)) => sayCount(n, "{shown} call in as many days before", "{shown} calls in as many days before", { shown }),
  get quietNoAgent() { return say("No agent yet"); },
  get readinessTitle() { return say("How well it is set up"); },
  readinessScore: (score: number) => `${score}%`,
  readinessLeft: (n: number, here: number) =>
    here > 0 && here < n
      ? say("{n} fixes to reach 100%, {here} shown here", { n, here })
      : sayCount(n, "{n} fix to reach 100%", "{n} fixes to reach 100%", { n }),
  get readinessDone() { return say("Nothing left to fix"); },
  get readinessHow() { return say("How this is worked out"); },
  get readinessLoading() { return say("Checking how well your agents are set up"); },
  // A fix's button names what it does; the server's sentence above it says why.
  readinessAction: {
    get addKnowledge() { return say("Add details"); },
    get answerQuestions() { return say("Answer questions"); },
    get job() { return say("Give it a job"); },
    get live() { return say("Put changes live"); },
    get missed() { return say("Teach answers"); },
  },
  get readinessFailed() { return say("Could not check how well your agents are set up"); },
  forAgent: (name: string) => say("For {name}", { name }),
  get setupTitle() { return say("Finish your business profile"); },
  get setupNeeded() { return say("Your agents need this to take calls"); },
  setupLeft: (left: number, of: number) => say("{left} of {of} steps left", { left, of }),
  setupAction: {
    get hours() { return say("Add opening hours"); },
    get branches() { return say("Add your address"); },
    get services() { return say("Add what you offer"); },
    get faqs() { return say("Add common questions"); },
    get staff() { return say("Add staff names"); },
    get booking() { return say("Add how to go ahead"); },
    get contacts() { return say("Add who takes calls"); },
    get languages() { return say("Choose languages"); },
  },
  get setupHide() { return say("Hide from dashboard"); },
  get creditStatusStopped() { return say("Calls in and out stopped"); },
  get creditStatusLow() { return say("Running low"); },
  trialLastDay: (left: string) => say("Trial: {left}. Add credit", { left }),
  trialFree: (ends: string) => say("Free trial until {ends}", { ends }),
  get afterHoursOwn() { return say("Using your opening hours"); },
  get afterHoursDefault() { return say("Using 9am–9pm"); },
  get afterHoursAdd() { return say("Add your hours"); },
} as const;

/** Behind the ⓘ beside the readiness meter, so it may run longer than a default line. */
export const READINESS_WHY =
  () => say("The average of your agents' scores, not whether they can take calls today. Each agent scores on what it knows, its opening line, whether callers hear its latest version, and questions it could not answer in the last 7 days.");

export const TRIAL = {
  get title() { return say("Your free trial"); },
  get ends() { return say("Trial ends"); },
  endsIn: (n: number | null | undefined) =>
    n === null || n === undefined ? say("Trial ended") : n === 0 ? say("today") : sayCount(n, "in {n} day", "in {n} days", { n }),
  callsUsed: (used: number, cap: number) => say("{used} of {cap}", { used, cap }),
  freeLeft: (left: number) => sayCount(left, "free minute left", "free minutes left", {}),
  ofFree: (free: string) => say("of {free}", { free }),
  minutesLeft: (left: string, free: string) => say("{left} of {free} minutes left", { left, free }),
  get minutesUsedUp() { return say("Free minutes used up. Add credit."); },
  // The card rings only a number ticked as one's own, which the calling hours do not hold back.
  rules: (minutes: string) => say("Test calls: any time, up to {minutes} each", { minutes }),
  get howItWorks() { return say("How test calls work"); },
  get typeInstead() { return say("Type to your agent"); },
  get pledgeTitle() { return say("Accept the no-cold-calls promise"); },
  get pledgeAction() { return say("Accept promise"); },
  get agent() { return say("Agent"); },
  get number() { return say("Number to call"); },
  get noAgents() { return say("No agent yet"); },
  get buildFirst() { return say("Build your first agent"); },
  get agentsFailed() { return say("Agents didn't load."); },
  get editAgents() { return say("Edit agents"); },
  get goLive() { return say("Ready to go live?"); },
  get goLiveAction() { return say("Add credit"); },
  get blocked() { return say("This test call was not allowed."); },
} as const;

export const ATTENTION = {
  get description() { return say("Most urgent first."); },
  get empty() { return say("Nothing needs you right now."); },
  get emptyHint() { return say("New things to do show up here."); },
  get nextSteps() { return say("See your next steps"); },
  more: (shown: string, total: string) => say("Showing newest {shown} of {total}", { shown, total }),
  get refused() { return say("You need access to this list. Ask your owner."); },
} as const;

export const GO_LIVE = {
  subtitle: "3 steps to real calls",
  agreementsTitle: "Accept the agreements",
  agreementsHint: "Needed before an agent can take calls.",
  meanwhileAgreements: "While we check, accept the agreements.",
  meanwhilePledge: "While we check, accept the pledge.",
  skip: "Skip for now",
  skipping: "Skipping…",
  backToVerify: "Verify business first",
  seeSent: "See what you sent",
  switchTitle: "Put it live",
  switchHint: "Callers hear what is live.",
  linesTitle: "Your number answers with",
  liveTitle: "You're live",
  liveHint: "Your agent is taking calls.",
  dashboard: "Go to Dashboard",
  noAgent: "No agent to switch on yet",
  makeAgent: "New agent",
  numberOffLine: "Your number is not on a line yet",
  putNumberOnLine: "Add it to a line",
  taking: "Taking calls",
  off: "Off. Callers hear nothing until you switch it on.",
  switchOn: "Switch on",
} as const;

export const SETUP = {
  needed: "Needed for calls",
  stepOf: (at: number, of: number) => `Step ${at} of ${of}`,
  readyTitle: "Your agents have what they need",
  readyHint: "Agents now use these answers.",
  almostTitle: "Almost there",
  stillNeeded: "Still needed for calls",
  answerNeeded: "Answer what is needed",
  existingTitle: "Use your existing number",
  existingHint: "Keep the number callers already know.",
  needNumber: "Get your WHYB Voice number first",
  needNumberHint: "Your existing number forwards its calls to it.",
  needNumberAction: "Get a number",
  existingDone: "Your existing number is set up",
  existingSettings: "See your number",
  existingAdd: "Add another number",
} as const;

export const FIRST = {
  workHint: "Pick one. You can add the other later.",
  workSuggested: "Ticked from what you wrote. Change it if you like.",
  nameHint: "Callers hear this name.",
  workWriting: "Pip is writing what it says…",
  workFailed: "Pip could not write it this time.",
  workAskAgain: "Try again",
  workOpenAndWrite: "Open it and write it",
  workDrafted: "Written. Open it to use it.",
  workOpen: "Open it",
  skip: "Skip for now",
  skipping: "Skipping…",
  workReadyMade: "Pip isn't available, so it starts from a ready-made script.",
  switches: "It switches when a caller does.",
  briefHint: "What you offer, who calls, how calls end.",
  briefDone: "No recordings left. Type the rest above.",
  sayIt: (language: string, left: number) =>
    `Speak ${language} or English. ${left} × 30 sec left.`,
  audioNotKept: "Only the text is kept, not the audio.",
  readingBrief: "Reading what you wrote",
  readingBriefHint: "Working out what a caller would still ask",
  questionsFailed: "We could not write your questions",
  questionsFailedHint: "Try again, or go on without them.",
  wordsToCome: "Its first words come from your answers.",
  hoursLater: "Different hours some days? Change later.",
  viewOnly: "Only the owner can do this step.",
  resultHint: (length: string | null) => `${length ? `${length} call. ` : ""}Here is what it heard.`,
  leadForm: "Connect your website form or ads",
  untilLive: "Until you go live, it only makes test calls to you.",
  trialMinutes: (n: number) => `${n} free ${plural(n, "minute", "minutes")}`,
  trialDays: (n: number) => `${n} ${plural(n, "day", "days")} left`,
} as const;

export const NEW_AGENT = {
  doneSummary: "It is made, and switched off.",
  directionTitle: "Which way does it call?",
  directionHint: "You can have several agents.",
  nameHint: "Callers hear this name.",
  languageHint: "It greets callers in this language.",
  capProblem: (min: number, max: number) => `Enter ${min}–${max} minutes, or leave blank.`,
  capHint: (min: string, max: string) => `Optional. Between ${min} and ${max}.`,
  capSubtitleDefault: (limit: string) => `${limit} (standard)`,
  createdOff: "Created switched off.",
  floorTitle: "What it says about itself",
  floor: [
    "Starts every call with its greeting.",
    "The AI and recording notices are in Settings, Call notices.",
    "Always answers honestly if asked: AI? Recorded?",
  ] as const,
  jobHint: "What it says is written on its job.",
  moreChoices: "Which way it calls, longest call",
} as const;
