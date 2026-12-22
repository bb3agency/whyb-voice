"use client";

import { useEffect, useId, useRef, useState } from "react";

import { ActionButton } from "@/components/arc/feedback";
import { MoneyInput, compareMoney } from "@/components/arc/money-input";
import { ChoiceCard } from "@/components/console/choiceCards";
import { TEXT_ACTION } from "@/components/console/section";
import { CopyButton } from "@/components/interior/copy-button";
import { FormFoot } from "@/components/formFoot";
import {
  FIELD_GROUP,
  FIELD_GROUP_INPUT,
  FIELD_LABEL,
  MonoValue,
  NoticeBox,
  PRIMARY_BUTTON,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  Skeleton,
  formatCount,
  formatINR,
  formatISTDate,
} from "@/components/ui";
import {
  useCreditPacks,
  useTopUpCapability,
  type CreditPack,
  type CreditPacks,
  type TopUpIntent,
} from "@/lib/api/billing";
import { useWriteAccess } from "@/lib/api/hooks";
import { resolvePlaceholders } from "@/lib/legal/placeholders";
import { GST_STATUS_SENTENCE } from "@/lib/gstStatus";
import { formatPayableINR } from "@/lib/numberDisplay";
import type { CreditLanding } from "@/lib/api/wallet";
import { paymentFailedProblem } from "@/lib/razorpayCheckout";
import { ApiProblem, type Session } from "@/lib/api/client";

import { Why } from "@/components/why";
import {
  VOICE_TIERS,
  formatWhole,
  lapseDateFromToday,
  packForAmount,
  packMinutes,
  packRate,
  tierLabels,
  type TierLabels,
} from "./lots";
import { CUSTOM, type TopUpPayment } from "./useTopUpPayment";

/**
 * Adding credit — a picker, then a completed payment.
 *
 * ## The picker
 *
 * One optional question first ("minutes you call in a month"), which selects the smallest
 * pack that covers it; then the packs as radio cards (one tab stop, arrow keys, "selected"
 * read aloud), each showing its amount and what it buys on each voice in one line; then
 * ONE button. The per-minute rates differ by pack, so they are stated once, for the
 * selection, rather than repeated on every card.
 *
 * Nothing is computed about money here: every amount, rate and minute count is the
 * server's, formatted by the shared formatters, and the pack a free amount buys at is the
 * server's rule (`packForAmount`). The server prices the intent and remains the authority.
 *
 * ## The payment
 *
 * Once the server has priced the choice, the order takes the packs' place: what happened to
 * the payment, the amount and the reference, with one button at the foot for what comes next.
 * One step at a time keeps the outcome in view on a phone, where it used to be drawn above a
 * long list of packs. "Change amount" goes back. The payment's own states live in
 * `useTopUpPayment`, which outlives this drawer.
 */
