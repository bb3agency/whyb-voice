"use client";

import { useState, type ReactNode } from "react";
import { Undo2 } from "lucide-react";

import { formatPayableINR } from "@/lib/numberDisplay";

import { Section, TEXT_ACTION } from "@/components/console/section";
import { RowCards, RowInfo, SentenceList, SentenceRow } from "@/components/callSentence";
import { ProblemNotice, formatIST } from "@/components/ui";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { useRefundsInFlight } from "@/lib/api/wallet";
import type { Session } from "@/lib/api/client";

import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";
import { RowValue } from "@/components/console/rowValue";

/**
 * Refunds that have not reached the client yet. Their amount is set aside off the balance
 * the moment the refund is asked for (`set_aside`), so it cannot be spent on calls while
 * the refund processes. A processed refund is a "Refunded to you" row on the ledger, so it
 * leaves this list; with nothing in flight the panel is not drawn at all, like
 * `UnfinishedPayments`.
 *
 * A row on the Overview, whose chip says it while folded; a panel over the other views, which
 * have no rows for it to be one of.
 */
export function RefundsOnTheWay({
  session,
  held = false,
  row = false,
}: {
  session: Session;
  held?: boolean;
  row?: boolean;
}) {
  const refunds = useRefundsInFlight(session);
  const [all, setAll] = useState(false);

  if (held || refunds.isLoading) return null;
  const newest = refunds.data?.[0];
  if (refunds.data && !newest) return null;
  const box = (inside: ReactNode) =>
    row ? (
      <FoldSection
        id="refunds"
        title={refunds.data && refunds.data.length > 1 ? "Refunds" : "Refund"}
        tone="materials"
        icon={Undo2}
        value={
          newest ? (
            <RowValue tone="info" chip="On its way">
              {formatPayableINR(newest.amount_inr)}
              {refunds.data!.length > 1 ? ` and ${refunds.data!.length - 1} more` : null}
            </RowValue>
          ) : (
            NOT_LOADED
          )
        }
      >
        <RowCards>{inside}</RowCards>
      </FoldSection>
    ) : (
      <Section panel title="Refunds on the way">
        {inside}
      </Section>
    );
  if (!refunds.data) {
    return box(
      <ProblemNotice
        what="Your refunds did not load."
        error={refunds.error ?? new Error("Your refunds did not load.")}
        onRetry={() => void refunds.refetch()}
      />,
    );
  }

  return box(
    <>
      <ReadAgainFailed className="mb-4" what="Your refunds did not load again." read={refunds} />
      <SentenceList
        // Over the other views it stands in a panel that has its own title.
        bare={!row}
        label="Refunds on the way"
        foot={
          refunds.data.length > 1 ? (
            <div className="border-t border-line py-1.5">
              <button
                type="button"
                aria-expanded={all}
                aria-label={all ? "Show the newest refund only" : `Show all ${refunds.data.length} refunds`}
                className={TEXT_ACTION}
                onClick={() => setAll((was) => !was)}
              >
                {all ? "Show the newest only" : `Show all ${refunds.data.length}`}
              </button>
            </div>
          ) : null
        }
      >
        {(all ? refunds.data : refunds.data.slice(0, 1)).map((refund, index) => (
          <SentenceRow
            // Two of one amount can be asked for in one moment.
            key={`${refund.requested_at}-${refund.amount_inr}-${index}`}
            icon={Undo2}
            place="sea"
            plain
          >
            <span className="font-semibold tabular-nums">{formatPayableINR(refund.amount_inr)}</span> reaches you within{" "}
            {refund.reaches_you_within_working_days} working days
            <RowInfo about="when your balance changes">
              {refund.set_aside ? (
                <p>
                  This amount left your balance when the refund was asked for, so it cannot be spent on calls. If the
                  refund does not go through, it comes back.
                </p>
              ) : (
                <p>
                  When the refund arrives, it shows in your history as &ldquo;Refunded to you&rdquo; and comes off your
                  balance.
                </p>
              )}
            </RowInfo>
            <span className="mt-0.5 block text-meta text-ink-muted">
              Asked {formatIST(refund.requested_at)}
              {refund.set_aside ? ". Set aside from your balance." : null}
            </span>
          </SentenceRow>
        ))}
      </SentenceList>
    </>,
  );
}
