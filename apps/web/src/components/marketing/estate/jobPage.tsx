import type { Metadata } from "next";
import type { ReactElement } from "react";
import Link from "next/link";

import { Details } from "@/components/marketing/details";
import { AnswerScene, LeadScene, ListScene, MissedScene, ReminderScene } from "@/components/marketing/scenes/scenes";
import { KeptWords } from "@/components/marketing/keptWords";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import {
  NextReads,
  TeluguBand,
  WorkedMonthBand,
} from "@/components/marketing/estate/blocks";
import { INLINE_LINK } from "@/components/marketing/classes";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { PageHero } from "@/components/marketing/why/pageHero";
import { fetchPublicRateCard } from "@/lib/api/rateCard";
import { JOBS, type JobCopy } from "@/lib/marketing/jobs";
import { firstCallCost } from "@/lib/sampleCall";
import { publicPageMetadata } from "@/lib/seo/metadata";
import { JOB_PAGES } from "@/lib/site";
import type { LightName } from "@/lib/light/palettes";
import { lookup } from "@/lib/lookup";

/** The copy for one job page; a slug with none is a build error, not an empty page. */
export function jobCopy(slug: string): JobCopy {
  const job = JOBS.find((candidate) => candidate.slug === slug);
  if (job === undefined) throw new Error(`no job page copy for ${slug}`);
  return job;
}

export function jobMetadata(slug: string): Metadata {
  const job = jobCopy(slug);
  return publicPageMetadata({ path: `/jobs/${slug}`, title: job.title, description: job.description });
}

const SCENES: Readonly<Record<string, (cost: string | null) => ReactElement>> = {
  receptionist: () => <AnswerScene />,
  "missed-call-call-back": () => <MissedScene />,
  "lead-call": (cost) => <LeadScene cost={cost} />,
  campaigns: () => <ListScene />,
  reminders: () => <ReminderScene />,
};

/** The light each kind of call has on the home page (`home/callTypes.tsx`). */
const LIGHTS_OF: Readonly<Record<string, LightName>> = {
  receptionist: "sea",
  "missed-call-call-back": "festival",
  "lead-call": "evening",
  campaigns: "garden",
  reminders: "sunrise",
};

/** One of the five job pages (master plan W11.3): how it runs, what you decide, a month priced. */
export async function JobPage({ slug }: { slug: string }) {
  const job = jobCopy(slug);
  const card = await fetchPublicRateCard();
  const scene = (lookup(SCENES, slug) ?? SCENES.receptionist)?.(firstCallCost(card));
  const others = JOB_PAGES.filter((page) => page.slug !== slug);
  return (
    <MarketingPage>
      <PageHero title={job.heading} lede={job.lede} scene={scene} light={lookup(LIGHTS_OF, slug)} />

      <Chapter>
        <Band id="how-it-runs" title="How it works">
          <Details
            className="mt-6 max-w-4xl"
            items={job.runs.map((step) => ({
              key: step.title,
              name: step.title,
              words: (
                <p>
                  <KeptWords text={step.body} />
                  {step.source ? (
                    <>
                      {" "}
                      <Link href={step.source.href} className={INLINE_LINK}>
                        {step.source.label}
                      </Link>
                      .
                    </>
                  ) : null}
                </p>
              ),
            }))}
          />
        </Band>
        <Band id="yours" title="What you choose">
          <ul className={`${HOME.contentGap} grid ${HOME.itemGap} md:grid-cols-2`}>
            {job.yours.map((line) => (
              <li key={line} className={`${HOME.panel} text-pretty text-ink ${HOME.bodySm}`}>
                <KeptWords text={line} />
              </li>
            ))}
          </ul>
        </Band>
      </Chapter>

      <WorkedMonthBand card={card} />
      <TeluguBand id="telugu" copy={job.telugu} />
      <NextReads
        title="More jobs"
        links={others.map((page) => ({
          href: `/jobs/${page.slug}`,
          title: page.label,
        }))}
      />
      <ClosingCta
        line="Hear it on your own phone"
        body="Have it call you from your account, then change what you like."
      />
    </MarketingPage>
  );
}
