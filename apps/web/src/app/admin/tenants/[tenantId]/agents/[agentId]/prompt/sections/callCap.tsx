"use client";

import { useState } from "react";

import { SavedNote } from "@/components/admin/kit";
import { useActionFeedback } from "@/components/arc/feedback";
import { NumberField } from "@/components/arc/number-field";
import { SaveBar } from "@/components/console/saveBar";
import { TEXT_ACTION } from "@/components/console/section";
import { SettingRow } from "@/components/console/settingRow";
import { ProblemNotice, Skeleton, formatCallCap, formatCount, formatINRExact } from "@/components/ui";
import type { useAdminAccess } from "@/app/admin/access";
import { useSetCallCap, useTenantLanes, type PendingState } from "@/lib/api/publishing";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { notHeardYet } from "../notHeardYet";

/**
 * The cost-runaway guard (§2b:107): the longest one call may run, and what that costs.
 *
 * It applies IMMEDIATELY — `set_call_cap` re-publishes a live agent in the same
 * transaction, so a cap that only landed in our table can never be shown as if the
 * engine were holding it — which is why these rows have no Apply step and say so.
 *
 * Seconds, not minutes, in the input: the column is seconds, the bounds published by
 * `/v1/agents/lanes` are seconds, and converting through minutes would silently
 * round a 330s cap set by anyone else. Everywhere it is only read, it is in minutes.
 *
 * The box holds typing to the bounds `/v1/agents/lanes` publishes and nothing more:
 * `call_cap_out_of_range` is the server's refusal, with its own message, and a second
 * copy of the rule here is a rule that drifts.
 */
export function CallCapRows({
  tenantId,
  agentId,
  slug,
  pending,
  failed,
  onRetry,
  write,
}: {
  tenantId: string;
  agentId: string;
  slug: string;
  pending: PendingState | undefined;
  /** Why `pending` did not load, or null while it is on its way. */
  failed: unknown;
  onRetry: () => void;
  write: ReturnType<typeof useAdminAccess>;
}) {
  const lanes = useTenantLanes(slug);
  const save = useSetCallCap({ tenantId, agentId, slug });
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const [editing, setEditing] = useState(false);
  // `null` is a real instruction (clear the override, fall back to the platform default).
  const [seconds, setSeconds] = useState<number | null>(null);
  const savedCap = pending?.call_cap_is_platform_default ? null : (pending?.effective_call_cap_s ?? null);
  useUnsavedGuard(editing && seconds !== savedCap);

  if (!pending)
    return failed != null ? (
      <ProblemNotice what="The longest call did not load." error={failed} onRetry={onRetry} />
    ) : (
      <Skeleton rows={1} />
    );

  const worstCase = save.data?.worst_case_call_cost_inr ?? pending.worst_case_call_cost_inr;
  const hasWorstCase = worstCase !== undefined && worstCase !== null;
  const changed = seconds !== savedCap;

  return (
    <>
      <div>
        <SettingRow
          label="Longest call"
          hint={pending.call_cap_is_platform_default ? "Platform default" : "Set for this agent"}
          value={<span className="tabular-nums">{formatCallCap(pending.effective_call_cap_s)}</span>}
          action={
            editing || !write.allowed ? undefined : (
              <button
                type="button"
                aria-label="Change the longest call"
                onClick={() => {
                  save.reset();
                  setSeconds(savedCap);
                  setEditing(true);
                }}
                className={TEXT_ACTION}
              >
                Change
              </button>
            )
          }
        />
        {editing && (
          <form
            className="settings-enter space-y-3 pb-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              // The box takes a typed number as it is left, so Save stands from the start.
              if (!changed) return setEditing(false);
              save.mutate({ max_call_duration_s: seconds }, { onSuccess: () => setEditing(false) });
            }}
          >
            <NumberField
              label="Longest call"
              /* A failed bounds read takes the limits off a box that still works, so it is
                 said; the server checks the number either way (§52). */
              hint={
                lanes.isError
                  ? "The allowed range did not load. We still check it when you save."
                  : lanes.data
                    ? `${formatCount(lanes.data.call_cap_min_s)} to ${formatCount(lanes.data.call_cap_max_s)} seconds. Empty uses the platform default, ${formatCallCap(lanes.data.call_cap_default_s)}.`
                    : "Empty uses the platform default, never unlimited."
              }
              value={seconds}
              onChange={setSeconds}
              optional
              unit="seconds"
              min={lanes.data?.call_cap_min_s ?? 1}
              max={lanes.data?.call_cap_max_s}
              step={1}
              largeStep={60}
              className="w-56"
            />
            <SaveBar
              label="Save"
              status={feedback.status}
              error={save.error}
              onCancel={() => setEditing(false)}
              note={
                !changed
                  ? undefined
                  : seconds === null
                    ? "Back to the platform default. Applies at once."
                    : `${formatCallCap(seconds)} a call. Applies at once.`
              }
            />
          </form>
        )}
        {save.data && !editing && (
          <div className="pb-3.5">
            <SavedNote>
              Saved. {formatCallCap(save.data.effective_call_cap_s)} a call
              {save.data.is_platform_default ? ", the platform default" : ""}.
              {/* The cap of an agent that is off is on the voice platform too, so the agent's own
                  state says whether a caller meets it. */}
              {pending.agent_status === "live" && save.data.engine_synced
                ? " Callers get it now."
                : ` ${notHeardYet(pending.agent_status === "live")}`}
            </SavedNote>
          </div>
        )}
      </div>
      {/* Null is "no rate on the plan", not free: rendering ₹0 would be a lie the client then
          sees on their own screen. `formatINRExact` formats the digits and never parses them
          (hard rule 7). */}
      <SettingRow
        label="Most one call can cost"
        value={
          <span className="tabular-nums">
            {hasWorstCase ? formatINRExact(worstCase) : "No rate on this plan"}
          </span>
        }
      />
    </>
  );
}
