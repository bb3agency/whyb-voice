"use client";

import { useState } from "react";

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
  adjustmentAmountProblem,
  correctableEntries,
  entryLabel,
  sameRupees,
  toTwoDecimals,
  takesCreditAway,
  type AdjustmentResult,
  type Credits,
  type useRecordAdjustment,
} from "@/lib/api/credits";

import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { resetIfSettled } from "@/app/admin/resetIfSettled";

import { Field, describedBy } from "./fields";
import { LotReceipt, lotIds } from "./lots";
import { LandedReceipt, moneyInDoubt } from "./Landed";

/**
 * TAKE A WRONG ENTRY BACK — by APPENDING a compensating `adjustment`, never by editing.
 *
 * `credit_ledger` is append-only (hard rule 4, a database trigger). The act is more
 * dangerous than the top-up, in three ways the top-up does not need:
 *
 * - **The target is CHOSEN, never typed.** Entry ids are uuids; picking from the ledger this
 *   screen already read removes a transcription error the server could only catch as a 404,
 *   and lets the panel show what is left to take back. Only entries with something left are
 *   offered — a fully corrected entry is a dead option.
 * - **The amount is double-keyed.** The ceiling beside it is the SERVER's `reversible_inr`;
 *   the console does no decimal arithmetic on money, so it cannot preview the resulting
 *   balance and does not pretend to.
 * - **The confirmation goes on the WIRE**, but only for the direction that takes credit
 *   away — the route's rule. `useRecordAdjustment` builds it.
 *
 * A correction may leave the balance BELOW zero, which stops every client but a managed one
 * both dialling and answering (D-551). That is stated as a CONDITION above the button and
 * answered as a FACT by the server (`stops_dialling`) underneath it.
 */

interface Correction {
  entryId: string;
  amount: string;
  /** Typed a second time. Double keying, on the field that decides how much moves. */
  confirm: string;
  reason: string;
}

const NO_CORRECTION: Correction = { entryId: "", amount: "", confirm: "", reason: "" };

