"use client";

import { Check } from "lucide-react";

import { OpenUnder, RowOpener, SettingLine } from "@/components/callSentence";
import { Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { ProblemNotice, Skeleton, formatCount, formatDecimal, formatINR, hasNonZeroDigit } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { useVoiceTierComparison, type VoiceTierCompare } from "@/lib/api/voiceTiers";
import { formatINRExact } from "@/lib/numberDisplay";
import { say } from "@/lib/words/say";
import { useState } from "react";

/**
 * Clear against Studio (D-869): what a minute costs on each, with what each includes and which suits
 * this account one tap away. Everything is the server's (`/v1/billing/voice-tiers`); no rupee is
 * typed here. The voice is chosen per agent, on the agent's own screen, so the cards carry no switch
 * button.
 */
export function VoiceTiers({ session }: { session: Session }) {
  const comparison = useVoiceTierComparison(session);
  const data = comparison.data;
  if (comparison.error || !data) {
    return (
      <Panel>
        {comparison.error ? (
          <ProblemNotice what={say("The voice prices did not load.")} error={comparison.error} onRetry={() => void comparison.refetch()} />
        ) : (
          <Skeleton rows={4} label={say("Loading the voice comparison")} />
        )}
      </Panel>
    );
  }
  return (
    <ul aria-label={say("Clear or Studio")} className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
      {data.tiers.map((tier) => (
        <li key={tier.tier}>
          <VoiceTierCard
            tier={tier}
            notOffered={data.not_offered_notice}
            // The server recommends only a rung an agent can be put on.
            suits={tier.offered && tier.tier === data.recommended ? data.recommendation_reason : null}
          />
        </li>
      ))}
    </ul>
  );
}

/**
 * The rate a card shows: with open credit this account's own next-minute rate (the oldest purchase's,
 * which is what the next call is charged); with none, today's price, which every pack sells at.
 */
export function VoiceTierCard({
  tier,
  notOffered,
  suits = null,
}: {
  tier: VoiceTierCompare;
  /** The server's reason for a voice no agent can be put on. */
  notOffered: string | null;
  /** Why this is the voice for this account, on the one that is. */
  suits?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const used = hasNonZeroDigit(tier.minutes_this_month);
  // A rung no agent can be put on is not sold here: no benefits and no "best for" (e2e audit OB-5).
  const more = tier.offered || notOffered !== null;
  return (
    <Panel>
      <SettingLine className="leading-snug!">
        <h3 className="flex min-h-6 flex-wrap items-center gap-x-2.5 text-body font-semibold text-ink">
          {tier.label}
          {suits ? <StatusPill tone="ok">{say("Suits you")}</StatusPill> : null}
        </h3>
        <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5">
          <span className="text-figure tabular-nums text-ink">{formatINRExact(tier.your_inr_per_min ?? tier.from_inr_per_min)}</span>
          <span className="text-body text-ink-muted">{say("a minute")}</span>
        </p>
        <p className="mt-0.5 text-meta text-ink-muted">
          {tier.offered ? (
            <>
              {used ? say("{minutesThisMonth} minutes this month", { minutesThisMonth: formatDecimal(tier.minutes_this_month) }) : say("Not used this month")}
              {tier.minutes_left === null ? null : `, ${say("about {minutesLeft} left", { minutesLeft: formatCount(tier.minutes_left) })}`}
            </>
          ) : (
            say("Not open yet.")
          )}
        </p>
        {more ? (
          <div className="mt-1.5 -ml-2">
            <RowOpener
              label={tier.offered ? say("What you get") : say("Why not")}
              about={tier.label}
              open={open}
              onPress={() => setOpen(!open)}
            />
          </div>
        ) : null}
        <OpenUnder open={open}>
          <div className="space-y-2 text-body leading-normal text-ink-muted">
            {tier.offered ? (
              <>
                {suits ? <p className="text-ink">{suits}</p> : null}
                <ul className="space-y-1.5">
                  {tier.includes.map((line) => (
                    <li key={line} className="flex items-start gap-2 text-ink">
                      <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-brand-strong" />
                      {line}
                    </li>
                  ))}
                </ul>
                <p>{say("Best for: {bestFor}", { bestFor: tier.best_for })}</p>
                {used ? <p>{say("{chargedThisMonth} spent this month.", { chargedThisMonth: formatINR(tier.charged_this_month_inr) })}</p> : null}
                <p>{tier.your_inr_per_min === null ? say("The price on credit you buy today.") : say("The rate your next call is charged at.")}</p>
              </>
            ) : (
              <p>{notOffered}</p>
            )}
          </div>
        </OpenUnder>
      </SettingLine>
    </Panel>
  );
}
