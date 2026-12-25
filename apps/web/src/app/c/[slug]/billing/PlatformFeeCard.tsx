"use client";

import { formatPayableINR } from "@/lib/numberDisplay";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarDays } from "lucide-react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { Section } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import {
  MonoValue,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  ScrollRegion,
  Skeleton,
  formatIST,
} from "@/components/ui";
import { useConfirmTopUp } from "@/lib/api/billing";
import { CREDIT_WAIT_MS } from "@/lib/api/wallet";
import { useWriteAccess } from "@/lib/api/hooks";
import {
  feeMonth,
  feeStatusCopy,
  oldestUnpaid,
  platformFeeKey,
  useFeeLanding,
  useFeeOrder,
  usePlatformFee,
  type AwaitedFee,
  type FeeOrder,
  type PlatformFee,
} from "@/lib/api/platformFee";
import { usePaymentWindow } from "@/lib/usePaymentWindow";
import { ApiProblem, type Session } from "@/lib/api/client";
import { useQueryClient } from "@tanstack/react-query";

import { Why } from "@/components/why";
import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";
import { RowValue } from "@/components/console/rowValue";
import { UNCONFIRMED, answeredBy } from "./unconfirmed";

/**
 * The monthly platform fee (D-707), on the client's billing screen.
 *
 * Rendered only when the fee is switched on for the platform, or when this account still
 * has a fee on its record. It is a SEPARATE payment: the card says so, and paying it opens
 * its own checkout for exactly the fee's amount — it never draws on calling credit, and
 * buying credit never pays it. While a fee is unpaid past its grace period OUTGOING calls
 * pause; the card says that incoming calls carry on, because that is the first thing an
 * owner worries about.
 *
 * `row` draws it as a row of the Overview, which is where it stands while nothing is owed. A fee
 * to pay stands over the views as a panel of its own (`BillingScreen`).
 */
export function PlatformFeeCard({ session, row = false }: { session: Session; row?: boolean }) {
  const fee = usePlatformFee(session);
  /* Only with nothing to show: the body holds what became of a payment, and taking it away for one
     failed re-read would bring it back with "Do not pay again" forgotten and a live Pay button. */
  if (!fee.data && (fee.isLoading || fee.error))
    return (
      <FeeBox row={row} value={fee.isLoading ? null : NOT_LOADED}>
        {fee.isLoading ? (
          <Skeleton rows={2} label="Loading the platform fee" />
        ) : (
          <ProblemNotice what="Your platform fee did not load." error={fee.error} onRetry={() => void fee.refetch()} />
        )}
      </FeeBox>
    );
  if (!fee.data) return null;
  if (!fee.data.enabled && fee.data.charges.length === 0) return null;
  const newest = fee.data.charges[0];
  return (
    <FeeBox
      row={row}
      value={feeInOneLine(fee.data)}
      done={oldestUnpaid(fee.data) === null && newest !== undefined && newest.status !== "due" && newest.status !== "overdue"}
    >
      <FeeBody session={session} fee={fee.data} />
    </FeeBox>
  );
}

function FeeBox({ row, value, done, children }: { row: boolean; value: ReactNode; done?: boolean; children: ReactNode }) {
  return row ? (
    <FoldSection id="monthly-fee" title="Monthly fee" tone="settings" icon={CalendarDays} value={<RowValue>{value}</RowValue>} done={done}>
      {children}
    </FoldSection>
  ) : (
    <Section panel title="Monthly platform fee">
      {children}
    </Section>
  );
}

/** "₹999 a month, December 2026 paid": the price and how the newest month stands. */
function feeInOneLine(fee: PlatformFee): string {
  if (fee.exemption === "trial") return "Free during your trial";
  if (fee.exemption === "waiver") return "Waived for you";
  const newest = fee.charges[0];
  const stands = newest ? `${feeMonth(newest.period)} ${feeStatusCopy(newest.status).label.toLowerCase()}` : null;
  if (!fee.amount_inr) return stands ?? "Nothing to pay";
  return [`${formatPayableINR(fee.amount_inr)} a month`, stands].filter(Boolean).join(", ");
}

type PayStage =
  | { at: "idle" }
  | { at: "opening" }
  | { at: "bank"; chargeId: string; order: FeeOrder }
  | { at: "verifying" }
  | { at: "received"; awaited: AwaitedFee }
  /** Paid in the window, refused by our check: money may have moved, so no second try. */
  | { at: "unverified"; awaited: AwaitedFee; receipt: string; problem: ApiProblem }
  | { at: "failed"; problem: ApiProblem };

