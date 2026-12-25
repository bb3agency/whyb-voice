import type { Metadata } from "next";

import { Chapter } from "@/components/marketing/home/band";
import { TITLE } from "@/components/marketing/home/frame";
import { KeptList, WorkedMonthBand, type Kept } from "@/components/marketing/estate/blocks";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { AnswerScene } from "@/components/marketing/scenes/scenes";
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
    claim: "Pay for talk time",
    how: "Your credit is prepaid and used by the minute on calls. A call nobody answers costs nothing.",
    source: { href: "/pricing", label: "All prices" },
  },
  { claim: "No GST on top", how: GST_STATUS_SENTENCE, source: { href: "/legal/terms#gst", label: "GST" } },
  {
    claim: "Automatic top-ups",
    how: "Switch on Auto top-up and your balance is topped up when it runs low.",
  },
  {
    claim: "What each result cost",
    how:
      "Your billing screen shows what each answered call, interested lead and goal result cost, over " +
      "the last 7 or 30 days.",
  },
  {
    claim: "Refund for a mistaken top-up",
    how: "Up to the part you have not spent, if you ask within 30 days.",
    source: { href: "/legal/refunds#refundable", label: "What we refund" },
  },
];

const CALLING: readonly Kept[] = [
  {
    claim: "Keep your existing number",
    how: "Forward your business number to your agent. Callers use the number they already know.",
  },
  {
    claim: "Do-not-call checked before every call",
    how: "Someone who asks on a call to be left alone is added at once.",
    source: { href: "/trust#who-is-called", label: "How it works" },
  },
  {
    claim: "Seven actions during a call",
    how:
      "Look up who is calling, book into your calendar, send a WhatsApp, send a payment link, " +
      "write to a spreadsheet, update your CRM, or call your own system.",
    source: { href: "/solutions", label: "The jobs it does" },
  },
];

const DATA: readonly Kept[] = [
  {
    claim: "A consent record for every number",
    how: "Each permission given, declined or withdrawn is logged, and nothing can edit the log.",
    source: { href: "/legal/privacy#retention", label: "How long it is kept" },
  },
  {
    claim: "Delete a person’s data",
    how: "Do it from your dashboard when they ask, and get a certificate of what was destroyed and when.",
    source: { href: "/legal/privacy#rights", label: "Rights" },
  },
  {
    claim: "How long data is kept",
    how: "Recordings for 90 days by default. Transcripts are anonymised after a year.",
    source: { href: "/legal/privacy#retention", label: "Retention" },
  },
  {
    claim: "Every kind of vendor is listed",
    how: "What each kind receives and where, with a named list on request.",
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
    claim: "Signed webhooks",
    how: "Your system can prove each message came from us. One request stops sending to a destination.",
    source: { href: "/developers#webhooks", label: "Webhooks" },
  },
  {
    claim: "Safe retries",
    how: "Each request to place a call or send a lead has its own key, so sending it twice counts once.",
    source: { href: "/developers#conventions", label: "Conventions" },
  },
  {
    claim: "Errors you can act on",
    how: "Each refusal says what went wrong and what to do next, in a form your code can read.",
    source: { href: "/developers#conventions", label: "Conventions" },
  },
  {
    claim: "Send leads in",
    how: "They go through your own lead source, so its field mapping and consent rule apply.",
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
        title="WHYB Voice at a glance"
        lede="Everything here works today."
        scene={<AnswerScene />}
        light="sunrise"
      />
      <Chapter>
        <div className={`grid grid-cols-1 gap-x-10 gap-y-12 py-12 sm:py-16 lg:grid-cols-2 lg:gap-y-16 lg:py-20 print:grid-cols-2 print:gap-x-8 print:gap-y-5 print:py-5 ${SHEET}`}>
          <Part id="paying" title="What you pay" items={PAYING} />
          <Part id="calling" title="How calls work" items={CALLING} />
          <Part id="data" title="What is kept" items={DATA} />
          <Part id="building" title="For developers" items={BUILDING} />
        </div>
      </Chapter>
      <WorkedMonthBand card={card} />
      <ClosingCta
        line="Try it on your own calls"
        body="Check anything on this page from your own account."
      />
    </MarketingPage>
  );
}
