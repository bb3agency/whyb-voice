"use client";

import Link from "next/link";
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
import { goLiveOffered, useGoLive } from "@/lib/api/goLive";
import { useOwnAccess } from "@/lib/api/hooks";
import { SUPPORT_EMAIL } from "@/lib/companyFacts";
import { GST_STATUS_SENTENCE } from "@/lib/gstStatus";
import { formatINRExact, formatPayableINR } from "@/lib/numberDisplay";
import type { CreditLanding } from "@/lib/api/wallet";
import { paymentFailedProblem } from "@/lib/razorpayCheckout";
import { ApiProblem, type Session } from "@/lib/api/client";

import { useWayBack } from "@/lib/useWayBack";
import { Why } from "@/components/why";
import { say, sayWith } from "@/lib/words/say";
import {
  VOICE_TIERS,
  formatWhole,
  lapseDateFromToday,
  packMinutes,
  packRate,
  tierLabels,
  type TierLabels,
} from "./lots";
import { UNCONFIRMED, answeredBy } from "./unconfirmed";
import { CUSTOM, type TopUpPayment } from "./useTopUpPayment";

/**
 * Adding credit — a picker, then a completed payment.
 *
 * ## The picker
 *
 * One optional question first ("minutes you call in a month"), which selects the smallest
 * pack that covers it; then the packs as radio cards (one tab stop, arrow keys, "selected"
 * read aloud), each showing its amount and what it buys on each voice in one line; then
 * ONE button. Every pack sells a minute at the same price (D-1182), so the price stands once,
 * over the packs.
 *
 * Nothing is computed about money here: every amount, rate and minute count is the
 * server's, formatted by the shared formatters. The server prices the intent and remains
 * the authority.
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
  const write = useOwnAccess(session, "org:manage", say("add credit"));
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

  /* Credit was added for something: what sent the owner here, or the guide a first payment opens.
     Offered once the credit is on the balance, which is what that place was waiting for. */
  const guide = useGoLive(session, landing === "landed");
  const onward = useWayBack(landing === "landed" && goLiveOffered(guide.data) ? "go-live" : null);

  if (capability.isLoading) return <PickerSkeleton />;
  if (capability.error) {
    return (
      <ProblemNotice error={capability.error} what={say("Your ways to pay did not load.")} onRetry={() => void capability.refetch()} />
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
                  {paid ? say("Add more") : say("Change amount")}
                </button>
              )}
              {onward && landing === "landed" ? (
                <Link href={onward.href} className={PRIMARY_BUTTON}>
                  {onward.onward}
                </Link>
              ) : (
                <button type="button" className={PRIMARY_BUTTON} onClick={onClose}>
                  {say("Done")}
                </button>
              )}
            </>
          ) : (
            <>
              {waiting ? null : (
                <button type="button" className={`${TEXT_ACTION} mr-auto`} onClick={payment.back}>
                  {say("Change amount")}
                </button>
              )}
              {/* Reopens the SAME order, so a window closed by accident never becomes two
                  orders for one top-up. */}
              <ActionButton
                status={waiting ? "pending" : stage.at === "failed" || stage.at === "blocked" ? "error" : "idle"}
                pendingLabel={
                  stage.at === "opening"
                    ? say("Opening the payment window")
                    : stage.at === "open"
                      ? say("Payment window is open")
                      : say("Confirming your payment")
                }
                disabled={!write.allowed}
                onClick={() => payment.pay({ ...order, provider_order_id: order.provider_order_id as string })}
              >
                {say("Pay {amount} now", { amount: formatPayableINR(order.amount_inr) })}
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
              href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
                `Bank details for a top-up${wanted} (${session.orgSlug})`,
              )}`}
            >
              {TOPUP_COPY.bankAsk}
            </a>
            <Why label={say("How it works")}>
              <p>{say("The credit appears here once the transfer lands.")}</p>
            </Why>
          </NoticeBox>
        )}

        {packs.isLoading && <PickerSkeleton />}
        {packs.error && (
          <ProblemNotice error={packs.error} what={say("The credit packs did not load.")} onRetry={() => void packs.refetch()} />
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
          />
        )}
      </div>

      {/* Not offered where card and UPI are off: the bank transfer needs no order from us. */}
      {card && !bankOnly && (
        <FormFoot>
          <div className="mr-auto min-w-0 text-body text-ink-muted max-sm:basis-full" aria-live="polite">
            {selected ? (
              <>
                {sayWith("You pay {bold}, no GST added", { bold: <strong className="font-semibold tabular-nums text-ink">
                  {formatPayableINR(selected.amount)}
                </strong> })}
              </>
            ) : choice === CUSTOM ? (
              /* Nothing typed yet, or a sum the server would refuse: the range, while the field
                 still has focus and before its own message shows on blur. */
              say("Enter {min} to {max}", { min: formatINR(band.min), max: formatINR(band.max) })
            ) : (
              say("Choose an amount")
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
            {payable ? say("Continue") : say("Get payment details")}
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
  const problem = answeredBy(error);
  const reference = error instanceof ApiProblem ? error.traceId : undefined;
  return (
    <NoticeBox tone="warn" role="alert" title={say("Do not pay again")}>
      <p>{problem?.message ?? UNCONFIRMED()}</p>
      {problem?.remediation ? <p>{problem.remediation}</p> : null}
      <Why>
        <p>
          {say("If the money has left your account, the credit is added when the payment is confirmed. Send us the reference below if your balance does not move.")}
        </p>
        {reference ? (
          <p>
            {say("Error code")}{" "}<MonoValue>{reference}</MonoValue>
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
  waiting: { tone: "ok", get title() { return say("Payment approved"); }, get line() { return say("Adding your credit…"); } },
  landed: { tone: "ok", get title() { return say("Credit added"); }, get line() { return say("It is on your balance now."); } },
  late: {
    tone: "warn",
    get title() { return say("Taking longer than usual"); },
    get line() { return say("It shows under Unfinished payments until it lands."); },
  },
} as const;

function PaymentOutcome({ landing }: { landing: CreditLanding }) {
  const copy = PAYMENT_OUTCOME[landing];
  return (
    <NoticeBox tone={copy.tone} title={copy.title}>
      <p role="status">{copy.line}</p>
      {landing === "late" ? (
        <Why>
          <p>{say("Do not pay again. Credit is added once for each payment that goes through.")}</p>
        </Why>
      ) : null}
    </NoticeBox>
  );
}

/** The bank-transfer state's words, short enough for one phone line each. */
export const TOPUP_COPY = {
  get bankTitle() { return say("Pay by bank transfer"); },
  get bankOff() { return say("Card and UPI payment isn't on yet."); },
  get bankDetails() { return say("We send our bank details by email."); },
  get bankPick() { return say("Pick an amount and we send our bank details by email."); },
  get bankAsk() { return say("Ask for bank details"); },
} as const;

/** The smallest and largest amount one top-up may be, exact decimal strings. */
type TopUpBand = { min: string; max: string };

type Selection =
  | { kind: "pack"; pack: CreditPack; amount: string }
  | { kind: "custom"; amount: string };

/**
 * What the reader has chosen, or `null` while the choice is incomplete: a free amount counts
 * only once it is one the server would accept.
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
    return { kind: "custom", amount };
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
        {state === "paid" ? ` · ${say("paid")}` : state === "unpaid" ? ` · ${say("nothing charged yet")}` : null}
      </p>
      {bank ? (
        <>
          <p className="mt-1">
            {sayWith("Transfer {bold} by bank. Quote the reference below.", { bold: <strong className="font-semibold text-ink">{formatPayableINR(order.amount_inr)}</strong> })}
          </p>
          <Why label={say("How it works")}>
            <p>
              {say("Card and UPI payment isn’t on for your account yet. Pay us by bank transfer quoting the reference below, and the credit is added once the payment lands. Your balance will not change until then.")}
            </p>
          </Why>
        </>
      ) : state === "unpaid" ? (
        <p className="mt-1">{say("Pay in the window that opens here.")}</p>
      ) : (
        <p className="mt-1">{say("Quote the reference if you ask us about it.")}</p>
      )}
      {/* The statement's GST sentence, said again where the money is taken. */}
      {state === "unpaid" && <p className="mt-2 text-meta text-ink-muted">{GST_STATUS_SENTENCE}</p>}
      {/* Our reference only: the provider's own order id is ours to look up from it (OB-26). */}
      <p className="mt-2 flex items-center gap-1 text-meta text-ink-muted">
        <span>
          {say("Reference")}{" "}<MonoValue>{order.receipt}</MonoValue>
        </span>
        <CopyButton value={order.receipt} label={say("Copy the reference")} />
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
 * - **The price of a minute is stated once, over the packs**, because it is the same whatever
 *   is chosen (D-1182). The card carries what a reader compares: the amount and the minutes.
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
  const now = card.packs[0];
  const next = card.next_change?.packs[0];
  const sameNext =
    now !== undefined && next !== undefined && VOICE_TIERS.every((tier) => packRate(now, tier) === packRate(next, tier));

  return (
    <div className="space-y-5">
      {/* Not a `<form>`: nothing is submitted. The answer is a rendering of the catalogue
          already on screen. */}
      <div>
        <label htmlFor={fieldId} className={FIELD_LABEL}>
          {say("Minutes you call in a month")}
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
            {say("min a month")}
          </span>
        </div>
        {/* The live region EXISTS before it has anything to say: one inserted at the moment
            of the update is not reliably announced. */}
        <p
          id={answerId}
          role="status"
          aria-label={say("Which pack covers your month")}
          className={`answer-reveal mt-1.5 min-h-5 text-meta ${match ? "text-brand-strong dark:text-brand-bright" : "text-ink-muted"}`}
          key={match ? `${match.pack.pack_id}-${match.short}` : monthly.trim() === "" ? "empty" : "bad"}
        >
          {monthly.trim() !== "" && wanted === null
            ? say("Digits only, like 600.")
            : match && wanted !== null
              ? matchSentence(match, wanted)
              : say("Optional. We’ll pick a pack for you.")}
        </p>
      </div>

      <fieldset className="min-w-0" disabled={disabled}>
        <legend className="text-body font-semibold text-ink">{say("Amount to add")}</legend>
        {/* Named for both qualities or not printed at all. Said over the choices, because the
            price a purchase freezes is fixed the moment it lands (D-547). */}
        {now && labels ? (
          <p className="mt-1 text-body text-ink-muted">
            <MinutePrice pack={now} labels={labels} />
          </p>
        ) : null}
        {changesOn && !sameNext ? (
          /* A scheduled card (D-550): said before the button, since what is bought today keeps
             today's price and what is bought after the day does not. */
          <p className="mt-1 text-body text-ink-muted">
            {next && labels ? (
              <>
                {say("From {changesOn}:", { changesOn })}{" "}<MinutePrice pack={next} labels={labels} />
              </>
            ) : (
              <>{say("The price of a minute changes on {changesOn}.", { changesOn })}</>
            )}
          </p>
        ) : null}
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
                      {say("Fits your month")}
                    </span>
                  ) : null}
                </span>
                <span className="mt-0.5 block text-meta tabular-nums text-ink-muted">
                  {labels
                    ? VOICE_TIERS.map(
                        (tier) => say("{pack} min {labels}", { pack: formatCount(packMinutes(pack, tier)), labels: labels[tier] }),
                      ).join(" · ")
                    : say("{totalCredits} credits of calling", { totalCredits: formatWhole(pack.total_credits) })}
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
              label={say("Other amount")}
              hint={say("{min} to {max}", { min: formatINR(band.min), max: formatINR(band.max) })}
            />
          </div>
        </div>
      </fieldset>

      {choice === CUSTOM && (
        <OwnAmount amount={amount} onAmount={onAmount} band={band} disabled={disabled} takeFocus={typeAmount} />
      )}

      <div className="space-y-1.5 text-body text-ink-muted">
        {lapse && (
          /* D-900: the term and its date are on screen before the button; what it does not
             change (credit already held) is one tap away. */
          <p>
            {say("Lasts {creditExpiryMonths} months, until {lapse}", { creditExpiryMonths: card.credit_expiry_months, lapse })}
          </p>
        )}
        {(labels || lapse) && (
          <Why label={say("Details")}>
            {labels && <p>{say("This credit keeps today’s price until it is spent.")}</p>}
            {labels && (
              /* The client sets the voice themselves (D-586): `PATCH /v1/agents/{id}/voice`
                 is on `owner` and `staff`, with the picker on their own agent screen. */
              <p>
                {say("Your credit works on both voices. You choose the voice on each agent’s own screen, and its calls use that voice’s price.")}
              </p>
            )}
            {lapse && <p>{say("Credit you already hold keeps the terms it was bought on.")}</p>}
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
        label={say("Amount")}
        value={amount}
        onChange={onAmount}
        min={band.min}
        max={band.max}
        disabled={disabled}
      />
    </div>
  );
}

/** What a minute costs on each voice, to the paisa: "₹4.50 a minute on Clear, ₹6.00 on Studio". */
function MinutePrice({ pack, labels }: { pack: CreditPack; labels: TierLabels }) {
  return VOICE_TIERS.map((tier, index) => (
    <span key={tier}>
      {index > 0 ? ", " : ""}
      <span className="whitespace-nowrap">
        {index === 0
          ? sayWith("{rate} a minute on {voice}", {
              rate: <strong className="font-semibold tabular-nums text-ink">{formatINRExact(packRate(pack, tier))}</strong>,
              voice: labels[tier],
            })
          : sayWith("{rate} on {voice}", {
              rate: <strong className="font-semibold tabular-nums text-ink">{formatINRExact(packRate(pack, tier))}</strong>,
              voice: labels[tier],
            })}
      </span>
    </span>
  ));
}

/** Skeleton in the picker's own shape: a field, then a grid of cards. */
function PickerSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <Skeleton rows={1} label={say("Loading credit packs")} />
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
    return say("Over our largest pack, {amount}. Try auto top-up.", { amount });
  }
  return say("{amount} covers {wanted} min a month.", { amount, wanted: formatCount(wanted) });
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
