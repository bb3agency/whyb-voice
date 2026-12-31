"use client";

import { useState } from "react";

import { formatDateShort } from "@/components/arc/ist-dates";
import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import {
  FIELD,
  NoticeBox,
  RestrictionNote,
  formatINRExact,
  formatIST,
} from "@/components/ui";
import { RupeeInput } from "@/components/admin/rupeeInput";
import { FormEnd, ReceiptIds, WriteReceipt } from "@/components/admin/writeEnd";
import { WriteFailure } from "@/app/admin/writeFailure";
import type { useAdminAccess } from "@/app/admin/access";
import {
  restatementAmountProblem,
  sameRupees,
  type Credits,
  type RestatementResult,
  type useRecordRestatement,
  paymentWhen,
} from "@/lib/api/credits";

import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { resetIfSettled } from "@/app/admin/resetIfSettled";

import { Field, describedBy } from "./fields";
import { LotRestatementReceipt, lotIds } from "./lots";
import { LandedReceipt, moneyInDoubt } from "./Landed";

/**
 * PUT RIGHT A PAYMENT RECORDED FOR LESS THAN THE BANK MOVED (D-89).
 *
 * Re-recording the reference is refused as a conflict, which is right — that refusal stops
 * one transfer being credited twice. The workaround this replaces was a second top-up under
 * an invented reference like `UTR-123-part2`, which breaks reconciliation because the wallet
 * then shows two payments where the bank shows one.
 *
 * - **It picks a PAYMENT, not a ledger entry**, from `wallet.payments`, the server's
 *   one-line-per-bank-transfer view.
 * - **The operator types the TOTAL the bank moved, never the difference.** A difference is a
 *   subtraction a human does at 2am, and one done wrong lands as a real credit that reads
 *   correct for ever; a total is transcribed. The label, the hint, the notice and the
 *   outstanding-step line all say "total" for that reason.
 * - **The confirmation goes on the wire for every restatement and carries the amount.**
 */

interface Restatement {
  paymentRef: string;
  /** THE TOTAL THE BANK MOVED. Never the difference; the server works that out. */
  total: string;
  /** Typed a second time. Double keying, on the field that decides how much appears. */
  confirm: string;
  reason: string;
}

const NO_RESTATEMENT: Restatement = { paymentRef: "", total: "", confirm: "", reason: "" };

