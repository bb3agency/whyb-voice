/**
 * THE PUBLIC SITE'S OWN ORIGIN AND ITS OWN PAGE LIST — one table, four readers.
 *
 * Before this module the site had no idea what its own address was and no single list of
 * the pages it publishes. The address was prose in three places (`lib/consoleOrigin.ts:4`
 * names `whybvoice.com` as the marketing apex, `lib/legal/cookies.ts:62` and
 * `lib/legal/privacy.ts:87` publish it to readers), and the page list existed twice — in
 * `components/marketing/siteHeader.NAV_ROUTES` and again, spelled by hand, in
 * `tests/browser/gate.ts::SCAN_TARGETS`. A sitemap would have been a THIRD copy, which is
 * the drift CLAUDE.md's "one way per problem" rule exists to refuse: the copy that falls
 * behind is never the one you are editing, and a sitemap that has fallen behind is the
 * kind of defect nobody notices for a quarter.
 *
 * So the table below is the site map, and everything that needs one derives from it:
 *
 *   - `app/sitemap.ts`               — what search engines are told exists
 *   - `app/robots.ts`                — what they are told to stay out of
 *   - `components/marketing/siteHeader.NAV_ROUTES` — what a visitor is offered
 *   - `tests/browser/gate.ts`        — what the accessibility gate scans
 *   - `tests/seo.test.ts`            — the guard that holds the four together
 *
 * It has no imports, deliberately: `tests/browser/gate.ts` runs in a NODE environment
 * whose job is to spawn a server, and its own comment explains why it may not import a
 * `.tsx` component (React, `next/link` and the icon set would come with it). A plain data
 * module costs that harness nothing.
 */

/**
 * WHERE THE PUBLIC SITE LIVES. Canonical URLs, the sitemap and `metadataBase` all resolve
 * against it, so it is the one string that decides what a search engine indexes us as.
 *
 * `whybvoice.com` — the APEX, not `app.` and not `admin.`. This deployment is three
 * hostnames and one bundle (`lib/consoleOrigin.ts` sets that out in full): the apex serves
 * the marketing site and the three auth screens, and nginx answers 404 there for `/admin`
 * and `/c/`. Every page in `PUBLIC_ROUTES` below is served on the apex and only on the
 * apex, so the apex is the canonical origin for all of them — except a `host: "app"`
 * page, which nginx sends to the client console host instead.
 *
 * NOT AN ENVIRONMENT VARIABLE, deliberately. A
 * `NEXT_PUBLIC_SITE_ORIGIN` would be inlined at build time and would ship as the empty
 * string wherever it was not set (`next.config.ts` opens with that failure mode), and the
 * symptom of an empty canonical origin is not a crash — it is a sitemap full of relative
 * URLs and a canonical tag pointing at nothing, which validates fine and is silently
 * useless. The origin of the production marketing site is also not a per-deployment fact:
 * a preview build wants the SAME canonical, because a canonical URL naming a preview host
 * is how a preview gets indexed instead of the real site. One constant, changed in a diff
 * with a name on it, is the honest shape.
 */
export const SITE_ORIGIN = "https://whybvoice.com";

/** How often a page's content actually changes, in `sitemap.xml`'s vocabulary. */
export type ChangeFrequency = "daily" | "weekly" | "monthly" | "yearly";

