import type { Metadata } from "next";
import Link from "next/link";

import { Details, type Detail } from "@/components/marketing/details";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { LightTray } from "@/components/marketing/lightStage";
import { INLINE_LINK, LONE_LINK } from "@/components/marketing/classes";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { RoiConsoleMock } from "@/components/marketing/roi/consoleMockups";
import { RoiCalculator } from "@/components/marketing/roiCalculator";
import { PageHero } from "@/components/marketing/why/pageHero";
import { fetchPublicRateCard, headlineVoice, tierLabel } from "@/lib/api/rateCard";
import { publicPageMetadata } from "@/lib/seo/metadata";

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
 * How the figures are made is written once, inside `RoiCalculator`'s "How we calculate this"
 * row, and the caveat on the starting figures stands in the open above it.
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
 * The calculator comes straight after the title, because it is the page. After it: the three
 * cases in which it argues against us, and the console screen where the same month is counted
 * once the product runs. That drawing holds no rupee amount; the calculator's figures are the
 * only priced ones here.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/roi",
  title: "AI telecaller cost calculator — WHYB Voice",
  description:
    "Compare WHYB Voice against hiring telecallers with your own numbers: every assumption is " +
    "shown, and so is where the comparison goes against us.",
});

/** The three branches in which the tool argues against us. */
const AGAINST: readonly Detail[] = [
  {
    key: "close",
    name: "When a telecaller is busy all day",
    words: <p>A person who talks for most of the shift can cost the same as us or less, and the result says so.</p>,
  },
  {
    key: "sales",
    name: "When your calls are long",
    words: (
      <p>
        From about four minutes a call is a sales conversation. The calculator then offers a second comparison: a
        short first call from us, and your team closing.
      </p>
    ),
  },
  {
    key: "screening",
    name: "When every lead needs a salesperson",
    words: <p>A first call from us then filters out nobody, and it costs more a month.</p>,
  },
];

export default async function RoiPage() {
  const rateCard = await fetchPublicRateCard();
  // The voice an agent can be put on today, named by the card (the calculator opens there).
  const offeredVoice = rateCard === null ? null : tierLabel(rateCard, headlineVoice(rateCard));

  return (
    <MarketingPage>
      <PageHero
        title="Compare with hiring"
        lede="Enter your numbers to compare a telecaller with an AI agent."
        actions={false}
      />

      <Chapter>
        <Band id="calculator" title="Your numbers">
          <RoiCalculator rateCard={rateCard} />
        </Band>
      </Chapter>

      <Chapter>
        <Band id="against" title="When we cost more">
          <Details className="mt-6 max-w-4xl" items={AGAINST} />
          <p className={`mt-6 max-w-2xl text-pretty text-ink-muted ${HOME.bodySm}`}>
            <Link href="/why-whyb-voice" className={`${INLINE_LINK} ${LONE_LINK}`}>
              What an agent and a telecaller each do
            </Link>
          </p>
        </Band>
      </Chapter>

      <Chapter>
        <Band
          id="console"
          title="Track the real cost"
          lede="Your dashboard counts every billed minute, beside the leads from those calls."
        >
          <LightTray light="evening" className={`${HOME.contentGap} p-3 sm:p-8`}>
            <RoiConsoleMock voiceLabel={offeredVoice} />
          </LightTray>
        </Band>
      </Chapter>

      <ClosingCta line="Check it on your own calls" />
    </MarketingPage>
  );
}
