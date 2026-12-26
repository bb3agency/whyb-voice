"use client";

import { formatPayableINR } from "@/lib/numberDisplay";
import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import Link from "next/link";

import { TEXT_ACTION_DANGER } from "@/components/console/section";
import { ActionButton, hasFailed, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { MoneyInput } from "@/components/arc/money-input";
import { ConfirmDialog } from "@/components/confirmDialog";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  NoticeBox,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  ToggleSwitch,
  formatINR,
  formatIST,
} from "@/components/ui";
import { addMobileNumberPath } from "@/lib/authn/mobileNumber";
import {
  MANDATE_STATUS_TEXT,
  type MandateMethod,
  useAutoRecharge,
  useConfirmMandate,
  useRechargeCharges,
  useSaveAutoRecharge,
  useStartMandate,
  useWithdrawMandate,
} from "@/lib/api/autoRecharge";
import { useCreditPacks } from "@/lib/api/billing";
import { ApiProblem, type Session } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import { latestFailure } from "@/lib/api/latestOutcome";
import { rupeeProblem } from "@/lib/api/credits";
import { usePaymentWindow } from "@/lib/usePaymentWindow";

import { Why } from "@/components/why";
import { wordsFor } from "@/lib/plainWords";

import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";
import { RowValue } from "@/components/console/rowValue";
import { answeredBy } from "./unconfirmed";

const ROW = { id: "auto-top-up", title: "Auto top-up", tone: "agent", icon: RefreshCw } as const;

/** The approval's refusal while the approver's login has no mobile number. */
const NEEDS_CONTACT = "auto_recharge_needs_contact";

/** How long credit an automatic top-up adds lasts. */
export function autoTopUpLasts(months: number): string {
  return `Each top-up lasts ${months} ${months === 1 ? "month" : "months"} from the day it is added.`;
}

/**
 * Auto top-up (D-699): approve UPI Autopay or a card once, then choose when we top up, by
 * how much, and the most in a month. One row of the billing Overview; what it is set to is on
 * the folded row so nobody opens it to find out.
 *
 * Money stays a decimal STRING (hard rule 7). The fields show whole rupees (`MoneyInput`
 * with `paise={false}`) and hand back canonical strings, which are sent as they are.
 *
 * `available` is the top-up capability the Add credit drawer reads: a mandate is a provider
 * order, so on an account that can only pay by bank transfer the card offers neither the
 * payment-method setup nor the switch, and says why in one line — the page would otherwise
 * ask for UPI Autopay beside a drawer saying UPI is not on. An approval that already exists
 * is still shown, so it can be seen and withdrawn.
 *
 * The lag is stated, not hidden: automatic-payment rules mean the bank or UPI app notifies
 * the client at least a day before the debit, so a top-up lands one to two days after it
 * starts, and the threshold has to cover that.
 */