function FeeBody({ session, fee }: { session: Session; fee: PlatformFee }) {
  const write = useWriteAccess(session, "org:manage", "pay the platform fee");
  const order = useFeeOrder(session);
  const confirm = useConfirmTopUp(session);
  // The card says each outcome itself (the stage notices below), so nothing is toasted.
  const orderFeedback = useActionFeedback(order, { errorDisplay: "inline" });
  const confirmFeedback = useActionFeedback(confirm, { errorDisplay: "inline" });
  const queries = useQueryClient();
  const [stage, setStage] = useState<PayStage>({ at: "idle" });
  // A payment our check refused is waited for too: the webhook settles a real one without it.
  const landing = useFeeLanding(session, stage.at === "received" || stage.at === "unverified" ? stage.awaited : null);
  const landed = landing === "landed";
  const paymentWindow = usePaymentWindow();
  /* The payment window takes the focus and leaves it nowhere; the button pressed may be gone too. */
  const outcome = useRef<HTMLDivElement>(null);
  const said = stage.at === "idle" || stage.at === "opening" || stage.at === "verifying" ? null : stage.at;
  useEffect(() => {
    if (said) outcome.current?.focus();
  }, [said]);
  const owed = oldestUnpaid(fee);
  /** The month whose payment is on its way but not on the record yet. */
  const checking =
    (stage.at === "received" || stage.at === "unverified") && !landed ? stage.awaited.chargeId : null;
  /* The month just paid keeps no Pay button: until the record says paid it is a second payment
     for one fee, and after an unverified confirmation it may be one. Nor does one whose bank
     details are on screen, where it would only ask for the same details again. */
  const answered =
    owed !== null &&
    (checking === owed.id ||
      ((stage.at === "received" || stage.at === "unverified") && stage.awaited.chargeId === owed.id) ||
      (stage.at === "bank" && stage.chargeId === owed.id));
  const amount = fee.amount_inr;

  /* One button covers the order, the checkout window and the confirmation; it is busy
     while we wait on our server, not while the person is in the checkout window. */
  const payStatus: FeedbackStatus =
    stage.at === "opening" || stage.at === "verifying" || orderFeedback.status === "pending"
      ? "pending"
      : stage.at === "failed"
        ? "error"
        : stage.at !== "unverified" && confirmFeedback.status === "success"
          ? "success"
          : "idle";

  const refresh = () => void queries.invalidateQueries({ queryKey: platformFeeKey(session.orgSlug) });

  const pay = (chargeId: string) => {
    setStage({ at: "opening" });
    order.mutate(chargeId, {
      onError: (error) => {
        setStage({ at: "failed", problem: error as ApiProblem });
        // It may have been paid in another tab, or by a colleague.
        refresh();
      },
      onSuccess: (data) => {
        if (data.provider_order_id === null) {
          setStage({ at: "bank", chargeId, order: data });
          return;
        }
        void paymentWindow.open({
          keyId: data.key_id,
          orderId: data.provider_order_id,
          amountPaise: data.amount_paise,
          currency: data.currency,
          receipt: data.receipt,
          notes: data.notes,
          purpose: "Monthly platform fee",
          onSuccess: (response) => {
            setStage({ at: "verifying" });
            const awaited = (): AwaitedFee => ({ chargeId, until: Date.now() + CREDIT_WAIT_MS });
            confirm.mutate(response, {
              onSuccess: () => {
                setStage({ at: "received", awaited: awaited() });
                refresh();
              },
              onError: (error) =>
                setStage({ at: "unverified", awaited: awaited(), receipt: data.receipt, problem: error as ApiProblem }),
            });
          },
          onDismissed: () => setStage((now) => (now.at === "opening" ? { at: "idle" } : now)),
          onFailed: () => setStage({ at: "failed", problem: feePaymentFailed() }),
        })
          .then(() => setStage((now) => (now.at === "opening" ? { at: "idle" } : now)))
          .catch((error: unknown) => setStage({ at: "failed", problem: error as ApiProblem }));
      },
    });
  };

  return (
    <div className="space-y-4 sm:max-w-xl">
      {fee.exemption === "trial" && (
        <NoticeBox tone="ok" title="Free during your trial" />
      )}
      {fee.exemption === "waiver" && (
        <NoticeBox tone="ok" title="We've waived this fee for you" />
      )}
      {amount ? (
        <p className="text-body text-ink-muted">
          {formatPayableINR(amount)} a month · separate from credit
        </p>
      ) : (
        <p className="text-body text-ink-muted">Switched off. Nothing to pay.</p>
      )}

      {/* Once the payment is received its own notice speaks for the pause, which is about to lift. */}
      {fee.outbound_paused && stage.at !== "received" && !landed && (
        <NoticeBox tone="stop" title="Outgoing calls are paused">
          <p>Fee unpaid. Incoming calls still answered.</p>
        </NoticeBox>
      )}

      {owed && (
        <div className="space-y-3 border-t border-line pt-4">
          <div className="space-y-1">
            <p className="text-meta text-ink-muted">{feeMonth(owed.period)}</p>
            <p className="text-title font-semibold">{formatPayableINR(owed.amount_inr)}</p>
            <p className="text-meta text-ink-muted">
              {owed.status === "overdue"
                ? `Unpaid since ${formatIST(owed.grace_ends_at)}`
                : `Pay by ${formatIST(owed.grace_ends_at)}`}
            </p>
          </div>
          {answered ? null : (
            // Full width under the amount, so longer waiting words never move it.
            <ActionButton
              className="w-full"
              // The page's filled button is Add credit, except while this is what stops calls.
              variant={fee.outbound_paused ? "primary" : "secondary"}
              status={payStatus}
              successLabel="Paid"
              pendingLabel={stage.at === "verifying" ? "Checking the payment" : undefined}
              disabled={!write.allowed}
              onClick={() => pay(owed.id)}
            >
              Pay {formatPayableINR(owed.amount_inr)}
            </ActionButton>
          )}
          <RestrictionNote reason={write.reason} />
        </div>
      )}

      <div ref={outcome} tabIndex={-1} className="space-y-4 outline-none empty:hidden">
      {stage.at === "bank" && (
        <NoticeBox tone="neutral" title="Pay by bank transfer">
          <p>
            Transfer {formatPayableINR(stage.order.amount_inr)}. Quote ref{" "}
            <span className="whitespace-nowrap">
              <MonoValue>{stage.order.receipt}</MonoValue>.
            </span>
          </p>
          <Why label="How it works">
            <p>Online payment is not available yet. We record it as soon as it arrives.</p>
          </Why>
        </NoticeBox>
      )}
      {stage.at === "received" || (stage.at === "unverified" && landed) ? (
        <NoticeBox tone="ok" title="Payment received">
          {landed ? <p role="status">Fee paid.</p> : landing === "late" ? (
            <p>Taking longer than usual. Do not pay again.</p>
          ) : (
            <p>
              Shows as paid within about a minute.
              {fee.outbound_paused ? " Outgoing calls start again then." : null}
            </p>
          )}
        </NoticeBox>
      ) : null}
      {stage.at === "unverified" && !landed && (
        <NoticeBox tone="warn" role="alert" title="Do not pay again">
          <p>{answeredBy(stage.problem)?.message ?? UNCONFIRMED}</p>
          {answeredBy(stage.problem)?.remediation ? <p>{answeredBy(stage.problem)?.remediation}</p> : null}
          <p>
            Reference{" "}
            <span className="whitespace-nowrap">
              <MonoValue>{stage.receipt}</MonoValue>
            </span>
          </p>
          <Why>
            <p>
              If the money has left your account, the fee is marked paid when the payment
              is confirmed. Tell us the reference if it still shows unpaid.
            </p>
          </Why>
        </NoticeBox>
      )}
      {stage.at === "failed" && <ProblemNotice error={stage.problem} />}
      {order.error != null && stage.at !== "failed" && <ProblemNotice error={order.error} />}
      {confirm.error != null && stage.at !== "failed" && stage.at !== "unverified" && (
        <ProblemNotice error={confirm.error} />
      )}
      </div>

      {fee.charges.length > 0 && (
        <ScrollRegion label="Platform fees by month">
          <table className="w-full text-left text-body">
            <caption className="sr-only">Platform fees by month</caption>
            <thead>
              <tr className="text-[0.75rem] text-ink-faint">
                <th scope="col" className="py-1">Month</th>
                <th scope="col" className="py-1 pr-3 text-right">Amount</th>
                <th scope="col" className="py-1 text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {fee.charges.map((charge) => (
                <tr key={charge.id} className="border-t border-line">
                  <th scope="row" className="py-2 text-left font-normal">{feeMonth(charge.period)}</th>
                  <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">
                    {formatPayableINR(charge.amount_inr)}
                  </td>
                  <td className="py-2 text-right">
                    {checking === charge.id ? (
                      <StatusPill tone="info">Checking</StatusPill>
                    ) : (
                      <StatusPill tone={feeStatusCopy(charge.status).tone}>
                        {/* The notice above already says what an overdue fee stops. */}
                        {charge.status === "overdue" ? "Overdue" : feeStatusCopy(charge.status).label}
                      </StatusPill>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}

      {amount ? (
        <Why label="How this fee works">
          <p>
            It is paid separately from your calling credit. It never comes out of your
            balance, and buying credit never pays it.
          </p>
          {owed && owed.status !== "overdue" ? (
            <p>
              Pay by the date shown to keep outgoing calls running ({fee.grace_days}-day grace
              period).
            </p>
          ) : null}
          {fee.outbound_paused ? (
            <p>
              A platform fee is unpaid, so your agents are not placing
              outgoing calls. Pay the fee and calling resumes at once.
            </p>
          ) : null}
        </Why>
      ) : null}
    </div>
  );
}

function feePaymentFailed(): ApiProblem {
  return new ApiProblem(0, {
    kind: "transient",
    type: "urn:whyb:browser/platform_fee_payment_failed",
    title: "The payment did not go through",
    detail: "The platform fee was not paid.",
    remediation:
      "Try again with the same or a different payment method. If your bank shows the amount " +
      "debited, tell us and we will trace it.",
  });
}
