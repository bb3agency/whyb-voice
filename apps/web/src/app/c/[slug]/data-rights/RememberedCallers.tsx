"use client";

/**
 * WHAT YOUR AGENTS REMEMBER (W7.3): the callers agents with memory on may remember, and
 * Forget for each.
 *
 * The list is read from this account's own calls. Forget files the same erasure as "Erase a
 * person's data" above, by the call's id so the number never leaves the server.
 */

import { Brain } from "lucide-react";
import { useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { SentenceList, ThingRow } from "@/components/callSentence";
import { InfoTip } from "@/components/console/infoTip";
import { PlainCard } from "@/components/console/lightCards";
import { TEXT_ACTION_DANGER } from "@/components/console/section";
import { ConfirmDialog } from "@/components/confirmDialog";
import { TypedConfirmation } from "@/components/typedConfirmation";
import { ProblemNotice, Skeleton, formatCountOf, formatISTDate } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { useActAccess } from "@/lib/api/hooks";
import { useForgetCaller, useRememberedCallers, type RememberedCaller } from "@/lib/api/rememberedCallers";
import { outcomeLabel } from "@/lib/callReview";

import { ERASE_CONFIRMATION } from "./Erasure";

export const REMEMBER_COPY = {
  title: "What your agents remember",
  description: "Callers your agents may remember from earlier calls.",
  why: "Listed from your own calls with agents whose memory is on. Forget erases what we hold about the person.",
  off: "Memory is off. Every call starts fresh.",
  offWithPeople: "Memory is off. These people were remembered before.",
  empty: "Nobody yet.",
  more: "Showing the newest callers only.",
  forget: "Forget",
  confirmTitle: (who: string) => `Forget ${who}?`,
  confirmBody:
    "This erases this person's calls, recordings past the legal hold and details from your account. It cannot be undone.",
  confirm: "Forget this caller",
  pending: "Filing…",
  done: "Erasure filed",
  doneDetail: "It is under Erasure requests.",
} as const;

export function callerName(caller: Pick<RememberedCaller, "lead_name" | "last4">): string {
  return caller.lead_name?.trim() || `Caller ending ${caller.last4}`;
}

export function RememberedCallers({ session }: { session: Session }) {
  const list = useRememberedCallers(session);
  const forget = useForgetCaller(session);
  const feedback = useActionFeedback(forget, {
    errorDisplay: "inline",
    successToast: REMEMBER_COPY.done,
    successDescription: REMEMBER_COPY.doneDetail,
  });
  const access = useActAccess(session, "org:manage", "compliance.erasure_request", "forget a caller");
  const [asking, setAsking] = useState<RememberedCaller | null>(null);
  // The same erasure as "Erase someone's data", so the same word is typed to file it.
  const [typed, setTyped] = useState("");

  return (
    <PlainCard
      icon={Brain}
      place="garden"
      title={REMEMBER_COPY.title}
      end={
        <InfoTip label={REMEMBER_COPY.title.toLowerCase()} align="end">
          <p>{REMEMBER_COPY.description}</p>
          <p>{REMEMBER_COPY.why}</p>
        </InfoTip>
      }
    >
      {list.isLoading ? (
        <div className="py-3">
          <Skeleton rows={3} label="Loading the callers your agents may remember" />
        </div>
      ) : !list.data ? (
        <div className="py-3">
          <ProblemNotice error={list.error ?? new Error("The list did not load.")} what="What your agents remember did not load." onRetry={() => void list.refetch()} />
        </div>
      ) : list.data.callers.length === 0 ? (
        <p className="py-3 text-body text-ink-muted">{list.data.memory_on ? REMEMBER_COPY.empty : REMEMBER_COPY.off}</p>
      ) : (
        <>
          {list.data.memory_on ? null : <p className="border-b border-line py-3 text-body text-ink-muted">{REMEMBER_COPY.offWithPeople}</p>}
          <SentenceList bare label={REMEMBER_COPY.title}>
            {list.data.callers.map((caller) => {
              const outcome = outcomeLabel(caller.last_outcome);
              return (
                <ThingRow
                  key={caller.call_id}
                  end={
                    <button
                      type="button"
                      onClick={() => {
                        setTyped("");
                        setAsking(caller);
                      }}
                      disabled={!access.allowed}
                      title={access.reason ?? undefined}
                      aria-label={`${REMEMBER_COPY.forget} ${callerName(caller)}`}
                      className={`${TEXT_ACTION_DANGER} mx-0 -mr-2`}
                    >
                      {REMEMBER_COPY.forget}
                    </button>
                  }
                >
                  <span className="font-semibold">{callerName(caller)}</span>
                  <span className="mt-0.5 block text-meta text-ink-muted">
                    {formatCountOf(caller.calls, "call")}, last {formatISTDate(caller.last_call_at)}. {caller.agent_name}
                    {outcome ? `, ${outcome.charAt(0).toLowerCase()}${outcome.slice(1)}` : ""}
                  </span>
                </ThingRow>
              );
            })}
          </SentenceList>
          {list.data.more ? <p className="border-t border-line py-3 text-meta text-ink-muted">{REMEMBER_COPY.more}</p> : null}
        </>
      )}
      {asking ? (
        <ConfirmDialog
          title={REMEMBER_COPY.confirmTitle(callerName(asking))}
          confirmLabel={REMEMBER_COPY.confirm}
          pendingLabel={REMEMBER_COPY.pending}
          status={feedback.status}
          confirmDisabled={typed !== ERASE_CONFIRMATION}
          error={feedback.error}
          onCancel={() => {
            feedback.reset();
            setAsking(null);
          }}
          onConfirm={() =>
            forget.mutate(asking.call_id, {
              onSuccess: () => setAsking(null),
            })
          }
        >
          <span className="block">{REMEMBER_COPY.confirmBody}</span>
          <div className="mt-3">
            <TypedConfirmation id="forget-confirmation" match="exact" phrase={ERASE_CONFIRMATION} value={typed} onChange={setTyped} />
          </div>
        </ConfirmDialog>
      ) : null}
    </PlainCard>
  );
}
