import { AppHostLink } from "@/components/marketing/appHostLink";
import Link from "next/link";

import type { PublicRateCard } from "@/lib/api/rateCard";
import { CTA_LABEL, CTA_PRIMARY, CTA_SECONDARY } from "@/components/marketing/pageShell";

import { Section } from "./frame";
import { HeroCall } from "./mockups/heroCall";
import { TryLine } from "./tryLine";

/**
 * The hero: both halves of the product in one line, what a caller gets, the door, and one call
 * from the question to the saved lead.
 *
 * The line names answering AND calling out. "Answers your calls" alone, which stood here before,
 * hid half of what is sold. Its three lines are authored: "and calls your leads" is about 9em
 * wide, so 9vw keeps it inside the column from 320px and 3.75rem inside the wider half at `lg`.
 *
 * The words carry no entrance: they are the first thing a slow phone paints, and an entrance
 * starts them invisible.
 */
export function Hero({ open, rateCard }: { open: boolean; rateCard: PublicRateCard | null }) {
  return (
    <Section className="grid grid-cols-1 lg:grid-cols-[1.15fr_1fr]">
      <div className="flex flex-col justify-center px-4 pt-10 pb-9 sm:px-8 lg:py-16">
        <h1 className="text-[length:clamp(1.75rem,9vw,3.5rem)] leading-[1.04] font-normal tracking-[-0.035em] text-ink lg:text-[length:min(5vw,3.75rem)]">
          An AI agent that <br />
          answers your phone <br />
          and calls your leads
        </h1>
        <p className="mt-5 max-w-lg text-lg leading-7 text-pretty text-ink-muted lg:text-xl lg:leading-8">
          It speaks Telugu, Hindi and English, answers day and night, books visits, and tells you what each caller
          wanted.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-2 lg:mt-9">
          <AppHostLink href="/signup" data-hero-door="" className={CTA_PRIMARY}>
            {CTA_LABEL}
          </AppHostLink>
          <Link href="#capabilities" className={CTA_SECONDARY}>
            See what it does
          </Link>
        </div>
        <TryLine open={open} rateCard={rateCard} className="mt-4" />
      </div>
      <div className="flex items-center justify-center border-line bg-app px-4 py-9 max-lg:border-t sm:px-8 sm:py-12">
        <HeroCall />
      </div>
    </Section>
  );
}
