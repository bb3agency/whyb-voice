import type { Metadata } from "next";
import Link from "next/link";

import { contentShareImage, publicPageMetadata } from "@/lib/seo/metadata";

import { Chooser, Lines } from "@/components/marketing/chooser";
import { Details } from "@/components/marketing/details";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { TradeCallScene } from "@/components/marketing/industries/industryCall";
import { ClosingCta, INLINE_LINK, MarketingPage, PILL_LINK } from "@/components/marketing/pageShell";
import { QuestionsScene } from "@/components/marketing/scenes/interiorScenes";
import { PageHero } from "@/components/marketing/why/pageHero";
import { INDUSTRIES } from "@/lib/marketing/industries";
import { HUBS } from "@/lib/marketing/hubs";
import { TRADE_PAGES } from "@/lib/site";

const HUB = HUBS["/industries"];

/**
 * `/industries` — a trade is picked, and one call in it plays: what the caller said, then what
 * the agent wrote down in that trade's own columns. Under them, a door to every trade's page.
 *
 * ALL FOUR ARE WRITTEN TO THE SAME DEPTH, which is the founder's decision of 5 Sep 2026
 * and is enforced by the shape of the data: `lib/marketing/industries.ts` gives every
 * vertical the same fields, and `industries/industryCall.tsx` gives every vertical one call
 * of the same shape. Clinics is listed first, so it is the one that stands open.
 *
 * `fields` is the seed's own labels in the seed's own order, rendered as the
 * `data-seed-fields` list and diffed against `whyb_shared/verticals.json` by `publicLanding.test.tsx`.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/industries",
  title: "AI phone agents by industry — WHYB Voice",
  description: HUB.description,
  image: contentShareImage("/industries", HUB.heading),
});

export default function IndustriesPage() {
  return (
    <MarketingPage>
      <PageHero
        title={HUB.heading}
        lede="It starts with a list made for your line of work. Then you change it: the questions are yours."
        scene={<QuestionsScene />}
      />

      <Chapter>
        <Band id="trades" title="Pick a trade and follow one call">
          <Chooser
            group="trade"
            choices={INDUSTRIES.map(({ id, name, page, problem, asks, fields, advantage, typical, suite }) => ({
              id,
              name,
              line: `${problem}.`,
              picture: <TradeCallScene id={id} trade={name} />,
              more: (
                <>
                  <Details
                    as="h4"
                    items={[
                      {
                        key: "fields",
                        name: "What it asks and writes down",
                        words: (
                          <>
                            <p>“{asks}”</p>
                            <ul data-seed-fields className="list-disc space-y-1 pl-5 marker:text-ink-faint">
                              {fields.map((field) => (
                                <li key={field}>{field}</li>
                              ))}
                            </ul>
                          </>
                        ),
                      },
                      { key: "advantage", name: "What it changes for you", words: <p>{advantage}</p> },
                      {
                        key: "typical",
                        name: "What a business like yours sets up",
                        words: (
                          <>
                            <Lines>{typical}</Lines>
                            {/* Only `cl_*` and `re_*` cases exist in `tests/fixtures/golden_transcripts.json`,
                                so two trades may say this and the other two must say they cannot. */}
                            <p>{suite ? "Tested on sample calls." : "Not yet tested on sample calls."}</p>
                          </>
                        ),
                      },
                    ]}
                  />
                  <p className="mt-3 text-base">
                    <Link href={`/industries/${page}`} className={`${INLINE_LINK} touch:inline-block touch:py-3`}>
                      A whole call for {name.toLowerCase()}
                    </Link>
                  </p>
                </>
              ),
            }))}
          />
        </Band>

        <Band
          id="in-depth"
          title="Find your own trade"
          lede={
            <>
              Not here? Nothing is locked to a line of work: you write the list of things to find out.{" "}
              <Link href="/business-types" className={INLINE_LINK}>
                See the list for every kind of business
              </Link>
              .
            </>
          }
        >
          <ul className={`${HOME.contentGap} flex flex-wrap gap-2`}>
            {TRADE_PAGES.map(({ slug, label }) => (
              <li key={slug}>
                <Link href={`/industries/${slug}`} className={PILL_LINK}>
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </Band>
      </Chapter>

      <ClosingCta line="Tell us what your callers ring about" />
    </MarketingPage>
  );
}