export function TopUp({
  session,
  payment,
  onClose,
}: {
  session: Session;
  payment: TopUpPayment;
  onClose: () => void;
}) {
  const capability = useTopUpCapability(session);
  const packs = useCreditPacks(session);
  const { stage, landing, order, choice, amount } = payment;
  // `org:manage` is what the endpoint requires; staff see the prices and not a form that
  // will 403 them, and an operator viewing as the client cannot spend its money (D-22).
  const write = useWriteAccess(session, "org:manage", "add credit");
  /* What a client calls each voice quality, from the card and held nowhere else. A card
     without them prints no quality names and no per-minute rates: an unnamed pair of rupee
     figures is worse than none, because a reader assigns the cheaper one to whichever voice
     they had in mind. */
  const labels = tierLabels(packs.data);

  /* What just happened, brought into view and given the focus: the button pressed is at the
     foot, or gone with the payment window, and the answer is at the top. */
  const outcome = useRef<HTMLDivElement>(null);
  const settled = landing === "landed" ? "landed" : stage.at;
  const news = order ? settled : payment.intentError ? "refused" : null;
  useEffect(() => {
    if (news === null || news === "opening" || news === "open") return;
    outcome.current?.scrollIntoView?.({ block: "nearest" });
    outcome.current?.focus({ preventScroll: true });
  }, [news]);

  if (capability.isLoading) return <PickerSkeleton />;
  if (capability.error) {
    return (
      <ProblemNotice error={capability.error} what="Your ways to pay" onRetry={() => void capability.refetch()} />
    );
  }
  if (!capability.data) return null;

  /* BANK TRANSFER ONLY: card and UPI are not on for this account. Not an error and not an
     empty state — and the prices still render, because nobody can decide what to transfer
     without knowing what it buys. The server's authored reason is not shown: a client
     cannot act on "no_webhook_secret", and naming our missing secret leaks internals. */
  const bankOnly = !capability.data.online_payments_available;
  /** A RENDERING HINT for the button's words; the intent route is the authority (D-75). */
  const payable = capability.data.provider_orders_available;
  const card = packs.data;
  /** The band the intent route enforces, from the same read (`billing/topup_band`). */
  const band: TopUpBand = {
    min: capability.data.min_topup_inr,
    max: capability.data.max_topup_inr,
  };

  if (order) {
    const bank = order.provider_order_id === null;
    const paid = stage.at === "verified" || landing === "landed";
    const waiting = stage.at === "opening" || stage.at === "open" || stage.at === "verifying";
    return (
      <>
        <div ref={outcome} tabIndex={-1} className="space-y-5 outline-none">
          {paid && landing !== null ? <PaymentOutcome landing={landing} /> : null}
          {stage.at === "unverified" && !paid ? <DoNotPayAgain error={payment.confirmError} /> : null}
          {stage.at === "failed" && <ProblemNotice error={PAYMENT_FAILED} />}
          {stage.at === "blocked" && <ProblemNotice error={stage.problem} />}
          <OrderPanel
            order={order}
            /* "Nothing charged yet" only while that is known. Once the window has answered,
               the money may have moved, whatever the answer was. */
            state={
              paid
                ? "paid"
                : stage.at === "verifying" || stage.at === "unverified" || stage.at === "failed"
                  ? "unknown"
                  : "unpaid"
            }
          />
        </div>
        <FormFoot>
          {paid || bank || stage.at === "unverified" ? (
            <>
              {/* No second payment is offered beside one that may have taken the money. */}
              {stage.at === "unverified" && !paid ? null : (
                <button type="button" className={`${TEXT_ACTION} mr-auto`} onClick={paid ? payment.clear : payment.back}>
                  {paid ? "Add more" : "Change amount"}
                </button>
              )}
              <button type="button" className={PRIMARY_BUTTON} onClick={onClose}>
                Done
              </button>
            </>
          ) : (
            <>
              {waiting ? null : (
                <button type="button" className={`${TEXT_ACTION} mr-auto`} onClick={payment.back}>
                  Change amount
                </button>
              )}
              {/* Reopens the SAME order, so a window closed by accident never becomes two
                  orders for one top-up. */}
              <ActionButton
                status={waiting ? "pending" : stage.at === "failed" || stage.at === "blocked" ? "error" : "idle"}
                pendingLabel={
                  stage.at === "opening"
                    ? "Opening the payment window"
                    : stage.at === "open"
                      ? "Payment window is open"
                      : "Confirming your payment"
                }
                disabled={!write.allowed}
                onClick={() => payment.pay({ ...order, provider_order_id: order.provider_order_id as string })}
              >
                Pay {formatPayableINR(order.amount_inr)} now
              </ActionButton>
            </>
          )}
        </FormFoot>
      </>
    );
  }

  const selected = card ? selection(card.packs, choice, amount, band) : null;
  const asking = payment.intentStatus === "pending";
  /** The amount a bank transfer would be for, so the email we get already says it. */
  const wanted = selected ? ` of ${formatPayableINR(selected.amount)}` : "";

  return (
    <>
      <div className="space-y-5">
        <RestrictionNote reason={write.reason} />
        {payment.intentError ? (
          <div ref={outcome} tabIndex={-1} className="outline-none">
            <ProblemNotice error={payment.intentError} />
          </div>
        ) : null}

        {bankOnly && (
          /* The bank details come from us by email: the support mailbox for accounts and
             billing (`SUPPORT_EMAIL`), the channel every other "contact us" button on the
             client screens opens. Not Pip, which is off until the owner turns it on. */
          <NoticeBox tone="info" role="note" title={TOPUP_COPY.bankTitle}>
            <p>{TOPUP_COPY.bankOff}</p>
            <p>{selected ? TOPUP_COPY.bankDetails : TOPUP_COPY.bankPick}</p>
            <a
              className={`${SECONDARY_BUTTON} mt-2 w-full justify-center sm:w-auto`}
              href={`mailto:${resolvePlaceholders("{{SUPPORT_EMAIL}}")}?subject=${encodeURIComponent(
                `Bank details for a top-up${wanted} (${session.orgSlug})`,
              )}`}
            >
              {TOPUP_COPY.bankAsk}
            </a>
            <Why label="How it works">
              <p>The credit appears here once the transfer lands.</p>
            </Why>
          </NoticeBox>
        )}

        {packs.isLoading && <PickerSkeleton />}
        {packs.error && (
          <ProblemNotice error={packs.error} what="The credit packs" onRetry={() => void packs.refetch()} />
        )}
        {card && (
          <PackPicker
            card={card}
            labels={labels}
            choice={choice}
            onChoose={payment.setChoice}
            amount={amount}
            onAmount={payment.setAmount}
            monthly={payment.monthly}
            onMonthly={payment.setMonthly}
            band={band}
            disabled={!write.allowed || asking}
            selected={selected}
          />
        )}
      </div>

      {/* Not offered where card and UPI are off: the bank transfer needs no order from us. */}
      {card && !bankOnly && (
        <FormFoot>
          <div className="mr-auto min-w-0 text-body text-ink-muted max-sm:basis-full" aria-live="polite">
            {selected ? (
              <>
                You pay{" "}
                <strong className="font-semibold tabular-nums text-ink">
                  {formatPayableINR(selected.amount)}
                </strong>
                , no GST added
              </>
            ) : choice === CUSTOM && amount !== "" ? (
              /* An amount IS chosen, outside what the server takes: say the range while the
                 field still has focus, before its own range message shows on blur. */
              `Enter ${formatINR(band.min)} to ${formatINR(band.max)}`
            ) : (
              "Choose an amount"
            )}
          </div>
          <ActionButton
            className="max-sm:w-full"
            status={payment.intentStatus}
            disabled={!write.allowed || selected === null}
            onClick={() => {
              if (!selected || asking) return;
              // A pack posts its id, never an amount, so the catalogue is the price.
              payment.start(
                selected.kind === "pack" ? { packId: selected.pack.pack_id } : { amountInr: selected.amount },
              );
            }}
          >
            {payable ? "Continue" : "Get payment details"}
          </ActionButton>
        </FormFoot>
      )}
    </>
  );
}

