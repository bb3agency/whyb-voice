import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { codeOnly } from "./sourceScan";
import { WEB_ROOT } from "./copyScan";

/**
 * Figures an operator changes from the console, which no page may type: the page would go on
 * saying the old one. It reads the figure from the API, or states the rule without it. Figures
 * fixed in code are held to the code by `tests/figures_in_words_follow_the_server_test.py`.
 */
const TYPED: Readonly<Record<string, RegExp>> = {
  // self_serve_trial_days, self_serve_trial_free_minutes, trial_studio_minutes
  "how long a free trial is":
    /\b(?:\d+|seven|ten|fourteen|fifteen|thirty)[- ](?:days?|minutes?)(?: of)? (?:free )?trial\b|\btrial (?:lasts|runs|of|for) (?:\d+|seven|ten|fourteen|fifteen)\b/i,
  // credit_pack_expiry_months
  "how long credit lasts": /\bcredit\b[^.]{0,60}\b(?:\d+|six|twelve|a|one) (?:months?|years?) (?:from|after)\b/i,
  // person_daily_call_cap
  "how often one person may be called":
    /\b(?:\d+|once|twice|three|four|five)(?: times| calls)? (?:in any 24 hours|to one person a day)\b/i,
  // campaign_consent_max_age_days
  "how old consent may be": /\b(?:consent|agreed)\b[^.]{0,80}\b(?:over|older than) (?:a|one|\d+) (?:year|day|month)s?\b/i,
  // own_loop_noise_wait_ms, own_loop_opening_wait_ms
  "how long an agent waits": /\bafter (?:about )?(?:\d+|one|two|three|four) seconds? without a new word\b/i,
};

function sources(dir: string): string[] {
  return readdirSync(join(WEB_ROOT, "src", dir), { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

/** One line of prose: a sentence cut over several strings is put back together. */
const prose = (path: string) =>
  codeOnly(readFileSync(path, "utf8"))
    .replace(/["'`]\s*\+\s*["'`]/g, "")
    .replace(/\s+/g, " ");

describe("figures the console can change", () => {
  const files = ["app", "components", "lib/marketing", "lib/seo"].flatMap(sources).map((path) => [path, prose(path)] as const);

  it.each(Object.entries(TYPED))("types nowhere %s", (_, typed) => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap(([path, text]) => (typed.test(text) ? [`${path}: ${typed.exec(text)![0]}`] : []))).toEqual([]);
  });
});
