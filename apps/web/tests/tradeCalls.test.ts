import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { CORE_FIELDS } from "@/lib/marketing/businessTypes";
import { TRADES } from "@/lib/marketing/content";
import { PICKER_TRADES, TRADE_CALLS } from "@/lib/marketing/tradeCalls";

const SHIPPED = JSON.parse(
  readFileSync(resolve(process.cwd(), "..", "..", "packages", "shared", "src", "whyb_shared", "verticals.json"), "utf8"),
) as { types: { key: string; fields: { label: string }[] }[] };

/** The homepage's call for a trade is that trade's own: its page's words, its agent's details. */
describe("the call shown for each trade", () => {
  it("is there for every trade the site has a page for", () => {
    expect(PICKER_TRADES.map(({ slug }) => slug).sort()).toEqual(TRADES.map(({ slug }) => slug).sort());
  });

  it.each(TRADES.map((trade) => [trade.slug, trade] as const))("%s: says what its page's example call says", (slug, trade) => {
    const said = trade.sections.flatMap(({ blocks }) =>
      blocks.flatMap((block) => (block.kind === "script" ? block.lines : [])),
    );
    const call = TRADE_CALLS[slug]!;
    const asked = said.findIndex(({ says }) => says === call.asks);
    expect(asked, "the question is not on the trade's page").toBeGreaterThanOrEqual(0);
    expect(said[asked]?.who).not.toBe("Agent");
    expect(said[asked + 1]).toEqual({ who: "Agent", says: call.says });
  });

  it.each(TRADES.map((trade) => [trade.slug, trade] as const))("%s: writes down only details its agent starts with", (slug, trade) => {
    const seed = SHIPPED.types.find(({ key }) => key === trade.vertical)?.fields.map(({ label }) => label) ?? [];
    expect(seed.length).toBeGreaterThan(0);
    for (const [label, value] of TRADE_CALLS[slug]!.noted) {
      expect([...seed, ...CORE_FIELDS]).toContain(label);
      expect(value).not.toBe("");
    }
  });
});
