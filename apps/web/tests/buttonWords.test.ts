import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { TEXT_ACTION, TEXT_ACTION_DANGER, TEXT_ACTION_SM } from "@/components/console/section";
import {
  DANGER_BUTTON,
  PRIMARY_BUTTON,
  PRIMARY_BUTTON_LG,
  PRIMARY_BUTTON_SM,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_SM,
} from "@/components/ui";

/**
 * A button in a `sm:text-right` column broke its label over two lines pushed to the right, with an
 * empty space on the left. The shared rule, not each screen, keeps a label centred and whole.
 */
describe("a button's words are centred and stay on one line where there is room", () => {
  const BUTTONS = { DANGER_BUTTON, PRIMARY_BUTTON, PRIMARY_BUTTON_LG, PRIMARY_BUTTON_SM, SECONDARY_BUTTON, SECONDARY_BUTTON_SM };
  const TEXT = { TEXT_ACTION, TEXT_ACTION_DANGER, TEXT_ACTION_SM };

  it.each(Object.entries({ ...BUTTONS, ...TEXT }))("%s takes the shared rule", (_name, classes) => {
    expect(classes.split(" ")).toContain("button-words");
  });

  it.each(Object.entries(BUTTONS))("%s centres its content", (_name, classes) => {
    expect(classes.split(" ")).toContain("justify-center");
  });

  it("the rule centres, and unbreaks from `sm` only, in a layer a call site can override", () => {
    const css = readFileSync(join(__dirname, "..", "src", "app", "globals.css"), "utf8").replace(/\r\n/g, "\n");
    const rule = /@layer components \{\n {2}\.button-words \{([\s\S]*?)\n {2}\}\n\}/.exec(css)?.[1] ?? "";
    const [always, fromSm = ""] = rule.split("@media (width >= 40rem)");
    expect(always).toContain("text-align: center");
    expect(always).not.toContain("nowrap");
    expect(fromSm).toContain("white-space: nowrap");
    expect(fromSm).toContain("flex-shrink: 0");
  });
});
