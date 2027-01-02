import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ContentPage, contentMetadata } from "@/components/marketing/estate/contentPage";
import { STARTING_FIELDS, StartingFields } from "@/components/marketing/estate/contentParts";
import type { PublicRateCard } from "@/lib/api/rateCard";
import { BUSINESS_TYPE_COPY } from "@/lib/marketing/businessTypes";
import SolutionsPage from "@/app/solutions/page";
import TrustPage from "@/app/(public)/trust/page";
import { CONTENT_KINDS, contentPath, GUIDES, INTEGRATIONS, PLACES, TRADES, type ContentKind } from "@/lib/marketing/content";
import { fillTokens, GUIDE_MONTH_MINUTES, inlineParts, keptTogether, plainText } from "@/lib/marketing/content/fill";
import { GUIDE_GROUPS } from "@/lib/marketing/content/guides";
import { JOBS } from "@/lib/marketing/jobs";
import { typeset } from "@/lib/marketing/content/typeset";
import type { ContentBlock, ContentPageCopy, TradePageCopy } from "@/lib/marketing/content/types";
import { contentJsonLd } from "@/lib/seo/structuredData";
import { GUIDE_PAGES, INTEGRATION_PAGES, PLACE_PAGES, PUBLIC_ROUTES, TRADE_PAGES, type DatedPage } from "@/lib/site";

import { RATE_CARD, RATE_CARD_ROUTES } from "./fixtures/rateCard";
import { stubApi } from "./harness";

/**
 * THE RULES EVERY SEARCH PAGE KEEPS (D-1180), read from the files on disk so a page is held to
 * them before anybody lists it. The one that matters most is the last: two pages that say the
 * same thing are what Google calls doorway abuse, and it penalises the whole site for it.
 */

// Vite's own `import.meta.glob`, which this project's type set does not declare.
const FILES = (
  import.meta as unknown as {
    glob: (pattern: string, options: { eager: true }) => Record<string, { page?: ContentPageCopy }>;
  }
).glob("../src/lib/marketing/content/{guides,trades,integrations,places}/*.ts", { eager: true });

interface Entry {
  readonly kind: ContentKind;
  readonly name: string;
  readonly page: ContentPageCopy;
}

const PAGES: readonly Entry[] = Object.entries(FILES).flatMap(([file, module]) => {
  const [, kind, slug] = /content\/(\w+)\/([\w-]+)\.ts$/.exec(file) ?? [];
  if (slug === "index") return [];
  const { page } = module;
  if (page === undefined) throw new Error(`${file} exports no \`page\``);
  if (page.slug !== slug) throw new Error(`${file} holds the slug ${page.slug}`);
  return [{ kind: kind as ContentKind, name: contentPath(kind as ContentKind, slug), page }];
});

function blockTexts(block: ContentBlock): string[] {
  switch (block.kind) {
    case "p":
      return [block.text];
    case "list":
      return [...block.items];
    case "steps":
      return block.items.flatMap((step) => [step.title, step.body]);
    case "table":
      return [block.caption, ...block.head, ...block.rows.flat()];
    case "script":
      return [block.caption, ...block.lines.flatMap((line) => [line.who, line.says])];
    case "note":
      return [block.title, block.text];
  }
}

function texts(page: ContentPageCopy): string[] {
  return [
    page.title,
    page.description,
    page.heading,
    page.answer,
    ...page.sections.flatMap((section) => [section.heading, ...section.blocks.flatMap(blockTexts)]),
    page.closing,
  ];
}

