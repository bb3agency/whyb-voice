import type { Metadata } from "next";
import Link from "next/link";

import { Details, type Detail } from "@/components/marketing/details";
import { CALL_RULES } from "@/components/marketing/estate/callRules";
import { NextReads, TeluguBand, WorkedMonthBand } from "@/components/marketing/estate/blocks";
import { Band, Chapter } from "@/components/marketing/home/band";
import { OpenFromHash } from "@/components/marketing/openFromHash";
import { ClosingCta, INLINE_LINK, MarketingPage } from "@/components/marketing/pageShell";
import { ChooseTypeScene } from "@/components/marketing/scenes/referenceScenes";
import { PageHero } from "@/components/marketing/why/pageHero";
import { fetchPublicRateCard } from "@/lib/api/rateCard";
import { BUSINESS_TYPE_COPY, CORE_FIELDS, type BusinessTypeCopy } from "@/lib/marketing/businessTypes";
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

/** A type as a row: its name, and folded under it what its callers ask and what is written down. */
function typeRow(type: BusinessTypeCopy): Detail {
  const trade = TRADES.find((page) => page.vertical === type.key);
  return {
    key: type.key,
    name: (
      <span id={`type-${type.key}`} className="scroll-mt-28">
        {type.label}
      </span>
    ),
    words: (
      <>
        {type.fields.length > 0 ? (
          <ul aria-label={`What an agent for ${type.label.toLowerCase()} writes down`} className="flex flex-wrap gap-1.5">
            {type.fields.map((field) => (
              <li key={field} className="rounded-full border border-line px-3 py-1 text-ink">
                {field}
              </li>
            ))}
          </ul>
        ) : null}
        <p>
          {type.fields.length > 0 ? "Callers ring about, for example: " : null}
          {type.fields.length > 0 ? type.calls.charAt(0).toLowerCase() + type.calls.slice(1) : type.calls}
        </p>
        {type.note ? <p>{type.note}</p> : null}
        {trade ? (
          <p>
            <Link href={`/industries/${trade.slug}`} className={`${INLINE_LINK} touch:inline-block touch:py-3`}>
              {trade.heading}
            </Link>
          </p>
        ) : null}
      </>
    ),
  };
}

const HALF = Math.ceil(BUSINESS_TYPE_COPY.length / 2);

export default async function BusinessTypesPage() {
  const card = await fetchPublicRateCard();
  return (
    <MarketingPage>
      <PageHero
        title={HUB.heading}
        lede="Pick the one closest to yours at signup. It decides what your agent writes down until you change it."
        scene={<ChooseTypeScene />}
      />

      <Chapter>
        <Band id="types" title="Open yours to see its list">
          <OpenFromHash />
          <div className="mt-6 grid grid-cols-1 gap-x-10 lg:grid-cols-2 lg:items-start">
            <Details items={BUSINESS_TYPE_COPY.slice(0, HALF).map(typeRow)} />
            <Details
              items={BUSINESS_TYPE_COPY.slice(HALF).map(typeRow)}
              className="border-dashed border-ink/20 max-lg:border-t"
            />
          </div>
        </Band>
        <Band id="every-lead" title="On every lead, whatever you pick">
          <ul className="mt-6 flex flex-wrap gap-1.5">
            {CORE_FIELDS.map((field) => (
              <li key={field} className="rounded-full border border-line px-3.5 py-1 text-base text-ink">
                {field}
              </li>
            ))}
          </ul>
          <Details className="mt-4 max-w-4xl" items={[CALL_RULES]} />
        </Band>
      </Chapter>

      <WorkedMonthBand card={card} />
      <TeluguBand id="telugu" copy={null} />
      <NextReads
        links={[
          { href: "/industries", title: `${TRADES.length} trades, in depth` },
          { href: "/jobs/receptionist", title: "Answering your phone" },
          { href: "/telugu", title: "Calls in Telugu" },
          { href: "/trust", title: "The rules on every dial" },
        ]}
      />
      <ClosingCta
        line="Pick your kind of business and hear your agent"
        body="It starts with the questions for that trade. Change any of them before it takes a real call."
      />
    </MarketingPage>
  );
}
