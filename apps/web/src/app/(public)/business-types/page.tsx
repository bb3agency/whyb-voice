import type { Metadata } from "next";
import Link from "next/link";

import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import {
  DialRulesBand,
  NextReads,
  TeluguBand,
  WorkedMonthBand,
} from "@/components/marketing/estate/blocks";
import { ClosingCta, INLINE_LINK, MarketingPage } from "@/components/marketing/pageShell";
import { PageHero } from "@/components/marketing/why/pageHero";
import { fetchPublicRateCard } from "@/lib/api/rateCard";
import { BUSINESS_TYPE_COPY, CORE_FIELDS } from "@/lib/marketing/businessTypes";
import { TRADES } from "@/lib/marketing/content";
import { HUBS } from "@/lib/marketing/hubs";
import { contentShareImage, publicPageMetadata } from "@/lib/seo/metadata";

const HUB = HUBS["/business-types"];

/**
 * `/business-types` — the kinds of business signup offers, and what an agent for each
 * writes down (master plan W11.3, D-1056). One page for all of them, for the reason
 * `lib/marketing/businessTypes.ts` gives; no copy names a count, because the list is data.
 * Telugu section: the founder's to write.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/business-types",
  title: "AI phone agent for your business type — WHYB Voice",
  description: HUB.description,
  image: contentShareImage("/business-types", HUB.heading),
});

export default async function BusinessTypesPage() {
  const card = await fetchPublicRateCard();
  return (
    <MarketingPage>
      <PageHero
        label="Business types"
        title={HUB.heading}
        lede="At signup you pick the one closest to yours. It decides what your agent writes down from each call until you change it."
      />

      <Chapter tone="app">
        <Band
          id="types"
          eyebrow="Every type"
          title="What each one writes down"
          lede={`Every lead also carries: ${CORE_FIELDS.join(", ").toLowerCase()}. What callers ring about is an example.`}
        >
          <div className={`${HOME.contentGap} grid ${HOME.itemGap} md:grid-cols-2`}>
            {BUSINESS_TYPE_COPY.map((type) => {
              const trade = TRADES.find((page) => page.vertical === type.key);
              return (
                <section
                  key={type.key}
                  id={`type-${type.key}`}
                  aria-labelledby={`type-${type.key}-title`}
                  className={`${HOME.panel} scroll-mt-28`}
                >
                  <h3 id={`type-${type.key}-title`} className={`${HOME.itemTitle} font-semibold text-ink`}>
                    {type.label}
                  </h3>
                  <p className={`mt-2 text-pretty text-ink-muted ${HOME.bodySm}`}>{type.calls}</p>
                  {type.fields.length > 0 ? (
                    <ul aria-label={`What an agent for ${type.label.toLowerCase()} writes down`} className={`mt-4 list-disc gap-x-8 pl-5 text-ink marker:text-ink-faint sm:columns-2 ${HOME.bodySm}`}>
                      {type.fields.map((field) => (
                        <li key={field} className="break-inside-avoid py-0.5">
                          {field}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {type.note ? (
                    <p className={`mt-4 text-pretty text-ink ${HOME.bodySm}`}>{type.note}</p>
                  ) : null}
                  {trade ? (
                    <p className="mt-4 text-base">
                      <Link
                        href={`/industries/${trade.slug}`}
                        className={`${INLINE_LINK} touch:inline-block touch:py-3`}
                      >
                        {trade.heading}
                      </Link>
                    </p>
                  ) : null}
                </section>
              );
            })}
          </div>
        </Band>
      </Chapter>

      <WorkedMonthBand card={card} />
      <DialRulesBand />
      <TeluguBand id="telugu" copy={null} />
      <NextReads
        tone="raised"
        links={[
          { href: "/industries", title: `${TRADES.length} trades, in depth`, body: "Who rings, a whole call written out, and what the agent hands to a person." },
          { href: "/jobs/receptionist", title: "Answering your phone", body: "The agent on your own line, every hour you choose." },
          { href: "/telugu", title: "Calls in Telugu", body: "What an agent does in the language it leads with." },
        ]}
      />
      <ClosingCta
        line="Pick your kind of business and hear your agent"
        body="It starts with the questions for that trade. Change any of them before it takes a real call."
      />
    </MarketingPage>
  );
}
