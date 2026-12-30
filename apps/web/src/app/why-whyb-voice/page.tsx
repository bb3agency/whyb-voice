import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { publicPageMetadata } from "@/lib/seo/metadata";

import { Details, type Detail } from "@/components/marketing/details";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { LightTray } from "@/components/marketing/lightStage";
import type { LightName } from "@/lib/light/palettes";
import { MockStage } from "@/components/marketing/home/mockups/stage";
import { INLINE_LINK } from "@/components/marketing/classes";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { DayScene } from "@/components/marketing/scenes/interiorScenes";
import { SortScene } from "@/components/marketing/scenes/scenes";
import { BusyHourMock } from "@/components/marketing/why/mockups";
import { PageHero } from "@/components/marketing/why/pageHero";

/**
 * `/why-whyb-voice` — the two questions a buyer raises, in the order they raise them.
 *
 * 1. **Why not just hire somebody?** Not because we are cheaper: `/roi` says when we are
 *    not. The five gains here are what the agent does that one person cannot.
 * 2. **Does this replace my staff?** No: the agent takes the first call, and a person closes
 *    the sale.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/why-whyb-voice",
  title: "AI phone agent or one more telecaller? — WHYB Voice",
  description:
    "An AI phone agent or one more telecaller: what each one does for the same day of " +
    "calls, and what stays with your sales team.",
});

/** What the agent does that one person cannot. Each is a behaviour the product has. */
const BEYOND: readonly { title: string; body: string }[] = [
  {
    title: "Answers day and night",
    body:
      "It answers at night, on Sundays and on festival days, at the same price, unless you " +
      "tell it otherwise.",
  },
  {
    // "Several": the carrier account and each business have a limit on calls at once
    // (`Settings.pipecat_max_concurrent_calls`, `own_loop_places_per_business_pct`).
    title: "Takes several calls at once",
    body: "Several callers at 11am are answered at the same time.",
  },
  {
    title: "Works from day one",
    body: "It does the job the day you switch it on. There is no training period and nobody to replace.",
  },
  {
    title: "Asks the same questions on each call",
    body: "It asks what you told it to find out, and puts the answers in the same columns.",
  },
  {
    title: "Follows the calling rules",
    body:
      "Calling hours, the do-not-call list and the truthful answer about being an AI are " +
      "kept on every call.",
  },
];

/** How the work is shared: the agent's half, and what your people are left with. */
const QUALIFICATION: readonly { title: string; body: string }[] = [
  {
    title: "It calls your list in order",
    body:
      "It calls every number that may be called, in the order it came in. A web enquiry can " +
      "be called without waiting for someone to notice it.",
  },
  {
    title: "It marks who is interested",
    body: "Each person is marked contacted, interested or hot. You get an alert for a hot lead.",
  },
  {
    title: "Your team calls the interested ones",
    body: "They see what each person said before they call.",
  },
];

const rows = (items: readonly { title: string; body: string }[]): readonly Detail[] =>
  items.map(({ title, body }) => ({ key: title, name: title, words: <p>{body}</p> }));

/** A picture on its tray beside the points it shows, above them on a phone. */
function Shown({ picture, light, items }: { picture: ReactNode; light: LightName; items: readonly Detail[] }) {
  return (
    <div className={`${HOME.contentGap} grid grid-cols-1 gap-x-10 gap-y-4 lg:grid-cols-2`}>
      <LightTray light={light} className="flex items-center justify-center px-4 pt-6 pb-12 lg:order-last lg:py-14">
        {picture}
      </LightTray>
      <Details items={items} />
    </div>
  );
}

export default function WhyWhybPage() {
  return (
    <MarketingPage>
      <PageHero
        title="AI agent or telecaller"
        lede="What each one does for the same day of calls."
        scene={<DayScene />}
        light="evening"
      />

      <Chapter>
        <Band
          id="beyond-headcount"
          title="Day and night, several calls at once"
          lede={
            <>
              With a full day of calls, an agent and a telecaller cost about the same to run.{" "}
              <Link href="/roi" className={INLINE_LINK}>
                Compare with hiring
              </Link>
            </>
          }
        >
          <Shown
            light="sunrise"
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
          title="Your team closes the sale"
          lede="The agent makes the first call."
        >
          <Shown light="festival" picture={<SortScene />} items={rows(QUALIFICATION)} />
        </Band>
      </Chapter>

      <ClosingCta
        line="Test it on your own phone"
        body="It calls no customer until you launch it."
      />
    </MarketingPage>
  );
}
