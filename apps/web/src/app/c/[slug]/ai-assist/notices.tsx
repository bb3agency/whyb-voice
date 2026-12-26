"use client";

import { useState } from "react";

import {
  NoticeBox,
  PRIMARY_BUTTON,
  RestrictionNote,
  formatINR,
} from "@/components/ui";
import { useActionFeedback } from "@/components/arc/feedback";
import { AcceptChargeDialog, ExtraUnavailable } from "@/components/aiExtraDialog";
import { useBuyAiExtra, type AiQuota } from "@/lib/api/aiQuota";
import { useWriteAccess } from "@/lib/api/hooks";
import type { Session } from "@/lib/api/client";
import { formatBillingMonth } from "@/lib/billingMonth";

import { AI_ASSIST_COPY as COPY, addedLine, ceilingTitle, ceilingWay } from "./copy";

/** "1 January", after the server's own billing month ("2026-12"). */
function firstOfNextMonth(month: string): string {
  const [year = 0, now = 0] = month.split("-").map(Number);
  const next = formatBillingMonth(`${year + (now === 12 ? 1 : 0)}-${String((now % 12) + 1).padStart(2, "0")}`);
  return `1 ${next.replace(/ \d{4}$/, "")}`;
}

/**
 * What state this month is in, in the SERVER's own words.
 *
 * The four states are named by the API (`state`), not derived here from three numbers,
 * for the reason the module docstring gives: two implementations of "is this account at
 * its ceiling" is how a screen ends up offering a purchase the route will refuse.
 */
export function StateNotice({ quota, session }: { quota: AiQuota; session: Session }) {
  // Held here, not in the ceiling notice: the purchase ends that state, so a notice drawn only
  // while it lasts could never say the money was taken.
  const buy = useBuyAiExtra(session);
  return (
    <>
      <MonthState quota={quota} session={session} buy={buy} />
      {buy.data ? (
        <div role="status">
          <NoticeBox tone="ok" title={COPY.addedTitle}>
            <p className="mt-1">{addedLine(formatINR(buy.data.extra_block_inr))}</p>
          </NoticeBox>
        </div>
      ) : null}
    </>
  );
}

type Purchase = ReturnType<typeof useBuyAiExtra>;

function MonthState({ quota, session, buy }: { quota: AiQuota; session: Session; buy: Purchase }) {
  if (quota.state === "platform_paused") {
    return (
      <NoticeBox
        tone="warn"
        title={COPY.pausedTitle}
        info={COPY.pausedTip}
      >
        {COPY.pausedBody}
      </NoticeBox>
    );
  }

  if (quota.state === "exhausted") {
    return (
      <NoticeBox tone="stop" title={COPY.finishedTitle}>
        {COPY.finishedBody}
      </NoticeBox>
    );
  }

  if (quota.state === "ceiling_reached") {
    return <CeilingReached quota={quota} session={session} buy={buy} />;
  }

  return null;
}

/** The ceiling, and the only control in this console that debits a wallet. */
function CeilingReached({ quota, session, buy }: { quota: AiQuota; session: Session; buy: Purchase }) {
  const [asking, setAsking] = useState(false);
  // The dialog shows a failure beside its button, and success closes it onto the "Added" notice.
  const buyFeedback = useActionFeedback(buy, { errorDisplay: "inline" });
  // `POST /v1/billing/ai-quota/extra` requires `org:manage` — a MUTATING permission, so
  // `staff` does not hold it and an impersonating operator is refused it (D-22).
  // Disabled with the reason beside it, rather than a 403 after the click.
  const write = useWriteAccess(session, "org:manage", "add more AI help");

  return (
    <>
      <NoticeBox tone="warn" title={ceilingTitle(formatBillingMonth(quota.month).replace(/ \d{4}$/, ""))}>
        <p>{ceilingWay(firstOfNextMonth(quota.month), quota.extra_available)}</p>
        <p>{COPY.ceilingCarryOn}</p>
        {quota.extra_available ? (
          <>
            <div className="mt-3 empty:hidden">
              <RestrictionNote reason={write.reason} />
            </div>
            <button
              type="button"
              className={`${PRIMARY_BUTTON} mt-3 max-sm:w-full max-sm:justify-center`}
              disabled={!write.allowed}
              onClick={() => setAsking(true)}
            >
              {COPY.seePrice}
            </button>
          </>
        ) : (
          <p className="mt-3">
            <ExtraUnavailable session={session} quota={quota} />
          </p>
        )}
      </NoticeBox>

      {asking && (
        <AcceptChargeDialog
          quota={quota}
          pending={buyFeedback.status === "pending"}
          error={buy.error}
          onCancel={() => {
            buy.reset();
            setAsking(false);
          }}
          onAccept={() =>
            // The SERVER's figure, echoed back untouched. Nothing here computes an
            // amount, and a mismatch is refused rather than clamped.
            buy.mutate(quota.extra_block_inr, { onSuccess: () => setAsking(false) })
          }
        />
      )}
    </>
  );
}

export function Row({
  label,
  value,
  emphasis,
  muted,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
  /** A COMPONENT of the row above, not a charge of its own — rendered a step in and a
   *  shade back so nobody adds it to the total it is already inside (D-608). */
  muted?: boolean;
}) {
  return (
    <div className={`flex flex-wrap justify-between gap-x-4${muted ? " pl-3" : ""}`}>
      <dt className={`min-w-0 flex-1 basis-24 ${muted ? "text-ink-faint" : "text-ink-muted"}`}>{label}</dt>
      <dd
        className={
          emphasis
            ? "ml-auto shrink-0 font-semibold tabular-nums text-ink"
            : muted
              ? "ml-auto shrink-0 tabular-nums text-ink-faint"
              : "ml-auto shrink-0 tabular-nums text-ink-muted"
        }
      >
        {value}
      </dd>
    </div>
  );
}
