"use client";

import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import {
  FIELD,
  NoticeBox,
  RestrictionNote,
  formatINRExact,
  formatIST,
} from "@/components/ui";
import { RupeeInput } from "@/components/admin/rupeeInput";
import { FormEnd, WriteReceipt } from "@/components/admin/writeEnd";
import { CopyButton } from "@/components/interior/copy-button";
import { useAdminAccess } from "@/app/admin/access";
import { sameRupees, type Credits, type Payment } from "@/lib/api/credits";
import {
  bonusClawedBack,
  refundBlockReason,
  refundConfirmationWord,
  refundOutcome,
  useIssueRefund,
  type RefundResult,
} from "@/lib/api/refunds";

import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { resetIfSettled } from "@/app/admin/resetIfSettled";

import { Field, describedBy } from "./fields";
import { LandedReceipt, moneyInDoubt } from "./Landed";

/**
 * REFUNDS — the one control on this screen where money leaves the building.
 *
 * `POST /v1/admin/tenants/{id}/refunds` shipped complete — a claim table, a provider
 * call outside any transaction, a ceiling enforced by a committed row, a migration
 * arguing why no lock can span a vendor call — with NO caller. A client owed money could
 * be refunded only by a hand-assembled request against production, or in the provider's
 * own dashboard, where no ledger entry follows and the wallet quietly disagrees with the
 * bank for ever.
 *
 * ## THE OUTCOME HAS TWO SHAPES AND BOTH ARE SUCCESS
 *
 * `recorded: true` — the provider reported it already PROCESSED, so the compensating
 * ledger entry is written and the balance below is the wallet after it.
 * `recorded: false` — **accepted and in flight.** The provider has it; the entry lands
 * when the `refund.processed` webhook arrives, deduped on the refund id so it can only
 * be written once.
 *
 * Rendering the second as a failure is the expensive defect and it is the reason this
 * panel exists in the shape it does: an operator who reads "not recorded" as "did not
 * work" issues the refund again, and when that also says "not recorded" they go to the
 * provider's dashboard, where a second refund for a slightly different amount is one
 * click and lands on no ledger at all. So `false` reads as ACCEPTED, with the processing
 * window, and the words "did not" appear nowhere near it.
 *
 * ## THE CONFIRMATION IS THE PAYMENT'S REFERENCE, AND THE API DID NOT ASK FOR IT
 *
 * The route carries no step-up. This panel adds one anyway, which is the opposite call
 * from the billing motion — and for the opposite reason. That is reversible by the same
 * control; this is not reversible at all: the money has left,
 * `credit_ledger` is append-only, and the repair for a wrong refund is asking the client
 * to pay again. Ceremony belongs on the act that cannot be taken back.
 *
 * The typed word is the payment's own reference rather than a fixed word, for the reason
 * the top-up form on this screen already states: `REFUND` becomes muscle memory within a
 * week, a reference is different every time, and re-keying it is simultaneously the check
 * that this is the payment the operator meant.
 *
 * ## WHAT THIS CANNOT REFUND, SAID OUT LOUD
 *
 * The refund goes to the PAYMENT PROVIDER. A wallet credited from a bank transfer — the
 * form above this one, where an operator types a UTR off a statement — has a reference
 * the provider has never seen, so the provider refuses it and nothing moves. `PaymentOut`
 * carries no field saying which kind a payment is, so this panel does not guess: it says
 * which payments it can move, and renders the provider's own refusal when one comes.
 */
