import type { Metadata } from "next";
import Link from "next/link";

import { contentShareImage, publicPageMetadata } from "@/lib/seo/metadata";

import { Details, type Detail } from "@/components/marketing/details";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { OpenFromHash } from "@/components/marketing/openFromHash";
import { ClosingCta, MarketingPage, PILL_LINK } from "@/components/marketing/pageShell";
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
    question: "What does it do?",
    pages: [
      { href: "/solutions", title: "The six jobs" },
      { href: "/jobs/receptionist", title: "Answering your phone" },
      { href: "/integrations", title: "What it connects to" },
    ],
  },
  {
    question: "Is it for my business?",
    pages: [
      { href: "/industries", title: "In your trade" },
      { href: "/business-types", title: "Kinds of business" },
      { href: "/telugu", title: "Calls in Telugu" },
    ],
  },
  {
    question: "What will it cost?",
    pages: [
      { href: "/pricing", title: "The price of a minute" },
      { href: "/roi", title: "With your own numbers" },
      { href: "/why-whyb-voice", title: "Why not just hire" },
    ],
  },
  {
    question: "Is it safe, and legal?",
    pages: [
      { href: "/security", title: "Your customers’ data" },
      { href: "/trust", title: "The rules on every dial" },
      { href: "/guides", title: "Guides to the rules" },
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
      "One configured AI that answers or makes calls for you. A business can have several " +
      "— a receptionist for the main line and a separate one that works a list, for " +
      "instance — each with its own main language, its own opening line and its own questions.",
  },
  {
    term: "Your columns",
    detail:
      "The list of things you said you needed to know from every caller. It is the single " +
      "most important thing you set up: it becomes the columns of your leads list, the " +
      "headings of the spreadsheet you download, and the fields sent to your CRM.",
  },
  {
    term: "Lead status",
    detail:
      "How interested somebody turned out to be: new, contacted, interested, hot, won or " +
      "lost. A fixed set rather than free text, so two people reading the same list read " +
      "the same thing.",
  },
  {
    term: "Campaign",
    detail:
      "A list of numbers the agent works through, with the times it may run. It is a draft " +
      "until a person launches it, it can be paused, and somebody who does not answer is " +
      "tried again rather than lost.",
  },
  {
    term: "Calling check",
    detail:
      // The refusals named here are `compliance/service.check_dispatch`'s own items,
      // including 2c (`compliance/kyc.py`, `compliance/outbound_pledge.py`) and `compliance/autodialer.py`. A glossary
      // entry that lists some of them reads as the whole list.
      "The check that runs before a campaign may start and before every dial. It is what " +
      "refuses a call outside 9am–9pm, a number on your do-not-call list, an account " +
      "whose business identity we have not verified, an account whose owner has not " +
      "accepted the current no-cold-calls pledge, and a number the owner has not confirmed " +
      "as one your agents call from. It is not a warning; the dial does not happen.",
  },
  {
    term: "Do-not-call list",
    detail:
      "Numbers that must not be rung. Yours, checked before every call. You can add " +
      "numbers and remove ones you added. A caller’s own request stays, unless the " +
      "account’s owner restores the number and says why: it was put down by mistake, or the " +
      "person has since asked to be called.",
  },
  {
    term: "Registration (DLT)",
    detail:
      "The register of commercial callers that India’s telecom access providers run, for " +
      "businesses and for the telemarketers who place calls for them. The product does " +
      "not ask for a DLT registration before your agent calls out: it asks for a " +
      "verified business identity, an accepted no-cold-calls pledge and your confirmation of " +
      "the numbers your agents call from. Inbound " +
      "answering is not affected. What the obligation itself is belongs in the terms " +
      "rather than in a paragraph here.",
  },
  {
    // The address other pages and bookmarks may hold is the word's older spelling.
    id: "term-callback",
    term: "Call-back",
    detail:
      "A time a caller asked to be rung back at, booked by the agent during the call. It " +
      "is dialled at that time. If it cannot be placed it is closed with a reason you can read " +
      "instead of retrying quietly for ever.",
  },
  {
    term: "Key moments",
    detail:
      "Timestamps into a recording — where the slot was agreed, where a number was given, " +
      "where somebody asked to be removed — worked out once after the call so that " +
      "jumping to the right second costs nothing.",
  },
  {
    term: "Redacted transcript",
    detail:
      "What a transcript looks like by default: numbers, IDs and card details stripped " +
      "out. Reading the raw text takes a specific role and writes an audit entry naming " +
      "who read it.",
  },
  {
    term: "Publishing",
    detail:
      "The moment a change to the agent itself — a different opening line, an edited " +
      "question list — reaches live calls. An answer you add does not wait for it: that " +
      "goes live once it has been read. The honest answers about being an AI and about " +
      "recording are attached above your script every time you publish.",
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
      "Prepaid balance, if your account runs that way, with the ledger it came out of. " +
      "You buy it in packs. What a minute costs on each of the two voices when you buy is " +
      "fixed for the life of that credit: a later change to our price list cannot " +
      `reprice credit you already own. It is spent oldest purchase first.${term} When it runs out, ` +
      "calling stops both ways: nothing goes out, and your " +
      "agents stop answering incoming calls until you top up. We email the account owner " +
      "before it happens. A call already in progress can take it a little below zero, " +
      "and the next top-up settles that before it opens new credit.",
  },
  {
    /*
     * THE VOCABULARY D-547 ADDED, and the one word on this page a buyer will meet on their
     * first invoice without meeting it anywhere else. Two things have to be said together
     * or the entry misleads: neither voice is a degraded tier (`billing/rates.py` — the
     * old premium/value ladder was withdrawn; these are two vendors at two prices), and
     * the choice is NOT the client's (D-21: which voice reads Telugu well is an ear test,
     * so the picker is mounted in the admin realm only and the agent panel says so
     * outright). The register is the console's own — "your account manager moves it".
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
      "Which of two voices an agent speaks with. Neither is a cut-down version of the " +
      "other — what you hear in a demo is what a customer hears at three in the morning — " +
      "but one costs more a minute than the other, so it shows on your bill. It is set " +
      "per agent rather than for the whole account, and you choose it yourself on each " +
      "agent’s own screen. Both are named, with their rates, on the price list.",
  },
  {
    // The address other pages and bookmarks may hold is the older name.
    id: "term-spend-cap",
    term: "Spending limit",
    detail:
      "A limit on what an account may use in a month, in minutes or in rupees. There are two — one on your " +
      "plan that your staff cannot raise, and one you set yourself which may be as " +
      "low as you like, including zero. The stricter of the pair applies. Outgoing calls stop at " +
      "it; incoming calls are still answered.",
  },
  {
    term: "Quality report",
    detail:
      "A monthly report on your own agent, in your dashboard, beside the calls it was " +
      "scored on. It is allowed to say bad news: where too few calls were scored to " +
      "support a figure it prints the count instead of a percentage, and the fields your " +
      "agent does not fill reliably are listed by their own labels.",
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
        lede="No case studies here. This is a map of the site and what our words mean."
        scene={<WordsScene />}
      />

      <Chapter>
        <Band id="reading" title="What do you want to know?">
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

        <Band id="glossary" title="The words we use, in plain language">
          <OpenFromHash />
          <div className="mt-6 grid grid-cols-1 gap-x-10 lg:grid-cols-2 lg:items-start">
            <Details items={first} />
            <Details items={second} className="border-dashed border-ink/20 max-lg:border-t" />
          </div>
        </Band>

        <Band id="documents" title="Our documents, in full">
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

      <ClosingCta line="Still have a question?" body="Write to us, or have an agent ring your own phone." />
    </MarketingPage>
  );
}