/**
 * A payment we could not check. The server owns the refusal's words (a compliance-shaped
 * sentence about money); the fact that is ours stands under it, in the same notice, because
 * the webhook credits a real payment without this page.
 */
function DoNotPayAgain({ error }: { error: Error | null }) {
  const problem = error instanceof ApiProblem ? error : null;
  return (
    <NoticeBox tone="warn" role="alert" title="Do not pay again">
      <p>{problem?.message ?? "We couldn\u2019t confirm this payment here."}</p>
      {problem?.remediation ? <p>{problem.remediation}</p> : null}
      <Why>
        <p>
          If the money has left your account, the credit is added when the payment is
          confirmed. Send us the reference below if your balance does not move.
        </p>
        {problem?.traceId ? (
          <p>
            Error code <MonoValue>{problem.traceId}</MonoValue>
          </p>
        ) : null}
      </Why>
    </NoticeBox>
  );
}

/**
 * A payment the Checkout callback verified. The signature proves the bank APPROVED it, not
 * that it was captured: Razorpay holds an authorised payment until it is captured and
 * refunds it automatically if it is not captured within 3 days
 * (https://razorpay.com/docs/payments/payments/capture-settings/, read 5 Nov 2026). Only the
 * credit landing is "added" (e2e audit OB-17).
 */
