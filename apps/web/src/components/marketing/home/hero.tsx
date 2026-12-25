import { AppHostLink } from "@/components/marketing/appHostLink";
import Link from "next/link";

import type { PublicRateCard } from "@/lib/api/rateCard";
import { CTA_LABEL, CTA_PRIMARY, CTA_SECONDARY } from "@/components/marketing/pageShell";

import { Section } from "./frame";
import { HeroCall } from "./mockups/heroCall";
import { TryLine } from "./tryLine";

/**
 * The hero: both halves of the product in one line, one sentence, the door with what starting
 * costs, and a call being answered.
 *
 * The visitor is a shop or clinic owner on a phone, so the page shows a call, it does not
 * describe one. From `lg` the words stand in the middle of the left half, level with the call that
 * fills the right; below it the call follows the button. The headline's three lines are authored: "and calls
 * your leads" is about 9em wide, so 9vw keeps it inside the column from 320px and 4.3vw inside
 * its half at `lg`.
 *
 * The words carry no entrance: they are the first thing a slow phone paints, and an entrance
 * starts them invisible.
 */
export function Hero({ open, rateCard }: { open: boolean; rateCard: PublicRateCard | null }) {
  return (
    <Section className="grid grid-cols-1 lg:min-h-[41rem] lg:grid-cols-2">
      <div className="flex flex-col justify-center px-4 pt-12 pb-9 sm:px-8 lg:py-12">
        <h1 className="text-[length:clamp(1.75rem,9vw,3.25rem)] leading-[1.06] font-normal tracking-[-0.03em] text-ink lg:text-[length:min(4.3vw,3.5rem)]">
          An AI agent that <br />
          answers your phone <br />
          and calls your leads
        </h1>
        <p className="mt-4 max-w-md text-lg leading-7 text-pretty text-ink-muted">
          Day and night, in Telugu, Hindi and English. Every caller is saved as a lead.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-2">
          <AppHostLink href="/signup" data-hero-door="" className={CTA_PRIMARY}>
            {CTA_LABEL}
          </AppHostLink>
          <Link href="#capabilities" className={CTA_SECONDARY}>
            See what it does
          </Link>
        </div>
        <TryLine open={open} rateCard={rateCard} className="mt-4" />
      </div>
      <div className="flex items-center justify-center border-line px-1.5 pb-1.5 sm:border-t sm:bg-app sm:px-8 sm:py-12 lg:border-t-0">
        <HeroCall />
      </div>
    </Section>
  );
}