export function RestatementForm({
  clientName,
  wallet,
  restate,
  status,
  write,
  initialPaymentRef,
  onClose,
}: {
  clientName: string;
  wallet: Credits;
  restate: ReturnType<typeof useRecordRestatement>;
  /** The write's state, from the feedback made beside the mutation on the screen. */
  status: FeedbackStatus;
  write: ReturnType<typeof useAdminAccess>;
  /** Pre-selected from a payment row's menu. Still visible and changeable in the select. */
  initialPaymentRef?: string;
  onClose?: () => void;
}) {
  const [draft, setDraft] = useState<Restatement>(() => ({
    ...NO_RESTATEMENT,
    paymentRef: initialPaymentRef ?? "",
  }));
  useUnsavedGuard(`${draft.total}${draft.confirm}${draft.reason}`.trim() !== "");
  const set = (key: keyof Restatement, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    resetIfSettled(restate);
  };

  const payment = wallet.payments.find((p) => p.payment_ref === draft.paymentRef) ?? null;
  const total = draft.total.trim();
  const totalProblem = total === "" ? null : restatementAmountProblem(draft.total);
  const totalReady = total !== "" && totalProblem === null;
  const confirmed = totalReady && sameRupees(draft.confirm, total);
  const mismatch = draft.confirm.trim() !== "" && totalReady && !confirmed;
  const reason = draft.reason.trim();
  const reasonReady = reason.length >= 3;
  const ready =
    write.allowed && payment !== null && confirmed && reasonReady;

  if (restate.data) {
    return (
      <WriteReceipt againLabel="Restate another payment" onAgain={() => restate.reset()} onClose={onClose}>
        <RestatementOutcome result={restate.data} clientName={clientName} />
      </WriteReceipt>
    );
  }

  const sent = restate.variables;
  const since = sent && wallet.payments.find((row) => row.payment_ref === sent.payment.payment_ref);
  if (sent && since && moneyInDoubt(restate.error) && sameRupees(since.credited_inr, sent.correctedAmountInr)) {
    return (
      <LandedReceipt
        title={`${since.payment_ref} now credits ${formatINRExact(since.credited_inr)}`}
        againLabel="Restate another payment"
        onAgain={() => {
          restate.reset();
          setDraft(NO_RESTATEMENT);
        }}
        onClose={onClose}
      >
        Balance is now {formatINRExact(wallet.balance_inr)}.
      </LandedReceipt>
    );
  }

  if (wallet.payments.length === 0) {
    // A restatement always names a payment we have already recorded — it cannot create one.
    return (
      <p className="text-body text-ink-muted">
        No payments recorded yet, so nothing to restate. A restatement never creates one.
      </p>
    );
  }

  return (
    <div>
      <p className="text-meta text-ink-muted">
        For a bank transfer recorded for too little, like ₹5,000 for ₹50,000. The
        difference is added under the same reference.
      </p>

      <form
        className="mt-4 space-y-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (payment === null) return;
          restate.mutate(
            { payment, correctedAmountInr: total, reason },
            { onSuccess: () => setDraft(NO_RESTATEMENT) },
          );
        }}
      >
        <Field
          label="Payment to restate"
          id="restate-payment"
          hint="One line per recorded bank transfer."
          why="This repairs a payment we already recorded. It cannot invent one."
          error={null}
        >
          <select
            id="restate-payment"
            value={draft.paymentRef}
            disabled={!write.allowed}
            onChange={(event) => set("paymentRef", event.target.value)}
            aria-describedby={describedBy("restate-payment", false)}
            className={FIELD}
          >
            <option value="">Choose the payment that was under-recorded…</option>
            {wallet.payments.map((option) => (
              <option key={option.payment_ref} value={option.payment_ref}>
                {`${option.payment_ref} · ${formatINRExact(option.credited_inr)} credited · ${paymentWhen(option)}`}
              </option>
            ))}
          </select>
        </Field>

        {payment && (
          <NoticeBox
            tone="neutral"
            title={`${payment.payment_ref} credits ${formatINRExact(payment.credited_inr)} today`}
          >
            <p className="mt-1">
              Enter the <span className="font-semibold">total the bank moved</span>, not
              the difference. The amount to credit is worked out on the server, from
              this figure. {payment.paid_on ? `Paid on ${formatDateShort(payment.paid_on)}, recorded on ` : "Recorded on "}
              {formatIST(payment.first_at, { year: true })}
              {payment.entries > 1 ? (
                <>
                  {" "}
                  across <span className="font-semibold">{payment.entries} ledger
                  entries</span>, because it has been restated before
                </>
              ) : null}
              .
            </p>
          </NoticeBox>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label="Total the bank moved"
            id="restate-total"
            hint="The full statement amount, like 50000.00."
            why="The whole amount on the statement line, not only the part that is missing. Digits only, saved exactly as typed."
            error={totalProblem}
          >
            <RupeeInput
              id="restate-total"
              value={draft.total}
              disabled={!write.allowed}
              onChange={(event) => set("total", event.target.value)}
              aria-describedby={describedBy("restate-total", totalProblem !== null)}
              aria-invalid={totalProblem !== null}
            />
          </Field>

          <Field
            label="Type the total again"
            id="restate-total-confirm"
            why="This figure decides how much money lands on the client's wallet."
            error={mismatch ? "These do not match. Check the statement; do not paste." : null}
          >
            <RupeeInput
              id="restate-total-confirm"
              value={draft.confirm}
              disabled={!write.allowed}
              onChange={(event) => set("confirm", event.target.value)}
              aria-describedby={describedBy("restate-total-confirm", mismatch)}
              aria-invalid={mismatch}
            />
          </Field>
        </div>

        <Field
          label="Why this was under-recorded (required)"
          id="restate-reason"
          hint="Why the client is owed this."
          error={
            draft.reason.trim() !== "" && !reasonReady
              ? "Say why in at least a few words."
              : null
          }
        >
          <input
            id="restate-reason"
            value={draft.reason}
            disabled={!write.allowed}
            onChange={(event) => set("reason", event.target.value)}
            maxLength={500}
            aria-describedby={describedBy(
              "restate-reason",
              draft.reason.trim() !== "" && !reasonReady,
            )}
            aria-invalid={draft.reason.trim() !== "" && !reasonReady}
            className={FIELD}
          />
        </Field>

        {/* WHAT THE BUTTON DOES, ABOVE THE BUTTON: the act, that it cannot be undone, the
            mistake this control admits and how it is recovered, then that it is recorded. */}
        <NoticeBox
          tone="stop"
          title={
            payment && totalReady
              ? `This makes ${payment.payment_ref} credit ${formatINRExact(total)} on ${clientName}'s wallet`
              : `This puts more real money on ${clientName}'s wallet`
          }
        >
          <p>
            The difference is added as a second entry. They can spend it on their next call, and
            they are emailed both amounts.
          </p>
          <p className="mt-1">
            <span className="font-semibold">This cannot be undone.</span> Type the total, not
            the difference. Too much is taken back with “Correct a wrong entry”.
          </p>
        </NoticeBox>

        <FormEnd
          error={restate.error}
          failure={<WriteFailure error={restate.error} actionLabel="Restate this payment" />}
        >
          <ActionButton
            type="submit"
            title={write.reason ?? undefined}
            status={status}
            pendingLabel="Restating…"
            successLabel="Restated"
            disabled={!ready}
            waitingFor={
              !write.allowed
                ? null
                : !payment
                  ? "Pick the under-recorded payment first."
                  : !totalReady
                    ? "Enter the total the bank moved, not the difference."
                    : !confirmed
                      ? "Type the total again to confirm."
                      : !reasonReady
                        ? "Say why. It is kept on the entry."
                        : null
            }
          >
            {payment && totalReady
              ? `Restate ${payment.payment_ref} to ${formatINRExact(total)}`
              : "Restate this payment"}
          </ActionButton>
          <RestrictionNote reason={write.reason} />
        </FormEnd>
      </form>
    </div>
  );
}

