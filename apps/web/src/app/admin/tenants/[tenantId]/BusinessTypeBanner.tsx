"use client";

import { useEffect, useState } from "react";

import { Store } from "lucide-react";

import { SavedNote } from "@/components/admin/kit";
import { useAdminAccess } from "@/app/admin/access";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FIELD_INLINE, ProblemNotice } from "@/components/ui";
import {
  useAdminBusinessType,
  useBusinessTypePoll,
  useConfirmBusinessType,
  useSuggestBusinessTypeAgain,
} from "@/lib/api/businessType";
import type { BusinessType } from "@/lib/businessTypes";

import { ClientRow } from "./clientRows";
import { ROW } from "./tenantSections";

/**
 * "Business type not confirmed" (D-722), as a row: the AI's suggestion and its Confirm while folded,
 * and inside it the list to choose from or to ask again. Why it matters sits behind the ⓘ. Nothing
 * changes until Confirm is pressed. "Suggest again" asks the AI once more (ops:manage, audited,
 * our cost) and polls for the answer.
 *
 * Renders nothing while loading, for an account with a chosen type, or on a failed read:
 * the tenant page carries on without it.
 */
export function BusinessTypeRow({ tenantId }: { tenantId: string }) {
  const state = useAdminBusinessType(tenantId);
  const confirm = useConfirmBusinessType(tenantId);
  const suggest = useSuggestBusinessTypeAgain(tenantId);
  const confirmFeedback = useActionFeedback(confirm, { errorDisplay: "inline" });
  const suggestFeedback = useActionFeedback(suggest, { errorDisplay: "inline" });
  const [askedAt, setAskedAt] = useState<number | null>(null);
  useBusinessTypePoll(tenantId, askedAt);
  // The poll stops after a minute, so the screen says that no answer came.
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    if (askedAt === null) return;
    setGaveUp(false);
    const timer = setTimeout(() => setGaveUp(true), 60_000);
    return () => clearTimeout(timer);
  }, [askedAt]);
  const write = useAdminAccess("admin:tenants", "confirm a client's business type");
  const ask = useAdminAccess("ops:manage", "ask the AI for a business type again");
  const [picked, setPicked] = useState<string | null>(null);

  if (state.isPending || state.isError) return null;
  const pending = state.data.unconfirmed;
  if (!pending) {
    // The type that was sent: the read that names the account's own can land after this.
    const sent = state.data.choices.find((option) => option.value === confirm.variables?.business_type);
    const label = sent?.label ?? state.data.business_type_label;
    return confirm.isSuccess ? (
      <ClientRow id={ROW.businessType} title="Business type" tone="details" icon={Store} value={label} done owed>
        <SavedNote>
          Business type confirmed{label ? ` as ${label}` : ""}. Agents collect its lead
          details from the next call.
        </SavedNote>
      </ClientRow>
    ) : null;
  }

  const choice = picked ?? pending.suggested ?? "";
  const unanswered =
    askedAt !== null && !(pending.suggested_at && Date.parse(pending.suggested_at) >= askedAt);
  const waiting = unanswered && !gaveUp;
  return (
    <ClientRow
      id={ROW.businessType}
      title="Business type"
      tone="settings"
      icon={Store}
      value={pending.suggested_label ? `${pending.suggested_label}, suggested` : "Not confirmed"}
      chip={!pending.suggested || !write.allowed ? "Not confirmed" : undefined}
      chipTone="warn"
      // What went wrong with a press on the folded row is said inside it.
      owed={confirm.isError}
      action={
        write.allowed && pending.suggested ? (
          <ActionButton
            variant="secondary-sm"
            status={confirmFeedback.status}
            pendingLabel="Confirming…"
            successLabel="Confirmed"
            aria-label={`Confirm ${pending.suggested_label ?? "the suggestion"}`}
            onClick={() => confirm.mutate({ business_type: pending.suggested as BusinessType })}
          >
            Confirm
          </ActionButton>
        ) : undefined
      }
      info={
        <>
          <p>
            This account was set up as “{pending.given_label}” without anyone choosing it.
          </p>
          <p>
            Until a type is confirmed, calls collect only the standard details: name, what
            they want, preferred time, other number, language and notes.
          </p>
        </>
      }
    >
      <div className="space-y-3 text-body text-ink-muted">
        <p>Calls collect standard details until you choose one.</p>
        <p>
          {unanswered && gaveUp ? (
            "No answer yet. Ask again."
          ) : waiting ? (
            <span className="text-shimmer">Asking for a suggestion…</span>
          ) : pending.suggested_label ? (
            <>
              Suggested: <span className="font-semibold text-ink">{pending.suggested_label}</span>
              {pending.reason ? ` (${pending.reason})` : ""}
            </>
          ) : (
            "No suggestion yet."
          )}
        </p>
        <form
          noValidate
          className="mt-2 flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!choice) return;
            confirm.mutate({ business_type: choice as BusinessType });
          }}
        >
          <label className="sr-only" htmlFor={`business-type-${tenantId}`}>
            Business type
          </label>
          <select
            id={`business-type-${tenantId}`}
            className={`${FIELD_INLINE} w-full sm:w-auto sm:min-w-48`}
            value={choice}
            onChange={(event) => setPicked(event.target.value)}
            disabled={!write.allowed || confirm.isPending}
          >
            <option value="" disabled>
              Choose a type
            </option>
            {state.data.choices.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <ActionButton
            type="submit"
            variant="secondary"
            status={confirmFeedback.status}
            pendingLabel="Confirming…"
            successLabel="Confirmed"
            disabled={!write.allowed || !choice}
            className="max-sm:w-full max-sm:justify-center"
          >
            Confirm
          </ActionButton>
          {ask.allowed && (
            <ActionButton
              variant="text"
              status={suggestFeedback.status}
              successLabel="Asked"
              disabled={waiting}
              onClick={() => suggest.mutate(undefined, { onSuccess: () => setAskedAt(Date.now()) })}
            >
              {waiting ? "Asked" : "Suggest again"}
            </ActionButton>
          )}
        </form>
        {!write.allowed && write.reason && <p className="mt-2">{write.reason}</p>}
      <ProblemNotice error={confirm.error} />
      <ProblemNotice error={suggest.error} />
      </div>
    </ClientRow>
  );
}