export const PAYMENT_OUTCOME = {
  waiting: { tone: "ok", title: "Payment approved", line: "Adding your credit…" },
  landed: { tone: "ok", title: "Credit added", line: "It is on your balance now." },
  late: {
    tone: "warn",
    title: "Taking longer than usual",
    line: "It shows under Unfinished payments until it lands.",
  },
} as const;

function PaymentOutcome({ landing }: { landing: CreditLanding }) {
  const copy = PAYMENT_OUTCOME[landing];
  return (
    <NoticeBox tone={copy.tone} title={copy.title}>
      <p role="status">{copy.line}</p>
      {landing === "late" ? (
        <Why>
          <p>Do not pay again. Credit is added once for each payment that goes through.</p>
        </Why>
      ) : null}
    </NoticeBox>
  );
}

/** The bank-transfer state's words, short enough for one phone line each. */
export const TOPUP_COPY = {
  bankTitle: "Pay by bank transfer",
  bankOff: "Card and UPI payment isn't on yet.",
  bankDetails: "We send our bank details by email.",
  bankPick: "Pick an amount and we send our bank details by email.",
  bankAsk: "Ask for bank details",
} as const;

/** The smallest and largest amount one top-up may be, exact decimal strings. */
type TopUpBand = { min: string; max: string };

type Selection =
  | { kind: "pack"; pack: CreditPack; amount: string }
  | { kind: "custom"; pack: CreditPack; amount: string };

/**
 * What the reader has chosen, and the pack whose rates it buys at — or `null` while the
 * choice is incomplete. A free amount takes the rates of the largest pack it reaches (the
 * server's rule, `billing/service.py::lot_rates_for_amount`), and states nothing until it
 * is an amount the server would accept, so a half-typed figure never flickers a rate.
 */
function selection(
  packs: CreditPack[],
  choice: string,
  amount: string,
  band: TopUpBand,
): Selection | null {
  if (choice === CUSTOM) {
    if (amount === "") return null;
    if (compareMoney(amount, band.min) < 0 || compareMoney(amount, band.max) > 0) {
      return null;
    }
    const pack = packForAmount(packs, amount);
    return pack ? { kind: "custom", pack, amount } : null;
  }
  const pack = packs.find((candidate) => candidate.pack_id === choice);
  return pack ? { kind: "pack", pack, amount: pack.amount_inr } : null;
}

/** Built once: the same sentence every time, without the vendor's own description. */
const PAYMENT_FAILED: ApiProblem = paymentFailedProblem();

/**
 * The order the server priced: the amount as it sent it (the figure a bank transfer must
 * match to the paisa), how to pay, and the references to quote.
 */
function OrderPanel({
  order,
  state,
}: {
  order: TopUpIntent;
  state: "unpaid" | "paid" | "unknown";
}) {
  const bank = order.provider_order_id === null;
  return (
    <div className="settings-enter rounded-card border border-line px-4 py-3.5 text-body text-ink-muted">
      <p className="font-semibold text-ink">
        {formatPayableINR(order.amount_inr)}
        {state === "paid" ? " · paid" : state === "unpaid" ? " · nothing charged yet" : null}
      </p>
      {bank ? (
        <>
          <p className="mt-1">
            Transfer{" "}
            <strong className="font-semibold text-ink">{formatPayableINR(order.amount_inr)}</strong> by
            bank. Quote the reference below.
          </p>
          <Why label="How it works">
            <p>
              Card and UPI payment isn&rsquo;t on for your account yet. Pay us by bank transfer
              quoting the reference below, and the credit is added once the payment lands.
              Your balance will not change until then.
            </p>
          </Why>
        </>
      ) : state === "unpaid" ? (
        <p className="mt-1">Pay in the window that opens here.</p>
      ) : (
        <p className="mt-1">Quote the reference if you ask us about it.</p>
      )}
      {/* The statement's GST sentence, said again where the money is taken. */}
      {state === "unpaid" && <p className="mt-2 text-meta text-ink-muted">{GST_STATUS_SENTENCE}</p>}
      {/* Our reference only: the provider's own order id is ours to look up from it (OB-26). */}
      <p className="mt-2 flex items-center gap-1 text-meta text-ink-muted">
        <span>
          Reference <MonoValue>{order.receipt}</MonoValue>
        </span>
        <CopyButton value={order.receipt} label="Copy the reference" />
      </p>
    </div>
  );
}