/** One page the public internet may see. */
export interface PublicRoute {
  /** The path, no origin and no trailing slash (`/` itself excepted). */
  readonly path: string;
  /**
   * The header/footer label, when this page appears in the site navigation. Absent means
   * the page is public and linked from the body of the site rather than from the nav —
   * `/` is the nav's home mark, `/signup` is the call to action, `/legal` is the footer.
   */
  readonly navLabel?: string;
  /**
   * The footer's label, for a page the header has no room for but a visitor should still
   * find from every page (the partner programme, the developer docs). Rendered by
   * `pageShell.MarketingFooter` in this table's order.
   */
  readonly footerLabel?: string;
  /** Pages the header has no item of their own for: this one is marked while a reader is on them. */
  readonly navCovers?: readonly string[];
  /**
   * Relative importance within this site, 0..1. It is a HINT about our own ranking of the
   * pages against each other and nothing more — it says nothing to a search engine about
   * how we compare to anybody else.
   */
  readonly priority: number;
  readonly changeFrequency: ChangeFrequency;
  /** Why this page is in the list — read by nobody until it needs to change. */
  readonly why: string;
  /**
   * `"app"` for a page served only on the client console host. nginx answers it on the
   * apex with a 301 to `app.` (D-732, `infra/nginx/whyb.conf.template`), so its
   * canonical is the `app.` URL and the apex sitemap leaves it out: a sitemap lists URLs
   * from its own host only (sitemaps.org/protocol.html#location), and an entry that
   * redirects is not a canonical URL.
   */
  readonly host?: "app";
  /** `YYYY-MM-DD` the page last changed what it says, where this repository records one. */
  readonly updated?: string;
}

/**
 * EVERY PUBLIC MARKETING PAGE. The legal documents are NOT here: there are eight of them
 * under one dynamic route and their list already exists, typed, in `lib/legal`
 * (`LEGAL_DOCUMENTS`), each with a real effective date. `app/sitemap.ts` reads both.
 *
 * What is deliberately absent, because a sitemap entry is an invitation to crawl:
 *
 *   - `/c/**` and `/admin/**` — the two authenticated realms. A tenant slug is the client
 *     business's identity; publishing one in a sitemap would be a cross-tenant disclosure
 *     performed by us, at scale, to every crawler on the internet.
 *   - `/auth/**` — the three sign-in screens. Nothing to index and a login form is not a
 *     landing page.
 *   - `/invite` — reachable only with a token that came in an email.
 */
/**
 * THE FIVE JOBS an agent is sold for, one content page each (master plan W11.3). Plain data
 * here rather than in the pages, because `PUBLIC_ROUTES` derives their paths from it and this
 * module may import nothing.
 */
export const JOB_PAGES: readonly { readonly slug: string; readonly label: string }[] = [
  { slug: "receptionist", label: "Answering your phone" },
  { slug: "missed-call-call-back", label: "Calling back a missed call" },
  { slug: "lead-call", label: "Calling a new lead" },
  { slug: "campaigns", label: "Calling a list" },
  { slug: "reminders", label: "Reminding before a date" },
];

/**
 * THE SEARCH PAGES (D-1180): guides, trades and integrations, each answering a question of its
 * own. Slugs, labels and the date each last changed what it says live here because
 * `PUBLIC_ROUTES` and the sitemap derive from them and this module may import nothing; the
 * copy is `lib/marketing/content`, and `tests/contentPages.test.tsx` holds the two together.
 */
export interface DatedPage {
  readonly slug: string;
  readonly label: string;
  /** `YYYY-MM-DD`: the sitemap's `lastmod`, which Google trusts only while it is accurate. */
  readonly updated: string;
}

export const GUIDE_PAGES: readonly DatedPage[] = [
  { slug: "is-ai-calling-legal-in-india", label: "Is AI calling legal in India?", updated: "2026-12-23" },
  { slug: "140-and-1600-number-series", label: "140, 1600 and 1601 numbers: what each one is for", updated: "2026-12-23" },
  { slug: "dlt-registration-for-calling", label: "DLT registration for business calls", updated: "2026-12-23" },
  { slug: "is-call-recording-legal-in-india", label: "Is it legal to record business calls in India?", updated: "2026-12-23" },
  { slug: "how-to-check-dnd-numbers", label: "How to check whether a number is on DND", updated: "2026-12-23" },
  { slug: "ai-calling-agent-price-in-india", label: "What an AI calling agent costs in India, part by part", updated: "2026-12-23" },
  { slug: "ai-telecaller-vs-hiring-a-telecaller", label: "AI telecaller or a person: which should make your calls?", updated: "2026-12-23" },
  { slug: "ivr-vs-ai-phone-agent", label: "IVR or AI agent: start with what your callers ask", updated: "2026-12-23" },
  { slug: "auto-dialer-vs-ai-calling-agent", label: "An auto dialer dials. An AI agent also talks.", updated: "2026-12-23" },
  { slug: "ai-receptionist-for-small-business", label: "An AI receptionist on a small business phone, honestly described", updated: "2026-12-23" },
  { slug: "choosing-a-telugu-ai-voice-agent", label: "Choosing a Telugu AI voice agent: test it yourself", updated: "2026-12-23" },
  { slug: "forward-your-number-to-an-ai-agent", label: "Forward your existing number to an AI agent", updated: "2026-12-23" },
  { slug: "how-fast-to-call-a-new-lead", label: "How fast should you call a new lead?", updated: "2026-12-23" },
  { slug: "appointment-reminder-call-script", label: "Appointment reminder call scripts you can use today", updated: "2026-12-23" },
  { slug: "payment-reminder-call-script", label: "Payment reminder call scripts that keep the customer", updated: "2026-12-23" },
];

