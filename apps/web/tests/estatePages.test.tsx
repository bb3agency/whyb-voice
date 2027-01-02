import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import AtAGlancePage from "@/app/(public)/at-a-glance/page";
import BusinessTypesPage from "@/app/(public)/business-types/page";
import ComparePage, { generateMetadata as compareMetadata } from "@/app/(public)/compare/[slug]/page";
import DevelopersPage from "@/app/(public)/developers/page";
import CampaignsPage from "@/app/(public)/jobs/campaigns/page";
import LeadCallPage from "@/app/(public)/jobs/lead-call/page";
import MissedCallPage from "@/app/(public)/jobs/missed-call-call-back/page";
import ReceptionistPage from "@/app/(public)/jobs/receptionist/page";
import RemindersPage from "@/app/(public)/jobs/reminders/page";
import TeluguPage from "@/app/(public)/telugu/page";
import TrustPage from "@/app/(public)/trust/page";
import IndustriesPage from "@/app/industries/page";
import Home from "@/app/page";
import PartnersPage from "@/app/partners/page";
import sitemap from "@/app/sitemap";
import SolutionsPage from "@/app/solutions/page";
import { API_GROUPS, WEBHOOK_EVENTS } from "@/lib/developers/operations";
import { BUSINESS_TYPE_COPY } from "@/lib/marketing/businessTypes";
import { COMPARE_COPY } from "@/lib/marketing/compare";
import { COMPARE_PAGES_PUBLISHED, HELD_ROUTES, PUBLIC_ROUTES } from "@/lib/site";

import { RATE_CARD_ROUTES } from "./fixtures/rateCard";
import { noReply, stubApi } from "./harness";

/**
 * The wave C lane C5 pages (D-1055, D-1056), held to the interior pages' rules
 * (`marketingPages.test.tsx`) and to their own: no page names another business, none says
 * "workspace" (founder, 28 Nov 2026), the partner reward is never a figure the API did not
 * send, the developer list is the API snapshot, the business types are the seed, and the
 * compare pages stay held.
 */

const REPO = resolve(__dirname, "../../..");

const TERMS_UNSET = {
  "/v1/public/partner-terms": { reward_inr: null, min_first_payment_inr: "500.00" },
};

const PAGES: readonly { name: string; element: () => Promise<React.ReactElement> | React.ReactElement }[] = [
  { name: "/trust", element: () => <TrustPage /> },
  { name: "/at-a-glance", element: () => AtAGlancePage() },
  { name: "/developers", element: () => <DevelopersPage /> },
  { name: "/partners", element: () => PartnersPage() },
  { name: "/telugu", element: () => TeluguPage() },
  { name: "/business-types", element: () => BusinessTypesPage() },
  { name: "/jobs/receptionist", element: () => ReceptionistPage() },
  { name: "/jobs/missed-call-call-back", element: () => MissedCallPage() },
  { name: "/jobs/lead-call", element: () => LeadCallPage() },
  { name: "/jobs/campaigns", element: () => CampaignsPage() },
  { name: "/jobs/reminders", element: () => RemindersPage() },
];

function mainText(container: HTMLElement): string {
  const main = container.querySelector("main");
  expect(main, "no <main>").not.toBeNull();
  return main?.textContent ?? "";
}

