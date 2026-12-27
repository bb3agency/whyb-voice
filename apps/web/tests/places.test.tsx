import { readFileSync } from "node:fs";
import { join } from "node:path";

import { render } from "@testing-library/react";
import { Users } from "lucide-react";
import { describe, expect, it } from "vitest";

import { ADMIN_NAV } from "@/app/admin/adminNav";
import { AgentMark, AgentRoster } from "@/components/console/agentMark";
import { Metric } from "@/components/console/metric";
import { PageTop, PageTopFrame } from "@/components/console/pageTop";
import { clientNavigation } from "@/lib/clientNav";
import { PLACES, placeOf } from "@/lib/places";

/** Each part of the consoles has a colour of its own (D-1196). */

const CSS = readFileSync(join(process.cwd(), "src", "app", "places.css"), "utf8");
const colours = Object.fromEntries(
  [...CSS.matchAll(/^\[data-place="(\w+)"\] \{\s*--place: (#\w{6});\s*--place-tint: (#\w{6});/gm)].map((m) => [m[1]!, { ink: m[2]!, tint: m[3]! }]),
);

function contrast(a: string, b: string): number {
  const light = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((at) => {
      const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe("the places' colours", () => {
  it.each(PLACES)("%s reads on its own ground and on white", (place) => {
    const { ink, tint } = colours[place]!;
    expect(contrast(ink, tint)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ink, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    // What stands on a tint beside the coloured figure: the page's ink, its muted words, and a
    // change that is good or bad news.
    for (const words of ["#10201a", "#4a5b53", "#00603b", "#b3261e"]) expect(contrast(words, tint), words).toBeGreaterThanOrEqual(4.5);
  });
});

describe("the place of an address", () => {
  it.each([
    ["/c/acme", "sunrise"],
    ["/c/acme/agents/0190a1b2", "garden"],
    ["/c/acme/calls?outcome=missed", "sea"],
    ["/c/acme/leads", "festival"],
    ["/c/acme/performance", "evening"],
    ["/c/acme/campaigns/new", "rose"],
    ["/c/acme/billing", "green"],
    ["/c/acme/settings/lead-details", "festival"],
    ["/c/acme/settings/team", "green"],
    // A business may be called what a screen is called.
    ["/c/calls", "sunrise"],
    ["/admin", "green"],
    ["/admin/ops/alerts", "garden"],
    ["/admin/spend", "festival"],
  ])("%s is %s", (path, place) => {
    expect(placeOf(path)).toBe(place);
  });

  it("uses every colour in the client menu, and most of them in ours", () => {
    const seen = (hrefs: string[]) => new Set(hrefs.map(placeOf)).size;
    expect(seen(clientNavigation("acme").flatMap((group) => group.items.map((item) => item.href)))).toBe(PLACES.length);
    expect(seen(ADMIN_NAV.flatMap((group) => group.items.map((item) => item.href)))).toBeGreaterThanOrEqual(6);
  });
});

describe("the tile beside a page's title", () => {
  const badge = { place: "festival", icon: Users } as const;
  const tile = () => document.querySelector('[data-slot="place-tile"]');

  it("stands beside the menu's word for the page and is not read out", () => {
    render(<PageTopFrame on title="Leads" badge={badge}><PageTop summary="12 people." /></PageTopFrame>);
    expect(tile()?.getAttribute("data-place")).toBe("festival");
    expect(tile()?.getAttribute("aria-hidden")).toBe("true");
    expect(document.querySelector("h1")?.textContent).toBe("Leads");
  });

  it("gives way to a record's own name", () => {
    render(<PageTopFrame on title="Leads" badge={badge}><PageTop title="Suresh Babu" /></PageTopFrame>);
    expect(document.querySelector("h1")?.textContent).toBe("Suresh Babu");
    expect(tile()).toBeNull();
  });

  it("is not drawn where the page keeps the older look", () => {
    render(<PageTopFrame on={false} title="Campaigns" badge={badge}>x</PageTopFrame>);
    expect(tile()).toBeNull();
  });
});

describe("a figure on a place's colour", () => {
  it("takes the colour, unless the figure itself is a warning", () => {
    const { container, rerender } = render(<Metric label="Calls" value="128" place="sea" />);
    const figure = () => container.querySelector(".tabular-nums")!.className;
    expect(figure()).toContain("text-(--place)");
    rerender(<Metric label="Calls" value="128" place="sea" tone="danger" />);
    expect(figure()).toContain("text-danger");
    expect(figure()).not.toContain("text-(--place)");
  });
});

describe("an agent's light", () => {
  const id = (at: number) => `0190a1b2-c3d4-7e5f-8a9b-${at.toString(16).padStart(12, "0")}`;
  const mark = () => document.querySelector<HTMLElement>("[data-agent-slot]")!;

  it("is one of eight, and has a white middle from the ninth agent on", () => {
    const nine = Array.from({ length: 9 }, (_, at) => id(at));
    const { rerender } = render(<AgentRoster ids={nine}><AgentMark id={id(2)} name="Ravi" /></AgentRoster>);
    expect(mark().style.backgroundImage).toContain("/brand/light/sunrise.webp");
    expect(mark().childElementCount).toBe(0);
    rerender(<AgentRoster ids={nine}><AgentMark id={id(8)} name="Asha" /></AgentRoster>);
    expect(mark().dataset.agentSlot).toBe("8");
    expect(mark().childElementCount).toBe(1);
  });

  it("is a letter on grey while the agents are being read", () => {
    render(<AgentRoster ids={undefined}><AgentMark id={id(2)} name="Ravi" /></AgentRoster>);
    expect(mark().textContent).toBe("R");
    expect(mark().style.backgroundImage).toBe("");
  });
});

describe("a page's title on a phone", () => {
  it("keeps its words whole: the buttons go under it where there is no room beside it", () => {
    const phone = CSS.slice(CSS.indexOf("@media (max-width: 39.99rem)"));
    const rule = (at: string) => {
      const from = phone.indexOf(`[data-campaign-top="list"]) [data-slot="page-top"]${at} {`);
      return from < 0 ? "" : phone.slice(from, phone.indexOf("}", from));
    };
    expect(rule("")).not.toContain("nowrap");
    expect(rule(" > :has(h1)")).toContain("min-width: min-content");
    expect(rule(" :is(:has(h1), h1)")).toContain("overflow-wrap: break-word");
  });
});
