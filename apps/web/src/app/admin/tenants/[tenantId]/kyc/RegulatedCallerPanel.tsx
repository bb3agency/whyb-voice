"use client";

import { useState } from "react";

import type { AdminAccess } from "@/app/admin/access";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { RadioGroup } from "@/components/arc/radio-group";
import { FIELD, FIELD_LABEL, ProblemNotice, formatIST } from "@/components/ui";
import { useRegulatedCaller, useSetRegulatedCaller, type RegulatedCaller } from "@/lib/api/regulatedCaller";

import { FoldedPanel } from "../FoldedPanel";

const REASON_MAX = 500;

/** Nobody has checked, and something says this client may be regulated. */
function owesACheck(state: RegulatedCaller): boolean {
  return state.decision === null && (state.by_business_type || state.talks_about_money === true);
}

function standing(state: RegulatedCaller): string {
  if (state.decision === true) return "Licensed. Calls out only from a 1600 number";
  if (state.decision === false) return "Not licensed. Can call out";
  if (state.by_business_type) return "Not checked. Outgoing calls blocked";
  if (state.talks_about_money) return "Not checked. Callers ask it about money";
  return "Not a finance business";
}

/**
 * Whether a finance or insurance regulator licenses this client (D-1181). TRAI lets such a
 * business start calls only from a 1600 number, which we do not supply, so a licensed client
 * only answers. The business type gives the starting answer; this records the checked one.
 */
export function RegulatedCallerPanel({ tenantId, access }: { tenantId: string; access: AdminAccess }) {
  const state = useRegulatedCaller(tenantId);
  if (state.error) return <ProblemNotice error={state.error} onRetry={() => void state.refetch()} />;
  if (!state.data) return null;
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
  const set = useSetRegulatedCaller(tenantId);
  const feedback = useActionFeedback(set, { errorDisplay: "inline" });
  const [choice, setChoice] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  return (
    <FoldedPanel title="Finance or insurance licence" subtitle={standing(state)} defaultOpen={owesACheck(state)}>
      <p className="text-body text-ink">
        Insurers, banks and finance companies may call out only from a 1600 number. We have none to give, so they can
        only answer calls.
      </p>
      {state.decision !== null ? (
        <div className="mt-3 space-y-2">
          <p className="text-body text-ink [overflow-wrap:anywhere]">
            Checked{state.decided_at ? ` ${formatIST(state.decided_at)}` : ""}: {state.reason}
          </p>
          <ActionButton
            variant="secondary"
            status={feedback.status}
            successLabel="Cleared"
            disabled={!access.allowed}
            onClick={() => set.mutate({ decision: null, reason: null })}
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
          <ActionButton
            variant="secondary"
            status={feedback.status}
            successLabel="Saved"
            disabled={!access.allowed || choice === null || !reason.trim()}
            onClick={() => set.mutate({ decision: choice === "yes", reason: reason.trim() })}
          >
            Save answer
          </ActionButton>
        </div>
      )}
      <ProblemNotice error={set.error} />
    </FoldedPanel>
  );
}
