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
  ["home/mockups/stepMockups.tsx", `${CLIENT}/agents`, ["What it notes"]],
  ["home/mockups/stepMockups.tsx", `${CLIENT}/campaigns`, ["Add a detail"]],
  [
    "home/mockups/featureMockups.tsx",
    `${CLIENT}/campaigns`,
    ["Before it can call", "All checks done", "Start campaign", "Numbers on your do-not-call list are always skipped."],
  ],
  ["home/mockups/capabilityVignettes.tsx", `${CLIENT}/knowledge`, ["In use"]],
  [
    "pricing/billingMockups.tsx",
    `${CLIENT}/billing`,
    [
      "Credit is running low",
      "Your spending limit",
      "In force this month",
      "Limit on your plan",
      "Used so far",
      "Minutes a month",
      "Spend a month",
      "Save limit",
    ],
  ],
  ["roi/consoleMockups.tsx", `${CLIENT}/billing`, ["Credits & billing", "Minutes used", "Billed this month", "Pay as you go", "This month's charges", "Total so far"]],
  ["security/mockups.tsx", "lib/api/members.ts", ["Everything: billing, campaigns, team, full numbers.", "Leads, calls and agents. No billing or team; numbers masked."]],
  ["industries/industryCall.tsx", `${CLIENT}/calls`, ["What they told you"]],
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
