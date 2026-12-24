import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { publicPageMetadata } from "@/lib/seo/metadata";

import { Details, type Detail } from "@/components/marketing/details";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { TRAY } from "@/components/marketing/home/frame";
import { MockStage } from "@/components/marketing/home/mockups/stage";
import { ClosingCta, INLINE_LINK, MarketingPage } from "@/components/marketing/pageShell";
import { DayScene } from "@/components/marketing/scenes/interiorScenes";
import { SortScene } from "@/components/marketing/scenes/scenes";
import { BusyHourMock } from "@/components/marketing/why/mockups";
import { PageHero } from "@/components/marketing/why/pageHero";

/**
 * `/why-whyb-voice` — the two questions a buyer raises, in the order they raise them.
 *
 * 1. **Why not just hire somebody?** The answer is not "we are cheaper" — the calculator
 *    on `/roi` is honest enough to say when we are not. It is the five properties a
 *    headcount cannot have at any salary.
 * 2. **Does this replace my staff?** No: it is the layer that makes a salesperson more
 *    productive, not a salesperson.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/why-whyb-voice",
  title: "AI phone agent or one more telecaller? — WHYB Voice",
  description:
    "What a cost comparison cannot price, and why an AI layer does not replace " +
    "your sales team.",
});

/** The five properties a headcount cannot have. Each is a behaviour, not an adjective. */
const BEYOND: readonly { title: string; body: string }[] = [
  {
    title: "Your phone doesn’t clock out",
    body:
      "Evenings, Sundays and festival days are answered at the same rate as a Tuesday " +
      "morning, because an agent runs at every hour unless you tell it otherwise. A human " +
      "rota for the same coverage is two or three shifts, and every staffed shift needs " +
      "somebody on the phone even on a quiet night.",
  },
  {
    title: "A busy hour is not one desk",
    body:
      "Several callers at 11am are answered at the same time rather than waiting for the " +
      "one person already on the phone. Peak-hour capacity is the thing a small team cannot buy without " +
      "paying for it through every quiet week as well.",
  },
  {
    title: "Nothing to train, and nothing resigns",
    body:
      "No weeks of training, no hiring again when somebody leaves, no re-teaching the price list to " +
      "somebody new. It is doing the job the day you switch it on and the same job a year " +
      "later.",
  },
  {
    title: "The same questions, every single call",
    body:
      "The things you said you needed to know get asked whether it is the third call of " +
      "the day or the ninetieth, and they land in the same columns every time.",
  },
  {
    title: "The rules on every dial",
    body:
      "Calling hours, do-not-call scrubbing and the honest answer about being an AI are " +
      "kept on every call rather than left to a person to remember. A rule that " +
      "depends on memory is a rule that breaks on the busiest day of the year.",
  },
];

/** How the work is shared: the agent's half, and what your people are left with. */
const QUALIFICATION: readonly { title: string; body: string }[] = [
  {
    title: "The list gets its first calls, in order",
    body:
      "Every number on it that may be called, in the order it came in. A fresh web " +
      "enquiry becomes a call without waiting for someone to notice it, and the gap " +
      "between the form and the dial is timed on every one.",
  },
  {
    title: "They come back sorted, not just recorded",
    body:
      "Each one lands as a row, marked contacted, interested or hot. A hot lead alerts " +
      "you while they are still thinking about it.",
  },
  {
    title: "Your people open the day on a shortlist",
    body:
      "Your team talks to people who already said yes. Nobody spends the morning finding " +
      "out who didn’t. No conversion statistic appears anywhere on this site.",
  },
];

const rows = (items: readonly { title: string; body: string }[]): readonly Detail[] =>
  items.map(({ title, body }) => ({ key: title, name: title, words: <p>{body}</p> }));

/** A picture on its tray beside the points it shows, above them on a phone. */
function Shown({ picture, items }: { picture: ReactNode; items: readonly Detail[] }) {
  return (
    <div className={`${HOME.contentGap} grid grid-cols-1 gap-x-10 gap-y-4 lg:grid-cols-2`}>
      <div className={`${TRAY} flex items-center justify-center px-4 pt-6 pb-12 lg:order-last lg:py-14`}>{picture}</div>
      <Details items={items} />
    </div>
  );
}

export default function WhyWhybPage() {
  return (
    <MarketingPage>
      <PageHero
        title="One more telecaller, or an AI agent?"
        lede="The same day, with one person at the desk and with an agent beside them."
        scene={<DayScene />}
      />

      <Chapter>
        <Band
          id="beyond-headcount"
          title="Five things a salary cannot buy"
          lede={
            <>
              The cost is on{" "}
              <Link href="/roi" className={INLINE_LINK}>
                the ROI page
              </Link>
              . At low volume it will tell you the running costs come out close.
            </>
          }
        >
          <Shown
            picture={
              <MockStage className="w-full max-w-sm" label="Illustration of a busy hour: four calls at 11 in the morning, in Telugu, Hindi and English, all being answered at once.">
                <BusyHourMock />
              </MockStage>
            }
            items={rows(BEYOND)}
          />
        </Band>

        <Band
          id="your-team"
          title="The agent takes the first call. Your people do the selling."
          lede="This is not your team replaced. It is the part of their day that was never selling."
        >
          <Shown picture={<SortScene />} items={rows(QUALIFICATION)} />
        </Band>
      </Chapter>

      <ClosingCta
        line="Judge it on the parts you can check"
        body="Set up one agent on your own answers and have it ring your phone. Nothing calls a customer until you launch it."
      />
    </MarketingPage>
  );
}
