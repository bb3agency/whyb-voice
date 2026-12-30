"use client";

import { useState } from "react";
import { BadgeIndianRupee } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import {
  FIELD,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatINRExact,
  formatIST,
} from "@/components/ui";
import { RupeeInput } from "@/components/admin/rupeeInput";
import { FormEnd, WriteReceipt } from "@/components/admin/writeEnd";
import { WriteFailure } from "@/app/admin/writeFailure";
import { useAdminAccess } from "@/app/admin/access";
import { adminSession } from "@/lib/api/admin";
import {
  grantAmountProblem,
  grantCeilingProblem,
  mintGrantRef,
  sameRupees,
  toTwoDecimals,
  typedRupees,
} from "@/lib/api/credits";
import { lookup } from "@/lib/lookup";
import { useMakePaid, usePaidStatus, type MakePaidResult, type PaidStatus } from "@/lib/api/paidStatus";

import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { formatISTDayShort } from "@/lib/istTime";
import { resetIfSettled } from "@/app/admin/resetIfSettled";

import { ClientRow } from "../clientRows";
import { ROW } from "../tenantSections";
import { Field, describedBy } from "./fields";
import { LandedReceipt, moneyInDoubt } from "./Landed";

/** How the account became paid, in the operator's words. Keyed by `first_paid_via`. */
const PAID_VIA: Record<string, string> = {
  wallet_topup: "their first top-up",
  manual_topup: "a payment we recorded",
  operator_conversion: "a trial we marked converted",
  complimentary: "a super admin, with no payment",
  before_d697: "a payment from before we recorded how",
};

const TRIAL_LINE: Record<PaidStatus["trial"], string> = {
  running: "Their trial is running.",
  ended: "Their trial has ended.",
  none: "They have never had a trial.",
};

/**
 * PAID OR NOT, and the super admin's act that makes an account paid without a payment
 * (D-890).
 *
 * The read is shown to every operator, because "has this client paid?" decides what the
 * rest of this screen means. The write is `billing:comp`: an operator sees why the form
 * is closed to them rather than a button that is missing.
 */
export function PaidStatusRow({
  tenantId,
  clientName,
}: {
  tenantId: string;
  clientName: string;
}) {
  const status = usePaidStatus(adminSession(), tenantId);
  const write = useAdminAccess("billing:comp", "make a client account paid");
  const [open, setOpen] = useState(false);

  // While the form is open it stays, with its receipt, whatever a later read says.
  const failed = status.isError && !open;
  const state = failed ? undefined : status.data;
  const makePaid = (label?: string) => (
    <button
      type="button"
      className={SECONDARY_BUTTON_SM}
      aria-label={label}
      disabled={write.reason !== null}
      onClick={() => setOpen(true)}
    >
      Make paid
    </button>
  );

  return (
    <>
    <ClientRow
      id={ROW.paid}
      title="Paid account"
      tone="settings"
      icon={BadgeIndianRupee}
      failed={failed}
      value={
        state
          ? state.paid
            ? `Since ${state.paid_at ? formatISTDayShort(state.paid_at) : "an unrecorded date"}`
            : "Not paid yet"
          : null
      }
      done={state?.paid === true}
      action={state && !state.paid && write.reason === null ? makePaid(`Make paid: ${clientName}`) : undefined}
    >
    {failed ? (
      <ProblemNotice what="The paid status did not load." error={status.error} onRetry={() => status.refetch()} />
    ) : !state ? (
      <Skeleton rows={1} />
    ) : (
    <>
      {state.paid ? (
        <p className="text-body text-ink">
          Paid since {state.paid_at ? formatIST(state.paid_at, { year: true }) : "an unrecorded date"}, through{" "}
          {lookup(PAID_VIA, state.via) ?? "an unrecorded route"}.
          {state.reason && <span className="text-ink-muted"> “{state.reason}”</span>}
        </p>
      ) : (
        <p className="text-body text-ink-muted">
          {clientName} has not paid yet. {TRIAL_LINE[state.trial]}
        </p>
      )}
      {!state.paid && <div className={write.reason === null ? "mt-3 sm:hidden" : "mt-3"}>{makePaid()}</div>}
      {!state.paid && write.reason ? (
        <div className="mt-3">
          <RestrictionNote reason={write.reason} />
        </div>
      ) : null}
    </>
    )}
    </ClientRow>

      {state && (
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        title="Make this account paid"
        description={clientName}
        width="lg"
      >
        <MakePaidForm
          tenantId={tenantId}
          clientName={clientName}
          trial={state.trial}
          paid={state.paid}
          onClose={() => setOpen(false)}
        />
      </Drawer>
      )}
    </>
  );
}

