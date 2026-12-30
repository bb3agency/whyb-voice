"use client";

import { Section } from "@/components/console/section";
import { Why } from "@/components/why";
import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
  formatCount,
  formatIST,
} from "@/components/ui";
import { WriteFailure } from "@/app/admin/writeFailure";
import type { useAdminAccess } from "@/app/admin/access";
import { adminSession } from "@/lib/api/admin";
import { erasureConfirmation, useEraseTenant, useTenantErasures } from "@/lib/api/erasure";
import { engineDeletionCopy } from "@/lib/engineDeletion";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { resetIfSettled } from "@/app/admin/resetIfSettled";

/** A count on the certificate; null is a certificate from before we counted this. */
function counted(value: number | null | undefined): string {
  return value == null ? "not recorded" : formatCount(value);
}

/**
 * The offboarding trigger (SURFACES §1, the last step of FLOWS §9), and the certificate it
 * leaves. Rendered only for a CLOSED account, because the API refuses any other
 * (`409 tenant_not_closed`). It sits on the Closing screen because erasure is the end of the
 * clock that screen starts: close, countdown, reopen or erase, certificate — one place.
 *
 * THE TYPED CONFIRMATION IS NOT THE GUARD. The guard is the `X-Confirm-Action` header the
 * API demands and the superadmin role (`ops:manage`) it checks first; a field that exists
 * only here is absent from curl. What the typing buys is that the most destructive request
 * in the product cannot be sent by a mis-click, and that the operator has read the sentence
 * describing what goes. It is an EXACT match, because it is an id, not a word.
 */
