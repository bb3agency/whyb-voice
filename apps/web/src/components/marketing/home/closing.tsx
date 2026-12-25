import { AppHostLink } from "@/components/marketing/appHostLink";
import Link from "next/link";

import { CTA_LABEL, CTA_PRIMARY, CTA_SECONDARY } from "@/components/marketing/pageShell";
import type { PublicRateCard } from "@/lib/api/rateCard";
import { SIGNUP_CONTACT_EMAIL } from "@/lib/signupConfig";

import { Section, TITLE, WORDS } from "./frame";
import { TryLine } from "./tryLine";

/** The last ask: one line, what starting costs and the door. */
export function Closing({ devSlug, open = false, rateCard = null }: { devSlug?: string; open?: boolean; rateCard?: PublicRateCard | null }) {
  return (
    <Section className="flex flex-col gap-6 px-4 py-16 sm:px-8 lg:flex-row lg:items-center lg:justify-between lg:py-20">
      <div>
        <h2 className={`${TITLE} max-w-lg`}>Hear it on your own phone</h2>
        {/* The test call is placed to the owner's phone, not by it (D-697). */}
        <p className={`${WORDS} mt-3 max-w-lg`}>Set up an agent and take a test call first.</p>
        <TryLine open={open} rateCard={rateCard} className="mt-1" />
      </div>
      <div className="flex flex-wrap items-center gap-2 max-lg:flex-row-reverse max-lg:justify-end">
        {/* Local development only: unset in every deployed build. */}
        {devSlug ? (
          <Link href={`/c/${devSlug}`} className={CTA_SECONDARY}>
            Open {devSlug}
          </Link>
        ) : null}
        {SIGNUP_CONTACT_EMAIL ? (
          <a href={`mailto:${SIGNUP_CONTACT_EMAIL}`} className={CTA_SECONDARY}>
            Write to us
          </a>
        ) : null}
        <AppHostLink href="/signup" className={CTA_PRIMARY}>
          {CTA_LABEL}
        </AppHostLink>
      </div>
    </Section>
  );
}
