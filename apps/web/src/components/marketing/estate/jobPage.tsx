import type { Metadata } from "next";
import Link from "next/link";

import { KeptWords } from "@/components/marketing/keptWords";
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
import { JOBS, type JobCopy } from "@/lib/marketing/jobs";
import { publicPageMetadata } from "@/lib/seo/metadata";
import { JOB_PAGES } from "@/lib/site";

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

/** One of the five job pages (master plan W11.3): how it runs, what you decide, a month priced. */
export async function JobPage({ slug }: { slug: string }) {
  const job = jobCopy(slug);
  const label = JOB_PAGES.find((page) => page.slug === slug)?.label ?? job.heading;
  const card = await fetchPublicRateCard();
  const others = JOB_PAGES.filter((page) => page.slug !== slug);
  return (
    <MarketingPage>
      <PageHero label={label} title={job.heading} lede={job.lede} />

      <Chapter tone="app">
        <Band id="how-it-runs" eyebrow="How it runs" title="What happens, in order">
          <ol className={`${HOME.contentGap} grid ${HOME.itemGap} lg:grid-cols-3`}>
            {job.runs.map((step) => (
              <li key={step.title} className={HOME.panel}>
                <h3 className={`${HOME.itemTitle} font-semibold text-balance text-ink`}>{step.title}</h3>
                <p className={`mt-2 text-pretty text-ink-muted ${HOME.bodySm}`}>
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
              </li>
            ))}
          </ol>
        </Band>
      </Chapter>

      <Chapter tone="raised">
        <Band id="yours" eyebrow="What you decide" title="Yours to set, and change">
          {/* One list, not a card to a line: a job has two to four of these, and a lone card on
              its own row reads as a missing one. */}
          <ul className={`${HOME.contentGap} max-w-3xl divide-y divide-line ${HOME.panel} sm:py-3`}>
            {job.yours.map((line) => (
              <li
                key={line}
                className={`py-4 text-pretty text-ink max-sm:first:pt-0 max-sm:last:pb-0 ${HOME.bodySm}`}
              >
                <KeptWords text={line} />
              </li>
            ))}
          </ul>
        </Band>
      </Chapter>

      <WorkedMonthBand card={card} tone="app" />
      <DialRulesBand tone="raised" />
      <TeluguBand id="telugu" copy={job.telugu} />
      <NextReads
        links={others.map((page) => ({
          href: `/jobs/${page.slug}`,
          title: page.label,
          body: jobCopy(page.slug).lede,
        }))}
      />
      <ClosingCta
        line="Set it up and hear it on your own phone"
        body="Have it ring you from your account, and change what you do not like, before a customer hears it."
        tone="raised"
      />
    </MarketingPage>
  );
}