const words = (text: string) => plainText(text).toLowerCase().match(/[\p{L}\p{N}₹%']+/gu) ?? [];
/** A guide and an integration open with a short answer; a trade and a place with one line. */
const ONE_LINE_ANSWER: ReadonlySet<ContentKind> = new Set(["trades", "places"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KNOWN_PATHS = new Set([
  ...PUBLIC_ROUTES.map((route) => route.path),
  ...PAGES.map(({ name }) => name),
]);

describe.each(PAGES)("$name", ({ kind, page }) => {
  const all = texts(page);
  const joined = all.join("\n");
  // What a reader sees, without the addresses behind the links.
  const prose = plainText(joined);

  it("has a title, a description and an answer that fit where they are shown", () => {
    expect(page.title.length, "title over 60 characters").toBeLessThanOrEqual(60);
    expect(page.description.length).toBeGreaterThanOrEqual(70);
    expect(page.description.length).toBeLessThanOrEqual(160);
    const answer = words(page.answer).length;
    const [fewest, most] = ONE_LINE_ANSWER.has(kind) ? [8, 16] : [25, 75];
    expect(answer, `the line under the heading is ${fewest} to ${most} words`).toBeGreaterThanOrEqual(fewest);
    expect(answer).toBeLessThanOrEqual(most);
  });

  it("is long enough to answer its question", () => {
    expect(words(joined).length).toBeGreaterThanOrEqual(ONE_LINE_ANSWER.has(kind) ? 500 : 550);
    expect(page.sections.length).toBeGreaterThanOrEqual(3);
    expect(new Set(page.sections.map((section) => section.id)).size).toBe(page.sections.length);
  });

  it("dates itself, and every source it read", () => {
    expect(page.published).toMatch(DAY);
    expect(page.updated).toMatch(DAY);
    expect(page.published <= page.updated).toBe(true);
    for (const source of page.sources) {
      expect(source.href).toMatch(/^https:\/\//);
      expect(source.read).toMatch(DAY);
    }
    if (page.legal) expect(page.sources.length, "a page about a rule cites it").toBeGreaterThanOrEqual(2);
  });

  it("links only to pages that exist", () => {
    const hrefs = [...all.flatMap((text) => inlineParts(text).flatMap((part) => part.href ?? [])), ...page.related];
    for (const href of hrefs.filter((candidate) => candidate.startsWith("/"))) {
      const path = href.split("#")[0];
      expect(KNOWN_PATHS.has(path) || path.startsWith("/legal/"), `${href} is not a page`).toBe(true);
    }
    expect(page.related.length).toBeGreaterThanOrEqual(2);
    expect(page.related.length).toBeLessThanOrEqual(4);
    expect(page.related).not.toContain(contentPath(kind, page.slug));
  });

  it("claims nothing we cannot show, and names nobody it should not", () => {
    expect(prose).not.toMatch(/trusted by|case study|testimonial|\d+\+?\s*(clients|customers) (use|trust)/i);
    expect(prose).not.toMatch(/\b(best|leading|#1|number one|guaranteed|revolutionary|seamless|cutting[- ]edge)\b/i);
    expect(prose).not.toMatch(/competitor[ -]a\b|edesy|caller\.digital|echoleads|\bworkspaces?\b/i);
    expect(prose).not.toMatch(/data stays in india|india[- ]resident/i);
    // Spoken Telugu and Hindi wording is the founder's to write.
    expect(prose, "Telugu or Devanagari script").not.toMatch(/[\u0900-\u097F\u0C00-\u0C7F]/);
    expect(prose, "an em dash").not.toMatch(/—/);
  });

  it("has whole tables", () => {
    for (const block of page.sections.flatMap((section) => section.blocks)) {
      if (block.kind === "table") for (const row of block.rows) expect(row).toHaveLength(block.head.length);
    }
  });

  it("fills its live prices, with the card and without it", () => {
    for (const text of all) {
      expect(fillTokens(text, RATE_CARD)).not.toContain("{{");
      expect(fillTokens(text, null)).not.toContain("{{");
    }
  });

  it("says something no other page here says", () => {
    const shingles = (entry: ContentPageCopy) => {
      const list = words(texts(entry).join(" "));
      return new Set(list.slice(4).map((_, index) => list.slice(index, index + 5).join(" ")));
    };
    const mine = shingles(page);
    for (const other of PAGES) {
      if (other.page === page) continue;
      const theirs = shingles(other.page);
      const shared = [...mine].filter((run) => theirs.has(run)).length;
      expect(shared / Math.min(mine.size, theirs.size), `repeats ${other.name}`).toBeLessThan(0.12);
    }
  });
});

describe("the lists the site map and the index pages read", () => {
  const LISTS: readonly [ContentKind, readonly ContentPageCopy[], readonly DatedPage[]][] = [
    ["guides", GUIDES, GUIDE_PAGES],
    ["trades", TRADES, TRADE_PAGES],
    ["integrations", INTEGRATIONS, INTEGRATION_PAGES],
    ["places", PLACES, PLACE_PAGES],
  ];

  it.each(LISTS)("%s: every page on disk is listed, with the date it states", (kind, copy, listed) => {
    const onDisk = PAGES.filter((entry) => entry.kind === kind).map((entry) => entry.page.slug);
    expect(copy.map((page) => page.slug).sort()).toEqual(onDisk.sort());
    expect(listed.map(({ slug, updated }) => ({ slug, updated }))).toEqual(
      copy.map(({ slug, updated }) => ({ slug, updated })),
    );
  });

  it("puts every guide in exactly one group", () => {
    expect(GUIDE_GROUPS.flatMap((group) => group.slugs).sort()).toEqual(GUIDES.map((page) => page.slug).sort());
  });

  it("names a real business type for every trade", () => {
    const keys = BUSINESS_TYPE_COPY.map((type) => type.key);
    for (const page of TRADES as readonly TradePageCopy[]) expect(keys).toContain(page.vertical);
  });

  it("gives no two pages one title or one description", () => {
    for (const field of ["title", "description", "heading"] as const) {
      const values = PAGES.map(({ page }) => page[field]);
      expect(new Set(values).size, `two pages share a ${field}`).toBe(values.length);
    }
  });
});

describe("what the pages say an agent does", () => {
  it("opens every example call as a person would, but on the page about the calling law (D-1322)", () => {
    for (const { name, page } of PAGES) {
      if (page.slug === "is-ai-calling-legal-in-india") continue;
      const scripts = page.sections.flatMap(({ blocks }) => blocks.flatMap((block) => (block.kind === "script" ? [block] : [])));
      for (const { lines } of scripts) {
        const opening = lines.find((line) => line.who === "Agent");
        const asked = lines[0] !== opening;
        if (opening && !asked) expect(opening.says, name).not.toMatch(/\bAI\b|\brecorded\b/);
      }
    }
  });

  it("never says the notices are on to begin with (D-1360)", () => {
    for (const { name, page } of PAGES) expect(plainText(texts(page).join("\n")), name).not.toMatch(/keep (both|it|them) on/i);
  });

  it("says a booking is called about by itself, and asks for no extra date (D-1332)", () => {
    const said = (slug: string) => texts(PAGES.find(({ page }) => page.slug === slug)!.page).join("\n");
    expect(said("clinics")).toMatch(/Patients with a booking get a .*reminder call/);
    expect(said("clinics")).not.toMatch(/visit date/);
    expect(said("appointment-reminder-call-script")).toMatch(/It calls each person before their time/);
    const reminders = JOBS.find((job) => job.slug === "reminders")!;
    expect(reminders.runs[0].title).toBe("Bookings are called by themselves");
  });
});

const FIGURE_PAGES = PAGES.filter(({ page }) => texts(page).some((text) => text.includes("{{")));
const BOTH_OPEN: PublicRateCard = {
  ...RATE_CARD,
  voice_not_offered: null,
  voice_not_offered_notice: null,
  number_inr_per_month: "321.45",
  platform_fee_inr_per_month: "999.00",
};

describe("our own figures in a page's prose", () => {
  const filled = (card: PublicRateCard | null) =>
    FIGURE_PAGES.map(({ name, page }) => [name, fillTokens(texts(page).join("\n"), card)] as const);

  it("prices the voice that is open, and calls the other one not open yet", () => {
    for (const [name, text] of filled(RATE_CARD)) {
      expect(text, name).not.toMatch(/Clear(?! is not open yet)/);
      expect(text, name).not.toContain("our everyday voice");
    }
    for (const [name, text] of filled(BOTH_OPEN)) expect(text, name).not.toContain("not open yet");
    expect(fillTokens("With {{voice}} talk time is {{price}}.", RATE_CARD)).toBe(
      "With Studio, our most natural voice, talk time is ₹6.00 a minute.",
    );
    expect(fillTokens("With {{voice}} talk time is {{price}}.", BOTH_OPEN)).toBe(
      "With Clear, our everyday voice, talk time is ₹4.50 a minute.",
    );
  });

  it("adds the guide's month up from the card, with every fee it charges", () => {
    expect(fillTokens("{{month.talk}}", RATE_CARD)).toBe("₹5,610, at ₹6.00 a minute");
    expect(fillTokens("{{month.total}}", RATE_CARD)).toBe("the talk time and the number’s monthly fee, added up");
    expect(fillTokens("{{plan}}", RATE_CARD)).toBe("no monthly plan fee");
    // 935 x 4.50 + 321.45 + 999.00
    expect(fillTokens("{{month.total}}", BOTH_OPEN)).toBe("₹5,527.95");
    expect(fillTokens("{{plan}}", BOTH_OPEN)).toBe("a monthly platform fee of ₹999");
  });

  it("never prices a minute by the pack", () => {
    for (const { name, page } of PAGES)
      expect(fillTokens(texts(page).join("\n"), RATE_CARD), name).not.toMatch(
        /(bigger|larger|smaller) pack|lower rate|pack’s ₹|depending on the pack|from ₹[\d.]+ (a|per) minute/i,
      );
  });

  it("counts the month its own table counts", () => {
    const table = GUIDES.find((page) => page.slug === "ai-calling-agent-price-in-india")!;
    expect(texts(table).join("\n")).toContain(GUIDE_MONTH_MINUTES.toLocaleString("en-IN"));
  });

  it("stays a sentence with no card to read", () => {
    for (const [name, text] of filled(null)) expect(text, name).not.toMatch(/₹\s|undefined|null|\ban? the\b/);
  });

  it("refuses a token nobody defined", () => {
    expect(() => fillTokens("{{price.other}}", RATE_CARD)).toThrow(/unknown token/);
  });
});

describe("typing a page's words", () => {
  it("curls quotation marks, and leaves code and addresses as typed", () => {
    expect(typeset(`It's "ready", the dealer's 'yes'.`)).toBe("It’s “ready”, the dealer’s ‘yes’.");
    expect(typeset("Send `{\"a\": 1}` to [it's](/x?a='b')")).toBe("Send `{\"a\": 1}` to [it’s](/x?a='b')");
  });

  it("shows no straight mark on any listed page", () => {
    for (const page of [...GUIDES, ...TRADES, ...INTEGRATIONS, ...PLACES])
      for (const text of texts(page)) expect(text.replace(/`[^`]*`|\]\([^)]*\)/g, ""), page.slug).not.toMatch(/["']/);
  });

  it("keeps a hyphened unit on one line", () => {
    expect(keptTogether("a do-not-call list, per-minute")).toEqual(["a ", "do-not-call", " list, ", "per-minute", ""]);
    expect(keptTogether("read mid-call, in X-Whyb-Signature")).toEqual(["read ", "mid-call", ", in ", "X-Whyb-Signature", ""]);
  });
});

describe("a rendered page", () => {
  it("lists every part it has, and names itself last in the trail", async () => {
    stubApi(RATE_CARD_ROUTES);
    const page = TRADES[0];
    const { container } = render(
      await ContentPage({
        kind: "trades",
        page,
        aside: { ...STARTING_FIELDS, body: <StartingFields vertical={page.vertical} /> },
      }),
    );
    // The parts are folded under their own headings, which are the page's list of contents.
    const parts = [...container.querySelectorAll("article section[id] > details")];
    expect(parts.map((part) => part.querySelector("summary h2")?.textContent)).toEqual([
      ...page.sections.map((section) => section.heading),
      "Sources",
    ]);
    for (const part of parts) expect((part as HTMLDetailsElement).open).toBe(false);
    expect(container.querySelector(`#${STARTING_FIELDS.id}`)).not.toBeNull();
    expect(container.querySelector('[aria-label="Breadcrumb"] [aria-current="page"]')?.textContent).toBe(page.name);
  });

  it("says a starting detail once, in the trade's own word", () => {
    const { container } = render(<StartingFields vertical="clinic" />);
    const fields = [...container.querySelectorAll("li")].map((item) => item.textContent);
    expect(fields).toContain("Preferred slot");
    expect(fields).not.toContain("Preferred time");
    expect(fields).toContain("Name");
  });

  it.each(PAGES)("$name renders whole, with one h1 and its own canonical address", async ({ kind, page, name }) => {
    stubApi(RATE_CARD_ROUTES);
    const { container } = render(await ContentPage({ kind, page }));
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.textContent).not.toContain("{{");
    expect(container.querySelector("article time")?.getAttribute("dateTime")).toBe(page.updated);
    expect(String(contentMetadata(kind, page).alternates?.canonical)).toMatch(new RegExp(`${name}$`));
  });

  it("states its trail and its dates to a search engine, and no rating", () => {
    for (const { kind, page, name } of PAGES) {
      const graph = contentJsonLd({ kind, hub: CONTENT_KINDS[kind], path: name, page }) as {
        "@graph": Record<string, unknown>[];
      };
      const [trail, node] = graph["@graph"];
      expect(trail["@type"]).toBe("BreadcrumbList");
      expect(trail.itemListElement).toHaveLength(3);
      expect(node["@type"]).toBe(kind === "guides" ? "Article" : "WebPage");
      expect(node.dateModified).toBe(page.updated);
      expect(JSON.stringify(graph)).not.toMatch(/aggregateRating|review|offers/);
    }
  });

  // Bookings are the same here and in the client's Google Calendar (D-1333), as the privacy notice says.
  it("no page says a booking in the calendar cannot be moved or cancelled", async () => {
    stubApi(RATE_CARD_ROUTES);
    const DENIES = /(?:cannot|does not|can't) (?:move|cancel|delete)[^.]*(?:calendar|them|booking|event)|removes the old one/i;
    for (const { page, name } of PAGES) expect(JSON.stringify(page), name).not.toMatch(DENIES);
    expect(render(await SolutionsPage()).container.textContent).not.toMatch(DENIES);
  });

  // The privacy notice and the DPA promise it (D-1323); this page said the opposite.
  it("the trust page does not take back the promise about training", () => {
    expect(render(<TrustPage />).container.textContent).not.toMatch(/trains? on what it receives/i);
  });
});