/**
 * THE PACK PICKER — "how much calling do I need?", answered in that order.
 *
 * - **A minutes field instead of a compare table.** What a reader can answer is roughly
 *   how many minutes a month they call; the pack follows. Rejected: a slider (invents
 *   precision, poor touch target) and a per-card hover (unreachable on a phone). The field
 *   is optional and the picker is complete without it. **It matches on the DEARER
 *   quality's minutes**, the one direction that cannot mislead: a pack that covers a month
 *   of Studio calling covers it on Clear too, and the voice is chosen per agent, later.
 * - **Radio cards, not a button per card.** One selection and one button at the bottom: a
 *   grid of six "Pay" buttons was six competing primary actions.
 * - **The rate is stated once, for the selection.** Every pack has its own pair of rates
 *   (a bigger pack buys a cheaper minute, D-547); repeating both on all six cards was the
 *   noise the founder named. The card carries what a reader compares — the amount and the
 *   minutes — and the line under the grid carries the price of the one they chose.
 *
 * The catalogue is rendered as sent: no pack count or price is assumed here.
 */
function PackPicker({
  card,
  labels,
  choice,
  onChoose,
  amount,
  onAmount,
  monthly,
  onMonthly,
  band,
  disabled,
  selected,
}: {
  card: CreditPacks;
  labels: TierLabels | undefined;
  choice: string;
  onChoose: (choice: string) => void;
  amount: string;
  onAmount: (amount: string) => void;
  monthly: string;
  onMonthly: (minutes: string) => void;
  band: TopUpBand;
  disabled: boolean;
  selected: Selection | null;
}) {
  const fieldId = useId();
  const answerId = useId();
  /** "Other amount" was pressed, not reached with the arrow keys, which stay on the choices. */
  const [typeAmount, setTypeAmount] = useState(false);
  const name = useId();
  const wanted = wantedMinutes(monthly);
  const match = wanted === null ? null : suggestPack(card.packs, wanted);
  // The server's own IST date when it sent one (Terms 6.1); else counted here from the term.
  const lapse = card.credit_expiry_months
    ? (formatISTDate(card.credit_lapses_on_if_bought_now) ?? lapseDateFromToday(card.credit_expiry_months))
    : null;

  const changesOn = card.next_change ? formatISTDate(card.next_change.effective_from) : null;
  const later = laterRates(card, selected);

  return (
    <div className="space-y-5">
      {/* Not a `<form>`: nothing is submitted. The answer is a rendering of the catalogue
          already on screen. */}
      <div>
        <label htmlFor={fieldId} className={FIELD_LABEL}>
          Minutes you call in a month
        </label>
        <div className={`${FIELD_GROUP} mt-1 w-full max-w-56`}>
          <input
            id={fieldId}
            aria-describedby={answerId}
            inputMode="numeric"
            autoComplete="off"
            value={monthly}
            placeholder="600"
            onChange={(event) => {
              const next = event.target.value;
              onMonthly(next);
              const minutes = wantedMinutes(next);
              const found = minutes === null ? null : suggestPack(card.packs, minutes);
              if (found) onChoose(found.pack.pack_id);
            }}
            className={`${FIELD_GROUP_INPUT} pl-3 tabular-nums`}
          />
          <span aria-hidden className="flex shrink-0 items-center pr-3 text-meta text-ink-muted">
            min a month
          </span>
        </div>
        {/* The live region EXISTS before it has anything to say: one inserted at the moment
            of the update is not reliably announced. */}
        <p
          id={answerId}
          role="status"
          aria-label="Which pack covers your month"
          className={`answer-reveal mt-1.5 min-h-5 text-meta ${match ? "text-brand-strong dark:text-brand-bright" : "text-ink-muted"}`}
          key={match ? `${match.pack.pack_id}-${match.short}` : monthly.trim() === "" ? "empty" : "bad"}
        >
          {monthly.trim() !== "" && wanted === null
            ? "Digits only, like 600."
            : match && wanted !== null
              ? matchSentence(match, wanted)
              : "Optional. We\u2019ll pick a pack for you."}
        </p>
      </div>

      <fieldset className="min-w-0" disabled={disabled}>
        <legend className="text-body font-semibold text-ink">Amount to add</legend>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {card.packs.map((pack) => {
            const fits = match !== null && match.pack.pack_id === pack.pack_id;
            return (
              <ChoiceCard
                key={pack.pack_id}
                name={name}
                value={pack.pack_id}
                checked={choice === pack.pack_id}
                disabled={disabled}
                onChange={(on) => {
                  if (!on) return;
                  setTypeAmount(false);
                  onChoose(pack.pack_id);
                }}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="text-heading tabular-nums text-ink">
                    {formatINR(pack.amount_inr)}
                  </span>
                  {fits ? (
                    <span className="text-meta font-semibold text-brand-strong dark:text-brand-bright">
                      Fits your month
                    </span>
                  ) : null}
                </span>
                <span className="mt-0.5 block text-meta tabular-nums text-ink-muted">
                  {labels
                    ? VOICE_TIERS.map(
                        (tier) => `${formatCount(packMinutes(pack, tier))} min ${labels[tier]}`,
                      ).join(" · ")
                    : `${formatWhole(pack.total_credits)} credits of calling`}
                </span>
              </ChoiceCard>
            );
          })}
          <div className="contents" onPointerDownCapture={() => setTypeAmount(true)}>
            <ChoiceCard
              name={name}
              value={CUSTOM}
              checked={choice === CUSTOM}
              disabled={disabled}
              onChange={(on) => on && onChoose(CUSTOM)}
              label="Other amount"
              hint={`${formatINR(band.min)} to ${formatINR(band.max)}`}
            />
          </div>
        </div>
      </fieldset>

      {choice === CUSTOM && (
        <OwnAmount amount={amount} onAmount={onAmount} band={band} disabled={disabled} takeFocus={typeAmount} />
      )}

      {/* THE RATE, ONCE, for what is chosen — before the button, because the rates a
          purchase freezes are fixed the moment it lands (D-547). Named for both qualities
          or not printed at all. */}
      <div className="space-y-1.5 text-body text-ink-muted">
        <p role="status" aria-label="What this amount buys" className="text-ink">
          {selected && labels ? <RatesLine selected={selected} labels={labels} /> : null}
        </p>
        {changesOn && (selected === null || !labels || later !== null) ? (
          /* A scheduled card (D-550): said before the button, since what is bought today keeps
             today's rates and what is bought after the day does not. */
          <p>
            {later !== null && labels ? (
              <>
                From {changesOn}: <RatesLine selected={later} labels={labels} />
              </>
            ) : (
              <>Rates change on {changesOn}.</>
            )}
          </p>
        ) : null}
        {lapse && (
          /* D-900: the term and its date are on screen before the button; what it does not
             change (credit already held) is one tap away. */
          <p>
            Lasts {card.credit_expiry_months} months, until {lapse}
          </p>
        )}
        {(labels || lapse) && (
          <Why label="Details">
            {selected && labels && (
              <p>These rates stay with this credit until it is spent.</p>
            )}
            {labels && (
              /* The client sets the voice themselves (D-586): `PATCH /v1/agents/{id}/voice`
                 is on `owner` and `staff`, with the picker on their own agent screen. */
              <p>
                Every pack buys both voice qualities, and the rate a call uses is set per
                agent. You choose that on each agent&rsquo;s own screen.
              </p>
            )}
            {lapse && <p>Credit you already hold keeps the terms it was bought on.</p>}
          </Why>
        )}
      </div>
    </div>
  );
}