export const TRADE_PAGES: readonly DatedPage[] = [
  { slug: "clinics", label: "Clinics", updated: "2026-12-23" },
  { slug: "real-estate", label: "Real estate", updated: "2026-12-23" },
  { slug: "insurance", label: "Insurance", updated: "2026-12-23" },
  { slug: "coaching-institutes", label: "Coaching institutes", updated: "2026-12-23" },
  { slug: "car-dealers", label: "Car dealers and workshops", updated: "2026-12-23" },
  { slug: "restaurants", label: "Restaurants", updated: "2026-12-23" },
  { slug: "hotels", label: "Hotels and stays", updated: "2026-12-23" },
  { slug: "home-services", label: "Home services", updated: "2026-12-23" },
];

export const PLACE_PAGES: readonly DatedPage[] = [
  { slug: "hyderabad", label: "Hyderabad", updated: "2026-12-23" },
  { slug: "vijayawada", label: "Vijayawada", updated: "2026-12-23" },
  { slug: "visakhapatnam", label: "Visakhapatnam", updated: "2026-12-23" },
  { slug: "guntur", label: "Guntur", updated: "2026-12-23" },
];

export const INTEGRATION_PAGES: readonly DatedPage[] = [
  { slug: "indiamart", label: "IndiaMART", updated: "2026-12-23" },
  { slug: "property-portals", label: "99acres, MagicBricks and Housing.com", updated: "2026-12-23" },
  { slug: "meta-lead-ads", label: "Meta Lead Ads", updated: "2026-12-23" },
  { slug: "leadsquared", label: "LeadSquared", updated: "2026-12-23" },
  { slug: "website-forms", label: "Website forms", updated: "2026-12-23" },
  { slug: "google-calendar", label: "Google Calendar", updated: "2026-12-23" },
  { slug: "whatsapp", label: "WhatsApp", updated: "2026-12-23" },
  { slug: "razorpay", label: "Razorpay", updated: "2026-12-23" },
  { slug: "your-own-api", label: "Your own API", updated: "2026-12-23" },
  { slug: "google-sheets", label: "Google Sheets", updated: "2026-12-23" },
  { slug: "zoho-crm", label: "Zoho CRM", updated: "2026-12-23" },
  { slug: "hubspot", label: "HubSpot", updated: "2026-12-23" },
];

/**
 * PAGES BUILT AND HELD BACK. On disk, never in the sitemap or the navigation, `noindex`
 * whenever they render, and answered 404 in a production build until their flag is on.
 *
 * The compare pages wait on counsel's review of comparative advertising (gate K-3, founder
 * item 9 in the 28 Nov 2026 master plan). They name no other business (decided 28 Nov
 * 2026) and state nothing about any alternative that is not a question the reader asks
 * of it. Turning one on is this constant and nothing else: it moves the pages into the
 * sitemap through `PUBLIC_ROUTES` above, so the flag is the whole publication act.
 */
export const COMPARE_PAGES_PUBLISHED = false as boolean;

export const COMPARE_PAGES: readonly { readonly slug: string; readonly label: string }[] = [
  { slug: "human-telecaller", label: "A person on the phone" },
  { slug: "ivr", label: "A press-one phone menu" },
  { slug: "calling-software", label: "A typical AI calling tool" },
];