/**
 * What the restatement did. `credited_inr` is the assertion this control exists to make
 * true — ONE reference, ONE figure, comparable by eye against the statement line.
 */
function RestatementOutcome({
  result,
  clientName,
}: {
  result: RestatementResult;
  clientName: string;
}) {
  if (!result.recorded) {
    return (
      <NoticeBox
        tone="neutral"
        title="Already restated. Nothing was credited"
      >
        <p className="mt-1">
          <span className="font-mono">{result.payment_ref}</span> was already restated to{" "}
          {formatINRExact(result.credited_inr)}. Nothing moved; the balance is{" "}
          {formatINRExact(result.balance_inr)}.{" "}
          <span className="font-semibold">The client was not credited twice.</span>
        </p>
        <p className="mt-1">If the statement shows more, restate to the higher total.</p>
        <ReceiptIds ids={[{ label: "Entry that already existed", value: result.entry_id }]} />
      </NoticeBox>
    );
  }
  return (
    <NoticeBox
      tone="ok"
      title={`Restated: ${formatINRExact(result.added_inr)} credited to ${clientName}`}
    >
      <p className="mt-1">
        <span className="break-all font-mono">{result.payment_ref}</span> now credits{" "}
        {formatINRExact(result.credited_inr)}. One bank transfer, whatever it took to record it.
        The wallet holds {formatINRExact(result.balance_inr)}
        {result.is_low ? ", which is still under the low-balance line." : "."}
      </p>
      <p className="mt-1">
        The second entry is in Wallet history, there permanently. The entry it completes is
        still there too.
      </p>
      <LotRestatementReceipt result={result} />
      <ReceiptIds
        ids={[
          { label: "Second entry", value: result.entry_id },
          { label: "Its reference", value: result.ref },
          ...lotIds(result.lot),
        ]}
      />
    </NoticeBox>
  );
}
