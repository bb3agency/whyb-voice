"use client";

import { Section } from "@/components/console/section";
import { useState, type ReactNode } from "react";

import { SavedNote } from "@/components/admin/kit";
import { FIELD, FIELD_HINT, FIELD_LABEL, ProblemNotice, RestrictionNote } from "@/components/ui";
import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import type { useAdminAccess } from "@/app/admin/access";
import {
  LIFECYCLE_COPY,
  type LifecycleStatus,
  type useSetTenantStatus,
} from "@/lib/api/commercials";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { resetIfSettled } from "@/app/admin/resetIfSettled";

/** What a move did, said under the button. */
const MOVED: Record<LifecycleStatus, string> = {
  suspended: "Suspended. Outgoing calls stop from the next call, and the client is emailed.",
  active: "Active. Outgoing calls may start from the next call.",
};

const CHOICES = Object.keys(LIFECYCLE_COPY) as LifecycleStatus[];

/**
 * The one move available from the account's current state.
 *
 * An active account can only be suspended and a suspended one only reactivated, so a
 * dropdown whose other option is the state the account is already in asks a question
 * nobody has. Any other status (`organizations.status` has five) keeps the choice, because
 * from there either move is real.
 *
 * Closing is not here and must not come back (D-546): it is on Closing the account, which
 * tells the client, sets the erasure date and can be undone. Both moves left here are
 * reversible, so neither carries a typed confirmation — ceremony on a reversible act
 * teaches operators to type past ceremony.
 */
export function MovePanel({
  move,
  moveStatus,
  currentStatus,
  tenantName,
  write,
  children,
}: {
  move: ReturnType<typeof useSetTenantStatus>;
  /** The move's state from `useActionFeedback`, held by the page with the mutation. */
  moveStatus: FeedbackStatus;
  currentStatus: string;
  tenantName: string;
  write: ReturnType<typeof useAdminAccess>;
  /** What stands under the form, in the same panel. */
  children?: ReactNode;
}) {
  const fixed: LifecycleStatus | null =
    currentStatus === "active" ? "suspended" : currentStatus === "suspended" ? "active" : null;
  const [chosen, setChosen] = useState<LifecycleStatus>("active");
  const status = fixed ?? chosen;
  const [reason, setReason] = useState("");
  const copy = LIFECYCLE_COPY[status];
  // "Reactivate" is for an account that was active before; here it goes live for the first time.
  const actionOf = (move: LifecycleStatus) => (!fixed && move === "active" ? "Set active" : LIFECYCLE_COPY[move].action);
  // The API refuses a reasonless suspension with a 422; this previews it.
  const blocked = copy.needsReason && reason.trim().length < 3;
  useUnsavedGuard(reason !== "");

  return (
    <Section panel headingLevel={3} title={fixed ? `${copy.action} ${tenantName}` : `Move ${tenantName}`}>
      <form
        className="max-w-prose space-y-4"
        // Our own refusals are written beside each control; `noValidate` keeps a rule added
        // later from being answered in the browser's language instead.
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          // A reason typed for a suspension is not the reason for the opposite move.
          const why = copy.needsReason ? reason.trim() : "";
          move.mutate({ status, reason: why === "" ? null : why }, { onSuccess: () => setReason("") });
        }}
      >
        <RestrictionNote reason={write.reason} />

        {fixed ? (
          <p className="text-body text-ink">{copy.consequence}</p>
        ) : (
          <div>
            <label htmlFor="lifecycle-status" className={FIELD_LABEL}>
              New state
            </label>
            <select
              id="lifecycle-status"
              value={status}
              disabled={!write.allowed}
              onChange={(event) => {
                setChosen(event.target.value as LifecycleStatus);
                resetIfSettled(move);
              }}
              className={FIELD}
            >
              {CHOICES.map((choice) => (
                <option key={choice} value={choice}>
                  {actionOf(choice)}
                </option>
              ))}
            </select>
            <span className={FIELD_HINT}>
              {status === "active" ? "Outgoing calls may start: campaigns, lead calls and callbacks." : copy.consequence}
            </span>
          </div>
        )}

        {copy.needsReason && (
          <div>
            <label htmlFor="lifecycle-reason" className={FIELD_LABEL}>
              Why
            </label>
            <textarea
              id="lifecycle-reason"
              rows={3}
              maxLength={500}
              value={reason}
              disabled={!write.allowed}
              onChange={(event) => {
                setReason(event.target.value);
                resetIfSettled(move);
              }}
              className={`${FIELD} block`}
            />
            <span className={FIELD_HINT}>
              Required. The client&apos;s email quotes it, so write it for them.
            </span>
          </div>
        )}

        {move.error != null && <ProblemNotice error={move.error} />}
        <div className="flex flex-wrap items-center gap-3">
          {/* The label stays mounted while pending so the button's accessible name never
              flickers to "Applying…" mid-request. */}
          <ActionButton
            type="submit"
            // Amber and bordered, not red: it stops a business calling and can be undone.
            variant={status === "suspended" ? "secondary" : "primary"}
            // After a move this is the button for the opposite one, so the tick stands in the line below.
            status={moveStatus === "success" ? "idle" : moveStatus}
            disabled={blocked || !write.allowed}
            className={`max-sm:w-full max-sm:justify-center ${status === "suspended" ? "[&:not(:disabled):not([aria-disabled=true])]:border-warn-line! [&:not(:disabled):not([aria-disabled=true])]:text-warn!" : ""}`}
          >
            {actionOf(status)}
          </ActionButton>
          {blocked && write.allowed && (
            <span className="text-meta text-ink-muted">Say why.</span>
          )}
        </div>
        {move.data && (
          <SavedNote>
            {move.data.changed
              ? MOVED[move.data.status as LifecycleStatus]
              : `Already ${move.data.status}. Nothing changed.`}
          </SavedNote>
        )}
        {children}
      </form>
    </Section>
  );
}
