import type { Metadata } from "next";

import { Chapter } from "@/components/marketing/home/band";
import { TITLE } from "@/components/marketing/home/frame";
import { KeptList, WorkedMonthBand, type Kept } from "@/components/marketing/estate/blocks";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { PageHero } from "@/components/marketing/why/pageHero";
import { fetchPublicRateCard } from "@/lib/api/rateCard";
import { GST_STATUS_SENTENCE } from "@/lib/gstStatus";
import { publicPageMetadata } from "@/lib/seo/metadata";

/**
 * `/at-a-glance` — the one-page sales sheet (master plan W11.7, D-1056): what the product
 * already does that a buyer should hear, each line with where it is kept. Every line was
 * checked against the code it rests on:
 *
 * - per-minute prepaid, an unanswered call costs nothing: `lib/workedMonth.WORKED_MONTH_CAVEAT`;
 * - no GST: `lib/gstStatus.GST_STATUS_SENTENCE` (the one sentence, imported, never retyped);
 * - auto-recharge: `billing/auto_recharge_routes`; cost per result: `billing/CostPerResult`
 *   (D-944); the mistaken top-up refund: `/legal/refunds` §3;
 * - your own number forwarded to an agent: `apps/api/forwarding` (D-746);
 * - the seven in-call actions: `actions/models.ACTION_KINDS` (D-700);
 * - signed webhooks, required idempotency, problem+json errors: `docs/WEBHOOKS.md` §1.4,
 *   `public_api/routes.py`, `core/errors.py`.
 *
 * Left off because nothing in the tree establishes them for a public line: a number of calls
 * at once included in the price, and integrations built by the assistant.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/at-a-glance",
  title: "WHYB Voice at a glance",
  description:
    "What WHYB Voice already does, on one page: how you pay, who is called, what happens to " +
    "the data, and what a developer gets. Each line says where it is kept.",
});

const PAYING: readonly Kept[] = [
  {
    claim: "You pay for minutes of talk",
    how:
      "Prepaid credit, spent by the minute your agents are on a call. A call nobody answers " +
      "costs nothing.",
    source: { href: "/pricing", label: "The rate card" },
  },
  { claim: "No GST on top", how: GST_STATUS_SENTENCE, source: { href: "/legal/terms#gst", label: "GST" } },
  {
    claim: "Top-ups on autopilot, if you want them",
    how: "Switch on Auto top-up and the balance is topped up when it runs low.",
  },
  {
    claim: "What each result cost",
    how:
      "Your billing screen divides what you spent by answered calls, interested leads and the " +
      "results you chose as your goal, over the last 7 or 30 days.",
  },
  {
    claim: "A mistaken top-up comes back",
    how: "Up to the part you have not spent, if you ask within 30 days.",
    source: { href: "/legal/refunds#refundable", label: "What we refund" },
  },
];

const CALLING: readonly Kept[] = [
  {
    claim: "Keep the number your customers know",
    how: "Forward your existing business number to your agent; callers ring the number they always have.",
  },
  {
    claim: "Do-not-call on every way a call goes out",
    how: "One check before every dial, and an opt-out said on a call is added at once.",
    source: { href: "/trust#who-is-called", label: "How it is kept" },
  },
  {
    claim: "Seven things an agent can do during a call",
    how:
      "Look up who is calling, book into your calendar, send a WhatsApp, send a payment link, " +
      "write to a spreadsheet, update your CRM, or call your own system.",
    source: { href: "/solutions", label: "The jobs it does" },
  },
];

const DATA: readonly Kept[] = [
  {
    claim: "A consent record for every number",
    how: "Each permission given, declined or withdrawn is written to a log nothing can edit afterwards.",
    source: { href: "/legal/privacy#retention", label: "How long it is kept" },
  },
  {
    claim: "Erasure from your own dashboard",
    how: "Delete a person when they ask, and receive a certificate of what was destroyed and when.",
    source: { href: "/legal/privacy#rights", label: "Rights" },
  },
  {
    claim: "Limits on how long anything is kept",
    how: "Recordings for 90 days by default, transcripts anonymised after a year.",
    source: { href: "/legal/privacy#retention", label: "Retention" },
  },
  {
    claim: "Every kind of vendor is published",
    how: "What each kind receives and where, before you sign, with a named list on request.",
    source: { href: "/legal/subprocessors", label: "Sub-processors" },
  },
  {
    claim: "A public status page",
    how: "Whether calls, numbers and the dashboard are working right now.",
    source: { href: "/status", label: "Status" },
  },
];

const BUILDING: readonly Kept[] = [
  {
    claim: "Messages to your systems, signed",
    how:
      "Each one is signed, so your system can prove it came from us. Stop sending to a " +
      "destination with one request.",
    source: { href: "/developers#webhooks", label: "Webhooks" },
  },
  {
    claim: "Retries that cannot ring twice",
    how: "Placing a call or sending a lead carries a key of its own, so the same request sent twice counts once.",
    source: { href: "/developers#conventions", label: "Conventions" },
  },
  {
    claim: "Errors you can act on",
    how: "Every refusal says what went wrong, in a form your developer’s code can read, and what to do next.",
    source: { href: "/developers#conventions", label: "Conventions" },
  },
  {
    claim: "Leads in, with consent kept",
    how: "Leads you send go through your own lead source, so its field mapping and consent rule apply.",
    source: { href: "/developers#api", label: "The API" },
  },
];

/**
 * On paper nothing can be opened, so every folded line is printed whole and its mark is left off.
 * `details` keeps its closed words out of layout; only its own pseudo-element can bring them back.
 */
const SHEET =
  "print:[&_summary]:min-h-0 print:[&_summary]:pt-1.5 print:[&_summary]:pb-0 print:[&_:is(summary_h3,details>div)]:text-sm print:[&_details>div]:pb-1.5";

function Part({ id, title, items }: { id: string; title: string; items: readonly Kept[] }) {
  return (
    <section id={id} className="scroll-mt-24">
      <h2 className={`${TITLE} print:text-xl`}>{title}</h2>
      <KeptList items={items} />
    </section>
  );
}

export default async function AtAGlancePage() {
  const card = await fetchPublicRateCard();
  return (
    <MarketingPage>
      <PageHero
        title="What you get, on one page"
        lede="Everything below works today, and each line says where it is kept or written down."
      />
      <Chapter>
        <div className={`grid grid-cols-1 gap-x-10 gap-y-12 py-12 sm:py-16 lg:grid-cols-2 lg:gap-y-16 lg:py-20 print:grid-cols-2 print:gap-x-8 print:gap-y-5 print:py-5 ${SHEET}`}>
          <Part id="paying" title="A bill that follows the calls" items={PAYING} />
          <Part id="calling" title="Who is called, and how" items={CALLING} />
          <Part id="data" title="What is kept, and for how long" items={DATA} />
          <Part id="building" title="For whoever connects your systems" items={BUILDING} />
        </div>
      </Chapter>
      <WorkedMonthBand card={card} />
      <ClosingCta
        line="Try it on your own calls first"
        body="Check any line on this page against your own account before you put a customer on it."
      />
    </MarketingPage>
  );
}