export function RefundPanel({
  clientName,
  wallet,
  tenantId,
  session,
  initialPaymentRef,
  onClose,
}: {
  clientName: string;
  wallet: Credits;
  tenantId: string;
  session: Parameters<typeof useIssueRefund>[0];
  /** Pre-selected from a payment row's menu. Still visible and changeable in the select. */
  initialPaymentRef?: string;
  onClose?: () => void;
}) {
  const refund = useIssueRefund(session, tenantId);
  const refundFeedback = useActionFeedback(refund, { errorDisplay: "inline" });
  const write = useAdminAccess("admin:tenants", "refund a payment");
  const [paymentRef, setPaymentRef] = useState(initialPaymentRef ?? "");
  const [amountInr, setAmountInr] = useState("");
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const [linesWhenSent, setLinesWhenSent] = useState<ReadonlySet<string>>(new Set());

  useUnsavedGuard(`${amountInr}${reason}${confirm}`.trim() !== "");

  const payment = wallet.payments.find((row) => row.payment_ref === paymentRef) ?? null;

  if (refund.data) {
    return (
      <WriteReceipt againLabel="Refund another payment" onAgain={() => refund.reset()} onClose={onClose}>
        <Refunded result={refund.data} clientName={clientName} />
      </WriteReceipt>
    );
  }

  if (wallet.payments.length === 0) {
    // Not a disabled form. There is genuinely no payment on this wallet to refund, and a
    // form over none reads as though a refund were something one invents — the same call
    // the restatement panel makes, for the same reason.
    return (
      <div>
        <p className="text-body text-ink-muted">
          {/* Deliberately NOT the restatement panel's opening clause, which says the same
              thing about the same wallet: two cards leading with one identical sentence
              read as a rendering fault, and a screen reader hears it twice in a row. */}
          No payments yet, so nothing to refund: a refund cannot create one. Given credit is
          taken back with a correction.
        </p>
      </div>
    );
  }

  // Only a refund line that was not on the ledger when this was sent proves it. Less left to refund
  // does not: the client's own calls lower that figure too, and so does a refund the provider never
  // answered for. Until the line is there a second press is the same refund to the server.
  const sent = refund.variables;
  const returned = sent && (sent.amountInr.trim() || sent.payment.credited_inr);
  const landed =
    returned !== undefined && moneyInDoubt(refund.error)
      ? wallet.entries.find(
          (row) =>
            row.reason === "refund" &&
            !linesWhenSent.has(row.id) &&
            sameRupees(row.delta_inr.replace(/^-/, ""), returned),
        )
      : undefined;
  if (sent && returned && landed) {
    return (
      <LandedReceipt
        title={`${formatINRExact(returned)} refunded to ${clientName}`}
        againLabel="Refund another payment"
        onAgain={() => {
          refund.reset();
          setPaymentRef("");
          setAmountInr("");
          setReason("");
          setConfirm("");
        }}
        onClose={onClose}
      >
        Balance is now {formatINRExact(wallet.balance_inr)}. Do not issue it again.
      </LandedReceipt>
    );
  }

  const draft = payment ? { payment, amountInr, reason } : null;
  const blocked = draft ? refundBlockReason(draft) : null;
  const confirmWord = payment ? refundConfirmationWord(payment) : "";
  const confirmed = payment !== null && confirm.trim() === confirmWord;
  const mismatch = payment !== null && confirm.trim() !== "" && !confirmed;
  const ready =
    write.allowed && draft !== null && blocked === null && confirmed;
  // The figure on the button is one the server would accept: what was typed, or the whole
  // payment when the box is empty and all of it can go back.
  const leaving =
    payment !== null && blocked === null ? formatINRExact(amountInr.trim() || payment.credited_inr) : null;

  return (
    <div>
      <p className="text-meta text-ink-muted">
        Sends money back to {clientName} and records it on this wallet.{" "}
        <span className="font-semibold">This cannot be undone.</span>
      </p>

      <NoticeBox
        tone="neutral"
        title="Only a payment the provider captured"
        className="mt-3"
      >
        <p className="text-meta">
          Bank transfers cannot be refunded here. Send it back by bank transfer and record a
          correction.
        </p>
      </NoticeBox>

      <form
        className="mt-4 space-y-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready || draft === null) return;
          setLinesWhenSent(new Set(wallet.entries.map((row) => row.id)));
          refund.mutate(draft, {
            onSuccess: () => {
              // The receipt takes the form's place, so nothing is left to press again: the
              // second click of a refund is the mistake this whole panel is arranged around.
              setPaymentRef("");
              setAmountInr("");
              setReason("");
              setConfirm("");
            },
          });
        }}
      >
        <Field
          label="Payment to refund"
          id="refund-payment"
          hint="One line per payment, with what it credited."
          error={null}
        >
          <select
            id="refund-payment"
            value={paymentRef}
            disabled={!write.allowed}
            onChange={(event) => {
              setPaymentRef(event.target.value);
              // The confirmation names the payment. Changing the payment must invalidate
              // it, or a refund is issued against one payment under a word typed for
              // another — which is precisely the mistake the re-keying exists to catch.
              setConfirm("");
              resetIfSettled(refund);
            }}
            aria-describedby={describedBy("refund-payment", false)}
            className={FIELD}
          >
            <option value="">Choose a payment…</option>
            {wallet.payments.map((option: Payment) => (
              <option key={option.payment_ref} value={option.payment_ref}>
                {option.payment_ref} · {formatINRExact(option.credited_inr)} ·{" "}
                {formatIST(option.first_at, { year: true })}
              </option>
            ))}
          </select>
        </Field>

        <Field
          label="How much to refund"
          id="refund-amount"
          hint={
            payment
              ? `Up to ${formatINRExact(payment.refundable_inr)}. ${
                  payment.refundable_inr === payment.credited_inr ? "Empty refunds it all. " : ""
                }Digits only.`
              : "Empty refunds it all. Digits only."
          }
          error={null}
        >
          <RupeeInput
            id="refund-amount"
            value={amountInr}
            disabled={!write.allowed || payment === null}
            onChange={(event) => {
              setAmountInr(event.target.value);
              resetIfSettled(refund);
            }}
            aria-describedby={describedBy("refund-amount", false)}
          />
        </Field>

        <Field
          label="Why (required)"
          id="refund-reason"
          hint="Your own words, up to 280 characters."
          why="A later review of money leaving reads this."
          error={null}
        >
          <textarea
            id="refund-reason"
            rows={2}
            maxLength={280}
            value={reason}
            disabled={!write.allowed || payment === null}
            onChange={(event) => {
              setReason(event.target.value);
              resetIfSettled(refund);
            }}
            aria-describedby={describedBy("refund-reason", false)}
            className={FIELD}
          />
        </Field>

        <Field
          label="Type the payment reference again to confirm"
          id="refund-confirm"
          hint={
            payment
              ? `Type ${confirmWord}. Money leaves at once, for good.`
              : undefined
          }
          error={mismatch ? "These do not match." : null}
        >
          <input
            id="refund-confirm"
            type="text"
            value={confirm}
            disabled={!write.allowed || payment === null}
            onChange={(event) => setConfirm(event.target.value)}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            aria-describedby={describedBy("refund-confirm", mismatch)}
            aria-invalid={mismatch}
            className={FIELD}
          />
        </Field>

        <FormEnd error={refund.error}>
          <ActionButton
            type="submit"
            variant="danger"
            status={refundFeedback.status}
            pendingLabel="Refunding…"
            successLabel="Issued"
            disabled={!ready}
            waitingFor={
              !write.allowed
                ? null
                : payment === null
                  ? "Choose the payment first."
                  : (blocked ?? (confirmed ? null : "Type the payment reference again to confirm."))
            }
          >
            {leaving ? `Refund ${leaving}` : "Refund this payment"}
          </ActionButton>
          <RestrictionNote reason={write.reason} />
        </FormEnd>
      </form>
    </div>
  );
}

