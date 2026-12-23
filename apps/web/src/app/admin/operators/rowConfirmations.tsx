"use client";

import { useEffect, useState, type ReactNode } from "react";

import { useLanded } from "@/app/admin/useLanded";
import { WriteFailure } from "@/app/admin/writeFailure";
import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { ModalDialog } from "@/components/modalDialog";
import { TypedConfirmation, confirmationMatches } from "@/components/typedConfirmation";
import { FIELD, FIELD_LABEL } from "@/components/ui";
import {
  operatorConfirmPhrase,
  operatorLabel,
  useEndOperatorStaySignedIn,
  useResendOperatorSetupLink,
  useRetryOperatorEmail,
  useRevokeOperator,
  useSetOperatorRole,
  type AdminRole,
  type Operator,
} from "@/lib/api/adminOperators";

/**
 * The confirmation every consequential row action opens.
 *
 * One component rather than three near-copies: what differs is the heading, the
 * consequence and the phrase; what must not differ is the reason's bounds, the
 * typed-confirmation rule, the disabled predicate and where the failure renders.
 */
function ConfirmBlock({
  heading,
  consequence,
  confirmPhrase,
  reasonLabel,
  reasonExample,
  actionLabel,
  pendingLabel,
  successLabel,
  danger,
  status,
  error,
  onConfirm,
  onClose,
}: {
  heading: string;
  consequence: ReactNode;
  /** What a PERSON types — the account's address, not the API's id-bound header string. */
  confirmPhrase: string;
  /**
   * The reason box's accessible name, naming the act and the account: every block's
   * visible label is "Why", and identical prompts cannot be told apart by a screen reader.
   * It begins with "Why" so the name still contains the visible label.
   */
  reasonLabel: string;
  reasonExample: string;
  actionLabel: string;
  pendingLabel: string;
  successLabel: string;
  danger: boolean;
  /** The act's state from the panel's `useActionFeedback`; a success closes the block. */
  status: FeedbackStatus;
  error: unknown;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  // Closed from an effect rather than the mutation's `onSuccess`, so the panel's feedback
  // hook has already raised its success toast when the block unmounts.
  useEffect(() => {
    if (status === "success") onClose();
  }, [status, onClose]);
  const pending = status === "pending";
  // Trimmed before it is measured: the API strips the reason and refuses anything under
  // three characters, and a form that lit up on "   " would read as a flaky API.
  const explained = reason.trim().length >= 3;
  const named = confirmationMatches(typed, confirmPhrase);
  const ready = explained && named;

  return (
    <ModalDialog
      title={heading}
      description={consequence}
      initialFocus="first-tabbable"
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <ActionButton variant="secondary" disabled={pending} onClick={onClose}>
            Cancel
          </ActionButton>
          <ActionButton
            status={status}
            disabled={!ready}
            variant={danger ? "danger" : "primary"}
            pendingLabel={pendingLabel}
            successLabel={successLabel}
            onClick={() => onConfirm(reason.trim())}
          >
            {actionLabel}
          </ActionButton>
        </>
      }
    >
      <div className="mt-4 space-y-4">
        <label className="block">
          <span className={FIELD_LABEL}>Why</span>
          <input
            required
            minLength={3}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            aria-label={reasonLabel}
            placeholder={`e.g. '${reasonExample}'`}
            className={FIELD}
          />
        </label>

        {/* The address, not `revoke_operator:<uuid>`: nobody types a UUID, they copy it. The
            address never leaves this page; the header the API validates is still the
            id-bound string (hard rule 6 keeps mailboxes out of headers). */}
        <TypedConfirmation phrase={confirmPhrase} placeholder="" value={typed} onChange={setTyped} />
        {named && !explained && <p className="text-meta text-ink-muted">Say why, to go on.</p>}

        {error != null && <WriteFailure error={error} actionLabel={actionLabel} />}
      </div>
    </ModalDialog>
  );
}

export function RoleChangePanel({
  operator,
  target,
  onClose,
}: {
  operator: Operator;
  /** Decided by `tierChangeTarget`; the row offers no change at all when it is null. */
  target: AdminRole;
  onClose: () => void;
}) {
  const change = useSetOperatorRole();
  const label = operatorLabel(operator);
  const promoting = target === "superadmin";
  const changeFeedback = useActionFeedback(change, {
    errorDisplay: "inline",
    successToast: promoting ? `${label} is now a super admin` : `${label} is now an admin`,
  });
  useLanded(change.error, operator.role === target, onClose);

  return (
    <ConfirmBlock
      heading={promoting ? `Make ${label} a super admin?` : `Make ${label} an admin?`}
      consequence={
        promoting ? (
          <p>
            They will be able to do everything you can: change the vendor API keys and platform settings, use the
            incident switches, give credit without a payment, and add and remove admins, including you. Their open
            sessions end now.
          </p>
        ) : (
          <p>
            They keep setting up and supporting every client. They lose the vendor API keys, the platform settings,
            the incident switches, credit without a payment, and this page. Their open sessions end now.
          </p>
        )
      }
      confirmPhrase={operatorConfirmPhrase(operator)}
      reasonLabel={`Why you are changing ${label}'s role`}
      reasonExample={promoting ? "runs the platform while I am away" : "no longer looks after the keys"}
      actionLabel={promoting ? "Promote to super admin" : "Demote to admin"}
      pendingLabel="Saving…"
      successLabel="Saved"
      danger={promoting}
      status={changeFeedback.status}
      error={change.error}
      onConfirm={(reason) => changeFeedback.run({ operatorId: operator.id, role: target, reason })}
      onClose={onClose}
    />
  );
}

