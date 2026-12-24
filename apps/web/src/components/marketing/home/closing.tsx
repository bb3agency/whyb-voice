import { AppHostLink } from "@/components/marketing/appHostLink";
import Link from "next/link";

import { CTA_LABEL, CTA_PRIMARY, CTA_SECONDARY } from "@/components/marketing/pageShell";
import { SIGNUP_CONTACT_EMAIL } from "@/lib/signupConfig";

import { Section, TITLE } from "./frame";

/** The last ask: one line and the door. */
export function Closing({ devSlug }: { devSlug?: string }) {
  return (
    <Section className="flex flex-col gap-6 px-4 py-12 sm:px-8 lg:flex-row lg:items-center lg:justify-between lg:py-20">
      <h2 className={`${TITLE} max-w-lg`}>Your next customer could already be trying to reach you</h2>
      <div className="flex flex-wrap items-center gap-2">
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
