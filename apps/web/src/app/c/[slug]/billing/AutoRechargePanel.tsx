"use client";

import { formatPayableINR } from "@/lib/numberDisplay";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Calendar, CreditCard, RefreshCw } from "lucide-react";
import Link from "next/link";

import { TEXT_ACTION, TEXT_ACTION_DANGER } from "@/components/console/section";
import { ActionButton, hasFailed, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { OneEditorOpen } from "@/components/callHandlingRows";
import {
  ListCard,
  OpenUnder,
  RowCards,
  RowInfo,
  SentenceCard,
  SentenceList,
  SentenceRow,
  ThingRow,
  ValueChip,
} from "@/components/callSentence";
import { StatusPill } from "@/components/console/statusPill";
import { ConfirmDialog } from "@/components/confirmDialog";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  NoticeBox,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  ToggleSwitch,
  formatCount,
  formatINR,
  formatIST,
} from "@/components/ui";
import { addMobileNumberPath } from "@/lib/authn/mobileNumber";
import {
  MANDATE_STATUS_TEXT,
  type MandateMethod,
  type RechargeCharge,
  useAutoRecharge,
  useConfirmMandate,
  useRechargeCharges,
  useSaveAutoRecharge,
  useStartMandate,
  useWithdrawMandate,
} from "@/lib/api/autoRecharge";
import { useCreditPacks } from "@/lib/api/billing";
import { ApiProblem, type Session } from "@/lib/api/client";
import { useOwnAccess } from "@/lib/api/hooks";
import { latestFailure } from "@/lib/api/latestOutcome";
import { rupeeFault } from "@/lib/api/credits";
import { usePaymentWindow } from "@/lib/usePaymentWindow";

import { lookup } from "@/lib/lookup";
import { wordsFor } from "@/lib/plainWords";

import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";
import { RowValue, WholeFigures } from "@/components/console/rowValue";
import { say, sayCount, sayGiven, sayWith } from "@/lib/words/say";
import { MoneySetting } from "./MoneySetting";
import { answeredBy } from "./unconfirmed";

const ROW = { id: "auto-top-up", get title() { return say("Auto top-up"); }, tone: "agent", icon: RefreshCw } as const;

/** The approval's refusal while the approver's login has no mobile number. */
const NEEDS_CONTACT = "auto_recharge_needs_contact";

/** How long credit an automatic top-up adds lasts. */
export function autoTopUpLasts(months: number): string {
  return sayCount(months, "Each top-up lasts {months} month from the day it is added.", "Each top-up lasts {months} months from the day it is added.", { months });
}