/** The box for a free amount, with the cursor in it when "Other amount" was just pressed. */
function OwnAmount({
  amount,
  onAmount,
  band,
  disabled,
  takeFocus,
}: {
  amount: string;
  onAmount: (amount: string) => void;
  band: TopUpBand;
  disabled: boolean;
  takeFocus: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (takeFocus) box.current?.querySelector("input")?.focus();
  }, [takeFocus]);
  return (
    <div ref={box} className="settings-enter">
      <MoneyInput
        label="Amount"
        value={amount}
        onChange={onAmount}
        min={band.min}
        max={band.max}
        disabled={disabled}
      />
    </div>
  );
}

/**
 * The rate pair for the selection on one line ("₹5/min on Clear · ₹7/min on Studio"), and for
 * a free amount, whose rates it borrows, on a second.
 */
function RatesLine({ selected, labels }: { selected: Selection; labels: TierLabels }) {
  return (
    <>
      {VOICE_TIERS.map((tier, index) => (
        <span key={tier}>
          {index > 0 ? " · " : ""}
          <strong className="font-semibold tabular-nums">
            {formatINR(packRate(selected.pack, tier))}/min
          </strong>{" "}
          on {labels[tier]}
        </span>
      ))}
      {selected.kind === "custom" && (
        <span className="block text-ink-muted">
          At the {formatINR(selected.pack.amount_inr)} pack&rsquo;s rates
        </span>
      )}
    </>
  );
}