export function AutoRechargePanel({
  session,
  available = true,
  waiting = false,
}: {
  session: Session;
  available?: boolean;
  /** Whether this account can pay online is still being read: nothing is claimed before it is. */
  waiting?: boolean;
}) {
  const write = useWriteAccess(session, "org:manage", "change auto top-up");
  const canManage = write.allowed;
  const charges = useRechargeCharges(session);
  const save = useSaveAutoRecharge(session);
  const start = useStartMandate(session);
  const confirm = useConfirmMandate(session);
  /* Approved in the window, and our check of it never got an answer: it may well stand. */
  const unchecked = confirm.isError && answeredBy(confirm.error) === null;
  const settings = useAutoRecharge(session, { waiting: confirm.isSuccess || unchecked });
  const paymentWindow = usePaymentWindow();
  const withdraw = useWithdrawMandate(session);
  // This account's credit term, from the card the Add credit drawer states it from; none
  // until the Terms that set it are accepted (D-900).
  const expiryMonths = useCreditPacks(session).data?.credit_expiry_months ?? null;
  // Each failure is said under the button that was pressed, so none is toasted.
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const startFeedback = useActionFeedback(start, { errorDisplay: "inline" });
  const confirmFeedback = useActionFeedback(confirm, {
    errorDisplay: "inline",
    // The bank can take a while to confirm, and nothing can be switched on until it has.
    successToast: (saved) =>
      saved.mandate_status === "confirmed" ? "Payment method approved" : "Sent to your bank or UPI app",
    successDescription: (saved) =>
      saved.mandate_status === "confirmed"
        ? "Switch on auto top-up when you are ready."
        : "You can switch on auto top-up once they confirm it.",
  });
  const withdrawFeedback = useActionFeedback(withdraw, {
    errorDisplay: "inline",
    successToast: "Approval withdrawn",
    successDescription: "We will not top up your credit automatically.",
  });
  const [withdrawing, setWithdrawing] = useState(false);
  const [savingAmounts, setSavingAmounts] = useState(false);

  const [threshold, setThreshold] = useState("");
  const [amount, setAmount] = useState("");
  const [cap, setCap] = useState("");
  const [method, setMethod] = useState<MandateMethod>("upi");
  const [windowNote, setWindowNote] = useState<string | null>(null);
  const [checkoutProblem, setCheckoutProblem] = useState<unknown>(null);

  /* The payment window takes the focus and leaves it nowhere; what came of it takes it back. */
  const approval = useRef<HTMLDivElement>(null);
  const said = windowNote ? "note" : checkoutProblem || confirm.isError ? "problem" : confirm.isSuccess ? "sent" : null;
  useEffect(() => {
    if (said) approval.current?.focus();
  }, [said]);

  const data = settings.data;
  /* Re-seeded when the SAVED amounts change, not whenever the settings object does: an
     approval confirmed or withdrawn answers with the saved amounts, and re-seeding on that
     answer would put back the old figure over the one the owner just approved and is about
     to switch on. */
  const savedThreshold = data?.threshold_inr;
  const savedAmount = data?.amount_inr;
  const savedCap = data?.monthly_cap_inr;
  useEffect(() => {
    if (savedThreshold === undefined || savedAmount === undefined || savedCap === undefined) return;
    setThreshold(twoPlaces(savedThreshold));
    setAmount(twoPlaces(savedAmount));
    setCap(twoPlaces(savedCap));
  }, [savedThreshold, savedAmount, savedCap]);

  /* A failed re-read keeps what is on screen: the amounts being typed are in it. */
  if (!data || waiting) {
    const loading = waiting || settings.isLoading;
    return (
      <FoldSection {...ROW} value={<RowValue>{loading ? null : NOT_LOADED}</RowValue>}>
        {loading ? (
          <Skeleton rows={1} label="Loading auto top-up" />
        ) : (
          <ProblemNotice
            error={settings.error ?? new Error("Your auto top-up settings did not load.")}
            what="Your auto top-up did not load."
            onRetry={() => void settings.refetch()}
          />
        )}
      </FoldSection>
    );
  }
  const confirmed = data.mandate_status === "confirmed";
  const hasApproval = data.mandate_status !== "none";
  if (!available && !hasApproval && !data.enabled) {
    return (
      <FoldSection {...ROW} value={<RowValue>Off</RowValue>}>
        <p role="note" className="text-body text-ink-muted">{UNAVAILABLE}</p>
      </FoldSection>
    );
  }

  const fieldProblem = rupeeProblem(threshold) ?? rupeeProblem(amount) ?? rupeeProblem(cap);
  const edited =
    threshold !== twoPlaces(data.threshold_inr) ||
    amount !== twoPlaces(data.amount_inr) ||
    cap !== twoPlaces(data.monthly_cap_inr);
  /* Approving runs two requests with the checkout window between them; the button shows
     whichever is in flight, and its tick once the approval is confirmed. */
  const approveStatus: FeedbackStatus =
    startFeedback.status === "pending" || hasFailed(startFeedback.status)
      ? startFeedback.status
      : confirmFeedback.status;

  const persist = (enabled: boolean) => {
    setCheckoutProblem(null);
    saveFeedback.run({
      enabled,
      threshold_inr: threshold,
      amount_inr: amount,
      monthly_cap_inr: cap,
    });
  };
  /* With the amounts as saved, never the ones being typed: one the server refuses would refuse
     the switch with it, and the next debit would still be taken. */
  const switchOff = () => {
    setCheckoutProblem(null);
    saveFeedback.run({
      enabled: false,
      threshold_inr: twoPlaces(data.threshold_inr),
      amount_inr: twoPlaces(data.amount_inr),
      monthly_cap_inr: twoPlaces(data.monthly_cap_inr),
    });
  };

  const approve = async () => {
    setWindowNote(null);
    setCheckoutProblem(null);
    // A refused start is already on screen as `start.error`; nothing more to do with it here.
    const checkout = await start.mutateAsync({ method, max_debit_inr: amount }).catch(() => null);
    if (checkout === null) return;
    // The window reports a close after every payment too, and after a failure, so a close
    // means "nothing was set up" only when nothing was heard before it.
    let answered = false;
    // The checkout script can fail to load; it rejects with a problem worth showing.
    await paymentWindow.open({
      keyId: checkout.key_id,
      orderId: checkout.order_id,
      amountPaise: checkout.amount_paise,
      currency: "INR",
      receipt: checkout.order_id,
      notes: checkout.notes,
      recurringCustomerId: checkout.customer_id,
      onSuccess: (response) => {
        answered = true;
        setWindowNote(null);
        confirmFeedback.run(response);
      },
      onDismissed: () => {
        if (!answered) setWindowNote("The approval window was closed. Nothing was set up.");
      },
      onFailed: () => {
        answered = true;
        setWindowNote("The approval did not go through. You can try again or use another method.");
      },
    }).catch((problem: unknown) => setCheckoutProblem(problem));
  };

  /* Approved in the window and with the bank now. Another approval beside it would be a second
     one for the same thing, so the button goes until the bank has answered. */
  const withTheBank = 
    // "none" too: a payment whose approval has not reached the server yet.
    (confirm.isSuccess && (data.mandate_status === "pending" || !hasApproval)) ||
    (unchecked && (data.mandate_status === "pending" || !hasApproval));
  const approvalProblem = checkoutProblem ?? latestFailure(start, confirm);
  const methodName = data.mandate_method === "card" ? "Card" : "UPI Autopay";
  return (
    <FoldSection
      {...ROW}
      hint="Refill credit automatically when it runs low"
      /* Off by the owner's choice is a quiet state; off because a payment failed is one to
         look at, and its row says so before it is opened. */
      value={
        unchecked && withTheBank ? (
          <RowValue chip="Being checked">Do not approve again yet</RowValue>
        ) : data.enabled ? (
          <RowValue>
            {formatPayableINR(data.amount_inr)} when below {formatPayableINR(data.threshold_inr)}
          </RowValue>
        ) : data.disabled_reason ? (
          <RowValue chip="Off">{data.disabled_reason}</RowValue>
        ) : (
          <RowValue>Off</RowValue>
        )
      }
      done={data.enabled && !(unchecked && withTheBank)}
    >
      <div className="space-y-6 sm:max-w-md">
        {data.disabled_reason && (
          <NoticeBox tone="warn" title={data.disabled_reason} />
        )}

        {/* 1. THE PAYMENT METHOD — the approval our payment provider holds; we never see
            card or UPI details. Nothing below can be switched on without it. */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className="text-body font-semibold text-ink">Payment method</h3>
            {canManage && (confirmed || data.mandate_status === "paused") && (
              <button type="button" className={TEXT_ACTION_DANGER} onClick={() => setWithdrawing(true)}>
                Withdraw approval
              </button>
            )}
          </div>
          <div ref={approval} tabIndex={-1} className="space-y-2 outline-none">
          {windowNote && (
            <p role="status" className="text-body text-ink">
              {windowNote}
            </p>
          )}
          {unchecked ? (
            withTheBank ? (
              <NoticeBox tone="warn" role="alert" title="Do not approve again yet">
                We could not check your approval. If it went through, it shows here by itself.
              </NoticeBox>
            ) : null
          ) : (
            <ProblemNotice error={approvalProblem} />
          )}
          <p className="text-body text-ink-muted">
            {confirmed && data.mandate_method
              ? `${methodName} approved, up to ${formatPayableINR(data.mandate_max_inr)} per top-up.`
              : wordsFor(MANDATE_STATUS_TEXT, withTheBank ? "pending" : data.mandate_status)}
          </p>
          {/* What the button below asks the bank for, before it is pressed. */}
          {canManage && available && !confirmed && !withTheBank && fieldProblem === null && (
            <p className="text-body text-ink-muted">
              You approve up to {formatPayableINR(amount)} a time, the &ldquo;Top up by&rdquo; below.
            </p>
          )}
          </div>
          {!available && <p className="text-meta text-ink-muted">{UNAVAILABLE}</p>}
          {canManage && available && !confirmed && !withTheBank && (
            <div className="flex flex-wrap items-center gap-3">
              <SegmentedControl
                label="Payment method to approve"
                value={method}
                onValueChange={(next) => setMethod(next === "card" ? "card" : "upi")}
                options={[
                  { value: "upi", label: "UPI Autopay" },
                  { value: "card", label: "Card" },
                ]}
              />
              <ActionButton
                variant="secondary"
                status={approveStatus}
                successLabel="Sent"
                waitingFor={fieldProblem !== null ? "Check the amounts below first." : null}
                onClick={() => void approve()}
              >
                Approve a payment method
              </ActionButton>
            </div>
          )}
          {start.error instanceof ApiProblem && start.error.code === NEEDS_CONTACT && (
            // The approval needs the approver's mobile, added on Your account (D-976).
            <Link className={SECONDARY_BUTTON_SM} href={addMobileNumberPath(session.orgSlug)}>
              Add your mobile number
            </Link>
          )}
        </div>

        {/* 2. THE THREE AMOUNTS, whole rupees, in the order the rule reads aloud. */}
        <div className="grid grid-cols-1 gap-4">
          <MoneyInput
            label="When credit falls below"
            paise={false}
            value={threshold}
            onChange={setThreshold}
            disabled={!canManage}
            hint={
              data.suggested_threshold_inr
                ? `We suggest at least ${formatINR(data.suggested_threshold_inr)}.`
                : "About two days of calling."
            }
          />
          <MoneyInput
            label="Top up by"
            paise={false}
            value={amount}
            onChange={setAmount}
            disabled={!canManage}
            /* Once approved, the approval's own limit is the ceiling: switching on above it
               is refused (`auto_recharge_over_mandate`), so the platform's maximum would
               invite exactly that refusal. */
            hint={`At most ${formatINR(
              confirmed && data.mandate_max_inr ? data.mandate_max_inr : data.max_debit_inr,
            )} each time.`}
          />
          <MoneyInput
            label="Most in a month"
            paise={false}
            value={cap}
            onChange={setCap}
            disabled={!canManage}
            hint={`${formatINR(data.month_charged_inr)} used this month.`}
          />
        </div>
        {/* D-840: the credit term is stated wherever credit is sold, and an automatic top-up
            is a purchase like any other (`apply_credit_to_lots(source="topup")`) (OB-18). */}
        {expiryMonths ? <p className="text-meta text-ink-muted">{autoTopUpLasts(expiryMonths)}</p> : null}

        {/* 3. THE SWITCH, and the save for amounts changed without touching it. */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4">
          {canManage && !available ? (
            <span />
          ) : canManage ? (
            <ToggleSwitch
              label="Top up automatically"
              hint={confirmed ? undefined : "Approve a payment method first."}
              checked={data.enabled}
              // Off is never held back: it is what stops the next debit.
              disabled={!data.enabled && (!confirmed || fieldProblem !== null)}
              status={savingAmounts ? "idle" : saveFeedback.status}
              onChange={(next) => {
                setSavingAmounts(false);
                if (next) persist(true);
                else switchOff();
              }}
            />
          ) : (
            <p className="text-meta text-ink-muted">
              {write.reason ?? "Only an account owner can change auto top-up."}
            </p>
          )}
          {canManage && (edited || (savingAmounts && saveFeedback.status !== "idle")) && (
            <ActionButton
              variant="secondary"
              status={saveFeedback.status}
              successLabel="Saved"
              disabled={fieldProblem !== null}
              onClick={() => {
                setSavingAmounts(true);
                persist(data.enabled);
              }}
            >
              Save amounts
            </ActionButton>
          )}
        </div>

        {fieldProblem && <p className="text-meta text-ink-muted">{fieldProblem}</p>}
        <ProblemNotice error={save.error} />

        <Why label="How this works">
          <p>
            Your bank or UPI app tells you at least a day before each debit, so the credit
            arrives one to two days later. Calls run while you have credit. Switch it off or
            withdraw the approval at any time.
          </p>
        </Why>

        {charges.data && charges.data.length > 0 && (
          <div>
            <h3 className="text-body font-semibold text-ink">Recent automatic top-ups</h3>
            <ul className="mt-2 divide-y divide-line text-body">
              {charges.data.map((charge, index) => (
                <li key={`${charge.created_at}-${index}`} className="flex justify-between gap-x-4 py-2.5">
                  <span className="shrink-0 text-ink-muted">{formatIST(charge.created_at)}</span>
                  <span className="text-right tabular-nums text-ink">
                    {formatPayableINR(charge.amount_inr)} ·{" "}
                    {charge.status === "captured"
                      ? "Added"
                      : charge.status === "pending"
                        ? "In progress"
                        : "Did not go through"}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {withdrawing && (
        <ConfirmDialog
          title="Withdraw the payment approval?"
          confirmLabel="Withdraw approval"
          pendingLabel="Withdrawing…"
          status={withdrawFeedback.status}
          error={withdraw.error}
          onCancel={() => {
            withdraw.reset();
            setWithdrawing(false);
          }}
          onConfirm={() => withdraw.mutate(undefined, { onSuccess: () => setWithdrawing(false) })}
        >
          Your credit stops refilling when it runs low. To restart, approve a payment
          method again.
        </ConfirmDialog>
      )}
    </FoldSection>
  );
}

/** Said wherever the card would otherwise offer a payment method this account cannot use. */
const UNAVAILABLE = "Needs online payment, which isn't on yet.";

/**
 * The server's amount as `MoneyInput`'s canonical form ("500.00"), so an untouched field
 * compares equal to what was loaded. String work only: the fraction is cut or padded to
 * two places, never rounded through a number (hard rule 7).
 */
function twoPlaces(value: string): string {
  const [whole = "0", fraction = ""] = value.split(".");
  return `${whole}.${`${fraction}00`.slice(0, 2)}`;
}