function MakePaidForm({
  tenantId,
  clientName,
  trial,
  paid,
  onClose,
}: {
  tenantId: string;
  clientName: string;
  trial: PaidStatus["trial"];
  /** Paid by now, whoever did it. */
  paid: boolean;
  onClose: () => void;
}) {
  const make = useMakePaid(adminSession(), tenantId);
  const feedback = useActionFeedback(make, { errorDisplay: "inline" });
  const write = useAdminAccess("billing:comp", "make a client account paid");
  const [reason, setReason] = useState("");
  const [amountInr, setAmountInr] = useState("");
  const [confirm, setConfirm] = useState("");
  // One reference per opened form: a second click converges on it, so a retried request
  // cannot give the credit twice.
  const [grantRef] = useState(mintGrantRef);

  useUnsavedGuard(!make.data && `${reason}${amountInr}${confirm}`.trim() !== "");

  const amount = amountInr.trim();
  const amountProblem =
    amount === "" ? null : (grantAmountProblem(amount) ?? grantCeilingProblem(amount));
  const giving = amount !== "" && amountProblem === null;
  const confirmWord = giving ? toTwoDecimals(amount) : "";
  const confirmed = !giving || sameRupees(confirm, confirmWord);
  const mismatch = giving && confirm.trim() !== "" && !confirmed;
  const reasonReady = reason.trim().length >= 3;
  const ready =
    write.allowed && reasonReady && amountProblem === null && confirmed && !make.data;

  if (make.data) {
    return (
      <WriteReceipt onClose={onClose}>
        <MadePaid result={make.data} clientName={clientName} />
      </WriteReceipt>
    );
  }

  if (paid && moneyInDoubt(make.error)) {
    return (
      <LandedReceipt title={`${clientName} is now a paid account`} onClose={onClose}>
        {make.variables?.grant ? "Look for the credit in Wallet history before giving it again." : null}
      </LandedReceipt>
    );
  }

  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        make.mutate({
          reason,
          grant: giving ? { amountInr: amount, amountConfirmation: typedRupees(confirm) ?? confirm, grantRef } : null,
        });
      }}
    >
      <Field
        label="Why (required)"
        id="paid-reason"
        hint="Kept on the account and sent to every super admin."
        error={null}
      >
        <textarea
          id="paid-reason"
          rows={2}
          maxLength={500}
          value={reason}
          disabled={!write.allowed}
          onChange={(event) => {
            setReason(event.target.value);
            resetIfSettled(make);
          }}
          aria-describedby={describedBy("paid-reason", false)}
          className={FIELD}
        />
      </Field>

      <Field
        label="Also give credit (optional)"
        id="paid-amount"
        hint="Leave empty to change the status only."
        error={amountProblem}
      >
        <RupeeInput
          id="paid-amount"
          value={amountInr}
          disabled={!write.allowed}
          onChange={(event) => {
            setAmountInr(event.target.value);
            setConfirm("");
            resetIfSettled(make);
          }}
          aria-describedby={describedBy("paid-amount", amountProblem !== null)}
          aria-invalid={amountProblem !== null}
        />
      </Field>

      {giving && (
        <Field
          label="Type the credit amount again"
          id="paid-amount-confirm"
          hint={`Type ${amount}.`}
          error={mismatch ? "These do not match." : null}
        >
          <RupeeInput
            id="paid-amount-confirm"
            value={confirm}
            disabled={!write.allowed}
            onChange={(event) => setConfirm(event.target.value)}
            aria-describedby={describedBy("paid-amount-confirm", mismatch)}
            aria-invalid={mismatch}
          />
        </Field>
      )}

      <NoticeBox
        tone="stop"
        title={`${clientName} becomes a paid account now, with no payment behind it`}
      >
          <p>
            {trial === "none"
              ? "Paid-only features open."
              : "Their trial is converted and nothing of theirs is erased."}{" "}
            Recorded as complimentary, not money received. It cannot be undone here.{" "}
            {clientName} and every super admin are emailed.
          </p>
      </NoticeBox>

      <FormEnd
        error={make.error}
        failure={<WriteFailure error={make.error} actionLabel="Make paid" />}
      >
        <ActionButton
          type="submit"
          status={feedback.status}
          pendingLabel="Making paid…"
          successLabel="Paid"
          disabled={!ready}
          waitingFor={
            !write.allowed
              ? null
              : !reasonReady
                ? "Say why."
                : amountProblem !== null
                  ? "The credit amount is not right yet."
                  : !confirmed
                    ? "Type the credit amount again to confirm."
                    : null
          }
        >
          {giving ? `Make paid and give ${formatINRExact(confirmWord)}` : "Make paid"}
        </ActionButton>
        <RestrictionNote reason={write.reason} />
      </FormEnd>
    </form>
  );
}

function MadePaid({ result, clientName }: { result: MakePaidResult; clientName: string }) {
  return (
    <NoticeBox tone="ok" title={`${clientName} is now a paid account`}>
      <p className="mt-1">
        {result.trial_converted ? "Their trial is converted. " : ""}
        {result.grant ? `${formatINRExact(result.grant.amount_inr)} given; balance ${formatINRExact(result.grant.balance_inr)}.` : ""}
      </p>
    </NoticeBox>
  );
}
