import { Check } from "lucide-react";
import Link from "next/link";

import { AppHostLink } from "@/components/marketing/appHostLink";
import { CTA_LABEL, CTA_PRIMARY, CTA_SECONDARY } from "@/components/marketing/pageShell";
import {
  minuteRate,
  tierLabel,
  VOICE_TIERS,
  voiceNotOffered,
  voiceNotOfferedNotice,
  type PublicRateCard,
  type VoiceTier,
} from "@/lib/api/rateCard";
import { formatINRExact } from "@/lib/numberDisplay";
import { WORKED_MONTH_CAVEAT, workedMonthRows } from "@/lib/workedMonth";

import { Head, NAME, Section, WORDS } from "./frame";

/**
 * What a minute costs, in one glance.
 *
 * THE FIGURES ARE SERVED: `app/page.tsx` awaits `GET /v1/public/rate-card` and hands the card
 * down. `null` is a first-class answer, and then the price page is offered instead of a stale
 * figure. No rupee figure is typed in this tree (`publicLanding.test.tsx`). The comparison with
 * hiring lives on `/roi`, whole.
 */
const VOICE_WORDS: Record<VoiceTier, string> = {
  clear: "A natural voice for everyday calls.",
  studio: "A richer voice for calls where tone matters.",
};

/** Three things the buyer keeps control of. Each one is enforced, not promised. */
const RISK_REVERSAL: readonly string[] = [
  // The agent, not "every word": its replies are made on the call, and knowledge an owner adds
  // goes live on submission (D-658).
  "You approve the agent before it goes live",
  "It calls no one until you launch it",
  "Pause it from your dashboard any time",
];

const CELL = "flex flex-col px-4 py-7 sm:px-8 lg:py-12";

export function Cost({ rateCard }: { rateCard: PublicRateCard | null }) {
  const held = rateCard === null ? null : voiceNotOffered(rateCard);
  const month =
    rateCard?.worked_month == null
      ? []
      : workedMonthRows(
          rateCard.worked_month,
          "clear",
          { clear: tierLabel(rateCard, "clear"), studio: tierLabel(rateCard, "studio") },
          "priced above",
        );
  return (
    <Section id="cost">
      <Head title="Pay by the minute">Same price on every pack. No setup fee.</Head>
      <div className="grid border-t border-line min-[21.25rem]:grid-cols-2 md:grid-cols-3">
        {rateCard === null
          ? null
          : VOICE_TIERS.map((voice) => (
              <div key={voice} className={`${CELL} border-line max-[21.25rem]:border-b min-[21.25rem]:first:border-r md:border-r`}>
                <h3 className={NAME}>{tierLabel(rateCard, voice)}</h3>
                <p className="mt-3 text-ink sm:mt-6">
                  <span className="text-[length:min(2.25rem,11vw)] leading-none sm:text-5xl font-normal tracking-[-0.03em] tabular-nums">
                    {formatINRExact(minuteRate(rateCard, voice))}
                  </span>{" "}
                  <span className="inline-block text-base whitespace-nowrap text-ink-muted max-sm:mt-1 max-sm:block">a minute</span>
                </p>
                <p className={`${WORDS} mt-3`}>{VOICE_WORDS[voice]}</p>
              </div>
            ))}
        <div className={`${CELL} border-line max-md:border-t min-[21.25rem]:max-md:col-span-2 ${rateCard === null ? "md:col-span-3" : ""}`}>
          <h3 className={NAME}>Compare with hiring</h3>
          <p className={`${WORDS} mt-2`}>
            Enter your calls a day and what one telecaller costs you.
          </p>
          <div className="mt-4 flex flex-wrap gap-2 md:mt-auto md:pt-6">
            <Link href="/roi" className={CTA_SECONDARY}>
              Compare costs
            </Link>
            <Link href="/pricing" className={CTA_SECONDARY}>
              See all prices
            </Link>
          </div>
        </div>
      </div>
      {rateCard !== null && held !== null ? (
        <p className={`${WORDS} border-t border-line px-4 py-5 sm:px-8`}>
          {tierLabel(rateCard, held)}: {voiceNotOfferedNotice(rateCard)}
        </p>
      ) : null}
      {month.length > 0 ? (
        <div className="border-t border-line px-4 py-6 sm:px-8 lg:py-8">
          <ul className="grid gap-x-10 gap-y-5 md:grid-cols-2">
            {month.map((row) => (
              <li key={row.voice}>
                <h3 className={`${NAME} tabular-nums`}>{row.headline}</h3>
                <p className={`${WORDS} mt-1 tabular-nums`}>{row.breakdown}</p>
              </li>
            ))}
          </ul>
          <p className={`${WORDS} mt-4`}>{WORKED_MONTH_CAVEAT}</p>
        </div>
      ) : null}
      <div className="flex flex-col gap-5 border-t border-line px-4 py-6 sm:px-8 lg:flex-row lg:items-center lg:justify-between">
        <ul className="flex flex-col gap-2.5 lg:flex-row lg:gap-8">
          {RISK_REVERSAL.map((promise) => (
            <li key={promise} className="flex items-start gap-2 text-base text-balance text-ink-muted">
              <Check aria-hidden className="mt-1 h-4 w-4 shrink-0 text-brand-strong dark:text-brand-bright" strokeWidth={2.5} />
              {promise}
            </li>
          ))}
        </ul>
        <AppHostLink href="/signup" className={`${CTA_PRIMARY} shrink-0 self-start lg:self-center`}>
          {CTA_LABEL}
        </AppHostLink>
      </div>
    </Section>
  );
}
