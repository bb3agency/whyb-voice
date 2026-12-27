import type { Metadata } from "next";
import Link from "next/link";

import { contentShareImage, publicPageMetadata } from "@/lib/seo/metadata";

import { Details, type Detail } from "@/components/marketing/details";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { OpenFromHash } from "@/components/marketing/openFromHash";
import { PILL_LINK } from "@/components/marketing/classes";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { WordsScene } from "@/components/marketing/scenes/referenceScenes";
import { PageHero } from "@/components/marketing/why/pageHero";
import { fetchPublicRateCard } from "@/lib/api/rateCard";
import { LEGAL_DOCUMENTS } from "@/lib/legal";
import { HUBS } from "@/lib/marketing/hubs";

/** As many columns as the words fit, up to the four there are, so larger text gets fewer. */
const FIT_COLUMNS = "grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))]";

/** One page in the map: a name to tap, a thumb high. */
const DOOR =
  "flex min-h-11 items-center rounded-sm py-2.5 text-lg leading-6 text-pretty text-ink underline-offset-4 transition-colors duration-(--duration-fast) ease-out hover:text-brand-strong hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong";

const HUB = HUBS["/resources"];

/**
 * `/resources` — where to read next, and what the words mean.
 *
 * ## WHY THIS IS NOT A BLOG, A WHITEPAPER SHELF OR A CASE-STUDY LIBRARY
 *
 * Because there is nothing to put on one. There is no client in production, so there are no
 * case studies; there is no measured benchmark, so there is no whitepaper; and a "Resources"
 * page carrying three placeholder cards is worse than no page at all — it is the empty-stub
 * defect with a nicer border. The founder's decision of 5 Sep 2026 rules the proof section
 * out entirely for the same reason, and that decision binds here.
 *
 * What a first-time buyer in this market genuinely lacks is not content marketing. It is
 * (a) a map of what is worth reading on this site and (b) a plain-language glossary,
 * because this product sits at the intersection of three vocabularies — telecom regulation,
 * CRM software and AI — and a clinic owner has no reason to know any of them. So this page
 * is those two things and nothing else.
 *
 * ## The glossary defines OUR vocabulary, never the law
 *
 * Every entry describes something in this product: a thing a client configures, a state a
 * record can be in, or a control they operate. Where a term is really a REGULATORY one —
 * the registrations outbound calling requires, what the calling-hours rule is grounded in —
 * the entry says what the PRODUCT does about it and points at the legal documents, which
 * are the instruments. A marketing page paraphrasing a TRAI obligation is exactly the
 * unverified claim hard rule 11 exists to stop, and it would be the first thing a
 * regulator's reader found.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/resources",
  title: "AI calling words, explained simply — WHYB Voice",
  description: HUB.description,
  image: contentShareImage("/resources", HUB.heading),
});

/** The pages of the site, under the question that brings somebody to them. */
const DOORS: readonly { question: string; pages: readonly { href: string; title: string }[] }[] = [
  {
    question: "What it does",
    pages: [
      { href: "/solutions", title: "The six jobs" },
      { href: "/jobs/receptionist", title: "Answers your phone" },
      { href: "/integrations", title: "Tools it connects to" },
    ],
  },
  {
    question: "For your business",
    pages: [
      { href: "/industries", title: "Industries" },
      { href: "/business-types", title: "Kinds of business" },
      { href: "/telugu", title: "Calls in Telugu" },
    ],
  },
  {
    question: "What it costs",
    pages: [
      { href: "/pricing", title: "Price of a minute" },
      { href: "/roi", title: "Compare with hiring" },
      { href: "/why-whyb-voice", title: "AI agent or telecaller" },
    ],
  },
  {
    question: "Safety and rules",
    pages: [
      { href: "/security", title: "How we protect your data" },
      { href: "/trust", title: "Rules on every call" },
      { href: "/guides", title: "Guides to calling rules" },
    ],
  },
];

/**
 * The words this product uses, in plain language.
 *
 * Each is a thing in the product. The two regulatory-adjacent entries deliberately describe
 * the PRODUCT's behaviour and route to the documents rather than paraphrasing a rule.
 */
