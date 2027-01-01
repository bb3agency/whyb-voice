/**
 * "How WHYB Voice works" (W12.3): short pages in the owner's words, reached from the
 * Help menu. Each names the date it was last checked against the product, and ends on the
 * screen that does what it describes. No provider is named (D-679), and nothing here
 * states a price or a limit: those are read from the server on the screens they belong to.
 */

export interface HelpPage {
  id: string;
  title: string;
  /** One line under the title in the list. */
  line: string;
  /** Short points. */
  points: readonly string[];
  /** The points are steps done in this order, so they are numbered. */
  steps?: true;
  /** Where the page sends the owner next, under `/c/<slug>`. */
  next: { path: string; label: string };
  /** The day this page was last checked against the product (IST). */
  updated: string;
}

const CHECKED = "28 Nov 2026";

export const HELP_PAGES: readonly HelpPage[] = [
  {
    id: "first-agent",
    title: "Your first agent",
    line: "Say what it should do, then hear it.",
    steps: true,
    points: [
      "Tell it what to do in your own words.",
      "Pick its name and voice.",
      "Give it a test call to your own phone.",
      "Change its words any time on its page.",
    ],
    next: { path: "/agents", label: "Open Agents" },
    updated: CHECKED,
  },
  {
    id: "campaigns",
    title: "Calling a list",
    line: "One agent calls everyone on a list.",
    steps: true,
    points: [
      "Add the people to call.",
      "Choose the agent and what it says.",
      "It calls them one after another, only in calling hours.",
      "What each person said lands on their page and in Calls.",
    ],
    next: { path: "/campaigns", label: "Open Campaigns" },
    updated: CHECKED,
  },
  {
    id: "forms",
    title: "Linking a form",
    line: "Whoever fills it in is called.",
    steps: true,
    points: [
      "Open the campaign, then People, and press Link a form.",
      "Pick your Google Form, or paste our address in your website's form.",
      "That campaign calls whoever fills it in. Nobody else does.",
      "Someone who says no to calls is saved, not called.",
    ],
    next: { path: "/campaigns", label: "Open Campaigns" },
    updated: "1 Jan 2027",
  },
  {
    id: "inbound",
    title: "Answering your calls",
    line: "An agent picks up when people ring.",
    steps: true,
    points: [
      "Choose which agent answers which number.",
      "Forward your existing number to it, or use one of ours.",
      "What each caller needs is written down for you.",
    ],
    next: { path: "/inbound", label: "Open Inbound" },
    updated: CHECKED,
  },
  {
    id: "leads",
    title: "People",
    line: "Everyone your agents spoke to.",
    points: [
      "Each page shows what the person asked for.",
      "Open one to see its calls and what to do next.",
      "Promised call-backs are listed under Call-backs.",
    ],
    next: { path: "/leads", label: "Open the list" },
    updated: CHECKED,
  },
  {
    id: "credits",
    title: "Credits",
    line: "Calls use minutes from your credit.",
    points: [
      "A minute's price depends on the voice: Clear or Studio.",
      "Add credit under Billing.",
      "When credit runs out, calls stop until you add more.",
    ],
    next: { path: "/billing?tab=credits", label: "Open Billing" },
    updated: CHECKED,
  },
  {
    id: "numbers",
    title: "Phone numbers",
    line: "Which number your calls come from.",
    points: [
      "During the free trial, test calls ring from a shared WHYB Voice number.",
      "Your own number comes after you add credit and verify your business.",
      "You can also forward the number you already have.",
    ],
    next: { path: "/phone-number", label: "Open Phone numbers" },
    updated: CHECKED,
  },
  {
    id: "notices",
    title: "Notices and the law",
    line: "What callers are told, and who is never called.",
    points: [
      "If asked, your agent always says it is an AI and whether the call is recorded.",
      "You choose whether it says so at the start of each call.",
      "Nobody on your do-not-call list is called.",
    ],
    next: { path: "/settings/call-notices", label: "Open Call notices" },
    updated: CHECKED,
  },
  {
    id: "your-data",
    title: "Your data",
    line: "What we keep, and how to erase it.",
    points: [
      "Your callers' details are yours.",
      "Export or erase one person's data under Data requests.",
      "See which callers your agents may remember there too.",
    ],
    next: { path: "/data-rights", label: "Open Data requests" },
    updated: CHECKED,
  },
];

export function helpPage(id: string): HelpPage | undefined {
  return HELP_PAGES.find((page) => page.id === id);
}
