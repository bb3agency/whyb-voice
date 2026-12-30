import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import InboundPage from "@/app/c/[slug]/inbound/page";
import { DialerPicker } from "@/app/c/[slug]/leads/DialerPicker";
import { WholeFigures } from "@/components/console/rowValue";
import type { InboundLine } from "@/lib/api/inboundLines";

import { renderClientPage } from "./harness";

/**
 * Names of 120 letters without a space, long words and big figures. jsdom draws nothing, so these hold the
 * rules that were measured in a browser at 390px.
 */
const LONG = "Venkatasubrahmanyasatyanarayana".repeat(3);

/** Each box between a word and its row that a flex parent may not narrow: it runs off the screen. */
function tooStiff(word: Element, row: Element): string[] {
  const stiff: string[] = [];
  for (let box = word; box !== row; box = box.parentElement!) {
    const parent = box.parentElement!;
    const flexes = /(^|\s)(inline-)?flex(\s|$)/.test(parent.className);
    if (flexes && !/(^|\s)min-w-0(\s|$)/.test(box.className)) stiff.push(box.className);
  }
  return stiff;
}

const line = (over: Partial<InboundLine>): InboundLine => ({
  id: "line-1",
  name: LONG,
  call_languages: ["te-IN"],
  example_limits: { turns_min: 3, turns_max: 5, line_max: 200 },
  agent_id: "agent-1",
  agent_name: LONG,
  main_task: "",
  script: null,
  proposal: null,
  version: 1,
  published_at: "2026-11-20T04:00:00Z",
  live: true,
  awaits_put_live: false,
  source_ids: [],
  numbers: [],
  created_at: "2026-11-16T04:00:00Z",
  ...over,
});

describe("a name too long for a phone", () => {
  it("wraps inside its row of the Inbound list", async () => {
    await renderClientPage(<InboundPage params={Promise.resolve({ slug: "acme" })} />, {
      "/v1/me": { impersonating: false, withheld_acts: [], permissions: ["agents:read"], realm: "client", role: "owner", user_id: "u", organization: null },
      "/v1/inbound-lines": { lines: [line({})] },
    });
    const row = within(await screen.findByRole("list", { name: "Your Inbound lines" })).getByRole("listitem");
    const names = within(row).getAllByText(LONG, { selector: "span" });
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(tooStiff(name, row)).toEqual([]);
  });

  it("wraps in a folded row's title, which stands beside a badge", () => {
    const fold = readFileSync(join(__dirname, "..", "src/app/c/[slug]/campaigns/FoldSection.tsx"), "utf8");
    expect(fold).toContain('<span className="min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere]">{title}</span>');
  });
});

describe("the agent who calls from People", () => {
  it("is cut short beside its label, however long the name is", () => {
    render(
      <DialerPicker unavailable={null} canCall dialers={[{ id: "a", name: LONG }, { id: "b", name: "Asha" }]} selectedAgentId="a" onSelect={() => {}} />,
    );
    // A select is as wide as its longest option unless it is told otherwise.
    const classes = screen.getByRole("combobox", { name: "Agent that places calls from this table" }).className.split(" ");
    expect(classes).toEqual(expect.arrayContaining(["max-w-full", "sm:max-w-72", "sm:truncate"]));
  });
});

describe("a figure in a line that is cut short", () => {
  it("is one piece, so it is shown whole or not at all", () => {
    const { container } = render(<WholeFigures>{"Answered 1,250, Missed 107, -₹1,23,456.50 at 9pm, 8% off"}</WholeFigures>);
    expect(container.textContent).toBe("Answered 1,250, Missed 107, -₹1,23,456.50 at 9pm, 8% off");
    expect([...container.querySelectorAll(".inline-block")].map((piece) => piece.textContent)).toEqual([
      "1,250,", "107,", "-₹1,23,456.50", "9pm,", "8%",
    ]);
  });
});

describe("words clamped to a few lines", () => {
  it("have no room of their own below, which would show the top of the next line", () => {
    const src = join(__dirname, "..", "src");
    const wrong = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx"))
      .flatMap((file) =>
        [...readFileSync(join(src, file), "utf8").matchAll(/"([^"\n]*)"/g)]
          .map(([, classes]) => classes!.split(/\s+/))
          .filter((classes) => classes.some((one) => /^line-clamp-\d$/.test(one)) && classes.some((one) => /^p[yb]?-[1-9]/.test(one)))
          .map((classes) => `${file}: ${classes.join(" ")}`),
      );
    expect(wrong).toEqual([]);
  });
});
