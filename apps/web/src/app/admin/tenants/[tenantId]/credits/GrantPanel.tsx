"use client";

import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import {
  FIELD,
  NoticeBox,
  RestrictionNote,
  formatINRExact,
  formatRupeeRateExact,
} from "@/components/ui";
import { RupeeInput } from "@/components/admin/rupeeInput";
import { FormEnd, WriteReceipt } from "@/components/admin/writeEnd";
import { Why } from "@/components/why";
import { useAdminAccess } from "@/app/admin/access";
import {
  LARGE_GRANT_INR,
  MIN_GRANT_INR,
  grantAmountProblem,
  isLargeGrant,
  grantCeilingProblem,
  mintGrantRef,
  sameRupees,
  toTwoDecimals,
  typedRupees,
  useGrantCredits,
  type Credits,
  type GrantResult,
} from "@/lib/api/credits";

import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { resetIfSettled } from "@/app/admin/resetIfSettled";

import { Field, describedBy } from "./fields";
import { LandedReceipt, moneyInDoubt } from "./Landed";

/**
 * GOODWILL CREDIT — the fourth write on this wallet, and the only one with no payment
 * behind it (D-535).
 *
 * `POST /v1/admin/tenants/{id}/credits/grants` shipped with a ceiling, a mandatory
 * reason, an unconditional step-up and an append-only audit row written in the same
 * transaction as the money — and nothing in this console called it. The one act the
 * founder asked for by name (*"the admin should be able to add any no.of credits without
 * any payments record to any client but it is audited"*) could only be performed by hand
 * against production.
 *
 * ## A SUPER ADMIN'S ACT, AND EVERY ONE IS TOLD (D-890)
 *
 * `billing:comp` is held by super admins alone. Each grant emails every super admin and
 * tells the client (email and a dashboard notice), so a gift nobody else would see is
 * seen by the people who would have approved it.
 *
 * ## IT IS NOT A PAYMENT, AND THE SCREEN NEVER LETS THE TWO BLUR
 *
 * That is the founder's own guardrail and it is why this is its own panel rather than a
 * "no payment received" checkbox on the top-up form. A grant lands under its own ledger
 * reason, every statement reports it separately from credit the client bought, and the
 * two lifetime figures — what this wallet has been PAID for and what it has been GIVEN —
 * are printed together at the moment an operator adds to the second. An operator granting
 * the fifth ₹5,000 of the month sees the running total while they do it, not on a screen
 * they might not open.
 *
 * ## The confirmation is the AMOUNT, re-keyed, every time
 *
 * The route's rule, not this screen's: `grant_credits` requires
 * `X-Confirm-Action: grant_credits:<amount to 2dp>` unconditionally. The direction is one
 * way, has no business ceiling (D-890), and moves money towards the party who will never
 * report an error in their favour — so the danger scales with the NUMBER and the
 * confirmation carries it. A header captured while granting ₹5,000 cannot be replayed to
 * grant ₹50,000, and the re-typed figure goes in the body too: above ₹50,000 the server
 * checks it, so a slipped zero is refused there even if this form were bypassed.
 *
 * ## The reference is minted here, once per opened form
 *
 * A grant has no external identifier, and the route refuses to content-address one:
 * two genuine gifts of ₹5,000 to one client two months apart are ordinary, and collapsing
 * them would report the second as delivered when the client never received it. So a
 * second CLICK converges on one reference and a second DECISION does not — the form mints
 * a fresh one after a successful grant.
 */
