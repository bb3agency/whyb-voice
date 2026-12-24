/**
 * THE SHAPE OF A PAGE WRITTEN TO ANSWER ONE SEARCH (D-1180): a guide, a trade, an integration
 * or a place. Plain data, so `components/marketing/estate/contentPage.tsx` renders all four
 * the same way and `tests/contentPages.test.tsx` can hold every page to the same rules.
 *
 * THE BAR FOR ADDING ONE: it answers a question no other page here answers. Google names
 * "substantially similar pages" and pages "targeted at specific regions or cities that funnel
 * users to one page" as doorway abuse (developers.google.com/search/docs/essentials/
 * spam-policies, read 23 Dec 2026), so no page may differ from another only by a name. A place
 * page exists only where that place's own trades, seasons and callers change the advice, from
 * official sources, and it is reached from `/telugu` like any other page.
 *
 * In every `string` that is prose, `[words](/path or https://…)` is a link, and
 * words between backticks are code a developer copies, and `{{voice}}`, `{{price}}`,
 * `{{price.number}}` and the other tokens of `fill.ts` are the live rate card's figures: no
 * rupee figure of OURS is typed into a page.
 */
export interface ContentSource {
  /** Who published it and what it is: "TRAI, TCCCPR 2018 as amended". */
  readonly label: string;
  readonly href: string;
  /** The day somebody read it, `YYYY-MM-DD`. */
  readonly read: string;
}

export type ContentBlock =
  | { readonly kind: "p"; readonly text: string }
  | { readonly kind: "list"; readonly items: readonly string[] }
  /** Only for things done in order. */
  | { readonly kind: "steps"; readonly items: readonly { readonly title: string; readonly body: string }[] }
  | {
      readonly kind: "table";
      readonly caption: string;
      readonly head: readonly string[];
      readonly rows: readonly (readonly string[])[];
    }
  /** A call written out. Always captioned as an example, never as a real customer's call. */
  | {
      readonly kind: "script";
      readonly caption: string;
      readonly lines: readonly { readonly who: string; readonly says: string }[];
    }
  | { readonly kind: "note"; readonly title: string; readonly text: string };

export interface ContentSection {
  readonly id: string;
  readonly heading: string;
  readonly blocks: readonly ContentBlock[];
}

export interface ContentPageCopy {
  readonly slug: string;
  /** The `<title>`, without the site name. 60 characters or fewer. */
  readonly title: string;
  /** 70 to 160 characters. */
  readonly description: string;
  readonly heading: string;
  /** What the reader came for, readable on its own: 25 to 75 words, or one short line on a trade or a place. */
  readonly answer: string;
  readonly sections: readonly ContentSection[];
  /** Every claim about the outside world is in one of these. */
  readonly sources: readonly ContentSource[];
  /** `YYYY-MM-DD`. */
  readonly published: string;
  /** `YYYY-MM-DD` of the last change to what the page SAYS; the sitemap's `lastmod`. */
  readonly updated: string;
  /** Paths on this site, two to four. */
  readonly related: readonly string[];
  /** The closing line above "Get started". */
  readonly closing: string;
  /** A page about a law or a rule says it is not legal advice. */
  readonly legal?: true;
}

/** An integration page also shows the service's own icon where the product has one. */
export interface IntegrationPageCopy extends ContentPageCopy {
  /** The service's own name, as it writes it. */
  readonly service: string;
  /** `components/console/serviceLogo` key, or null where the product shows none. */
  readonly logo: string | null;
  /** What it does for a call, in one line, for the hub. */
  readonly does: string;
  readonly group: "leads-in" | "during-the-call" | "after-the-call";
}

/** A trade page also carries the field list a new agent of that trade starts with. */
export interface TradePageCopy extends ContentPageCopy {
  /** The key in `whyb_shared/verticals.json`, through `lib/marketing/businessTypes`. */
  readonly vertical: string;
  readonly name: string;
}

/** A page for one city, about what answering its phones is like. */
export interface PlacePageCopy extends ContentPageCopy {
  readonly name: string;
}
