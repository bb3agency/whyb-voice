import type { Metadata } from "next";

import { publicPageMetadata } from "@/lib/seo/metadata";

import { fetchPublicRateCard, headlineVoice, tierLabel } from "@/lib/api/rateCard";
import Link from "next/link";

import { Reveal } from "@/components/marketing/motion";
import { RoiConsoleMock } from "@/components/marketing/roi/consoleMockups";
import {
  ClosingCta,
  Eyebrow,
  INLINE_LINK,
  MarketingPage,
  SECTION,
  SECTION_LEDE,
  SECTION_TITLE,
  SHELL,
} from "@/components/marketing/pageShell";
import { PageHero } from "@/components/marketing/why/pageHero";
import { RoiCalculator } from "@/components/marketing/roiCalculator";

/**
 * `/roi` — the calculator, with the working one click away and nothing said twice.
 *
 * ## ONE CALCULATOR, NOT TWO
 *
 * `RoiCalculator` is imported, not forked. Two implementations of an arithmetic argument is
 * the worst possible instance of CLAUDE.md's "one way per problem" rule: the copies would
 * agree on the day they were written and disagree by the time anybody noticed, and the
 * disagreement would be about money on a public page. `lib/roi.ts` holds the model; both
 * pages render the same component over it, and `tests/roi.test.ts` scores the model itself.
 *
 * ## THE METHODOLOGY IS THE CALCULATOR'S OWN DISCLOSURE, NOT A SECOND COPY ON THE PAGE
 *
 * This page used to restate the whole model in a seven-row `<dl>` under "The working" —
 * the WHYB Voice side, headcount, loaded cost, what is left out, hours covered, the
 * two-stage mode and rounding. Every one of those is already written, at greater length
 * and with the live figures in it, inside `RoiCalculator`'s own "How we calculate this,
 * and where the numbers come from" disclosure, one screen above it. That is UX-DOCTRINE
 * §5's "two spellings of one fact is a defect" on a public page, and the duplicate was
 * ~490 words of the ~1,190 this page rendered. It is deleted rather than trimmed: the
 * disclosure is on this page, closed, one click away, and nothing was lost.
 *
 * The one sentence that did NOT survive as a duplicate is the benchmark caveat — the
 * calculator carries it inside two closed disclosures, so it moved UP, verbatim, into the
 * calculator section's own intro where a reader meets it without opening anything.
 *
 * ## The honesty rules this page inherits
 *
 * - **No borrowed conversion statistic.** Every figure this play is usually sold with
 *   traces to a source this repository could not read (hard rule 11;
 *   `docs/POSITIONING-QUALIFICATION-LAYER.md` names each one and why it was refused).
 * - **The benchmarks are ILLUSTRATIVE and adjustable**, and are labelled so in the tool.
 *   They are relayed industry figures for the telecalling role, not measurements we took.
 * - **The one real price is ours**: what a minute costs on each of the two voices, fetched
 *   from the rate card at request time and used as the WHYB Voice side of the comparison.
 *
 * ## The page around the calculator
 *
 * The calculator is not edited here (the homepage renders the same component). The lede
 * names what a reader types and what comes back, in words rather than in boxes that look
 * like fields; and a console mockup after it shows where those minutes and leads live once
 * the product runs. The mockup draws no rupee amount — the calculator's figures are the
 * only priced ones here.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/roi",
  title: "AI telecaller cost calculator — WHYB Voice",
  description:
    "Compare WHYB Voice against hiring telecallers with your own numbers, with every " +
    "assumption on both sides exposed — including the branches where the comparison " +
    "goes against us.",
});

/** The three branches in which the tool argues against us. */
const AGAINST: readonly { term: string; detail: string }[] = [
  {
    term: "When the running costs come out close",
    detail:
      "At low volume a small team can match the running cost, and the verdict says so " +
      "rather than rounding in our favour.",
  },
  {
    term: "When the call is a sales conversation",
    detail:
      "Past about four minutes, the alternative to a closer is not a cheaper closer. The " +
      "tool names that rather than quietly showing a losing number, and points at the " +
      "comparison that is like-for-like.",
  },
  {
    term: "When screening first costs more",
    detail:
      "Set the share worth a salesperson’s time to everyone and a first call has nobody to " +
      "filter out. The tool says that it costs more a month, not less.",
  },
];

