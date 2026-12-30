"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Clock, Minus, Plus } from "lucide-react";

import { ActionButton } from "@/components/arc/feedback";
import { MoneyInput, compareMoney } from "@/components/arc/money-input";
import { TEXT_ACTION } from "@/components/console/section";
import { CopyButton } from "@/components/interior/copy-button";
import { FormFoot } from "@/components/formFoot";
import {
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
  hasNonZeroDigit,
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
import { headlineVoice, openVoices, type VoiceTier } from "@/lib/api/rateCard";
import { SUPPORT_EMAIL } from "@/lib/companyFacts";
import { GST_STATUS_SENTENCE } from "@/lib/gstStatus";
import { lightGround } from "@/lib/light/palettes";
import { addMoney, wholeMinutes } from "@/lib/money";
import { formatINRExact, formatPayableINR } from "@/lib/numberDisplay";
import { useWallet, type CreditLanding } from "@/lib/api/wallet";
import { paymentFailedProblem } from "@/lib/razorpayCheckout";
import { ApiProblem, type Session } from "@/lib/api/client";

import { useWayBack } from "@/lib/useWayBack";
import { Why } from "@/components/why";
import { say, sayGiven, sayWith } from "@/lib/words/say";
import {
  formatWhole,
  lapseDateFromToday,
  packMinutes,
  packRate,
  tierLabels,
  type TierLabels,
} from "./lots";
import { UNCONFIRMED, answeredBy } from "./unconfirmed";
import { PaymentStep, type PaymentMoment } from "./PaymentStep";
import { CUSTOM, type TopUpPayment } from "./useTopUpPayment";

/**
 * Adding credit — an amount, then a completed payment.
 *
 * ## The amount
 *
 * The amount is the screen's one figure (`AmountPicker`): tap one of the packs under it or type
 * your own into it, and the minutes it buys on each voice stand beneath. The smallest pack stands
 * there first, so the button works from the start and nobody is steered to spend more. A reader who
 * thinks in minutes opens `MinutesHelper`, which picks the pack for them.
 *
 * What is charged is never computed here: the server prices the intent and remains the
 * authority. The two sums shown (the minutes a typed amount buys, and the balance after it) are
 * exact decimal arithmetic on the server's own rates and balance (`lib/money`).
 *
 * ## The payment
 *
 * Once the server has priced the choice, the order takes the packs' place (`PaymentStep`):
 * the amount and where the payment stands, with one button at the foot for what comes next.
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
  /* The new balance, as the server says it: shown once the read after the landing has moved it. */
  const balance = useWallet(session).data?.balance_inr ?? null;
  const [balanceBefore, setBalanceBefore] = useState(balance);
  /** "Tell us your minutes" is open in place of the amounts. */
  const [helping, setHelping] = useState(false);
  if (landing !== "landed" && balance !== balanceBefore) setBalanceBefore(balance);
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
          {bank ? (
            <BankOrder order={order} />
          ) : (
            <PaymentStep at={moment(stage.at, landing)} amountInr={order.amount_inr} reference={order.receipt} balanceInr={balance === balanceBefore ? null : balance}>
              {stage.at === "unverified" && !paid ? (
                <DoNotPayAgain error={payment.confirmError} />
              ) : stage.at === "failed" ? (
                <ProblemNotice error={PAYMENT_FAILED} />
              ) : stage.at === "blocked" ? (
                <ProblemNotice error={stage.problem} />
              ) : landing === "late" ? (
                <Why className="text-center">
                  <p>{say("Do not pay again. Credit is added once for each payment that goes through.")}</p>
                </Why>
              ) : null}
            </PaymentStep>
          )}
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

  const chosen = choice || (card?.packs[0]?.pack_id ?? "");
  const selected = card ? selection(card.packs, chosen, amount, band) : null;
  const owed = balance?.startsWith("-") && hasNonZeroDigit(balance) ? balance.slice(1) : null;
  const after = selected && balance !== null ? addMoney(balance, selected.amount) : null;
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
        {card &&
          (helping ? (
            <MinutesHelper
              card={card}
              labels={labels}
              typed={payment.monthly}
              onTyped={payment.setMonthly}
            />
          ) : (
            <AmountPicker
              card={card}
              labels={labels}
              owed={owed}
              chosen={chosen}
              amount={amount}
              onChoose={payment.setChoice}
              onAmount={payment.setAmount}
              onHelp={() => {
                if (payment.monthly === "") payment.setMonthly(String(helperStart(card, selected?.amount ?? "")));
                setHelping(true);
              }}
              band={band}
              disabled={!write.allowed || asking}
            />
          ))}
      </div>

      {card && helping ? (
        <HelperFoot
          pack={suggestedFor(card, payment.monthly)}
          onUse={(pack) => {
            payment.setChoice(pack.pack_id);
            setHelping(false);
          }}
          onBack={() => setHelping(false)}
        />
      ) : null}

      {/* Not offered where card and UPI are off: the bank transfer needs no order from us. */}
      {card && !bankOnly && !helping && (
        <FormFoot>
          <div
            className="mr-auto flex min-w-0 justify-between gap-3 text-body text-ink-muted max-sm:basis-full sm:block"
            aria-live="polite"
          >
            {after !== null ? (
              <>
                <span>{say("Balance after")}</span>
                <strong className="block font-semibold tabular-nums text-ink">{formatPayableINR(after)}</strong>
              </>
            ) : selected === null ? (
              /* Nothing typed yet, or a sum the server would refuse: the range, while the field
                 still has focus and before its own message shows on blur. */
              say("Enter {min} to {max}", { min: formatINR(band.min), max: formatINR(band.max) })
            ) : null}
          </div>
          <ActionButton
            className="max-sm:w-full"
            status={payment.intentStatus}
            pendingLabel={payable ? say("Opening the payment window") : undefined}
            disabled={!write.allowed || selected === null}
            onClick={() => {
              if (!selected || asking) return;
              // A pack posts its id, never an amount, so the catalogue is the price.
              payment.start(
                selected.kind === "pack" ? { packId: selected.pack.pack_id } : { amountInr: selected.amount },
              );
            }}
          >
            {!payable
              ? say("Get payment details")
              : selected
                ? say("Pay {amount}", { amount: formatPayableINR(selected.amount) })
                : say("Pay")}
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
      <p>{sayGiven(problem?.message) ?? UNCONFIRMED()}</p>
      {problem?.remediation ? <p>{sayGiven(problem.remediation)}</p> : null}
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
 * Where the payment stands. Approved is not paid in: the callback's signature proves the bank
 * APPROVED it, and Razorpay refunds one that is not captured in time
 * (https://razorpay.com/docs/payments/payments/capture-settings/, read 5 Nov 2026). Only the
 * credit landing is "added" (e2e audit OB-17).
 */
function moment(at: TopUpPayment["stage"]["at"], landing: CreditLanding | null): PaymentMoment {
  if (landing === "landed") return "added";
  if (at === "verified") return landing === "late" ? "late" : "adding";
  if (at === "verifying") return "checking";
  if (at === "opening" || at === "open") return at;
  return at === "idle" ? "unpaid" : "trouble";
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

/** A bank transfer's order: the figure it must match to the paisa, and the reference to quote. */
function BankOrder({ order }: { order: TopUpIntent }) {
  return (
    <div className="settings-enter rounded-card border border-line px-4 py-3.5 text-body text-ink-muted">
      <p className="font-semibold text-ink">
        {formatPayableINR(order.amount_inr)} · {say("nothing charged yet")}
      </p>
      <p className="mt-1">
        {sayWith("Transfer {bold} by bank. Quote the reference below.", { bold: <strong className="font-semibold text-ink">{formatPayableINR(order.amount_inr)}</strong> })}
      </p>
      <Why label={say("How it works")}>
        <p>
          {say("Card and UPI payment isn’t on for your account yet. Pay us by bank transfer quoting the reference below, and the credit is added once the payment lands. Your balance will not change until then.")}
        </p>
      </Why>
      {/* The statement's GST sentence, said again where the money is taken. */}
      <p className="mt-2 text-meta text-ink-muted">{GST_STATUS_SENTENCE}</p>
      <p className="mt-2 flex items-center gap-1 text-meta text-ink-muted">
        <span>
          {say("Reference")}{" "}<MonoValue>{order.receipt}</MonoValue>
        </span>
        <CopyButton value={order.receipt} label={say("Copy the reference")} />
      </p>
    </div>
  );
}

/** The white card on our light that the amount and the minutes both stand in, as the balance does. */
function Tray({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-[22px] p-2.5" style={lightGround("green")}>
      <div className="rounded-[14px] bg-surface px-4 pb-4 pt-3.5 sm:px-5">{children}</div>
    </div>
  );
}

/**
 * THE AMOUNT, its packs and what it buys.
 *
 * - **One figure, two ways to set it.** The packs are radios (one tab stop, arrow keys, "selected"
 *   read aloud) and the figure itself is the box for any other sum. A typed sum that is a pack's
 *   own is that pack.
 * - **Minutes on each voice that is open**, under its name with its price: what a minute costs
 *   depends on the voice the agent speaks with, chosen on the agent.
 *
 * The catalogue is rendered as sent: no pack count or price is assumed here.
 */
function AmountPicker({
  card,
  labels,
  owed,
  chosen,
  amount,
  onChoose,
  onAmount,
  onHelp,
  band,
  disabled,
}: {
  card: CreditPacks;
  labels: TierLabels | undefined;
  /** What the account owes, when its credit is below zero. */
  owed: string | null;
  chosen: string;
  amount: string;
  onChoose: (choice: string) => void;
  onAmount: (amount: string) => void;
  onHelp: () => void;
  band: TopUpBand;
  disabled: boolean;
}) {
  const name = useId();
  const pack = card.packs.find((candidate) => candidate.pack_id === chosen) ?? null;
  const shown = pack ? pack.amount_inr : amount;
  // The server's own IST date when it sent one (Terms 6.1); else counted here from the term.
  const lapse = card.credit_expiry_months
    ? (formatISTDate(card.credit_lapses_on_if_bought_now) ?? lapseDateFromToday(card.credit_expiry_months))
    : null;

  const changesOn = card.next_change ? formatISTDate(card.next_change.effective_from) : null;
  const now = card.packs[0];
  const next = card.next_change?.packs[0];
  const sameNext =
    now !== undefined && next !== undefined && openVoices(card).every((tier) => packRate(now, tier) === packRate(next, tier));

  return (
    <div className="space-y-4">
      <Tray>
        <MoneyInput
          figure
          label={say("You add")}
          value={shown}
          onChange={(typed) => {
            const same = typed === "" ? undefined : card.packs.find((candidate) => compareMoney(candidate.amount_inr, typed) === 0);
            onAmount(typed);
            onChoose(same ? same.pack_id : CUSTOM);
          }}
          min={band.min}
          max={band.max}
          disabled={disabled}
        />
        <Buys card={card} labels={labels} owed={owed} pack={pack} amount={shown} />
      </Tray>

      <fieldset className="min-w-0" disabled={disabled}>
        <legend className="sr-only">{say("Common amounts")}</legend>
        <div className="grid grid-cols-3 gap-2">
          {card.packs.map((candidate) => (
            <label
              key={candidate.pack_id}
              className={`press relative flex h-13 min-w-0 cursor-pointer items-center justify-center rounded-[12px] border px-1 text-body font-semibold tabular-nums transition-[border-color,background-color] duration-(--duration-fast) has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-app has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 ${
                chosen === candidate.pack_id
                  ? "border-brand-strong bg-brand-soft text-brand-deep ring-1 ring-brand-strong dark:text-brand-bright"
                  : "border-line bg-surface text-ink hover:border-ink-faint"
              }`}
            >
              <input
                type="radio"
                className="sr-only"
                name={name}
                value={candidate.pack_id}
                checked={chosen === candidate.pack_id}
                onChange={() => onChoose(candidate.pack_id)}
              />
              {formatINR(candidate.amount_inr)}
            </label>
          ))}
        </div>
      </fieldset>

      {changesOn && !sameNext ? (
        /* A scheduled card (D-550): said before the button, since what is bought today keeps
           today's price and what is bought after the day does not. */
        <p className="text-body text-ink-muted">
          {next && labels ? (
            <>
              {say("From {changesOn}:", { changesOn })}{" "}<MinutePrice pack={next} voices={openVoices(card)} labels={labels} />
            </>
          ) : (
            <>{say("The price of a minute changes on {changesOn}.", { changesOn })}</>
          )}
        </p>
      ) : null}

      <button
        type="button"
        onClick={onHelp}
        className="press flex min-h-16 w-full items-center gap-3 border-y border-line text-left text-body font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-strong"
      >
        <span aria-hidden data-place="evening" className="grid h-9 w-9 shrink-0 place-items-center rounded-[12px] bg-(--place-tint) text-(--place)">
          <Clock className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">{say("Not sure? Tell us your minutes")}</span>
        <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-ink-muted" />
      </button>

      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-body text-ink-muted">
        {/* D-900: the day it lapses is on screen before the button; what it does not change
            (credit already held) is one tap away. */}
        <p>
          {lapse ? `${say("Lasts until {lapse}", { lapse })}. ` : null}
          {say("No GST added")}
        </p>
        <Why label={say("Details")} className="open:basis-full">
          <p>{say("1 credit = ₹1.")}</p>
          {labels && <p>{say("This credit keeps today’s price until it is spent.")}</p>}
          {labels && openVoices(card).length > 1 && (
            /* The client sets the voice themselves (D-586): `PATCH /v1/agents/{id}/voice`
               is on `owner` and `staff`, with the picker on their own agent screen. */
            <p>
              {say("Your credit works on both voices. You choose the voice on each agent’s own screen, and its calls use that voice’s price.")}
            </p>
          )}
          {lapse && (
            <p>
              {say("Lasts {creditExpiryMonths} months, until {lapse}", { creditExpiryMonths: card.credit_expiry_months, lapse })}
            </p>
          )}
          {lapse && <p>{say("Credit you already hold keeps the terms it was bought on.")}</p>}
        </Why>
      </div>
    </div>
  );
}

/**
 * What the amount buys: a column for each voice that is open, or the credits alone when the card names none.
 * What is owed is paid out of it first and only the rest opens as credit (`service.apply_credit_to_lots`),
 * so the minutes are the rest's: the figure Billing shows once the payment has landed.
 */
function Buys({
  card,
  labels,
  owed,
  pack,
  amount,
}: {
  card: CreditPacks;
  labels: TierLabels | undefined;
  owed: string | null;
  pack: CreditPack | null;
  amount: string;
}) {
  if (!labels) {
    return pack ? (
      <p className="mt-3 border-t border-line pt-3 text-body text-ink-muted">
        {say("{totalCredits} credits of calling", { totalCredits: formatWhole(pack.total_credits) })}
      </p>
    ) : null;
  }
  const priced = pack ?? packReached(card.packs, amount);
  if (!priced) return null;
  const rest = owed === null ? null : addMoney(amount || "0", `-${owed}`);
  return (
    <>
    <dl className="mt-3 grid grid-cols-2 border-t border-line pt-3">
      {openVoices(card).map((tier, index) => {
        const rate = packRate(priced, tier);
        const minutes = rest !== null ? wholeMinutes(rest, rate) : pack ? packMinutes(pack, tier) : wholeMinutes(amount || "0", rate);
        return (
          <div key={tier} className={index > 0 ? "border-l border-line pl-4" : "pr-3"}>
            <dt className="text-meta text-ink-muted">{labels[tier]}</dt>
            <dd className="text-heading tabular-nums text-ink">{say("{n} min", { n: formatCount(minutes ?? 0) })}</dd>
            <dd className="text-meta tabular-nums text-ink-muted">{say("{rate} a min", { rate: formatINRExact(rate) })}</dd>
          </div>
        );
      })}
    </dl>
    {owed !== null ? (
      <p className="mt-2 text-meta text-ink-muted">
        {say("You owe {owed}", { owed: formatPayableINR(owed) })}. {say("Your next top-up clears this first.")}
      </p>
    ) : null}
    </>
  );
}

/** Rides the server's rule for a free amount (`RateCard.for_amount`): the largest pack it reaches,
 *  and the smallest pack's rates under the first one. */
function packReached(packs: CreditPack[], amount: string): CreditPack | null {
  const ascending = [...packs].sort((a, b) => compareMoney(a.amount_inr, b.amount_inr));
  if (amount === "") return ascending[0] ?? null;
  return ascending.reduce<CreditPack | null>(
    (best, pack) => (compareMoney(pack.amount_inr, amount) <= 0 ? pack : best),
    ascending[0] ?? null,
  );
}

/**
 * "How many minutes?", for a reader who thinks in minutes: the pack follows. **It matches on the
 * DEARER open voice's minutes**, the one direction that cannot mislead: a pack that covers a month
 * of Studio calling covers it on Clear too, and the voice is chosen per agent, later.
 */
function MinutesHelper({
  card,
  labels,
  typed,
  onTyped,
}: {
  card: CreditPacks;
  labels: TierLabels | undefined;
  typed: string;
  onTyped: (minutes: string) => void;
}) {
  const fieldId = useId();
  const minutes = wantedMinutes(typed);
  const match = minutes === null ? null : suggestPack(card, minutes);
  const move = (by: 1 | -1) => {
    const from = minutes ?? 0;
    const step = from + (by < 0 ? -1 : 0) < 1000 ? 50 : 500;
    onTyped(String(Math.max(step, (by > 0 ? Math.floor(from / step) : Math.ceil(from / step)) * step + by * step)));
  };
  return (
    <div className="settings-enter space-y-4">
      <div>
        <label htmlFor={fieldId} className="block pb-2 text-body text-ink-muted">
          {say("Minutes you call in a month")}
        </label>
        <Tray>
          <div className="flex items-center gap-3">
            <StepButton label={say("Fewer minutes")} onClick={() => move(-1)}>
              <Minus aria-hidden className="h-5 w-5" />
            </StepButton>
            <input
              id={fieldId}
              inputMode="numeric"
              autoComplete="off"
              value={typed}
              onChange={(event) => onTyped(event.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 7))}
              className="w-full min-w-0 flex-1 rounded-[12px] border-0 bg-transparent p-0 text-center text-[3rem]! font-semibold leading-tight tracking-tight tabular-nums text-ink caret-brand outline-none"
            />
            <StepButton label={say("More minutes")} onClick={() => move(1)}>
              <Plus aria-hidden className="h-5 w-5" />
            </StepButton>
          </div>
          <p className="min-h-6 text-center text-body text-ink-muted">
            {minutes !== null && minutes >= 30 ? say("about {n} a day", { n: formatCount(Math.round(minutes / 30)) }) : null}
          </p>
        </Tray>
      </div>
      {/* The live region stands before it has anything to say: one inserted at the moment of the
          update is not reliably announced. */}
      <div role="status" aria-label={say("Which pack covers your month")}>
        {match ? (
          <div className="flex items-center justify-between gap-3 rounded-[14px] bg-brand-soft px-4 py-3.5 text-body text-brand-deep dark:text-brand-bright">
            <div className="min-w-0">
              <p>{match.short ? say("Our largest amount") : say("This covers it")}</p>
              <p className="text-title font-semibold tabular-nums">{formatINR(match.pack.amount_inr)}</p>
              {match.short ? <p>{say("Try auto top-up for the rest.")}</p> : null}
            </div>
            {labels ? (
              <div className="shrink-0 text-right tabular-nums">
                {openVoices(card).map((tier) => (
                  <p key={tier}>{say("{n} min on {voice}", { n: formatCount(packMinutes(match.pack, tier)), voice: labels[tier] })}</p>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function StepButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="press grid h-12 w-12 shrink-0 place-items-center rounded-[14px] border border-line bg-surface text-brand-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong dark:text-brand-bright"
    >
      {children}
    </button>
  );
}

function HelperFoot({ pack, onUse, onBack }: { pack: CreditPack | null; onUse: (pack: CreditPack) => void; onBack: () => void }) {
  return (
    <FormFoot>
      <button type="button" className={`${TEXT_ACTION} mr-auto max-sm:order-last max-sm:w-full max-sm:justify-center max-sm:text-center`} onClick={onBack}>
        {say("Back to amounts")}
      </button>
      <button type="button" className={`${PRIMARY_BUTTON} max-sm:w-full`} disabled={pack === null} onClick={() => pack && onUse(pack)}>
        {pack ? say("Use {amount}", { amount: formatINR(pack.amount_inr) }) : say("Use this amount")}
      </button>
    </FormFoot>
  );
}

/** Where the minutes open: what the amount on screen buys on the dearer open voice, to the lower 50. */
function helperStart(card: CreditPacks, amount: string): number {
  const pack = packReached(card.packs, amount);
  const minutes = pack ? wholeMinutes(amount || pack.amount_inr, packRate(pack, headlineVoice(card))) : null;
  return Math.max(50, Math.floor((minutes ?? 0) / 50) * 50);
}

function suggestedFor(card: CreditPacks, typed: string): CreditPack | null {
  const minutes = wantedMinutes(typed);
  return minutes === null ? null : (suggestPack(card, minutes)?.pack ?? null);
}

/** What a minute costs on each of `voices`, to the paisa: "₹4.50 a minute on Clear, ₹6.00 on Studio". */
function MinutePrice({ pack, voices, labels }: { pack: CreditPack; voices: VoiceTier[]; labels: TierLabels }) {
  return voices.map((tier, index) => (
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

/** Skeleton in the picker's own shape: the figure, then the amounts. */
function PickerSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <Skeleton rows={1} label={say("Loading credit packs")} />
      <div aria-hidden className="h-48 animate-pulse rounded-[22px] bg-ink/[0.05] motion-reduce:animate-none" />
      <div className="grid grid-cols-3 gap-2" aria-hidden>
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="h-13 animate-pulse rounded-[12px] bg-ink/[0.05] motion-reduce:animate-none" />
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

/**
 * The smallest pack whose talk time covers a month — or, when nothing does, the largest
 * and a flag saying so. Matched on the DEARER open quality (see `MinutesHelper`); sorted here
 * because nothing in `CreditPacksOut` promises an order. Both figures are the server's own
 * floor of its own division, so this compares two numbers it sent and prices nothing.
 */
function suggestPack(
  card: CreditPacks,
  minutes: number,
): { pack: CreditPack; short: boolean } | null {
  const voice = headlineVoice(card);
  const ascending = [...card.packs].sort((a, b) => packMinutes(a, voice) - packMinutes(b, voice));
  const largest = ascending[ascending.length - 1];
  if (largest === undefined) return null;
  const covering = ascending.find((pack) => packMinutes(pack, voice) >= minutes);
  return covering ? { pack: covering, short: false } : { pack: largest, short: true };
}
