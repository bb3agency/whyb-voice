"use client";

import { useState } from "react";

import { DatePicker } from "@/components/arc/calendar";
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
import type { useAdminAccess } from "@/app/admin/access";
import {
  normalizeReference,
  referenceCaution,
  referenceProblem,
  rupeeProblem,
  sameRupees,
  type Credits,
  type TopUpResult,
  type useRecordTopUp,
} from "@/lib/api/credits";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";
import { istDateStamp } from "@/lib/istTime";

import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { resetIfSettled } from "@/app/admin/resetIfSettled";

import { Field, describedBy } from "./fields";
import { LotReceipt, lotIds } from "./lots";
import { LandedReceipt, moneyInDoubt } from "./Landed";

/**
 * RECORD A PAYMENT — money that has already arrived by bank transfer, read off a statement.
 *
 * ## THE UTR IS THE IDEMPOTENCY KEY, AND A HUMAN TRANSCRIBES IT
 *
 * The server keys on the exact string (`find_topup`, scoped to `reason = 'topup'`, under the
 * per-tenant advisory lock), so:
 *
 * - **Repeating one is SAFE and is said so.** A second submission of a reference already on
 *   the wallet returns 200 with `recorded: false` and moves nothing. Rendering it as a
 *   failure makes the operator retry by another route; rendering it as a credit makes them
 *   believe they paid twice. It gets its own outcome panel.
 * - **MISTYPING one is the real double-credit path.** A wrong reference is credited happily,
 *   and the right one is then credited on top. Three guards, in the order they bite: the
 *   reference is typed TWICE (double keying, the standard for hand-entered bank
 *   identifiers); a reference already visible on the ledger is called out before the click;
 *   and an internal space raises a caution rather than being normalized away, because
 *   normalizing it here would make the console's key differ from the ledger's.
 *
 * The typed confirmation is the reference itself rather than a fixed word: `CREDIT` becomes
 * muscle memory, a reference is different every time. The step-up (`record_payment:<tenant>`,
 * D-731) answers WHO is recording; this answers WHICH payment.
 *
 * The form opens EMPTY: a prefilled amount or reference would be a payment nobody read off a
 * statement.
 */

interface Draft {
  amount: string;
  reference: string;
  /** Typed a second time. Double keying. */
  confirm: string;
  note: string;
  /** `YYYY-MM-DD`, or "" while nobody has said. Never guessed: today is only when it is typed in. */
  paidOn: string;
}

const EMPTY: Draft = { amount: "", reference: "", confirm: "", note: "", paidOn: "" };