/**
 * What happened — switched on a NAMED outcome, never on a raw boolean at the call site.
 *
 * Both arms are success. The difference is only WHERE the refund currently is, and each
 * arm says what the operator should do next, which in both cases is "nothing".
 */
function Refunded({ result, clientName }: { result: RefundResult; clientName: string }) {
  const bonusBack = bonusClawedBack(result);
  switch (refundOutcome(result)) {
    case "credited":
      return (
        <NoticeBox
          tone="ok"
          title={`${formatINRExact(result.amount_inr)} refunded to ${clientName}`}
        >
          <p>
            Done, and on this wallet.
            {result.balance_inr !== null
              ? ` Balance is now ${formatINRExact(result.balance_inr)}.`
              : // A STATED ABSENCE, never ₹0.00: the route returns a balance only when
                // the ledger entry was written in this request, and "we did not derive
                // it" is a different fact from "the wallet is empty".
                " Their credit history shows the new balance."}
            {bonusBack !== null &&
              ` ${formatINRExact(bonusBack)} of the pack's bonus was taken back too.`}{" "}
            Their bank shows it within about {result.processing_days} days. Do not issue it
            again.
          </p>
          <ProviderReference id={result.refund_id} />
        </NoticeBox>
      );
    case "accepted":
      return (
        <NoticeBox
          tone="ok"
          title={`${formatINRExact(result.amount_inr)} accepted by the provider`}
        >
          <p>
            {/* THE SENTENCE THIS WHOLE PANEL IS ARRANGED AROUND. It is not a failure and
                it is not a partial success: the refund is issued and in flight, and the
                wallet entry is written automatically when the provider confirms it. */}
            Issued and on its way. The wallet entry appears by itself when it settles,
            usually within {result.processing_days} days.{" "}
            <span className="font-semibold">Do not issue it again</span>: that would pay
            twice.
          </p>
          {result.set_aside_inr !== null && (
            <p className="mt-1">
              {formatINRExact(result.set_aside_inr)} is set aside on this wallet now, so{" "}
              {clientName} cannot spend it meanwhile. It comes back if the refund fails.
            </p>
          )}
          <ProviderReference id={result.refund_id} />
        </NoticeBox>
      );
  }
}

/** In view, not behind "Details": it is the one figure a client's bank asks for. */
function ProviderReference({ id }: { id: string }) {
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-1">
      <span>Provider reference</span>
      <span className="inline-flex min-w-0 items-center gap-x-1">
        <span className="break-all font-mono text-ink">{id}</span>
        <CopyButton value={id} label="Copy the provider reference" />
      </span>
    </p>
  );
}
