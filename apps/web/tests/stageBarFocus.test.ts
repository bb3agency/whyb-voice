import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The tick an owner missed takes the focus, and stood under the bar of buttons at the step's foot
 * with the sentence that asks for it. jsdom lays nothing out, so this holds the rule and the two
 * marks it hangs on; seen in a 360 px browser, 27 Dec 2026.
 */
describe("a step whose buttons stay at its foot", () => {
  it("keeps what takes the focus clear of them", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    const rule = css.slice(css.indexOf("[data-stage-scroll]:has([data-stage-bar])"));
    expect(rule.slice(0, 400)).toMatch(/:not\(\[data-stage-bar\] \*\) \{\s*scroll-margin-bottom: 12rem;/);
    const stage = readFileSync("src/components/onboarding/stage.tsx", "utf8");
    expect(stage).toContain("data-stage-scroll");
    expect(stage).toContain("data-stage-bar");
  });
});
