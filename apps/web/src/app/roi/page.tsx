import type { Metadata } from "next";
import Link from "next/link";

import { Details, type Detail } from "@/components/marketing/details";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { TRAY } from "@/components/marketing/home/frame";
import { ClosingCta, INLINE_LINK, MarketingPage } from "@/components/marketing/pageShell";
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
    name: "When the running costs come out close",
    words: (
      <p>
        At low volume a small team can match the running cost, and the verdict says so rather than rounding in our
        favour.
      </p>
    ),
  },
  {
    key: "sales",
    name: "When the call is a sales conversation",
    words: (
      <p>
        Past about four minutes, the alternative to a closer is not a cheaper closer. The tool names that rather
        than quietly showing a losing number, and points at the comparison that is like-for-like.
      </p>
    ),
  },
  {
    key: "screening",
    name: "When screening first costs more",
    words: (
      <p>
        Set the share worth a salesperson’s time to everyone and a first call has nobody to filter out. The tool
        says that it costs more a month, not less.
      </p>
    ),
  },
];

export default async function RoiPage() {
  const rateCard = await fetchPublicRateCard();
  // The voice an agent can be put on today, named by the card (the calculator opens there).
  const offeredVoice = rateCard === null ? null : tierLabel(rateCard, headlineVoice(rateCard));

  return (
    <MarketingPage>
      <PageHero
        title="What would hiring cost you instead?"
        lede="Fill in three boxes and see a month with telecallers beside a month with WHYB Voice."
        actions={false}
      />

      <Chapter>
        <Band id="calculator" title="Your numbers, side by side">
          <RoiCalculator rateCard={rateCard} />
        </Band>
      </Chapter>

      <Chapter>
        <Band
          id="against"
          title="A calculator that cannot lose is a brochure"
          lede="On ordinary numbers, this one says plainly that we are not the answer in three cases."
        >
          <Details className="mt-6 max-w-4xl" items={AGAINST} />
          <p className={`mt-6 max-w-2xl text-pretty text-ink-muted ${HOME.bodySm}`}>
            What it cannot price is the call nobody answered:{" "}
            <Link href="/why-whyb-voice" className={INLINE_LINK}>
              the part a cost comparison cannot see
            </Link>
            .
          </p>
        </Band>
      </Chapter>

      <Chapter>
        <Band
          id="console"
          title="Then watch the real month"
          lede="Your dashboard counts every billed minute, and every caller becomes a lead your team can work through."
        >
          <div className={`${TRAY} ${HOME.contentGap} p-3 sm:p-8`}>
            <RoiConsoleMock voiceLabel={offeredVoice} />
          </div>
        </Band>
      </Chapter>

      <ClosingCta
        line="Do the numbers work for you?"
        body="Get an account and check them against your own calls, or write to us."
      />
    </MarketingPage>
  );
}
