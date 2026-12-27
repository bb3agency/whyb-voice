import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * A cut line keeps the foot of a Telugu letter: `truncate` and `line-clamp` hide what falls below a
 * 22px line, and the lowest stroke of the deepest letters does. jsdom draws nothing, so this holds the
 * rule that was measured in a browser: the room it adds below is given back, so no page moves.
 */
describe("a cut line", () => {
  const css = readFileSync(join(__dirname, "..", "src", "app", "globals.css"), "utf8").replace(/\r\n/g, "\n");
  const [, chosen = "", body = ""] = /@layer components \{\n {2}(:is\(\.truncate,[^{]*)\{([^}]*)\}/.exec(css) ?? [];

  it("reaches below its line and gives the same room back", () => {
    const room = /padding-bottom: ([\d.]+)rem/.exec(body)?.[1];
    expect(Number(room)).toBeGreaterThanOrEqual(0.125);
    expect(body).toContain(`margin-bottom: -${room}rem`);
  });

  it("does not leave out a clamped line for the \"p-\" in its own name", () => {
    const left = chosen.slice(chosen.indexOf(":not("));
    for (const part of left.matchAll(/\[class\*="([^"]+)"\]/g)) expect("block line-clamp-1 truncate min-w-0").not.toContain(part[1]);
  });

  it("leaves out what a margin does not move, and what sets its own room", () => {
    expect(chosen).toContain('[class*="line-clamp-"]');
    for (const left of ["td", "th", "button", "input", "select", '[class*="bg-"]', '[class*="border"]', '[class*="py-"]', '[class*="pb-"]', '[class*="my-"]', '[class*="mb-"]'])
      expect(chosen.slice(chosen.indexOf(":not("))).toContain(left);
  });
});
