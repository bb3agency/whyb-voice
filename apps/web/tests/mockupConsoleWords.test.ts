import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * THE PUBLIC SITE'S PICTURES OF THE CONSOLE USE THE CONSOLE'S WORDS.
 *
 * The pictures are drawn, not photographed, so renaming a button in the console leaves the old
 * name on the public site and nothing else notices. Each row names a word a picture prints and
 * the part of the console that prints it too; a rename there fails here, with the picture to
 * change named.
 */
const SRC = resolve(process.cwd(), "src");
const CLIENT = "app/c/[slug]";

/** `[picture, the console's file or folder, the words both print]`, under `components/marketing`. */
const SHARED: readonly (readonly [string, string, readonly string[]])[] = [
  ["home/mockups/heroProduct.tsx", `${CLIENT}/leads`, ["Table", "Desk", "Name or last digits"]],
  ["home/mockups/stepMockups.tsx", `${CLIENT}/agents`, ["What it notes"]],
  ["home/mockups/stepMockups.tsx", `${CLIENT}/campaigns`, ["Add a detail"]],
  ["home/mockups/stepMockups.tsx", `${CLIENT}/calls`, ["Key moments"]],
  ["home/mockups/stepMockups.tsx", "lib/callMoments.ts", ["What they said", "Next step"]],
  [
    "home/mockups/featureMockups.tsx",
    `${CLIENT}/calls`,
    ["Conversation", "What they told you", "Key moments", "Export CSV", "Summary"],
  ],
  [
    "home/mockups/featureMockups.tsx",
    `${CLIENT}/campaigns`,
    ["Before it can call", "All checks done", "Start campaign", "Numbers on your do-not-call list are always skipped."],
  ],
  ["home/mockups/leadsWorkspace.tsx", `${CLIENT}/leads`, ["What did they ask for?", "Columns", "Export CSV", "Assigned to me", "Owner", "History"]],
  ["home/mockups/capabilityVignettes.tsx", `${CLIENT}/integrations`, ["Arrived", "Did not arrive"]],
  ["home/mockups/capabilityVignettes.tsx", `${CLIENT}/knowledge`, ["In use"]],
  [
    "pricing/billingMockups.tsx",
    `${CLIENT}/billing`,
    [
      "Credits & billing",
      "Calling credit",
      "Credit is running low",
      "Low-credit email",
      "Emails the owner when credit drops below this",
      "Usage",
      "Transactions",
      "Statements",
      "Your credit, by purchase",
      "Each keeps its own rates. Oldest is used first.",
      "Credit left",
      "Bought",
      "Spent first",
      "Your spending limit",
      "In force this month",
      "Limit on your plan",
      "Used so far",
      "Minutes a month",
      "Spend a month",
      "Save limit",
      "Credit history",
      "Balance after",
    ],
  ],
  ["roi/consoleMockups.tsx", `${CLIENT}/billing`, ["Credits & billing", "Minutes used", "Billed this month", "Pay as you go", "This month's charges", "Total so far"]],
  ["security/mockups.tsx", `${CLIENT}/calls`, ["Conversation", "Show full transcript", "The full transcript is for account owners.", "Personal details are hidden here."]],
  ["security/mockups.tsx", `${CLIENT}/campaigns`, ["When it may call", "Set hours", "Until"]],
  [
    "security/mockups.tsx",
    `${CLIENT}/do-not-call`,
    ["Check or add a number", "This number is suppressed, so no agent will call it.", "Numbers on your list", "Opted out on a call", "Added by your team", "an owner can restore it"],
  ],
  ["security/mockups.tsx", `${CLIENT}/settings/call-notices`, ["Said at the start of a call", "Say it is an AI assistant", "Say the call is being recorded", "Every call says so when it starts."]],
  ["security/mockups.tsx", "lib/api/members.ts", ["Everything: billing, campaigns, team, full numbers.", "Leads, calls and agents. No billing or team; numbers masked."]],
  ["solutions/solutionMockups.tsx", `${CLIENT}/calls`, ["Outcome", "When"]],
  ["solutions/solutionMockups.tsx", "lib/clientNav.ts", ["Call logs"]],
  ["solutions/solutionMockups.tsx", `${CLIENT}/settings/call-notices`, ["Call notices", "Every call says so when it starts."]],
  [
    "solutions/solutionMockups.tsx",
    `${CLIENT}/agents`,
    ["Transfer to a person", "Let callers reach your team", "The first free person is rung. If they miss it, the agent books a call-back."],
  ],
  ["solutions/solutionMockups.tsx", `${CLIENT}/campaigns`, ["New campaign", "Contacts", "Calls at the same time", "Start campaign"]],
  ["solutions/solutionMockups.tsx", `${CLIENT}/performance`, ["Showed interest", "Answered"]],
  ["solutions/solutionMockups.tsx", `${CLIENT}/callbacks`, ["Call-backs", "Waiting", "Calling now", "Called", "Too late to stop"]],
  [
    "solutions/solutionMockups.tsx",
    `${CLIENT}/integrations`,
    ["Your destinations", "Signed, so you know it is us", "X-Whyb-Signature", "A Google Sheet", "A row per call or lead", "Recent deliveries", "What happened", "Result", "Tries"],
  ],
  ["solutions/solutionMockups.tsx", "lib/api/integrations.ts", ["A new lead arrives", "A call finishes", "A lead's details change"]],
  ["solutions/solutionMockups.tsx", `${CLIENT}/knowledge`, ["What your agents know", "Teach your agents", "What callers ask", "The answer", "In use", "Being read"]],
  ["industries/industryCall.tsx", `${CLIENT}/calls`, ["Conversation", "What they told you"]],
  ["why/mockups.tsx", `${CLIENT}/campaigns`, ["Numbers on your do-not-call list are always skipped."]],
];

/** What a file prints, near enough: comments out, one kind of apostrophe, one space between words. */
function printed(path: string): string {
  if (statSync(path).isDirectory()) return readdirSync(path).map((name) => printed(join(path, name))).join("\n");
  if (!/\.tsx?$/.test(path)) return "";
  return readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/^\s*\/\/.*$/gm, " ")
    .replace(/&apos;|&rsquo;|’/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

describe("a picture of the console on the public site", () => {
  it.each(SHARED)("%s prints what %s prints", (picture, consolePart, words) => {
    const drawn = printed(join(SRC, "components/marketing", picture)).toLowerCase();
    const real = printed(join(SRC, consolePart)).toLowerCase();
    const says = (text: string, word: string) => text.includes(word.toLowerCase());
    expect(words.filter((word) => !says(drawn, word)), "gone from the picture").toEqual([]);
    expect(words.filter((word) => !says(real, word)), "gone from the console: change the picture too").toEqual([]);
  });
});
