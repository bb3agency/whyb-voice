import Link from "next/link";

import { COMPLIANCE_INVARIANTS } from "@/lib/marketing/compliance";
import { INLINE_LINK, LONE_LINK } from "@/components/marketing/pageShell";

import { Section } from "./frame";

/** The four rules by name, in one strip. The sentences behind them are in the questions below. */
export function Rules() {
  return (
    <Section id="rules" className="px-4 py-8 max-lg:py-10 sm:px-8 lg:py-10">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 className="text-lg leading-6 font-emphasis text-ink">Rules on every call</h2>
        <Link href="/trust" className={`${INLINE_LINK} ${LONE_LINK} text-base`}>
          How each one works
        </Link>
      </div>
      <ul className="mt-5 grid gap-x-6 gap-y-3 min-[34rem]:grid-cols-2 lg:grid-cols-4">
        {COMPLIANCE_INVARIANTS.map(({ icon: Icon, title }) => (
          <li key={title} className="flex items-start gap-2.5 text-base leading-6 text-balance text-ink-muted">
            <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-brand-strong" strokeWidth={1.75} />
            {title}
          </li>
        ))}
      </ul>
    </Section>
  );
}