interface Entry {
  /** Its anchor, when that is not made from the term. */
  readonly id?: string;
  readonly term: string;
  readonly detail: string;
}

/** @param term The sentence on how long credit lasts, with its leading space, or nothing. */
const glossary = (term: string): readonly Entry[] => [
  {
    term: "Agent",
    detail:
      "One AI that answers or makes calls for you. You can have several, each with its own main " +
      "language, opening line and questions.",
  },
  {
    term: "Your columns",
    detail:
      "The details you want from every caller. They become the columns of your leads list and " +
      "your spreadsheet, and the fields sent to your CRM.",
  },
  {
    term: "Lead status",
    detail: "How interested a lead is: new, contacted, interested, hot, won or lost.",
  },
  {
    term: "Campaign",
    detail:
      "A list of numbers the agent calls, with the times it may run. It starts when a person " +
      "launches it, and it can be paused.",
  },
  {
    term: "Calling check",
    detail:
      // The refusals named here are `compliance/service.check_dispatch`'s own items,
      // including 2c (`compliance/kyc.py`, `compliance/outbound_pledge.py`) and `compliance/autodialer.py`. A glossary
      // entry that lists some of them reads as the whole list.
      "It runs before a campaign starts and before every outgoing call. It refuses a call outside " +
      "9am–9pm, to a number on your do-not-call list, from an account whose business we have not " +
      "verified or whose owner has not accepted the current no-cold-calls pledge, or from a number " +
      "the owner has not confirmed.",
  },
  {
    term: "Do-not-call list",
    detail:
      "Numbers your agents must not call. You can remove a number you added. A caller’s own " +
      "request stays, unless the account’s owner restores the number and says why: it was put " +
      "down by mistake, or the person has since asked to be called.",
  },
  {
    term: "Registration (DLT)",
    detail:
      "The register of commercial callers that India’s telecom access providers run, for " +
      "businesses and the telemarketers who call for them. We do not ask for a DLT registration " +
      "before your agent calls out. Your obligations are in the terms.",
  },
  {
    // The address other pages and bookmarks may hold is the word's older spelling.
    id: "term-callback",
    term: "Call-back",
    detail:
      "A call at the time a caller asked for, booked during their call. If it cannot be placed, it " +
      "is closed with a reason you can read.",
  },
  {
    term: "Key moments",
    detail:
      "Points in a recording you can jump to, such as where a time was agreed or a number was given.",
  },
  {
    term: "Redacted transcript",
    detail:
      "A transcript with numbers, IDs and card details hidden, as it shows by default. Reading " +
      "the full text takes a specific role, and we record who read it.",
  },
  {
    term: "Publishing",
    detail:
      "When a change to the agent itself, such as its opening line or questions, reaches live " +
      "calls. An answer you add goes live on its own once it has been read.",
  },
  {
    /*
     * THE THREE THINGS A BUYER IS MOST LIKELY TO BE SURPRISED BY, which an entry about a
     * balance running out leaves out (D-547):
     * credit is bought in PACKS and each purchase freezes the two rates it was sold at for
     * the life of that credit (`apps/api/billing/lots.py`, rates with no UPDATE path),
     * spent oldest purchase first; it has a term, after which what is
     * left lapses (Terms 6.1 revision 19, D-840; `billing/credit_expiry.py`; credit bought
     * before 27 Oct 2026 has no term); and a call already running can take the balance slightly
     * below zero, which the next top-up clears before it opens new credit
     * (`billing/lots.py:526-531`). Terms 6.1 states the same promise in the founder's
     * approved words, so this is the plain-language twin of a term rather than a new claim.
     *
     * The term is the rate card's own, as on `/pricing`, and without a card it is not stated.
     * No rate and no voice's name: those are `/pricing`'s to say.
     */
    // The address other pages and bookmarks may hold is the older name.
    id: "term-wallet-and-credits",
    term: "Calling credit",
    detail:
      "Your prepaid balance, bought in packs. What a minute costs on each of the two voices when " +
      `you buy is fixed for the life of that credit. It is spent oldest purchase first.${term} When it ` +
      "runs out, nothing goes out and your agents stop answering incoming calls until you top up. " +
      "A call already in progress can take it a little below zero, and the next top-up settles " +
      "that before it opens new credit.",
  },
  {
    /*
     * Neither voice may be called the lesser one: they are two vendors at two prices
     * (`billing/rates.py`), not a full tier and a cut-down one.
     *
     * THE TWO NAMES ARE NOT WRITTEN HERE. They are the API's words, carried on the rate
     * card (`VOICE_TIER_LABELS`), so this points at the page that shows the card rather than
     * holding a second copy that could go stale silently.
     */
    term: "Voice quality",
    detail:
      // The client sets the voice themselves, never "tell your account manager":
      // `PATCH /v1/agents/{agent_id}/voice` is a client-realm door with `agents:write` on
      // `owner` and `staff` (D-586), and the picker is at
      // `app/c/[slug]/agents/panels/delivery.tsx`. That sentence had five copies across the
      // client-facing roots; `tests/voiceChoiceIsTheClients.test.ts` reads all five.
      "Which of two voices an agent speaks with. One costs more a minute than the other. It is set " +
      "per agent, and you choose it yourself on the agent’s own screen.",
  },
  {
    // The address other pages and bookmarks may hold is the older name.
    id: "term-spend-cap",
    term: "Spending limit",
    detail:
      "A monthly limit in minutes or rupees. Your plan has one, you can set your own, and the " +
      "stricter applies. Outgoing calls stop at it, and incoming calls are still answered.",
  },
  {
    term: "Quality report",
    detail:
      "A monthly report on your agent, beside the calls it was scored on. It lists the details your " +
      "agent does not fill reliably.",
  },
];