/**
 * The same choice at the scheduled card's rates, or null when nothing is scheduled, nothing is
 * chosen, or this pack costs the same on it. Matched by pack, which is the row the server prices.
 */
function laterRates(card: CreditPacks, selected: Selection | null): Selection | null {
  const pack = card.next_change?.packs.find((p) => p.pack_id === selected?.pack.pack_id);
  if (!selected || !pack) return null;
  return VOICE_TIERS.some((tier) => packRate(pack, tier) !== packRate(selected.pack, tier))
    ? { kind: "pack", pack, amount: selected.amount }
    : null;
}

/** Skeleton in the picker's own shape: a field, then a grid of cards. */
function PickerSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <Skeleton rows={1} label="Loading credit packs" />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" aria-hidden>
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="h-[4.25rem] animate-pulse rounded-card bg-ink/[0.05] motion-reduce:animate-none" />
        ))}
      </div>
    </div>
  );
}

/**
 * The minutes a reader typed, or `null` if they have not typed a usable number. Digits
 * only, deliberately not `parseInt` (`parseInt("600 or so")` is 600). A count of minutes is
 * not money, so `Number` is right here; capped so a pasted essay of digits cannot produce
 * an absurd sentence.
 */
function wantedMinutes(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d{1,7}$/.test(trimmed)) return null;
  const minutes = Number(trimmed);
  return minutes > 0 ? minutes : null;
}

/** The sentence the matcher speaks. The card it selected shows the minutes themselves. */
function matchSentence(match: { pack: CreditPack; short: boolean }, wanted: number): string {
  const amount = formatINR(match.pack.amount_inr);
  if (match.short) {
    return `Over our largest pack, ${amount}. Try auto top-up.`;
  }
  return `${amount} covers ${formatCount(wanted)} min a month.`;
}

/**
 * The smallest pack whose talk time covers a month — or, when nothing does, the largest
 * and a flag saying so. Matched on the DEARER quality (see `PackPicker`); sorted here
 * because nothing in `CreditPacksOut` promises an order. Both figures are the server's own
 * floor of its own division, so this compares two numbers it sent and prices nothing.
 */
function suggestPack(
  packs: CreditPack[],
  minutes: number,
): { pack: CreditPack; short: boolean } | null {
  const ascending = [...packs].sort(
    (a, b) => packMinutes(a, "studio") - packMinutes(b, "studio"),
  );
  const largest = ascending[ascending.length - 1];
  if (largest === undefined) return null;
  const covering = ascending.find((pack) => packMinutes(pack, "studio") >= minutes);
  return covering ? { pack: covering, short: false } : { pack: largest, short: true };
}