export function GrantPanel({
  clientName,
  wallet,
  tenantId,
  session,
  onClose,
}: {
  clientName: string;
  wallet: Credits;
  tenantId: string;
  session: Parameters<typeof useGrantCredits>[0];
  onClose?: () => void;
}) {
  const grant = useGrantCredits(session, tenantId);
  const grantFeedback = useActionFeedback(grant, { errorDisplay: "inline" });
  const write = useAdminAccess("billing:comp", "give a client credit");
  const [amountInr, setAmountInr] = useState("");
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const [grantRef, setGrantRef] = useState(mintGrantRef);

  useUnsavedGuard(`${amountInr}${reason}${confirm}`.trim() !== "");

  const amount = amountInr.trim();
  const shape = amount === "" ? null : grantAmountProblem(amountInr);
  const ceiling = shape === null && amount !== "" ? grantCeilingProblem(amount) : null;
  const amountProblem = shape ?? ceiling;
  const amountReady = amount !== "" && amountProblem === null;
  const large = amountReady && isLargeGrant(amount);
  // THE CONFIRMATION IS THE FIGURE AT TWO DECIMALS, which is also what the header
  // carries: `5000` and `5000.00` are the same grant and must confirm the same way, or
  // the ceremony would refuse the calls it exists to permit.
  const confirmWord = amountReady ? toTwoDecimals(amount) : "";
  const confirmed = amountReady && sameRupees(confirm, confirmWord);
  const mismatch = confirm.trim() !== "" && amountReady && !confirmed;
  const reasonReady = reason.trim().length >= 3;
  const ready = write.allowed && amountReady && confirmed && reasonReady;

  if (grant.data) {
    return (
      <WriteReceipt againLabel="Give more credit" onAgain={() => grant.reset()} onClose={onClose}>
        <Granted result={grant.data} clientName={clientName} />
      </WriteReceipt>
    );
  }

  // The gift is on the ledger under this form's own reference, so its lost answer was a yes.
  const landed = moneyInDoubt(grant.error) ? wallet.entries.find((entry) => entry.ref === `grant:${grantRef}`) : undefined;
  if (landed) {
    return (
      <LandedReceipt
        title={`${formatINRExact(landed.delta_inr)} given to ${clientName}`}
        againLabel="Give more credit"
        onAgain={() => {
          grant.reset();
          setAmountInr("");
          setReason("");
          setConfirm("");
          setGrantRef(mintGrantRef());
        }}
        onClose={onClose}
      >
        Balance is now {formatINRExact(wallet.balance_inr)}.
      </LandedReceipt>
    );
  }

  return (
    <div>
      <p className="text-meta text-ink-muted">
        Credit with <span className="font-semibold">no payment behind it</span>: an apology, a
        pilot, a gesture. {clientName} is emailed and sees a notice on their dashboard; every
        super admin is emailed.
      </p>
      <Why label="How it is recorded" className="mt-1">
        It is not a top-up and it is not a correction: it lands under its own ledger reason and
        every statement reports it separately from credit {clientName} has bought. It cannot be
        removed afterwards; a grant made in error is taken back with a compensating adjustment.
      </Why>

      <dl className="mt-3 grid grid-cols-2 gap-2">
        {/* THE TWO LIFETIME FIGURES, SIDE BY SIDE, at the moment one of them is about to
            move. The founder's guardrail is that paid and given never blur; printing only
            the balance here would be exactly that blur. */}
        <div className="text-meta">
          <dt className="text-ink-muted">Paid for, lifetime</dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-ink">
            {formatINRExact(wallet.paid_inr)}
          </dd>
        </div>
        <div className="text-meta">
          <dt className="text-ink-muted">Given, lifetime</dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-ink">
            {formatINRExact(wallet.granted_inr)}
          </dd>
        </div>
      </dl>

      <form
        className="mt-4 space-y-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          grant.mutate(
            { amountInr: amount, reason: reason.trim(), grantRef, amountConfirmation: typedRupees(confirm) ?? confirm },
            {
              onSuccess: () => {
                setAmountInr("");
                setReason("");
                setConfirm("");
                // A NEW REFERENCE FOR A NEW DECISION. Keeping the old one would make the
                // next genuine gift to this client a replay of this one — credited to
                // nobody, reported as recorded.
                setGrantRef(mintGrantRef());
              },
            },
          );
        }}
      >
        <Field
          label="How much to give"
          id="grant-amount"
          hint={`Digits only, in rupees, from ${formatRupeeRateExact(MIN_GRANT_INR)}.`}
          error={amountProblem}
        >
          <RupeeInput
            id="grant-amount"
            value={amountInr}
            disabled={!write.allowed}
            onChange={(event) => {
              setAmountInr(event.target.value);
              // The confirmation named the OLD figure. Leaving it matched would let a
              // corrected amount be granted under a confirmation typed for another one —
              // and the header the API checks carries the amount, so it would be refused
              // anyway, with a message about ceremony instead of about the typo.
              setConfirm("");
              resetIfSettled(grant);
            }}
            aria-describedby={describedBy("grant-amount", amountProblem !== null)}
            aria-invalid={amountProblem !== null}
          />
        </Field>

        <Field
          label="Why (required)"
          id="grant-reason"
          hint="Your own words, kept on the entry."
          why="A later review of an unexplained credit reads this."
          error={null}
        >
          <textarea
            id="grant-reason"
            rows={2}
            maxLength={500}
            value={reason}
            disabled={!write.allowed}
            onChange={(event) => {
              setReason(event.target.value);
              resetIfSettled(grant);
            }}
            aria-describedby={describedBy("grant-reason", false)}
            className={FIELD}
          />
        </Field>

        <Field
          // "Type the GRANT amount" and not "the amount": the correction panel on this
          // same screen already asks an operator to re-key "the amount", and two controls
          // on one page whose labels differ by nothing are two controls a screen reader
          // cannot tell apart.
          label="Type the grant amount again"
          id="grant-confirm"
          hint={
            amountReady
              ? large
                ? `Type ${amount}. Above ${formatRupeeRateExact(LARGE_GRANT_INR)} it is checked twice.`
                : `Type ${amount}.`
              : "Enter the amount first."
          }
          error={mismatch ? "These do not match." : null}
        >
          <RupeeInput
            id="grant-confirm"
            value={confirm}
            disabled={!write.allowed || !amountReady}
            onChange={(event) => setConfirm(event.target.value)}
            aria-describedby={describedBy("grant-confirm", mismatch)}
            aria-invalid={mismatch}
          />
        </Field>

        <FormEnd error={grant.error}>
          <ActionButton
            type="submit"
            status={grantFeedback.status}
            pendingLabel="Granting…"
            successLabel="Given"
            disabled={!ready}
            waitingFor={
              !write.allowed
                ? null
                : !amountReady
                  ? "Enter the amount to give."
                  : !reasonReady
                    ? "Say why. It is kept on the entry."
                    : !confirmed
                      ? "Type the amount again to confirm."
                      : null
            }
          >
            Give this credit
          </ActionButton>
          <RestrictionNote reason={write.reason} />
        </FormEnd>
      </form>
    </div>
  );
}

/** What the grant did — and, when it did nothing, that it did nothing. */
function Granted({ result, clientName }: { result: GrantResult; clientName: string }) {
  if (!result.recorded) {
    return (
      <NoticeBox
        tone="neutral"
        title="That grant was already on this wallet"
      >
        <p>
          {/* A REPLAY, AND IT MOVED NOTHING. Rendering it as a fresh grant would have an
              operator believe they had given the money twice; rendering it as a failure
              would have them give it again for real. */}
          Same grant, same reference. Nothing moved; {clientName} was not credited twice.
        </p>
      </NoticeBox>
    );
  }
  return (
    <NoticeBox
      tone="ok"
      title={`${formatINRExact(result.amount_inr)} given to ${clientName}`}
    >
      <p>
        Balance is now {formatINRExact(result.balance_inr)}. Lifetime: paid{" "}
        {formatINRExact(result.paid_inr)}, given {formatINRExact(result.granted_inr)}. The entry is
        in Wallet history with your reason.
        {result.is_low && " The wallet is still below the low-balance threshold."}
      </p>
    </NoticeBox>
  );
}