/**
 * Auto top-up (D-699): approve UPI Autopay or a card once, then choose when we top up, by
 * how much, and the most in a month. One row of the billing Overview; what it is set to is on
 * the folded row so nobody opens it to find out.
 *
 * Money stays a decimal STRING (hard rule 7). The boxes show whole rupees (`paise={false}`) and
 * hand back canonical strings, which are sent as they are. Each sum saves on its own, with the
 * others as they stand, and an approval asks the bank for the SAVED sum, which the row says.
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
  const write = useOwnAccess(session, "org:manage", say("change auto top-up"));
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
      saved.mandate_status === "confirmed" ? say("Payment method approved") : say("Sent to your bank or UPI app"),
    successDescription: (saved) =>
      saved.mandate_status === "confirmed"
        ? say("Switch on auto top-up when you are ready.")
        : say("You can switch on auto top-up once they confirm it."),
  });
  const withdrawFeedback = useActionFeedback(withdraw, {
    errorDisplay: "inline",
    successToast: say("Approval withdrawn"),
    successDescription: say("We will not top up your credit automatically."),
  });
  const [withdrawing, setWithdrawing] = useState(false);
  /** What the last save was of: the sums and the switch go in one request. */
  const [saving, setSaving] = useState<Sum | "switch">("switch");
  /** The open box holds "Top up by" unsaved: an approval now would ask the bank for the old sum. */
  const [amountUnsaved, setAmountUnsaved] = useState(false);
  const [methodOpen, setMethodOpen] = useState(false);

  const [method, setMethod] = useState<MandateMethod>("upi");
  const [windowNote, setWindowNote] = useState<string | null>(null);
  const [checkoutProblem, setCheckoutProblem] = useState<unknown>(null);

  /* The payment window takes the focus and leaves it nowhere; what came of it takes it back. */
  const approval = useRef<HTMLDivElement>(null);
  const paidWith = useRef<HTMLSpanElement>(null);
  const said = windowNote ? "note" : checkoutProblem || confirm.isError ? "problem" : confirm.isSuccess ? "sent" : null;
  useEffect(() => {
    if (!said) return;
    const answer = approval.current;
    (answer && !answer.closest("[hidden]") ? answer : paidWith.current)?.focus();
  }, [said]);

  const data = settings.data;
  /* A failed re-read keeps what is on screen: the amounts being typed are in it. */
  if (!data || waiting) {
    const loading = waiting || settings.isLoading;
    return (
      <FoldSection {...ROW} value={<RowValue>{loading ? null : NOT_LOADED()}</RowValue>}>
        {loading ? (
          <Skeleton rows={1} label={say("Loading auto top-up")} />
        ) : (
          <ProblemNotice
            error={settings.error ?? new Error("Your auto top-up settings did not load.")}
            what={say("Your auto top-up did not load.")}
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
      <FoldSection {...ROW} value={<RowValue>{say("Off")}</RowValue>}>
        <RowCards>
          <SentenceList>
            <SentenceRow icon={CreditCard} place="festival" plain>
              <span role="note">{UNAVAILABLE()}</span>
            </SentenceRow>
          </SentenceList>
        </RowCards>
      </FoldSection>
    );
  }

  /* Approving runs two requests with the checkout window between them; the button shows
     whichever is in flight, and its tick once the approval is confirmed. */
  const approveStatus: FeedbackStatus =
    startFeedback.status === "pending" || hasFailed(startFeedback.status)
      ? startFeedback.status
      : confirmFeedback.status;

  const kept = {
    enabled: data.enabled,
    threshold_inr: twoPlaces(data.threshold_inr),
    amount_inr: twoPlaces(data.amount_inr),
    monthly_cap_inr: twoPlaces(data.monthly_cap_inr),
  };
  /* The switch goes with the sums as saved, never one being typed: one the server refuses would
     refuse the switch with it, and the next debit would still be taken. */
  const turn = (enabled: boolean) => {
    setCheckoutProblem(null);
    setSaving("switch");
    saveFeedback.run({ ...kept, enabled });
  };
  const sum = (which: Sum, name: string, hint: string) => (
    <MoneySetting
      name={name}
      saved={kept[which]}
      canChange={canManage}
      paise={false}
      hint={hint}
      problem={(draft) => (rupeeFault(draft) === null ? null : say("Enter an amount above zero."))}
      status={saving === which ? saveFeedback.status : "idle"}
      error={saving === which ? save.error : null}
      onChanged={which === "amount_inr" ? setAmountUnsaved : undefined}
      onSave={(value, done) => {
        setCheckoutProblem(null);
        setSaving(which);
        save.mutate({ ...kept, [which]: value }, { onSuccess: done });
      }}
    >
      {formatPayableINR(data[which])}
    </MoneySetting>
  );

  const approve = async () => {
    setWindowNote(null);
    setCheckoutProblem(null);
    // A refused start is already on screen as `start.error`; nothing more to do with it here.
    const checkout = await start.mutateAsync({ method, max_debit_inr: kept.amount_inr }).catch(() => null);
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
        if (!answered) setWindowNote(say("The approval window was closed. Nothing was set up."));
      },
      onFailed: () => {
        answered = true;
        setWindowNote(say("The approval did not go through. You can try again or use another method."));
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
  const methodName = data.mandate_method === "card" ? say("Card") : say("UPI Autopay");
  const known = (confirmed || data.mandate_status === "paused") && data.mandate_method !== null;
  const setUp = canManage && available && !confirmed && !withTheBank;
  const needsContact = start.error instanceof ApiProblem && start.error.code === NEEDS_CONTACT;
  const checking = unchecked && withTheBank;
  const problem = unchecked ? null : approvalProblem;
  return (
    <FoldSection
      {...ROW}
      /* Off by the owner's choice is a quiet state; off because a payment failed is one to
         look at, and its row says so before it is opened. */
      value={
        unchecked && withTheBank ? (
          <RowValue chip={say("Being checked")}>{say("Do not approve again yet")}</RowValue>
        ) : data.enabled ? (
          <RowValue>
            <WholeFigures>
              {say("{amount} when below {threshold}", { amount: formatPayableINR(data.amount_inr), threshold: formatPayableINR(data.threshold_inr) })}
            </WholeFigures>
          </RowValue>
        ) : data.disabled_reason ? (
          <RowValue chip={say("Off")}>{sayGiven(data.disabled_reason)}</RowValue>
        ) : (
          <RowValue>{say("Off")}</RowValue>
        )
      }
      done={data.enabled && !(unchecked && withTheBank)}
    >
      <RowCards>
        {data.disabled_reason && <NoticeBox tone="warn" title={sayGiven(data.disabled_reason)} />}
        <OneEditorOpen>
          <SentenceCard title={say("Auto top-up")}>
            <SentenceRow
              icon={RefreshCw}
              place="garden"
              end={
                canManage && available ? (
                  <ToggleSwitch
                    label={<span className="sr-only">{say("Top up automatically")}</span>}
                    checked={data.enabled}
                    // Off is never held back: it is what stops the next debit.
                    disabled={!data.enabled && !confirmed}
                    status={saving === "switch" ? saveFeedback.status : "idle"}
                    onChange={turn}
                  />
                ) : null
              }
            >
              {sayWith("Add {amount} when credit falls below {line}", {
                amount: sum(
                "amount_inr",
                say("Top up by"),
                /* Once approved, the approval's own limit is the ceiling: switching on above it is
                   refused (`auto_recharge_over_mandate`), so the platform's maximum would invite
                   exactly that refusal. */
                say("At most {mandateMax} each time.", { mandateMax: formatINR(confirmed && data.mandate_max_inr ? data.mandate_max_inr : data.max_debit_inr) }),
                ),
                line: sum(
                "threshold_inr",
                say("When credit falls below"),
                data.suggested_threshold_inr
                  ? say("We suggest at least {suggestedThreshold}.", { suggestedThreshold: formatINR(data.suggested_threshold_inr) })
                  : say("About two days of calling."),
                ),
              })}
              <RowInfo about={say("auto top-up")}>
                <p>
                  {say("Your bank or UPI app tells you at least a day before each debit, so the credit arrives one to two days later. Calls run while you have credit.")}
                </p>
                <p>{say("Switch it off or withdraw the approval at any time.")}</p>
              </RowInfo>
              {/* D-840: the credit term is stated wherever credit is sold, and an automatic top-up
                  is a purchase like any other (`apply_credit_to_lots(source="topup")`) (OB-18). */}
              {expiryMonths ? <Under>{autoTopUpLasts(expiryMonths)}</Under> : null}
              {canManage && available && !known && !data.enabled ? <Under>{say("Approve a payment method first.")}</Under> : null}
              {canManage ? null : <Under>{write.reason ?? say("Only an account owner can change auto top-up.")}</Under>}
              <OpenUnder open={saving === "switch" && save.error != null}>
                <ProblemNotice error={save.error} />
              </OpenUnder>
            </SentenceRow>
            <SentenceRow icon={Calendar} place="sea">
              {sayWith("Never more than {most} in a month", {
                most: sum("monthly_cap_inr", say("Most in a month"), say("Counts automatic top-ups only.")),
              })}
              <Under>{say("{monthCharged} used this month", { monthCharged: formatINR(data.month_charged_inr) })}</Under>
            </SentenceRow>
            {/* The approval our payment provider holds; we never see card or UPI details. Nothing above
                can be switched on without it. */}
            <SentenceRow icon={CreditCard} place="festival" plain={!known}>
              <span ref={paidWith} tabIndex={-1} className="outline-none">
                {known ? (
                  <>
                    {say("Paid with")}{" "}
                    <ValueChip name={say("payment method")} verb="Open" open={methodOpen} onPress={() => setMethodOpen(!methodOpen)}>
                      {methodName}
                    </ValueChip>{" "}
                    {confirmed ? <StatusPill tone="ok">{say("Approved")}</StatusPill> : <StatusPill tone="warn">{say("Paused")}</StatusPill>}
                  </>
                ) : (
                  wordsFor(MANDATE_STATUS_TEXT, withTheBank ? "pending" : data.mandate_status)
                )}
              </span>
              {known && !confirmed ? <Under>{wordsFor(MANDATE_STATUS_TEXT, data.mandate_status)}</Under> : null}
              {available ? null : <Under>{UNAVAILABLE()}</Under>}
              <OpenUnder open={windowNote !== null || checking || problem !== null || setUp || needsContact}>
                <div ref={approval} tabIndex={-1} className="space-y-3 outline-none">
                  {windowNote && (
                    <p role="status" className="text-body text-ink">
                      {windowNote}
                    </p>
                  )}
                  {checking ? (
                    <NoticeBox tone="warn" role="alert" title={say("Do not approve again yet")}>
                      {say("We could not check your approval. If it went through, it shows here by itself.")}
                    </NoticeBox>
                  ) : null}
                  <ProblemNotice error={problem} />
                  {setUp ? (
                    <>
                      {/* What the button asks the bank for, before it is pressed. */}
                      <p className="text-body text-ink-muted">{say("You approve up to {amount} a time.", { amount: formatPayableINR(kept.amount_inr) })}</p>
                      <p className="text-meta text-ink-muted">{say("Approving takes ₹1, which is added to your credit.")}</p>
                      <div className="flex flex-wrap items-center gap-3">
                        <SegmentedControl
                          label={say("Payment method to approve")}
                          value={method}
                          onValueChange={(next) => setMethod(next === "card" ? "card" : "upi")}
                          options={[
                            { value: "upi", label: say("UPI Autopay") },
                            { value: "card", label: say("Card") },
                          ]}
                        />
                        <ActionButton
                          variant="secondary"
                          status={approveStatus}
                          successLabel={say("Sent")}
                          waitingFor={amountUnsaved ? say("Save the amount above first.") : null}
                          onClick={() => void approve()}
                        >
                          {say("Approve a payment method")}
                        </ActionButton>
                      </div>
                    </>
                  ) : null}
                  {needsContact && (
                    // The approval needs the approver's mobile, added on Your account (D-976).
                    <Link className={SECONDARY_BUTTON_SM} href={addMobileNumberPath(session.orgSlug)}>
                      {say("Add your mobile number")}
                    </Link>
                  )}
                </div>
              </OpenUnder>
              <OpenUnder open={known && methodOpen}>
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <p className="text-body text-ink">
                    {data.mandate_max_inr ? say("Up to {mandateMax} per top-up.", { mandateMax: formatPayableINR(data.mandate_max_inr) }) : methodName}
                  </p>
                  {canManage ? (
                    <button type="button" className={`${TEXT_ACTION_DANGER} mx-0 max-sm:-ml-2`} onClick={() => setWithdrawing(true)}>
                      {say("Withdraw approval")}
                    </button>
                  ) : null}
                </div>
              </OpenUnder>
            </SentenceRow>
          </SentenceCard>
        </OneEditorOpen>
        {charges.data && charges.data.length > 0 ? <LatestTopUps charges={charges.data} /> : null}
      </RowCards>

      {withdrawing && (
        <ConfirmDialog
          title={say("Withdraw the payment approval?")}
          confirmLabel={say("Withdraw approval")}
          pendingLabel={say("Withdrawing…")}
          status={withdrawFeedback.status}
          error={withdraw.error}
          onCancel={() => {
            withdraw.reset();
            setWithdrawing(false);
          }}
          onConfirm={() => withdraw.mutate(undefined, { onSuccess: () => setWithdrawing(false) })}
        >
          {say("Your credit stops refilling when it runs low. To restart, approve a payment method again.")}
        </ConfirmDialog>
      )}
    </FoldSection>
  );
}

/** The three sums of the rule. */
type Sum = "amount_inr" | "threshold_inr" | "monthly_cap_inr";

/** A second line of a row, under its sentence. */
function Under({ children }: { children: ReactNode }) {
  return <span className="mt-0.5 block text-meta leading-snug text-ink-muted">{children}</span>;
}

/** The first few stand; the rest wait for a press. */
const LATEST = 3;

const CHARGE: Readonly<Record<string, { said: string; dot: string }>> = {
  captured: { get said() { return say("added"); }, dot: "bg-brand" },
  pending: { get said() { return say("in progress"); }, dot: "bg-warn" },
};
const NOT_THROUGH = { get said() { return say("did not go through"); }, dot: "bg-warn" };

function LatestTopUps({ charges }: { charges: RechargeCharge[] }) {
  const [all, setAll] = useState(false);
  return (
    <ListCard title={say("Latest top-ups")}>
      <SentenceList
        bare
        label={say("Latest top-ups")}
        foot={
          !all && charges.length > LATEST ? (
            <div className="border-t border-line py-1.5">
              <button type="button" className={TEXT_ACTION} onClick={() => setAll(true)}>
                {say("Show all {n}", { n: formatCount(charges.length) })}
              </button>
            </div>
          ) : null
        }
      >
        {(all ? charges : charges.slice(0, LATEST)).map((charge, index) => {
          const went = lookup(CHARGE, charge.status) ?? NOT_THROUGH;
          return (
            <ThingRow key={`${charge.created_at}-${index}`} mark={<span aria-hidden className={`size-2 shrink-0 rounded-full ${went.dot}`} />}>
              <span className="font-semibold tabular-nums">{formatPayableINR(charge.amount_inr)}</span> {went.said}
              <span className="mt-0.5 block text-meta text-ink-muted">{formatIST(charge.created_at)}</span>
            </ThingRow>
          );
        })}
      </SentenceList>
    </ListCard>
  );
}

/** Said wherever the card would otherwise offer a payment method this account cannot use. */
const UNAVAILABLE = () => say("Needs online payment, which isn't on yet.");

/**
 * The server's amount as `MoneyInput`'s canonical form ("500.00"), so an untouched box
 * compares equal to what was loaded. String work only: the fraction is cut or padded to
 * two places, never rounded through a number (hard rule 7).
 */
function twoPlaces(value: string): string {
  const [whole = "0", fraction = ""] = value.split(".");
  return `${whole}.${`${fraction}00`.slice(0, 2)}`;
}