export default async function RoiPage() {
  // Same fetch as the homepage and for the same reason (D-545). Deliberately NOT hoisted
  // into a shared helper: it is one awaited call, and a wrapper whose whole body is
  // `await fetchPublicRateCard()` would be indirection with nothing inside it.
  const rateCard = await fetchPublicRateCard();
  // The voice an agent can be put on today, named by the card (the calculator opens there).
  const offeredVoice = rateCard === null ? null : tierLabel(rateCard, headlineVoice(rateCard));

  return (
    <MarketingPage>
      <PageHero
        label="ROI"
        title="Do the maths against hiring, with your own numbers"
        lede="Type your calls a day, how long a call lasts and what one telecaller costs you. You get a month with telecallers and a month with WHYB Voice, side by side."
      />

      {/* --- The calculator ------------------------------------------------------ */}
      <section id="calculator" className="scroll-mt-28">
        <div className={`${SHELL} ${SECTION}`}>
          <Eyebrow>The comparison</Eyebrow>
          <h2 className={`mt-4 ${SECTION_TITLE}`}>Put your own volumes in</h2>
          <p className={SECTION_LEDE}>
            Your numbers stay on this page. The starting figures are general industry
            figures for the job in Andhra Pradesh and Telangana — not measurements we have
            taken, and not promises — and you can change every one of them.
          </p>
          <RoiCalculator rateCard={rateCard} />
        </div>
      </section>

      {/* --- Where it argues against us ------------------------------------------ */}
      <section id="against" className="scroll-mt-28 border-t border-line bg-surface">
        <div className={`${SHELL} ${SECTION}`}>
          <Reveal>
            <Eyebrow>Where it goes against us</Eyebrow>
            <h2 className={`mt-4 ${SECTION_TITLE}`}>A calculator that cannot lose is a brochure</h2>
            <p className={SECTION_LEDE}>
              On ordinary numbers, this tool says plainly that we are not the answer in three
              cases.
            </p>
          </Reveal>
          {/* One surface in three cells, not three cards (UX-DOCTRINE §1). */}
          <Reveal className="mt-10 overflow-hidden rounded-xl border border-line sm:mt-12">
            <dl className="grid grid-cols-1 gap-px bg-line lg:grid-cols-3">
              {AGAINST.map(({ term, detail }) => (
                <div key={term} className="bg-surface p-5 sm:p-8">
                  <dt className="text-[17px] font-semibold text-balance text-ink sm:text-xl">
                    {term}
                  </dt>
                  <dd className="mt-2 text-sm text-pretty text-ink-muted sm:text-base">{detail}</dd>
                </div>
              ))}
            </dl>
          </Reveal>
        </div>
      </section>

      {/* --- What it looks like once it runs ------------------------------------- */}
      <section id="console" className="scroll-mt-28 border-t border-line">
        <div className={`${SHELL} ${SECTION}`}>
          <Reveal>
            <Eyebrow>Once it is running</Eyebrow>
            <h2 className={`mt-4 ${SECTION_TITLE}`}>The minutes on one screen, the leads they produced on the next</h2>
            <p className={SECTION_LEDE}>
              The calculator works from your estimates. In the console the same month is
              counted as it happens: every billed minute on the Usage tab, and every caller as
              a lead your team can work through.
            </p>
          </Reveal>
          <div className="mt-10 rounded-xl bg-surface-muted p-3 sm:mt-12 sm:p-6">
            <RoiConsoleMock voiceLabel={offeredVoice} />
          </div>
        </div>
      </section>

      {/* --- What it cannot price ------------------------------------------------ */}
      <section className="border-t border-line bg-surface">
        <div className={`${SHELL} ${SECTION}`}>
          <Reveal>
            <Eyebrow>What no calculator can price</Eyebrow>
            <h2 className={`mt-4 ${SECTION_TITLE}`}>The rupees are the smaller half of the answer</h2>
          </Reveal>
          <div className="mt-6 grid max-w-5xl grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-10">
            <p className="text-base text-pretty text-ink-muted">
              What this tool cannot put a number on is the call nobody answered, and the
              hours your salespeople spend finding out who was never going to buy —{" "}
              <Link href="/why-whyb-voice" className={INLINE_LINK}>
                the part a cost comparison cannot see
              </Link>
              .
            </p>
            <p className="text-base text-pretty text-ink-muted">
              The figure this tool uses for WHYB Voice is our published price of a
              minute, the same for every client and with every pack: see{" "}
              <Link href="/pricing" className={INLINE_LINK}>
                the pricing page
              </Link>
              .
            </p>
          </div>
        </div>
      </section>

      <ClosingCta
        line="Do the numbers work for you?"
        body="Get an account and check them against your own calls, or write to us with what you typed and we go through it with you."
      />
    </MarketingPage>
  );
}
