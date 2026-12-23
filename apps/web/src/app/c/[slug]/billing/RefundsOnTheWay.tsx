"use client";

import { useState } from "react";

import { formatPayableINR } from "@/lib/numberDisplay";

import { Section, TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { ProblemNotice, formatIST } from "@/components/ui";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { Why } from "@/components/why";
import { useRefundsInFlight } from "@/lib/api/wallet";
import type { Session } from "@/lib/api/client";

/**
 * Refunds that have not reached the client yet. Their amount is set aside off the balance
 * the moment the refund is asked for (`set_aside`), so it cannot be spent on calls while
 * the refund processes. A processed refund is a "Refunded to you" row on the ledger, so it
 * leaves this list; with nothing in flight the panel is not drawn at all, like
 * `UnfinishedPayments`.
 */
export function RefundsOnTheWay({ session, held = false }: { session: Session; held?: boolean }) {
  const refunds = useRefundsInFlight(session);
  const [all, setAll] = useState(false);

  if (held || refunds.isLoading) return null;
  if (!refunds.data) {
    return (
      <Section panel title="Refunds on the way">
        <ProblemNotice
          what="Your refunds did not load."
          error={refunds.error ?? new Error("Your refunds did not load.")}
          onRetry={() => void refunds.refetch()}
        />
      </Section>
    );
  }
  if (refunds.data.length === 0) return null;

  return (
    <Section panel title="Refunds on the way">
      <ReadAgainFailed className="mb-4" what="Your refunds did not load again." read={refunds} />
      <ul className="divide-y divide-line">
        {(all ? refunds.data : refunds.data.slice(0, 1)).map((refund, index) => (
          <li
            // Two of one amount can be asked for in one moment.
            key={`${refund.requested_at}-${refund.amount_inr}-${index}`}
            className="py-3.5 text-body first:pt-0 last:pb-0"
          >
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
              <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-semibold tabular-nums text-ink">
                {formatPayableINR(refund.amount_inr)}
                <StatusPill tone="info">On its way</StatusPill>
              </p>
              <p className="text-meta text-ink-muted">Asked {formatIST(refund.requested_at)}</p>
            </div>
            {refund.set_aside && (
              <p className="mt-1 text-ink-muted">Set aside from your balance.</p>
            )}
            <p className="mt-1 text-ink-muted">
              Reaches you within {refund.reaches_you_within_working_days} working days.
            </p>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-x-6">
      {refunds.data.length > 1 ? (
        <button type="button" aria-expanded={all} aria-label={all ? "Show the newest refund only" : `Show all ${refunds.data.length} refunds`} className={TEXT_ACTION} onClick={() => setAll((was) => !was)}>
          {all ? "Show the newest only" : `Show all ${refunds.data.length}`}
        </button>
      ) : null}
      <Why label="When does my balance change?">
        {refunds.data.some((refund) => refund.set_aside) && (
          <p>
            A set-aside amount left your balance when the refund was asked for, so it cannot
            be spent on calls. If the refund does not go through, it comes back.
          </p>
        )}
        {refunds.data.some((refund) => !refund.set_aside) && (
          <p>
            When the refund arrives, it shows in your history as &ldquo;Refunded to you&rdquo;
            and comes off your balance.
          </p>
        )}
      </Why>
      </div>
    </Section>
  );
}