function datedRoutes(base: string, pages: readonly DatedPage[], what: string): PublicRoute[] {
  return pages.map((page) => ({
    path: `${base}/${page.slug}`,
    priority: 0.6,
    changeFrequency: "monthly",
    why: `${what}: ${page.label}`,
    updated: page.updated,
  }));
}

export const PUBLIC_ROUTES: readonly PublicRoute[] = [
  {
    path: "/",
    priority: 1,
    changeFrequency: "weekly",
    why: "the landing page",
  },
  {
    path: "/solutions",
    navLabel: "Solutions",
    navCovers: ["/jobs"],
    priority: 0.8,
    changeFrequency: "monthly",
    why: "what the product does, job by job",
  },
  {
    path: "/industries",
    navLabel: "Industries",
    navCovers: ["/business-types"],
    priority: 0.8,
    changeFrequency: "monthly",
    why: "the questions each trade asks, and the index of trades in depth",
  },
  {
    path: "/why-whyb-voice",
    navLabel: "Why WHYB Voice",
    priority: 0.8,
    changeFrequency: "monthly",
    why: "the argument against the alternatives, and the claims we refuse",
  },
  {
    path: "/pricing",
    navLabel: "Pricing",
    priority: 0.8,
    changeFrequency: "monthly",
    why: "the only page printing money; the rate card moves under it",
  },
  {
    path: "/roi",
    navLabel: "ROI",
    priority: 0.8,
    changeFrequency: "monthly",
    why: "the calculator a buyer drives with their own numbers",
  },
  {
    path: "/security",
    navLabel: "Security",
    navCovers: ["/trust"],
    priority: 0.8,
    changeFrequency: "monthly",
    why: "what is enforced on every dial, and where each leg of a call runs",
  },
  {
    path: "/resources",
    navLabel: "Resources",
    navCovers: ["/guides", "/integrations"],
    priority: 0.6,
    changeFrequency: "monthly",
    why: "the index into the rest of the site, plus the glossary",
  },
  {
    path: "/signup",
    priority: 0.7,
    changeFrequency: "monthly",
    why: "the header call to action, and the first form a client meets",
    host: "app",
  },
  {
    path: "/legal",
    priority: 0.4,
    changeFrequency: "yearly",
    why: "the legal index, linked from every footer",
  },
  {
    path: "/status",
    footerLabel: "Service status",
    priority: 0.3,
    changeFrequency: "daily",
    why: "the public status page (status.whybvoice.com redirects here)",
  },
  // ---- wave C, lane C5 (D-1055, D-1056) --------------------------------------------
  {
    path: "/trust",
    footerLabel: "The rules on every dial",
    priority: 0.7,
    changeFrequency: "monthly",
    why: "each compliance claim beside the mechanism that keeps it and the document behind it",
  },
  {
    path: "/at-a-glance",
    footerLabel: "At a glance",
    priority: 0.6,
    changeFrequency: "monthly",
    why: "the one-page sales sheet: what we already do, each line with where it is kept",
  },
  {
    path: "/developers",
    footerLabel: "Developers",
    priority: 0.6,
    changeFrequency: "monthly",
    why: "the public API and webhooks 0.6.1 shipped, drift-checked against the snapshot",
  },
  {
    path: "/partners",
    footerLabel: "Partners",
    priority: 0.6,
    changeFrequency: "monthly",
    why: "the partner programme and its published terms",
  },
  {
    path: "/telugu",
    footerLabel: "Telugu calls",
    priority: 0.6,
    changeFrequency: "monthly",
    why: "what an agent does in Telugu, the language the product leads with",
  },
  {
    path: "/business-types",
    footerLabel: "Business types",
    priority: 0.6,
    changeFrequency: "monthly",
    why: "the business types signup offers, each with the details its agents start with",
  },
  ...JOB_PAGES.map(
    (job): PublicRoute => ({
      path: `/jobs/${job.slug}`,
      priority: 0.6,
      changeFrequency: "monthly",
      why: `one job an agent does: ${job.label.toLowerCase()}`,
    }),
  ),
  {
    path: "/guides",
    footerLabel: "Guides",
    priority: 0.7,
    changeFrequency: "weekly",
    why: "the index of guides",
  },
  {
    path: "/integrations",
    footerLabel: "Integrations",
    priority: 0.7,
    changeFrequency: "monthly",
    why: "the index of what an agent connects to",
  },
  ...datedRoutes("/guides", GUIDE_PAGES, "a guide"),
  ...datedRoutes("/industries", TRADE_PAGES, "one trade in depth"),
  ...datedRoutes("/integrations", INTEGRATION_PAGES, "one integration"),
  ...datedRoutes("/telugu", PLACE_PAGES, "one city, and what answering its phones is like"),
  ...(COMPARE_PAGES_PUBLISHED
    ? COMPARE_PAGES.map(
        (page): PublicRoute => ({
          path: `/compare/${page.slug}`,
          priority: 0.5,
          changeFrequency: "monthly",
          why: `compared with ${page.label.toLowerCase()}`,
        }),
      )
    : []),
];