export function CorrectionForm({
  clientName,
  wallet,
  correct,
  status,
  write,
  initialEntryId,
  onClose,
}: {
  clientName: string;
  wallet: Credits;
  correct: ReturnType<typeof useRecordAdjustment>;
  /** The write's state, from the feedback made beside the mutation on the screen. */
  status: FeedbackStatus;
  write: ReturnType<typeof useAdminAccess>;
  /** Pre-selected from a ledger row's menu. Still visible and changeable in the select. */
  initialEntryId?: string;
  onClose?: () => void;
}) {
  const [draft, setDraft] = useState<Correction>(() => ({
    ...NO_CORRECTION,
    entryId: initialEntryId ?? "",
  }));
  useUnsavedGuard(`${draft.amount}${draft.confirm}${draft.reason}`.trim() !== "");
  const set = (key: keyof Correction, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    // The last result described a correction that is no longer the one in the form.
    resetIfSettled(correct);
  };

  const options = correctableEntries(wallet.entries);
  const entry = options.find((candidate) => candidate.id === draft.entryId) ?? null;
  const amount = draft.amount.trim();
  const amountProblem = amount === "" ? null : adjustmentAmountProblem(draft.amount);
  const amountReady = amount !== "" && amountProblem === null;
  const confirmed = amountReady && sameRupees(draft.confirm, amount);
  const mismatch = draft.confirm.trim() !== "" && amountReady && !confirmed;
  const reason = draft.reason.trim();
  const reasonReady = reason.length >= 3;
  const ready =
    write.allowed && entry !== null && confirmed && reasonReady;
  // The DIRECTION, read off the entry exactly as the route derives it.
  const debit = entry !== null && takesCreditAway(entry);

  if (correct.data) {
    return (
      <WriteReceipt againLabel="Correct another entry" onAgain={() => correct.reset()} onClose={onClose}>
        <CorrectionOutcome result={correct.data} clientName={clientName} />
      </WriteReceipt>
    );
  }

  // The opposite entry names the entry and the amount, so finding it says the lost answer was a yes.
  const sent = correct.variables;
  const landed =
    sent &&
    moneyInDoubt(correct.error) &&
    wallet.entries.some((row) => row.ref === `adjust:${sent.entry.id}:${toTwoDecimals(sent.amountInr)}`);
  if (sent && landed) {
    return (
      <LandedReceipt
        title={`Corrected: ${formatINRExact(sent.amountInr)} ${takesCreditAway(sent.entry) ? "taken back" : "credited back"}`}
        againLabel="Correct another entry"
        onAgain={() => {
          correct.reset();
          setDraft(NO_CORRECTION);
        }}
        onClose={onClose}
      >
        Balance is now {formatINRExact(wallet.balance_inr)}.
      </LandedReceipt>
    );
  }

  if (wallet.entries.length === 0) {
    // Not a disabled form: a form over an empty ledger reads as "a correction is a thing
    // you make up".
    return (
      <p className="text-body text-ink-muted">
        No entries yet, so nothing to correct.
      </p>
    );
  }

  return (
    <div>
      <p className="text-meta text-ink-muted">
        For a wrong entry: the wrong client, or more than arrived. A new opposite entry
        cancels it.
      </p>

      {options.length === 0 ? (
        <p className="mt-4 text-body text-ink-muted">
          Every entry is already taken back in full.
        </p>
      ) : (
        <form
          className="mt-4 space-y-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (entry === null) return;
            correct.mutate(
              { entry, amountInr: amount, reason },
              // Cleared on success only, so the next correction starts from an empty form
              // rather than from one the server has already answered for.
              { onSuccess: () => setDraft(NO_CORRECTION) },
            );
          }}
        >
          <Field
            label="Entry to correct"
            id="adjust-entry"
            hint="Only entries with credit left to take back."
            why="Picked, never typed, so a typo cannot correct the wrong entry."
            error={null}
          >
            <select
              id="adjust-entry"
              value={draft.entryId}
              disabled={!write.allowed}
              onChange={(event) => set("entryId", event.target.value)}
              aria-describedby={describedBy("adjust-entry", false)}
              className={FIELD}
            >
              <option value="">Choose the entry that was wrong…</option>
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {`${formatIST(option.occurred_at, { year: true })} · ${entryLabel(option)} · ${
                    option.delta_inr.startsWith("-") ? "" : "+"
                  }${formatINRExact(option.delta_inr)}${option.ref ? ` · ${option.ref}` : ""}`}
                </option>
              ))}
            </select>
          </Field>

          {entry && (
            <NoticeBox
              tone="neutral"
              title={`${formatINRExact(entry.reversible_inr)} of this entry can still be taken back`}
            >
              <p className="mt-1">
                It moved {entry.delta_inr.startsWith("-") ? "" : "+"}
                {formatINRExact(entry.delta_inr)} on {formatIST(entry.occurred_at, { year: true })}
                {entry.ref ? (
                  <>
                    {" "}
                    against <span className="font-mono">{entry.ref}</span>
                  </>
                ) : null}
                . Correcting it{" "}
                {debit
                  ? "takes credit off this wallet"
                  : "puts credit back on this wallet"}.{" "}
                The entry sets the direction.
              </p>
            </NoticeBox>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field
              label="Amount to take back"
              id="adjust-amount"
              hint="Digits only, like 50000.00."
              why="Never more than what is left of the entry, and no minus sign. It is saved exactly as typed."
              error={amountProblem}
            >
              <RupeeInput
                id="adjust-amount"
                value={draft.amount}
                disabled={!write.allowed}
                onChange={(event) => set("amount", event.target.value)}
                aria-describedby={describedBy("adjust-amount", amountProblem !== null)}
                aria-invalid={amountProblem !== null}
              />
            </Field>

            <Field
              label="Type the amount again"
              id="adjust-amount-confirm"
              why="This decides how much money moves, and no entry can be taken back."
              error={mismatch ? "These do not match. Read it off the entry; do not paste." : null}
            >
              <RupeeInput
                id="adjust-amount-confirm"
                value={draft.confirm}
                disabled={!write.allowed}
                onChange={(event) => set("confirm", event.target.value)}
                aria-describedby={describedBy("adjust-amount-confirm", mismatch)}
                aria-invalid={mismatch}
              />
            </Field>
          </div>

          <Field
            label="Why (required)"
            id="adjust-reason"
            hint="Who asked for this, and why."
            error={
              draft.reason.trim() !== "" && !reasonReady
                ? "Say why in at least a few words."
                : null
            }
          >
            <input
              id="adjust-reason"
              value={draft.reason}
              disabled={!write.allowed}
              onChange={(event) => set("reason", event.target.value)}
              maxLength={500}
              aria-describedby={describedBy(
                "adjust-reason",
                draft.reason.trim() !== "" && !reasonReady,
              )}
              aria-invalid={draft.reason.trim() !== "" && !reasonReady}
              className={FIELD}
            />
          </Field>

          {/* WHAT THE BUTTON DOES, ABOVE THE BUTTON: the act, that it cannot be undone, the
              consequence nobody can preview, then that it is recorded. */}
          <NoticeBox
            tone="stop"
            title={
              !entry
                ? `This corrects one entry on ${clientName}'s wallet`
                : debit
                  ? `This takes ${amountReady ? formatINRExact(amount) : "credit"} back off ${clientName}'s wallet`
                  : `This puts ${amountReady ? formatINRExact(amount) : "credit"} back on ${clientName}'s wallet`
            }
          >
              <p>
                <span className="font-semibold">There is no undo.</span> The wrong entry stays
                as the record; the correction is a new line. For a bank transfer we recorded, they are emailed
                both amounts.
              </p>
              {/* Every client (D-707: one pricing model), and both directions; `prepaid` is the default tier
                  and is in `PREPAID_TIERS`, and inbound answering stops too (D-551).
                  Guarded by `tests/credit_stop_copy_test.py`. */}
              <p className="mt-1">
                A correction may take the balance <span className="font-semibold">below
                zero</span>. That stops their outgoing calls and their agents stop answering
                incoming ones, until you add credit back.
              </p>
              {debit && (
                <p className="mt-1">Taking credit away sends an extra confirmation.</p>
              )}
          </NoticeBox>

          <FormEnd
            error={correct.error}
            failure={<WriteFailure error={correct.error} actionLabel="Correct this entry" />}
          >
            <ActionButton
              type="submit"
              title={write.reason ?? undefined}
              status={status}
              pendingLabel="Correcting…"
              successLabel="Corrected"
              disabled={!ready}
              waitingFor={
                !write.allowed
                  ? null
                  : !entry
                    ? "Pick the wrong entry first."
                    : !amountReady
                      ? "Enter how much of that entry to take back."
                      : !confirmed
                        ? "Type the amount again to confirm."
                        : !reasonReady
                          ? "Say why. It is kept on the entry."
                          : null
              }
            >
              {entry && amountReady
                ? debit
                  ? `Take ${formatINRExact(amount)} back off ${clientName}'s wallet`
                  : `Put ${formatINRExact(amount)} back on ${clientName}'s wallet`
                : "Correct this entry"}
            </ActionButton>
            <RestrictionNote reason={write.reason} />
          </FormEnd>
        </form>
      )}
    </div>
  );
}

