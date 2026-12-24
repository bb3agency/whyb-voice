import Link from "next/link";

import { AppHostLink } from "@/components/marketing/appHostLink";
import { CTA_LABEL, CTA_PRIMARY, CTA_SECONDARY } from "@/components/marketing/pageShell";
import type { PublicRateCard } from "@/lib/api/rateCard";
import { SIGNUP_CONTACT_EMAIL } from "@/lib/signupConfig";

import { Section, TRAY, WORDS } from "./frame";
import { HeroWave } from "./mockups/heroWave";
import { MockStage } from "./mockups/stage";
import { TryLine } from "./tryLine";

/** The last ask: the agent's own mark, one line and the door, set as large as the first screen. */
export function Closing({ devSlug, open = false, rateCard = null }: { devSlug?: string; open?: boolean; rateCard?: PublicRateCard | null }) {
  return (
    <Section className="px-3 py-3">
      <div className={`${TRAY} flex flex-col items-center px-4 py-12 text-center sm:px-8 lg:py-20`}>
        <MockStage className="relative size-20 overflow-hidden rounded-[34%] rounded-br-none lg:size-24">
          <img src="/brand/home/voice.webp" alt="" width={720} height={720} loading="lazy" className="mk-drift absolute -inset-1/4 size-[150%] max-w-none" />
          <HeroWave className="absolute inset-0 m-auto w-[62%]" />
        </MockStage>
        <h2 className="mt-7 max-w-2xl text-[length:clamp(1.75rem,8vw,3.25rem)] leading-[1.06] font-normal tracking-[-0.03em] text-balance text-ink">
          Hear it on your own phone
        </h2>
        {/* The test call is placed to the owner's phone, not by it (D-697). */}
        <p className={`${WORDS} mt-4 max-w-md`}>Tell it about your business, and it calls you for a test.</p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
          <AppHostLink href="/signup" className={CTA_PRIMARY}>
            {CTA_LABEL}
          </AppHostLink>
          {SIGNUP_CONTACT_EMAIL ? (
            <a href={`mailto:${SIGNUP_CONTACT_EMAIL}`} className={CTA_SECONDARY}>
              Write to us
            </a>
          ) : null}
          {/* Local development only: unset in every deployed build. */}
          {devSlug ? (
            <Link href={`/c/${devSlug}`} className={CTA_SECONDARY}>
              Open {devSlug}
            </Link>
          ) : null}
        </div>
        <TryLine open={open} rateCard={rateCard} className="mt-4" />
      </div>
    </Section>
  );
}