/** Every route on disk that is built but not published, for the guards that must skip it. */
export const HELD_ROUTES: readonly string[] = COMPARE_PAGES_PUBLISHED
  ? []
  : COMPARE_PAGES.map((page) => `/compare/${page.slug}`);

/**
 * URL PREFIXES NO CRAWLER MAY ENTER — read by `app/robots.ts`, and asserted against the
 * sitemap by `tests/seo.test.ts` so the two can never disagree.
 *
 * These are stated as a positive list rather than inferred from "not in PUBLIC_ROUTES",
 * because inference gets a NEW private realm wrong by default and this list gets it wrong
 * only if somebody forgets to add it — and a `Disallow` that is missing is visible in the
 * served `robots.txt`, whereas an inference that under-matched is visible nowhere.
 */
export const DISALLOWED_PREFIXES: readonly { readonly prefix: string; readonly why: string }[] = [
  {
    prefix: "/c/",
    why:
      "the client console. Every path under it carries a TENANT SLUG, which is the client " +
      "business's own identity — indexing one discloses a customer of ours to anybody who " +
      "searches, and the console needs a session to render anything in any case.",
  },
  {
    prefix: "/admin/",
    why: "the operator console: our own internal surface, and every tenant's name is in it",
  },
  {
    prefix: "/auth/",
    why: "sign-in, password reset and invitation acceptance. Nothing to index, and reset links are single-use",
  },
  {
    prefix: "/invite",
    why: "invitation acceptance — reachable only with a token that arrived by email",
  },
  {
    prefix: "/api/",
    why:
      "not a route this app serves today (the API is a separate origin), disallowed " +
      "ahead of the day it is, because a crawler that finds a JSON endpoint indexes it",
  },
];

/**
 * The client console host, for the canonical of a public page nginx serves only there
 * (`PublicRoute.host`). A constant beside `SITE_ORIGIN`, for that constant's reason.
 */
export const CLIENT_SITE_ORIGIN = "https://app.whybvoice.com";

/** An absolute URL on the client console host, for a `host: "app"` page's canonical. */
export function clientSiteUrl(path: string): string {
  if (!path.startsWith("/")) throw new Error(`clientSiteUrl expects a rooted path, got ${path}`);
  return `${CLIENT_SITE_ORIGIN}${path}`;
}

/** An absolute URL on the public site, for a canonical tag or a sitemap entry. */
export function siteUrl(path: string): string {
  if (!path.startsWith("/")) throw new Error(`siteUrl expects a rooted path, got ${path}`);
  // `/` must not become `https://whybvoice.com/` + `/`, and every other path must not
  // gain a trailing slash: a canonical URL that differs from the served URL by a slash is
  // two URLs to a search engine and one page to everybody else.
  return path === "/" ? SITE_ORIGIN : `${SITE_ORIGIN}${path}`;
}

/** Whether a path lies inside a realm no crawler may enter. */
export function isDisallowedPath(path: string): boolean {
  return DISALLOWED_PREFIXES.some(
    (entry) => path === entry.prefix.replace(/\/$/, "") || path.startsWith(entry.prefix),
  );
}