/**
 * What the correction did. `recorded` separates "we have just taken ₹50,000 off this
 * client" from "that correction was already made", both 200. `stops_dialling` is the dial
 * gate's own verdict on the balance this write produced.
 */
function CorrectionOutcome({
  result,
  clientName,
}: {
  result: AdjustmentResult;
  clientName: string;
}) {
  const tookCredit = result.delta_inr.startsWith("-");
  return (
    <div className="space-y-3">
      {/* First: it is the one line of this receipt that somebody has to act on. */}
      {result.stops_dialling && (
        <NoticeBox
          tone="stop"
          title={`${clientName} cannot place or answer calls until this wallet is topped up`}
          info="Callers hear a short apology that gives no reason and says nothing about the account. If the credit was not theirs, this is the correct state and they need to pay."
          infoLabel="the stopped wallet"
        >
          {/* Inbound is NOT unaffected: at or below zero every answering agent is silenced
              at the engine and callers hear a short apology
              (`agents/service.py::reconcile_inbound_answering`, D-551). */}
          <p>
            Outgoing calls are refused and their agents stopped answering incoming ones. If
            the credit was theirs, record the payment and both start again.
          </p>
        </NoticeBox>
      )}

      <NoticeBox
        tone={result.recorded ? "ok" : "neutral"}
        title={
          result.recorded
            ? `Corrected: ${formatINRExact(result.delta_inr.replace(/^-/, ""))} ${tookCredit ? "taken back" : "credited back"}`
            : "Already corrected. Nothing moved"
        }
      >
        {result.recorded ? (
          <>
            <p className="mt-1">
              Balance is now {formatINRExact(result.balance_inr)}
              {result.is_low ? ", which is under the low-balance line." : "."}
            </p>
            <p className="mt-1">
              The opposite entry is in Wallet history, there permanently. The entry it cancels is
              still there too.
            </p>
            {/* A correction that CREDITS BACK opens a lot at the list rates (plan §0 Q4);
                one that takes credit away restates the corrected entry's own lot. */}
            <ReceiptIds
              ids={[
                { label: "New entry", value: result.entry_id },
                { label: "Entry corrected", value: result.corrects_entry_id },
                ...lotIds(result.lot),
              ]}
            >
              <LotReceipt lot={result.lot} lead="It opened a lot" />
            </ReceiptIds>
          </>
        ) : (
          <>
            <p className="mt-1">
              This correction was already made. Nothing moved; the balance is{" "}
              {formatINRExact(result.balance_inr)}.{" "}
              <span className="font-semibold">The client was not charged twice.</span>
            </p>
            <ReceiptIds ids={[{ label: "Entry that already existed", value: result.entry_id }]} />
          </>
        )}
      </NoticeBox>
    </div>
  );
}
