"use client";

import { useState } from "react";

import type { AdminAccess } from "@/app/admin/access";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { RadioGroup } from "@/components/arc/radio-group";
import { SavedNote } from "@/components/admin/kit";
import { ConfirmDialog } from "@/components/confirmDialog";
import { FIELD, FIELD_LABEL, ProblemNotice, RestrictionNote, Skeleton, formatIST } from "@/components/ui";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { useRegulatedCaller, useSetRegulatedCaller, type RegulatedCaller } from "@/lib/api/regulatedCaller";

import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { useLanded } from "@/app/admin/useLanded";

import { FoldedPanel } from "../FoldedPanel";
import { useClientName } from "../clientRows";

const REASON_MAX = 500;

/** Nobody has checked, and something says this client may be regulated. */
export function owesACheck(state: RegulatedCaller): boolean {
  return state.decision === null && (state.by_business_type || state.talks_about_money === true);
}

function standing(state: RegulatedCaller): string {
  if (state.decision === true) return "Licensed. Outgoing calls blocked";
  if (state.decision === false) return "Not licensed. Can call out";
  if (state.by_business_type) return "Not checked. Outgoing calls blocked";
  if (state.talks_about_money) return "Not checked. Callers ask it about money";
  return "Not checked. Nothing says it is a finance business";
}

/**
 * Whether a finance or insurance regulator licenses this client (D-1181). TRAI lets such a
 * business start calls only from a 1600 number, which we do not supply, so a licensed client
 * only answers. The business type gives the starting answer; this records the checked one.
 */
export function RegulatedCallerPanel({ tenantId, access }: { tenantId: string; access: AdminAccess }) {
  const state = useRegulatedCaller(tenantId);
  if (state.error && !state.data)
    return (
      <div>
        <ProblemNotice what="The licence check did not load." error={state.error} onRetry={() => void state.refetch()} />
      </div>

    );
  if (!state.data)
    return (
      <Skeleton rows={1} label="Loading the licence check" />

    );
  return <RegulatedCallerCard tenantId={tenantId} state={state.data} access={access} />;
}

function RegulatedCallerCard({
  tenantId,
  state,
  access,
}: {
  tenantId: string;
  state: RegulatedCaller;
  access: AdminAccess;
}) {
  const clientName = useClientName(tenantId);
  const set = useSetRegulatedCaller(tenantId);
  const feedback = useActionFeedback(set, { errorDisplay: "inline" });
  const [choice, setChoice] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [clearing, setClearing] = useState(false);
  const touched = choice !== null || reason !== "";
  useUnsavedGuard(touched);
  // Emptied by either write: a cleared answer left filled in is one press from being recorded again.
  const empty = () => {
    setChoice(null);
    setReason("");
  };
  useLanded(set.error, clearing && state.decision === null, () => {
    set.reset();
    setClearing(false);
  });
  // One button takes the other's place as a write lands, so neither may wear the other's tick.
  const cleared = set.variables?.decision === null;
  const missing =
    choice === null ? "Choose an answer first." : reason.trim() ? null : "Say what you checked.";
  return (
    <FoldedPanel title="Finance or insurance licence" subtitle={standing(state)} defaultOpen={owesACheck(state)}>
      <p className="text-body text-ink">
        Insurers, banks and finance companies may call out only from a 1600 number. We have none to give, so they can
        only answer calls.
      </p>
      {access.reason && (
        <div className="mt-3">
          <RestrictionNote reason={access.reason} />
        </div>
      )}
      {state.decision !== null ? (
        <div className="mt-3 space-y-2">
          <p className="text-body text-ink [overflow-wrap:anywhere]">
            Checked{state.decided_by ? ` by ${state.decided_by}` : ""}
            {state.decided_at ? ` ${formatIST(state.decided_at, { year: true })}` : ""}: {state.reason}
          </p>
          <ActionButton
            variant="secondary"
            disabled={!access.allowed}
            onClick={() => {
              resetIfSettled(set);
              setClearing(true);
            }}
          >
            Clear this answer
          </ActionButton>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <RadioGroup
            label="Does a finance or insurance regulator license this business?"
            options={[
              { value: "yes", label: "Yes", hint: "RBI, IRDAI, SEBI or PFRDA. Outgoing calls stay blocked." },
              { value: "no", label: "No", hint: "It can call out from its ordinary number." },
            ]}
            value={choice}
            onChange={setChoice}
            disabled={!access.allowed}
          />
          <label className="block">
            <span className={FIELD_LABEL}>What you checked</span>
            <input
              className={FIELD}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={REASON_MAX}
              disabled={!access.allowed}
            />
          </label>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <ActionButton
              variant="secondary"
              status={cleared ? "idle" : feedback.status}
              successLabel="Saved"
              disabled={!access.allowed || missing !== null}
              onClick={() =>
                set.mutate({ decision: choice === "yes", reason: reason.trim() }, { onSuccess: empty })
              }
            >
              Save answer
            </ActionButton>
            {access.allowed && missing && !set.isPending && (
              <span className="text-meta text-ink-muted">{missing}</span>
            )}
          </div>
        </div>
      )}
      {set.isSuccess && !touched && (
        <SavedNote className="mt-3">{cleared ? "Answer cleared." : "Answer saved."}</SavedNote>
      )}
      {!clearing && set.error != null && (
        <div className="mt-3">
          <ProblemNotice error={set.error} />
        </div>
      )}
      {clearing && (
        <ConfirmDialog
          title="Clear this answer?"
          confirmLabel="Clear it"
          pendingLabel="Clearing…"
          tone={state.by_business_type ? "danger" : "primary"}
          status={feedback.status}
          error={set.error}
          onCancel={() => setClearing(false)}
          onConfirm={() =>
            set.mutate(
              { decision: null, reason: null },
              {
                onSuccess: () => {
                  empty();
                  setClearing(false);
                },
              },
            )
          }
        >
          {state.by_business_type
            ? `Outgoing calls of ${clientName} are blocked until somebody checks again.`
            : `The client goes back to not checked: ${clientName}.`}
        </ConfirmDialog>
      )}
    </FoldedPanel>
  );
}