describe("the lane C5 public pages", () => {
  it.each(PAGES)("$name is one document with the shared chrome", async ({ element }) => {
    stubApi({ ...RATE_CARD_ROUTES, ...TERMS_UNSET });
    const { container } = render(await element());
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.querySelector("header")).not.toBeNull();
    expect(container.querySelector("footer")).not.toBeNull();
    expect(mainText(container).length).toBeGreaterThan(900);
  });

  // Visitors came for what the product does for them (D-1322). The trust page keeps the subject.
  it.each([
    ...PAGES.filter(({ name }) => name !== "/trust"),
    { name: "/", element: () => Home() },
    { name: "/solutions", element: () => SolutionsPage() },
    { name: "/industries", element: () => IndustriesPage() },
  ])("$name has nobody say they are an AI or that the call is recorded", async ({ element }) => {
    stubApi({ ...RATE_CARD_ROUTES, ...TERMS_UNSET });
    const { container } = render(await element());
    const drawn = [...container.querySelectorAll("[aria-label]")].map((part) => part.getAttribute("aria-label")).join(" ");
    expect(`${mainText(container)} ${drawn}`).not.toMatch(
      /\b(is|am|are you) an AI\b(?! (agent|receptionist))|call is (being )?recorded|says so when asked/i,
    );
  });

  it.each(PAGES)("$name names no competitor, no workspace and no proof we do not have", async ({ element }) => {
    stubApi({ ...RATE_CARD_ROUTES, ...TERMS_UNSET });
    const { container } = render(await element());
    // `/trust` quotes the claims it refuses, in its own section; the bans run on the rest.
    const refusals = container.querySelector("#not-claimed")?.textContent ?? "";
    const text = mainText(container).replace(refusals, "");
    expect(text).not.toMatch(/competitor[ -]a\b/i);
    expect(text).not.toMatch(/\bworkspaces?\b/i);
    expect(text).not.toMatch(/trusted by|case study|testimonial|\d+\+?\s*(businesses|clients|customers)\b/i);
    expect(text).not.toMatch(/\b(best|leading|#1|number one|guaranteed)\b/i);
    expect(text).not.toMatch(/data stays in india|india[- ]resident/i);
  });

  it("is every page in the site map, each a page on disk", () => {
    for (const { name } of PAGES) {
      expect(PUBLIC_ROUTES.map((route) => route.path)).toContain(name);
    }
  });
});

describe("the partner page", () => {
  it("prints no amount while the founder has not set one", async () => {
    stubApi({ ...RATE_CARD_ROUTES, ...TERMS_UNSET });
    const { container } = render(await PartnersPage());
    const reward = container.querySelector("#reward")?.textContent ?? "";
    expect(reward).toMatch(/being finalised/);
    expect(reward).not.toContain("₹");
  });

  it("prints no amount when the terms cannot be read", async () => {
    stubApi({ ...RATE_CARD_ROUTES, "/v1/public/partner-terms": noReply() });
    const { container } = render(await PartnersPage());
    expect(mainText(container)).not.toContain("₹");
    // Not "being finalised": one may be published, and this answer never came.
    const reward = container.querySelector("#reward")?.textContent ?? "";
    expect(reward).toMatch(/could not be loaded/);
    expect(reward).not.toMatch(/being finalised/);
  });

  it("prints exactly the amount the API sent once it is set", async () => {
    stubApi({
      ...RATE_CARD_ROUTES,
      "/v1/public/partner-terms": { reward_inr: "750.00", min_first_payment_inr: "500.00" },
    });
    const { container } = render(await PartnersPage());
    const reward = container.querySelector("#reward")?.textContent ?? "";
    expect(reward).toContain("₹750");
    expect(reward).not.toMatch(/being finalised/);
  });
});

describe("the developers page", () => {
  it("lists exactly the operations in the public API snapshot, with their permissions", () => {
    const snapshot = JSON.parse(readFileSync(resolve(REPO, "docs/api/public-openapi.json"), "utf8")) as {
      paths: Record<string, Record<string, { "x-whyb-permission"?: string }>>;
    };
    const expected = Object.entries(snapshot.paths)
      .flatMap(([path, ops]) =>
        Object.entries(ops).map(([method, op]) => `${method.toUpperCase()} ${path} ${op["x-whyb-permission"]}`),
      )
      .sort();
    const listed = API_GROUPS.flatMap((group) =>
      group.operations.map((op) => `${op.method} ${op.path} ${op.permission}`),
    ).sort();
    expect(listed).toEqual(expected);
  });

  it("names every parameter and body field each request takes, and which are required", () => {
    // FAILS IF a developer has to guess what to send: a field the API takes and the page leaves
    // out, one the page names and the API refuses, or one it does not say is required.
    type Schema = { $ref?: string; properties?: Record<string, unknown>; required?: string[] };
    type Operation = {
      parameters?: { name: string; in: string; required?: boolean }[];
      requestBody?: { content: Record<string, { schema: Schema }> };
    };
    const snapshot = JSON.parse(readFileSync(resolve(REPO, "docs/api/public-openapi.json"), "utf8")) as {
      paths: Record<string, Record<string, Operation>>;
      components: { schemas: Record<string, Schema> };
    };
    // The document cannot mark it required without breaking its own promise of additions only
    // (`public_api/routes._IDEMPOTENCY_HEADER`); the API refuses a request without it.
    const required = (name: string, stated: boolean) => stated || name === "Idempotency-Key";
    for (const op of API_GROUPS.flatMap((group) => group.operations)) {
      const live = snapshot.paths[op.path][op.method.toLowerCase()];
      const ref = live.requestBody?.content["application/json"].schema.$ref?.split("/").pop();
      const body = ref ? snapshot.components.schemas[ref] : {};
      const taken = [
        ...(live.parameters ?? [])
          .filter((p) => p.in !== "path")
          .map((p) => `${p.in} ${p.name} ${required(p.name, p.required ?? false)}`),
        ...Object.keys(body.properties ?? {}).map((name) => `body ${name} ${body.required?.includes(name) ?? false}`),
      ].sort();
      const told = (op.inputs ?? []).map((i) => `${i.in} ${i.name} ${i.required ?? false}`).sort();
      expect({ [`${op.method} ${op.path}`]: told }).toEqual({ [`${op.method} ${op.path}`]: taken });
    }
    stubApi({});
    const { container } = render(<DevelopersPage />);
    expect(container.querySelector("#api")?.textContent).toContain("phone. Whom to call.");
  });

  it("/developers says how long an Idempotency-Key may be", () => {
    stubApi({});
    const { container } = render(<DevelopersPage />);
    expect(container.textContent).toContain("at most 255 characters");
    expect(container.textContent).toContain("idempotency_key_too_long");
  });

  it("folds the requests and the events by subject and leaves none out", () => {
    stubApi({});
    const { container } = render(<DevelopersPage />);
    const requests = [...container.querySelectorAll("#api tbody th")].map((cell) => cell.textContent);
    expect(requests).toEqual(
      API_GROUPS.flatMap((group) => group.operations.map((op) => `${op.method} ${op.path.replace("/api/v1", "")}`)),
    );
    const events = [...container.querySelectorAll("#webhooks dt")].map((term) => term.textContent ?? "");
    expect([...events].sort()).toEqual(WEBHOOK_EVENTS.map((event) => event.name).sort());
  });

  it("names every table cell for a screen reader, and draws no marks from the source", () => {
    stubApi({});
    const { container } = render(<DevelopersPage />);
    // Stacked on a phone, a row is no longer a table row to the browser unless it says so.
    const rows = [...container.querySelectorAll("#api tbody tr")];
    expect(rows.length).toBeGreaterThan(5);
    for (const row of rows) {
      expect(row.getAttribute("role")).toBe("row");
      // The request names the row; what it does and its permission are read with it.
      expect(row.querySelectorAll('[role="rowheader"]')).toHaveLength(1);
      expect(row.querySelectorAll('[role="cell"]')).toHaveLength(2);
    }
    expect(container.querySelector("#api")?.textContent).not.toContain("`");
  });

  it("lists exactly the events in WEBHOOKS.md §1.1, in order", () => {
    const doc = readFileSync(resolve(REPO, "docs/WEBHOOKS.md"), "utf8");
    const section = doc.slice(doc.indexOf("### 1.1 Event types"), doc.indexOf("### 1.2"));
    const names = [...section.matchAll(/^\| `([a-z_.]+)`/gm)].map((match) => match[1]);
    expect(WEBHOOK_EVENTS.map((event) => event.name)).toEqual(names);
  });
});

describe("the business types page", () => {
  it("is the seed's types, labels and fields, verbatim and in order", () => {
    const seed = JSON.parse(
      readFileSync(resolve(REPO, "packages/shared/src/whyb_shared/verticals.json"), "utf8"),
    ) as { types: { key: string; label: string; fields: { label: string }[] }[] };
    expect(BUSINESS_TYPE_COPY.map(({ key, label, fields }) => ({ key, label, fields }))).toEqual(
      seed.types.map((type) => ({ key: type.key, label: type.label, fields: type.fields.map((f) => f.label) })),
    );
  });
});

describe("the compare pages, held for counsel (K-3)", () => {
  it("are held: out of the site map and every sitemap entry", () => {
    expect(COMPARE_PAGES_PUBLISHED).toBe(false);
    expect(HELD_ROUTES).toHaveLength(COMPARE_COPY.length);
    const paths = PUBLIC_ROUTES.map((route) => route.path);
    const urls = sitemap().map((entry) => new URL(entry.url).pathname);
    for (const held of HELD_ROUTES) {
      expect(paths).not.toContain(held);
      expect(urls).not.toContain(held);
    }
  });

  it.each(COMPARE_COPY)("$slug is noindex while held", async ({ slug }) => {
    const meta = await compareMetadata({ params: Promise.resolve({ slug }) });
    expect(meta.robots).toEqual({ index: false, follow: false });
  });

  it.each(COMPARE_COPY)("$slug names no business and asserts nothing about the alternative", async ({ slug }) => {
    stubApi({ ...RATE_CARD_ROUTES });
    const { container } = render(await ComparePage({ params: Promise.resolve({ slug }) }));
    const text = mainText(container);
    expect(text).toMatch(/Draft for review/);
    expect(text).not.toMatch(/competitor[ -]a\b|bolna|exotel/i);
    expect(text).toMatch(/to be checked again by/);
    // Every cell about the alternative is a question.
    for (const row of COMPARE_COPY.find((page) => page.slug === slug)?.rows ?? []) {
      expect(row.ask.trim().endsWith("?"), row.ask).toBe(true);
    }
  });
});