export function ErasurePanel({
  tenantId,
  tenantName,
  access,
}: {
  tenantId: string;
  tenantName: string;
  access: ReturnType<typeof useAdminAccess>;
}) {
  const session = adminSession();
  const filed = useTenantErasures(session, tenantId);
  const erase = useEraseTenant(session, tenantId);
  // `WriteFailure` below owns the refusal (it handles the step-up and re-sign-in answers).
  // The form leaves with the answer, so the answer is said in a toast.
  const eraseFeedback = useActionFeedback(erase, {
    errorDisplay: "inline",
    successToast: "Erasure started. This page shows the result when it is done.",
  });
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const confirmation = erasureConfirmation(tenantId);
  const blocked = reason.trim().length < 3 || typed.trim() !== confirmation;
  useUnsavedGuard((reason !== "" || typed !== "") && erase.data == null);

  // §52 at its most expensive: `filed.data` is undefined while loading AND after a failure,
  // and reading that as "none filed" would offer an irreversible erasure that may already be
  // running. So the ladder sits ABOVE the `existing` branch, and both arms keep the card.
  if (filed.isLoading) {
    return (
      <Section panel headingLevel={3} title="Data erasure" className="border-danger-line!">
        <Skeleton rows={3} />
      </Section>
    );
  }
  if (filed.error) {
    return (
      <Section panel headingLevel={3} title="Data erasure" className="border-danger-line!">
        <ProblemNotice what="The erasure record did not load." error={filed.error} onRetry={() => void filed.refetch()} />
        <p className="mt-3 text-body text-ink-muted">
          Erase is hidden until this loads.{" "}
          <Why inline>
            We cannot tell yet whether their data is already erased, and a second erasure would run
            on top of the first.
          </Why>
        </p>
      </Section>
    );
  }

  const existing = filed.data?.[0];

  if (existing) {
    return (
      <Section panel headingLevel={3} title="Data erasure" className="border-danger-line!">
        <p className="text-body text-ink-muted">
          {existing.status === "completed"
            ? `Data erased on ${formatIST(existing.completed_at ?? existing.requested_at, { year: true })}.`
            : existing.proof
              ? "Erasing now. This cannot be cancelled."
              : // `closure.restore_tenant` withdraws a filed erasure that has not run.
                "Erasure filed. Reopening the account before it starts cancels it."}
        </p>
        <p className="mt-2 text-meta text-ink-muted">Reason: {existing.reason}</p>
        {existing.proof && (
          <ul className="mt-3 space-y-1 text-meta text-ink-muted">
            <li>Calls erased: {counted(existing.proof.scope.calls_erased)}</li>
            <li>Leads erased: {counted(existing.proof.scope.leads_erased)}</li>
            <li>
              Recordings erased: {counted(existing.proof.scope.recordings_destroyed)}
              {/* An ISO instant, so IST like every other: a browser-zone date can move a
                  retention deadline by a day. */}
              {existing.proof.recording_hold_until
                ? `. The rest are erased by ${formatIST(existing.proof.recording_hold_until, { year: true })}`
                : ""}
            </li>
            <li>Voice platform copies: {engineDeletionCopy(existing.proof.engine_deletion)}</li>
          </ul>
        )}
        {existing.limitations.length > 0 && (
          <Why label={`What this erasure ${existing.proof || existing.status === "completed" ? "did" : "will"} not remove (${existing.limitations.length})`} className="mt-2">
            <ul className="list-disc space-y-1 pl-5">
              {existing.limitations.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </Why>
        )}
      </Section>
    );
  }

  return (
    <Section panel headingLevel={3} title="Erase this client's data" className="border-danger-line!">
      <form
        className="max-w-prose space-y-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          erase.mutate({ reason: reason.trim() });
        }}
      >
        <RestrictionNote reason={access.reason} />
        <NoticeBox tone="stop">
          <p>
            Deletes every caller record {tenantName} holds. It cannot be undone. Export their data
            first.
          </p>
          <Why label="What is deleted and kept" className="mt-1">
            Deleted: call numbers, summaries, transcripts, captured details, CRM leads, the records
            we sent to their CRM, their knowledge and scripts, and audio past its 90-day legal
            hold. The client is marked deleted. Kept: billing records, consent records and
            do-not-call entries; the certificate says so. Nothing here makes the export.
          </Why>
        </NoticeBox>

        <div>
          <label htmlFor="erase-reason" className={FIELD_LABEL}>
            Why
          </label>
          <textarea
            id="erase-reason"
            required
            aria-describedby="erase-reason-hint"
            rows={2}
            maxLength={500}
            value={reason}
            disabled={!access.allowed}
            onChange={(event) => {
              setReason(event.target.value);
              resetIfSettled(erase);
            }}
            className={`${FIELD} block`}
          />
          <span id="erase-reason-hint" className={FIELD_HINT}>Required.</span>
        </div>

        <div>
          <label htmlFor="erase-confirm" className={FIELD_LABEL}>
            Type the confirmation
          </label>
          {/* Two rows, so the whole of a long text can be checked on a phone. */}
          <textarea
            id="erase-confirm"
            rows={2}
            required
            aria-describedby="erase-confirm-hint"
            value={typed}
            disabled={!access.allowed}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => {
              setTyped(event.target.value.replace(/\n/g, ""));
              resetIfSettled(erase);
            }}
            className={`${FIELD} block resize-none break-all font-mono`}
          />
          <span id="erase-confirm-hint" className={FIELD_HINT}>
            Type or paste this line exactly: <code className="break-all">{confirmation}</code> It
            proves you mean this client.
          </span>
        </div>

        {erase.error != null && (
          <WriteFailure error={erase.error} actionLabel="Erase this client’s data" />
        )}
        {/* The danger fill is reserved for exactly this, the most irreversible control in
            the product (ux-audit F-2). */}
        <div>
          <ActionButton
            type="submit"
            variant="danger"
            status={eraseFeedback.status}
            pendingLabel="Erasing…"
            successLabel="Started"
            disabled={blocked || !access.allowed}
            className="max-sm:w-full"
          >
            Erase this client&apos;s data
          </ActionButton>
        </div>
      </form>
    </Section>
  );
}