export function RecordForm({
  clientName,
  wallet,
  save,
  status,
  write,
  onClose,
}: {
  clientName: string;
  wallet: Credits;
  save: ReturnType<typeof useRecordTopUp>;
  /** The write's state, from the feedback made beside the mutation on the screen. */
  status: FeedbackStatus;
  write: ReturnType<typeof useAdminAccess>;
  onClose?: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(EMPTY);
  useUnsavedGuard(draft !== EMPTY);
  const set = (key: keyof Draft, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    // The last result described a request that is no longer the one in the form.
    resetIfSettled(save);
  };

  /*
   * THE TOP-UP FORM, DECLARED TO THE SCREEN ASSISTANT while this drawer is open — and
   * three of its four controls are deliberately NOT fillable. An assistant that could type
   * the amount and the bank reference would defeat the double keying (a machine filling
   * both makes them agree by construction). It can still READ them ("this reference is
   * already on the ledger"); `useCopilotConversation` drops a fill naming a read-only
   * field. The note is fillable because it is prose about the payment, not the payment.
   * The bank reference identifies a TRANSACTION, not a person, so it is not redacted.
   */
  useCopilotSurface({
    route: "/admin/tenants/{id}/credits",
    title: "Record a credit top-up",
    realm: "admin",
    fields: [
      {
        id: "topup-ref",
        label: "Bank reference",
        type: "text",
        value: draft.reference,
        writable: false,
        help: "Transcribed from the bank statement by a human. Never machine-filled.",
      },
      {
        id: "topup-ref-confirm",
        label: "Bank reference (typed again)",
        type: "text",
        value: draft.confirm,
        writable: false,
        help: "Double keying. Filling this from anything but a second reading would defeat it.",
      },
      {
        id: "topup-amount",
        label: "Amount (₹)",
        type: "text",
        value: draft.amount,
        writable: false,
        help: "Transcribed from the statement by a human. Never machine-filled.",
      },
      {
        id: "topup-paid-on",
        label: "Paid on",
        type: "text",
        value: draft.paidOn,
        writable: false,
        help: "The day on the bank statement, read off it by a human. Never machine-filled.",
      },
      { id: "topup-note", label: "Note", type: "textarea", value: draft.note },
    ],
    facts: [
      { key: "client", label: "Client", value: clientName },
      { key: "balance_inr", label: "Calling credit on the ledger now (₹)", value: wallet.balance_inr },
    ],
    apply: (items) => {
      const note = items.find((item) => item.field_id === "topup-note");
      if (note !== undefined) setDraft((previous) => ({ ...previous, note: asText(note.value) }));
    },
  });

  const reference = normalizeReference(draft.reference);
  const amount = draft.amount.trim();
  // Field problems are shown only once there is something to be wrong about.
  const amountProblem = amount === "" ? null : rupeeProblem(draft.amount);
  const referenceIssue = reference === "" ? null : referenceProblem(draft.reference);
  const caution = referenceCaution(draft.reference);
  const amountReady = amount !== "" && amountProblem === null;
  const referenceReady = reference !== "" && referenceIssue === null;
  const confirmed = referenceReady && normalizeReference(draft.confirm) === reference;
  const mismatch = draft.confirm.trim() !== "" && !confirmed;

  // Already on the ledger we can SEE — a preview, never the enforcement. One-directional:
  // the list is the newest entries and the server checks the whole ledger, so this warns
  // and never reassures, and never blocks (a repeat is harmless and is how one finds out).
  const alreadyOnLedger = referenceReady
    ? wallet.entries.find((entry) => entry.reason === "topup" && entry.ref === reference)
    : undefined;

  const ready = write.allowed && amountReady && confirmed;

  // Which step is outstanding, under the button. The permission case is absent because
  // `RestrictionNote` says it there.
  const outstanding = !write.allowed
    ? null
    : !referenceReady
      ? reference === ""
        ? "Type the bank's reference first."
        : "The bank's reference is too short."
      : !confirmed
        ? "Type the reference again to confirm."
        : !amountReady
          ? amount === ""
            ? "Enter the amount to credit."
            : "The amount is not right yet."
          : null;

  if (save.data) {
    return (
      <WriteReceipt againLabel="Record another payment" onAgain={() => save.reset()} onClose={onClose}>
        <Outcome result={save.data} />
      </WriteReceipt>
    );
  }

  // The payment is on the ledger under its own reference, so its lost answer was a yes.
  const sent = save.variables;
  const landed =
    sent && moneyInDoubt(save.error)
      ? wallet.entries.find(
          (entry) =>
            entry.reason === "topup" &&
            entry.ref === normalizeReference(sent.paymentRef) &&
            sameRupees(entry.delta_inr, sent.amountInr),
        )
      : undefined;
  if (landed) {
    return (
      <LandedReceipt
        title={`Recorded: ${formatINRExact(landed.delta_inr)} credited`}
        againLabel="Record another payment"
        onAgain={() => {
          save.reset();
          setDraft(EMPTY);
        }}
        onClose={onClose}
      >
        Against {landed.ref}. Balance is now {formatINRExact(wallet.balance_inr)}.
      </LandedReceipt>
    );
  }

  return (
    <div>
      <p className="text-meta text-ink-muted">
        For a NEFT or UPI transfer already on the bank statement.
      </p>

      <form
        className="mt-4 space-y-4"
        // Our own refusals are written beside each control; `noValidate` so a rule added
        // later cannot be answered in the browser's language.
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate(
            {
              amountInr: amount,
              paymentRef: reference,
              note: draft.note.trim() === "" ? null : draft.note.trim(),
              paidOn: draft.paidOn === "" ? null : draft.paidOn,
            },
            // The receipt takes the form's place. "Record another" opens an empty one: a form
            // still holding a reference the server has answered for invites a second click
            // that can only be a replay.
            { onSuccess: () => setDraft(EMPTY) },
          );
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label="Bank reference (UTR / RRN)"
            id="topup-ref"
            hint="Exactly as the statement prints it."
            why="The same reference twice credits nothing. The same reference with a different amount is refused."
            error={referenceIssue}
          >
            <input
              id="topup-ref"
              value={draft.reference}
              disabled={!write.allowed}
              onChange={(event) => set("reference", event.target.value)}
              maxLength={120}
              autoComplete="off"
              spellCheck={false}
              aria-describedby={describedBy("topup-ref", referenceIssue !== null)}
              aria-invalid={referenceIssue !== null}
              className={`${FIELD} font-mono`}
            />
          </Field>

          <Field
            label="Type the reference again"
            id="topup-ref-confirm"
            why="A wrong reference is credited anyway, and the right one later lands on top of it."
            error={mismatch ? "These do not match. Check the statement; do not paste." : null}
          >
            <input
              id="topup-ref-confirm"
              value={draft.confirm}
              disabled={!write.allowed}
              onChange={(event) => set("confirm", event.target.value)}
              maxLength={120}
              autoComplete="off"
              spellCheck={false}
              aria-describedby={describedBy("topup-ref-confirm", mismatch)}
              aria-invalid={mismatch}
              className={`${FIELD} font-mono`}
            />
          </Field>

          <Field
            label="Amount received"
            id="topup-amount"
            hint="Digits only, like 2500.10."
            why="Never rounded. It is saved exactly as typed."
            error={amountProblem}
          >
            <RupeeInput
              id="topup-amount"
              value={draft.amount}
              disabled={!write.allowed}
              onChange={(event) => set("amount", event.target.value)}
              aria-describedby={describedBy("topup-amount", amountProblem !== null)}
              aria-invalid={amountProblem !== null}
            />
          </Field>

          <DatePicker
            label="Paid on (optional)"
            hint="The day on the bank statement. The credit lands now either way."
            max={istDateStamp()}
            value={draft.paidOn || null}
            onChange={(day) => set("paidOn", day ?? "")}
            disabled={!write.allowed}
            clearable
          />

          <Field
            label="Note (optional)"
            id="topup-note"
            hint="Which account it came from, say."
            why="Kept on the entry for the next person who reads this wallet."
            error={null}
          >
            <input
              id="topup-note"
              value={draft.note}
              disabled={!write.allowed}
              onChange={(event) => set("note", event.target.value)}
              maxLength={500}
              aria-describedby={describedBy("topup-note", false)}
              className={FIELD}
            />
          </Field>
        </div>

        {caution && (
          <NoticeBox tone="warn">
            <p className="text-meta">{caution}</p>
          </NoticeBox>
        )}

        {alreadyOnLedger && (
          <NoticeBox
            tone="warn"
            title="That reference is already on this wallet"
          >
            <p className="mt-1">
              It credited {formatINRExact(alreadyOnLedger.delta_inr)} on{" "}
              {formatIST(alreadyOnLedger.occurred_at, { year: true })}. Sending it again credits nothing. A
              second real payment has its own reference.
            </p>
          </NoticeBox>
        )}

        {/* WHAT THE BUTTON DOES, ABOVE THE BUTTON: the act, then that it cannot be undone,
            then that it is recorded — an operator who reads only the first line has read
            the part that matters. */}
        <NoticeBox
          tone="stop"
          title={
            amountReady
              ? `This puts ${formatINRExact(amount)} of real money on ${clientName}'s wallet`
              : `This puts real money on ${clientName}'s wallet`
          }
        >
          <p>They can spend it on their next call.</p>
          <p className="mt-1">
            <span className="font-semibold">There is no undo.</span> A mistake is fixed with
            “Correct a wrong entry”, under Fix or adjust, and the client may have spent it by
            then.
          </p>
        </NoticeBox>

        <FormEnd error={save.error}>
          <ActionButton
            type="submit"
            title={write.reason ?? undefined}
            status={status}
            pendingLabel="Recording…"
            successLabel="Recorded"
            disabled={!ready}
            waitingFor={outstanding}
          >
            {amountReady ? `Credit ${formatINRExact(amount)} to ${clientName}` : "Credit this payment"}
          </ActionButton>
          <RestrictionNote reason={write.reason} />
        </FormEnd>
      </form>
    </div>
  );
}

/**
 * What the server did. `recorded` is the whole message: both outcomes are 200, so a screen
 * that rendered one panel for both would leave the operator to work out from a balance
 * whether they had just credited a client twice.
 */
function Outcome({ result }: { result: TopUpResult }) {
  if (!result.recorded) {
    return (
      <NoticeBox
        tone="neutral"
        title="Already recorded. Nothing was credited"
      >
        <p className="mt-1">
          <span className="font-mono">{result.payment_ref}</span> was already on this
          wallet for {formatINRExact(result.amount_inr)}
          {result.paid_on ? `, paid on ${formatDateShort(result.paid_on)}` : ""}. Nothing moved; the balance is{" "}
          {formatINRExact(result.balance_inr)}.{" "}
          <span className="font-semibold">The client was not credited twice.</span>
        </p>
        <p className="mt-1">Expected a new payment? Check the statement before recording more.</p>
        <ReceiptIds ids={[{ label: "Entry that already existed", value: result.entry_id }]} />
      </NoticeBox>
    );
  }
  return (
    <NoticeBox
      tone="ok"
      title={`Recorded: ${formatINRExact(result.amount_inr)} credited`}
    >
      <p className="mt-1">
        Against <span className="break-all font-mono">{result.payment_ref}</span>
        {result.paid_on ? `, paid on ${formatDateShort(result.paid_on)}` : ""}. The wallet now
        holds {formatINRExact(result.balance_inr)}
        {result.is_low ? ", which is still under the low-balance line." : "."}
      </p>
      <p className="mt-1">It is in Wallet history, there permanently.</p>
      <ReceiptIds ids={[{ label: "Entry", value: result.entry_id }, ...lotIds(result.lot)]}>
        <LotReceipt lot={result.lot} lead="It opened a lot" />
      </ReceiptIds>
    </NoticeBox>
  );
}
