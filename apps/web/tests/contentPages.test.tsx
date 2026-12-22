import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ContentPage, contentMetadata } from "@/components/marketing/estate/contentPage";
import { BUSINESS_TYPE_COPY } from "@/lib/marketing/businessTypes";
import { CONTENT_KINDS, contentPath, GUIDES, INTEGRATIONS, PLACES, TRADES, type ContentKind } from "@/lib/marketing/content";
import { fillTokens, inlineParts, plainText } from "@/lib/marketing/content/fill";
import { GUIDE_GROUPS } from "@/lib/marketing/content/guides";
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
    expect(answer, "the answer is the page's first 25 to 75 words").toBeGreaterThanOrEqual(25);
    expect(answer).toBeLessThanOrEqual(75);
  });

  it("is long enough to answer its question", () => {
    expect(words(joined).length).toBeGreaterThanOrEqual(550);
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
    expect(prose).not.toMatch(/outpero|edesy|caller\.digital|echoleads|\bworkspaces?\b/i);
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

describe("a rendered page", () => {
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
});