export function RevokePanel({ operator, onClose }: { operator: Operator; onClose: () => void }) {
  const revoke = useRevokeOperator();
  const label = operatorLabel(operator);
  const revokeFeedback = useActionFeedback(revoke, {
    errorDisplay: "inline",
    successToast: `${label} can no longer sign in`,
  });

  return (
    <ConfirmBlock
      heading={`Revoke ${label}'s access?`}
      consequence={
        <p>
          They are signed out now and cannot sign in again. There is no undo: adding them again makes a new account.
          Their name stays on what they decided; no record is erased.
        </p>
      }
      confirmPhrase={operatorConfirmPhrase(operator)}
      reasonLabel={`Why you are revoking ${label}'s access`}
      reasonExample="left the company on Friday"
      actionLabel="Revoke access"
      pendingLabel="Revoking…"
      successLabel="Revoked"
      danger
      status={revokeFeedback.status}
      error={revoke.error}
      onConfirm={(reason) => revokeFeedback.run({ operatorId: operator.id, reason })}
      onClose={onClose}
    />
  );
}

export function ResendPanel({ operator, onClose }: { operator: Operator; onClose: () => void }) {
  const resend = useResendOperatorSetupLink();
  const label = operatorLabel(operator);
  const resendFeedback = useActionFeedback(resend, {
    errorDisplay: "inline",
    successToast: `A new setup link is on its way to ${label}`,
  });

  return (
    <ConfirmBlock
      heading={`Send ${label} a new setup link?`}
      consequence={
        // Not a password reset, and the API refuses to let it become one.
        <p>
          It goes to <span className="[overflow-wrap:anywhere]">{operator.email ?? "their address"}</span> and the old
          link stops working. We cannot show or forward it. It is only for someone who has never set a password; a
          forgotten one is reset from the sign-in page.
        </p>
      }
      confirmPhrase={operatorConfirmPhrase(operator)}
      reasonLabel={`Why you are re-sending ${label}'s setup link`}
      reasonExample="the first link ran out"
      actionLabel="Send a new setup link"
      pendingLabel="Sending…"
      successLabel="Sent"
      danger={false}
      status={resendFeedback.status}
      error={resend.error}
      onConfirm={(reason) => resendFeedback.run({ operatorId: operator.id, reason })}
      onClose={onClose}
    />
  );
}

/** D-1130: our email service stopped delivering to them; send there again. */
export function EmailRetryPanel({ operator, onClose }: { operator: Operator; onClose: () => void }) {
  const retry = useRetryOperatorEmail();
  const label = operatorLabel(operator);
  const retryFeedback = useActionFeedback(retry, {
    errorDisplay: "inline",
    successToast: `We'll send to ${label} again`,
  });
  useLanded(retry.error, !operator.email_blocked, onClose);

  return (
    <ConfirmBlock
      heading={`Send email to ${label} again?`}
      consequence={<p>Do this once their mailbox works. If it still refuses our email, it shows here again.</p>}
      confirmPhrase={operatorConfirmPhrase(operator)}
      reasonLabel={`Why you are sending to ${label} again`}
      reasonExample="their mailbox was full"
      actionLabel="Send again"
      pendingLabel="Sending…"
      successLabel="Sent"
      danger={false}
      status={retryFeedback.status}
      error={retry.error}
      onConfirm={(reason) => retryFeedback.run({ operatorId: operator.id, reason })}
      onClose={onClose}
    />
  );
}

/** D-766: switch another operator's "Stay signed in" off. The revocation direction only. */
export function EndStaySignedInPanel({
  operator,
  onClose,
}: {
  operator: Operator;
  onClose: () => void;
}) {
  const end = useEndOperatorStaySignedIn();
  const label = operatorLabel(operator);
  const endFeedback = useActionFeedback(end, {
    errorDisplay: "inline",
    successToast: `"Stay signed in" is off for ${label}`,
  });
  useLanded(end.error, !operator.stay_signed_in, onClose);

  return (
    <ConfirmBlock
      heading={`Switch off "Stay signed in" for ${label}?`}
      consequence={
        <p>
          They will be signed out after 30 minutes without activity, or 8 hours after signing in. Any session already
          past that ends now. Only they can switch it on again.
        </p>
      }
      confirmPhrase={operatorConfirmPhrase(operator)}
      reasonLabel={`Why you are switching off ${label}'s "Stay signed in"`}
      reasonExample="uses a shared computer"
      actionLabel={'Switch off "Stay signed in"'}
      pendingLabel="Switching off…"
      successLabel="Switched off"
      danger={false}
      status={endFeedback.status}
      error={end.error}
      onConfirm={(reason) => endFeedback.run({ operatorId: operator.id, reason })}
      onClose={onClose}
    />
  );
}