/** A glossary entry's anchor, so a link can open the word it means. */
function termId({ id, term }: Pick<Entry, "id" | "term">): string {
  return id ?? `term-${term
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}`;
}

/** The glossary in two columns, read down the first and then the second. */
function columns(terms: readonly Entry[]): readonly (readonly Detail[])[] {
  const rows = terms.map(
    ({ id, term, detail }): Detail => ({
      key: term,
      name: (
        <span id={termId({ id, term })} className="scroll-mt-28">
          {term}
        </span>
      ),
      words: <p>{detail}</p>,
    }),
  );
  const half = Math.ceil(rows.length / 2);
  return [rows.slice(0, half), rows.slice(half)];
}

export default async function ResourcesPage() {
  const months = (await fetchPublicRateCard())?.credit_expiry_months;
  const [first = [], second = []] = columns(
    glossary(
      months ? ` It lasts ${months} ${months === 1 ? "month" : "months"} from the day you buy it: any still unused then lapses.` : "",
    ),
  );
  return (
    <MarketingPage>
      <PageHero
        title={HUB.heading}
        lede="Start here, or look up a word."
        scene={<WordsScene />}
        light="sea"
      />

      <Chapter>
        <Band id="reading" title="Start here">
          <div className={`${HOME.contentGap} grid ${FIT_COLUMNS} gap-x-6 gap-y-8 lg:gap-x-10`}>
            {DOORS.map(({ question, pages }) => (
              <div key={question}>
                <h3 className="text-base leading-6 text-pretty text-ink-muted">{question}</h3>
                <ul className="mt-2 divide-y divide-dashed divide-ink/20">
                  {pages.map(({ href, title }) => (
                    <li key={href}>
                      <Link href={href} className={DOOR}>
                        {title}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Band>

        <Band id="glossary" title="Words we use">
          <OpenFromHash />
          <div className="mt-6 grid grid-cols-1 gap-x-10 lg:grid-cols-2 lg:items-start">
            <Details items={first} />
            <Details items={second} className="border-dashed border-ink/20 max-lg:border-t" />
          </div>
        </Band>

        <Band id="documents" title="Legal documents">
          <ul className="mt-6 flex flex-wrap gap-1.5">
            {LEGAL_DOCUMENTS.map((doc) => (
              <li key={doc.slug}>
                <Link href={`/legal/${doc.slug}`} className={PILL_LINK}>
                  {doc.shortTitle}
                </Link>
              </li>
            ))}
          </ul>
        </Band>
      </Chapter>

      <ClosingCta line="Still have a question?" body="Write to us, or have an agent call your own phone." />
    </MarketingPage>
  );
}
