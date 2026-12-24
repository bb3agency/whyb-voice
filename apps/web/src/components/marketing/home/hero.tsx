import { AppHostLink } from "@/components/marketing/appHostLink";
import Link from "next/link";

import { CTA_LABEL, CTA_PRIMARY, CTA_SECONDARY } from "@/components/marketing/pageShell";

import { Section } from "./frame";
import { HeroCall } from "./mockups/heroCall";

/**
 * The hero: what it does in five words, one sentence, the door, and a call being answered.
 *
 * The visitor is a shop or clinic owner on a phone, so the page shows a call, it does not
 * describe one. From `lg` the words stand at the foot of the left half and the call fills the
 * right; below it the call follows the button. The headline's two lines are authored: "calls in
 * Telugu" is about 7.3em wide, so 10vw keeps it inside the column from 320px.
 *
 * The words carry no entrance: they are the first thing a slow phone paints, and an entrance
 * starts them invisible.
 */
export function Hero() {
  return (
    <Section className="grid grid-cols-1 lg:min-h-[41rem] lg:grid-cols-2">
      <div className="flex flex-col justify-end px-4 pt-10 pb-8 sm:px-8 lg:px-12 lg:pb-12">
        <h1 className="text-[length:clamp(2rem,10vw,3rem)] leading-[1.06] font-normal tracking-[-0.025em] text-ink lg:text-[3.25rem]">
          AI answers your <br />
          calls in Telugu
        </h1>
        <p className="mt-4 max-w-md text-lg leading-7 text-pretty text-ink-muted">
          Hindi and English too. It calls your new enquiries, and saves every lead.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-2">
          <AppHostLink href="/signup" data-hero-door="" className={CTA_PRIMARY}>
            {CTA_LABEL}
          </AppHostLink>
          <Link href="#capabilities" className={CTA_SECONDARY}>
            See what it does
          </Link>
        </div>
      </div>
      <div className="flex items-center justify-center border-line bg-app px-4 py-9 max-lg:border-t sm:py-12 sm:px-8">
        <HeroCall />
      </div>
    </Section>
  );
}
