"use client";

import { AskUs } from "@/components/askUs/AskUs";
import { Section } from "@/components/console/section";

/**
 * A PHONE NUMBER IN THE BUSINESS'S OWN NAME — three steps, and where this account stands on
 * each (D-1097, D-1134).
 *
 * The server says which step the account is on (`status.step`) and this screen only draws
 * it: verify the business, have the business details approved for phone numbers, then buy.
 * A step the server has not reached yet is shown as waiting, never as something to do, so a
 * client is not sent to a button the purchase gate will refuse.
 *
 * WHITE LABEL: nothing here names the company that hosts the calls, its plans or its price.
 * The account is "your calling account" and the price is ours (`inr_per_month`).
 *
 * The charge sentence after a purchase is worded from `first_period`, the server's record
 * of what the purchase actually did to the account — never from what we expected it to do.
 */

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback, useOnePress } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  PRIMARY_BUTTON,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatIST,
  formatPhone,
} from "@/components/ui";
import { formatINR, formatPayableINR } from "@/lib/numberDisplay";
import { leavesDoubt } from "@/lib/api/afterWrite";
import { useAgents } from "@/lib/api/agents";
import { useCampaignNumbers } from "@/lib/api/campaigns";
import { ApiProblem } from "@/lib/api/client";
import { useOwnAccess } from "@/lib/api/hooks";
import { useInboundLine } from "@/lib/api/inboundLines";
import { codeOf } from "@/lib/authn/problems";
import {
  SEARCH_DIGITS_MAX,
  newRequestKey,
  searchDigits,
  useOwnAvailableNumbers,
  useOwnNumberCities,
  usePurchaseOwnNumber,
  useReleaseOwnNumber,
  numberStage,
  type FirstPeriod,
  type OwnAvailableNumber,
  type CallingNumbersAtPurchase,
  type OwnNumberDirection,
  type OwnNumbersStatus,
  type PurchasedOwnNumber,
} from "@/lib/api/ownNumbers";
import { useClientRealm } from "@/lib/api/session";
import { useMyAlertOptIn } from "@/lib/api/whatsappAlerts";
import { useFromHere, useWayBack } from "@/lib/useWayBack";
import { activeTrial, useShellWallet } from "@/lib/api/wallet";
import { lookup } from "@/lib/lookup";

import { StatusPill } from "@/components/console/statusPill";
import { ASK_OWNER, useCanAddCredit } from "../HeldNumberNotice";
import { useVoiceOff } from "../inbound/lineStatus";
import { PutLineLive } from "../inbound/PutLineLive";
import { PurchaseCallingNumberTick } from "./CallingNumberConfirm";
import { HowWeTell, NumberPath, PathCard, type PathStop } from "./NumberPath";
import type { NoticeTone } from "@/components/ui";

/** The refusals this journey can meet, each in the words of what to do next. */
const REFUSALS: Record<string, string> = {
  trial_numbers_unavailable: "Add credit and verify first. Nothing was charged.",
  kyc_not_verified: "Verify your business first. Nothing was charged.",
  business_details_not_approved: "Business details not approved yet. Nothing charged.",
  number_price_not_attested: "Numbers are not on sale yet. Nothing was charged.",
  number_price_changed: "The price has changed. Nothing was charged.",
  // The server sends this for every refusal of the number itself: it may have been taken,
  // or the business details may still be under check. Nothing tells the two apart.
  engine_number_unavailable: "Taken, or your details are in review. Nothing charged.",
  // Pressing Buy again replays the same request key, so it can never buy a second number.
  engine_number_purchase_unconfirmed: "Not confirmed. Press Buy again. You won't pay twice.",
  number_is_the_last_that_answers: "It is your last number that answers. Get a new one first.",
  number_insufficient_credit: "Not enough credit for the first month. Top up first.",
  // The tick on the purchase listed numbers that are no longer the confirmed ones (D-1116).
  a2p_declaration_numbers_changed: "Your calling numbers changed. Reload. Nothing charged.",
  a2p_declaration_version_stale: "The statement changed. Reload. Nothing charged.",
};

/** The server said no, so nothing was bought. A lost answer, or its own "not confirmed", is not that. */
function clearlyRefused(error: unknown): boolean {
  return (
    error instanceof ApiProblem &&
    error.status >= 400 &&
    error.status < 500 &&
    codeOf(error) !== "engine_number_purchase_unconfirmed"
  );
}

/** A refusal in plain words where we know the code, and the server's own sentence where not. */
export function OwnNumberProblem({ error }: { error: unknown }) {
  if (!error) return null;
  const sentence = error instanceof ApiProblem ? lookup(REFUSALS, error.code) : undefined;
  if (sentence === undefined) return <ProblemNotice error={error} />;
  return (
    <div role="alert">
      <NoticeBox tone="warn">
        <p>{sentence}</p>
      </NoticeBox>
    </div>
  );
}

/**
 * What a purchase did to the account, from `first_period`. Claims a charge only when the
 * server says one happened.
 */
export function firstPeriodSentence(period: FirstPeriod, inrPerMonth: string | null): string {
  const monthly = inrPerMonth === null ? null : `${formatPayableINR(inrPerMonth)} a month`;
  switch (period) {
    case "charged":
      return inrPerMonth === null
        ? "The first month was charged now."
        : `${formatPayableINR(inrPerMonth)} charged now, then monthly.`;
    case "invoiced":
      return `${monthly ?? "The monthly charge"}. First month on your next invoice.`;
    case "trial":
      return `${monthly ?? "The monthly charge"}. Free until your trial ends.`;
    case "replayed":
      return "Your earlier try already bought this number.";
    default:
      return monthly === null ? "" : `${monthly}.`;
  }
}

/**
 * "later" is a step that opens only after the account adds credit: it carries no badge,
 * because nothing in it can be done yet and "Waiting" would read as if we were the ones
 * holding it up.
 */
type StepState = "done" | "now" | "refused" | "waiting" | "later";

const STEP_BADGE: Record<Exclude<StepState, "later">, { text: string; tone: NoticeTone }> = {
  done: { text: "Done", tone: "ok" },
  now: { text: "Next step", tone: "warn" },
  refused: { text: "Not approved", tone: "stop" },
  waiting: { text: "Waiting", tone: "neutral" },
};

function StepRow({
  index,
  title,
  state,
  children,
}: {
  index: number;
  title: string;
  state: StepState;
  children?: ReactNode;
}) {
  const badge = state === "later" ? null : STEP_BADGE[state];
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-2 sm:justify-start">
        <h3 className={`min-w-0 text-body font-semibold ${state === "later" ? "text-ink-muted" : "text-ink"}`}>
          {index}. {title}
        </h3>
        {badge && (
          <StatusPill tone={badge.tone}>{badge.text}</StatusPill>
        )}
      </div>
      <div className="mt-1 space-y-2 text-body text-ink-muted empty:hidden">{children}</div>
    </li>
  );
}

const KYC_COPY: Record<string, string> = {
  submitted: "Your documents are with our review team.",
  in_review: "Your documents are with our review team.",
  rejected: "Not verified. See what to fix.",
  expired: "Your verification has lapsed. Verify again.",
  not_started: "Needs your certificate and the owner's ID.",
};

/**
 * The business-details application, which is sent for the owner.
 */
const DETAILS_COPY: Record<string, string> = {
  none: "We send them for approval. Nothing for you to do.",
  submitted: "Being checked.",
  unknown: "Status unclear. We keep checking.",
};

/** The business-details sentence, from the server's `business_status`. */
export function detailsSentence(status: OwnNumbersStatus): string {
  const sent = status.business_status ?? "none";
  // They go once the account has paid, whatever else is done.
  if (sent === "none" && !status.paid) return "We send them once you add credit.";
  return lookup(DETAILS_COPY, sent) ?? DETAILS_COPY.unknown;
}

/**
 * Before the first payment: say where the account stands, offer the one action that moves
 * it (adding credit), and list the three steps as what comes after, with no step marked
 * next. Work already done (a verified business) is said, so it does not read as lost.
 */
function CreditFirst({ status, stage }: { status: OwnNumbersStatus; stage: "trial" | "needs_credit" }) {
  const { session, href } = useClientRealm();
  const from = useFromHere();
  const canAddCredit = useCanAddCredit();
  const kycDone = status.kyc_status === "verified";
  const kycInReview = status.kyc_status === "submitted" || status.kyc_status === "in_review";
  const lead =
    stage === "trial"
      ? "Test calls use a shared number. Add credit for yours."
      : status.trial === "ended"
        ? "Your trial has ended."
        : null;

  return (
    <Section
      panel
      title={
        stage === "trial"
          ? "Your own phone number comes after the trial"
          : "Add credit to get your own phone number"
      }
    >
      <div className="space-y-4">
        {lead && <p className="text-body text-ink">{lead}</p>}
        {canAddCredit ? (
          <Link
            href={from(href(`/c/${session.orgSlug}/billing?tab=credits`))}
            className={`${PRIMARY_BUTTON} w-full justify-center sm:w-auto`}
          >
            Add credit
          </Link>
        ) : (
          <p className="text-body text-ink-muted">{ASK_OWNER()}</p>
        )}

        <div className="border-t border-line pt-4">
          <h3 className="text-body font-semibold text-ink">After you add credit</h3>
          <ol className="mt-3 divide-y divide-line">
            <StepRow index={1} title="Verify your business" state={kycDone ? "done" : "later"}>
              {!kycDone && (
                <p>
                  {kycInReview ? KYC_COPY.submitted : KYC_COPY.not_started}
                </p>
              )}
            </StepRow>
            <StepRow index={2} title="Business details" state="later">
              <p>We send them for approval.</p>
            </StepRow>
            <StepRow index={3} title="Buy a number" state="later">
              <p>
                {status.inr_per_month !== null
                  ? `${formatPayableINR(status.inr_per_month)} a month per number.`
                  : "Pick a number in your business's name."}
              </p>
            </StepRow>
          </ol>
        </div>
      </div>
    </Section>
  );
}

/** A certificate we asked for: where it is sent, and what we wrote about it. */
export interface CertificateAsked {
  upload: ReactNode;
  note: string | null;
}

/** The three steps, and the purchase once the server says the account is ready. `children`: what
 *  else this business should know first (our note to it, its old number). */
export function OwnNumbersJourney({ status, certificate, children }: { status: OwnNumbersStatus; certificate?: CertificateAsked; children?: ReactNode }) {
  const stage = numberStage(status);
  if (stage !== "journey") return <CreditFirst status={status} stage={stage} />;
  return (
    <Journey status={status} certificate={certificate}>
      {children}
    </Journey>
  );
}

function Journey({ status, certificate, children }: { status: OwnNumbersStatus; certificate?: CertificateAsked; children?: ReactNode }) {
  const { session, href } = useClientRealm();
  const write = useOwnAccess(session, "org:manage", "get a phone number");
  const from = useFromHere();
  const optIn = useMyAlertOptIn(session);
  const canAddCredit = useCanAddCredit();
  const [hasBought, setHasBought] = useState(false);
  const ready = status.step === "ready";
  const price = status.inr_per_month === null ? null : `${formatPayableINR(status.inr_per_month)} a month`;

  const kyc = status.kyc_status ?? "not_started";
  const verified = kyc === "verified";
  const withUs = kyc === "submitted" || kyc === "in_review";
  const business: PathStop = verified
    ? { state: "done", words: "Verified" }
    : withUs
      ? { state: "checking", words: "Being checked" }
      : kyc === "rejected"
        ? { state: "failed", words: "Not verified" }
        : { state: "now", words: kyc === "expired" ? "Verify again" : "Verify it" };

  const details = status.business_status ?? "none";
  const approved = details === "accepted" && status.step !== "business_details";
  // Where we do not sell numbers on this screen we get the business its number ourselves.
  const weGetIt = !status.available;
  const sent = status.business_submitted_at ? `Sent ${formatIST(status.business_submitted_at)}` : null;
  const approval: PathStop = !verified
    ? { state: "locked", words: "Comes next" }
    : approved
      ? { state: "done", words: "Approved" }
      : details === "rejected"
        ? { state: "failed", words: "Not approved yet", under: sent }
        : certificate
          ? { state: "now", words: "One more paper" }
        : details === "on_hold"
          ? { state: "held", words: "On hold" }
          : details === "none"
            ? status.paid
              ? { state: "checking", words: "Going out now" }
              : { state: "locked", words: "After you add credit" }
            : { state: "checking", words: "Being checked", under: sent };

  const number: PathStop = hasBought
    ? { state: "done", words: "Yours" }
    : ready
      ? { state: "now", words: "Choose it", under: price }
      : weGetIt && approved
        ? { state: "checking", words: "We are getting it", under: price }
        : { state: "locked", words: status.step === "price" ? "Not on sale yet" : "Comes last", under: price };

  const tell = (
    <HowWeTell
      whatsapp={optIn.data?.status === "granted"}
      turnOn={
        <Link href={from(href(`/c/${session.orgSlug}/settings/alerts`))} className={`${SECONDARY_BUTTON_SM} rounded-full`}>
          Add WhatsApp
        </Link>
      }
    />
  );
  const help = (words: string) => (
    <AskUs session={session} kind="business_details" look="button">
      {words}
    </AskUs>
  );

  return (
    <Section panel title="Your phone number">
      <div className="space-y-4">
        {children}
        <NumberPath stops={[business, approval, number]} />
        {!verified ? (
          withUs ? (
            <PathCard state="checking" title="We are checking your papers">
              <p>Nothing to do now.</p>
              {tell}
            </PathCard>
          ) : (
            <PathCard state={business.state} title={kyc === "rejected" ? "We could not verify your business" : "Verify your business"}>
              <p>{lookup(KYC_COPY, kyc) ?? KYC_COPY.not_started}</p>
              <Link href={from(href(`/c/${session.orgSlug}/verify-business`))} className={PRIMARY_BUTTON}>
                {kyc === "rejected" ? "See what to fix" : "Verify your business"}
              </Link>
            </PathCard>
          )
        ) : approval.state === "failed" ? (
          <PathCard state="failed" title="Not approved yet">
            <p className="whitespace-pre-line">
              {certificate ? (certificate.note ?? "Your certificate was not accepted. Send a fresh, clear copy.") : "Our team is looking at why, and will contact you."}
            </p>
            {certificate?.upload}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-3">
              <span className="text-body text-ink-muted">Our team knows and can help.</span>
              {help("Talk to us")}
            </div>
          </PathCard>
        ) : approval.state === "now" && certificate ? (
          <PathCard state="now" title="One more paper from you">
            {certificate.note ? <p className="whitespace-pre-line">{certificate.note}</p> : null}
            {certificate.upload}
          </PathCard>
        ) : approval.state === "held" ? (
          <PathCard state="held" title="Your approval is on hold">
            <p>Our team is sorting it out, and will contact you.</p>
            {help("Talk to us")}
          </PathCard>
        ) : !approved ? (
          details === "none" && !status.paid ? (
            <PathCard state="now" title="Add credit to go on">
              <p>Your papers go for approval once you add credit.</p>
              {canAddCredit ? (
                <Link href={from(href(`/c/${session.orgSlug}/billing?tab=credits`))} className={PRIMARY_BUTTON}>
                  Add credit
                </Link>
              ) : (
                <p className="text-ink-muted">{ASK_OWNER()}</p>
              )}
            </PathCard>
          ) : (
            <PathCard state="checking" title={details === "none" ? "We are sending your papers" : "Your papers are being checked"}>
              <p>Nothing to do now. This page changes by itself.</p>
              {tell}
            </PathCard>
          )
        ) : weGetIt ? (
          <PathCard state="done" title="Approved">
            <p>We are getting your number. Nothing to do now.</p>
            {tell}
          </PathCard>
        ) : status.step === "price" ? (
          <PathCard state="done" title="Approved">
            <p>Numbers are not on sale yet. We will tell you.</p>
          </PathCard>
        ) : (
          <PathCard state="done" title={hasBought ? "Your number is ready" : "Approved. Choose your number"}>
            <RestrictionNote reason={write.reason} />
            <BuyOwnNumber
              onBought={() => setHasBought(true)}
              canBuy={write.allowed}
              unconfirmed={status.unconfirmed_number ?? null}
              inrPerMonth={status.inr_per_month}
            />
          </PathCard>
        )}
      </div>
    </Section>
  );
}

const NO_AGENT = "";

/** City, then the numbers on offer, then a confirmation that names the price. */
function BuyOwnNumber({
  canBuy,
  unconfirmed,
  inrPerMonth,
  onBought,
}: {
  canBuy: boolean;
  /** A number asked for and never confirmed: it may be ours already, so no search lists it. */
  unconfirmed: string | null;
  inrPerMonth: string | null;
  onBought: () => void;
}) {
  const { session, href } = useClientRealm();
  const from = useFromHere();
  const cities = useOwnNumberCities(session, true);
  const agents = useAgents(session);
  const purchase = usePurchaseOwnNumber(session);
  // Refusals render inside the dialog in the words of what to do next.
  const purchaseFeedback = useActionFeedback(purchase, { errorDisplay: "inline" });
  const [city, setCity] = useState("");
  const [pattern, setPattern] = useState("");
  const [search, setSearch] = useState<{ city: string; pattern: string } | null>(null);
  const available = useOwnAvailableNumbers(session, search);

  const [chosen, setChosen] = useState<OwnAvailableNumber | null>(null);
  const [agentId, setAgentId] = useState(NO_AGENT);
  // ONE key per number, held until the server gives a clear answer: a purchase whose answer was
  // lost is finished by the next press, also after the dialog was closed or the agent changed. A
  // fresh key there would be told the number is taken and nothing was charged, of a number bought.
  const requestKeys = useRef(new Map<string, string>());
  const [bought, setBought] = useState<PurchasedOwnNumber | null>(null);
  const wayBack = useWayBack();
  // A number bought to take calls is answered by a line (D-997); one bought only to call out is not.
  const [boughtTakesCalls, setBoughtTakesCalls] = useState(false);
  // The calling-numbers statement ticked on this purchase (D-1116), or null.
  const [declaring, setDeclaring] = useState<CallingNumbersAtPurchase | null>(null);
  const [boughtDeclaring, setBoughtDeclaring] = useState(false);
  const boughtNotice = useRef<HTMLDivElement>(null);
  // Bought from low in a long list, the notice is above the screen: focus brings it into view.
  useEffect(() => {
    if (!bought) return undefined;
    const frame = window.requestAnimationFrame(() => boughtNotice.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [bought]);

  // Two presses in one go would show the second's answer, "already bought", over the first's price.
  const onePress = useOnePress();
  const keyFor = (number: string): string => {
    const key = requestKeys.current.get(number) ?? newRequestKey();
    requestKeys.current.set(number, key);
    return key;
  };

  // The answer was lost and the number is among this business's own: it was bought.
  const owned = useCampaignNumbers(session).data;
  const landed = chosen && leavesDoubt(purchase.error) ? owned?.find((number) => number.e164 === chosen.e164) : undefined;
  useEffect(() => {
    if (!landed || !chosen) return;
    setBought({
      number_id: landed.id,
      e164: landed.e164,
      inr_per_month: chosen.inr_per_month,
      attachment: "unchanged",
      replayed: true,
      first_period: "replayed",
      inbound_line_id: landed.inbound_line_id ?? null,
      // Not known here; the number's own row asks for it where it is still owed.
      calling_number_confirmed: false,
    });
    setBoughtTakesCalls(landed.direction !== "outbound");
    setBoughtDeclaring(false);
    setChosen(null);
    onBought();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the number shows
  }, [landed]);

  const creditsHref = from(href(`/c/${session.orgSlug}/billing?tab=credits`));

  function open(offer: OwnAvailableNumber) {
    purchase.reset();
    setDeclaring(null);
    setAgentId(NO_AGENT);
    setChosen(offer);
  }

  if (cities.isLoading) return <Skeleton rows={2} label="Loading cities" />;
  if (!cities.data) {
    return <ProblemNotice what="The cities did not load." error={cities.error ?? new Error("The list of cities did not load.")} onRetry={() => void cities.refetch()} />;
  }

  const numbers = available.data?.numbers;
  const chosenAgent = agents.data?.find((agent) => agent.id === agentId);
  // The number does what its agent does (`agents/service.attach_number_to_agent`); with no
  // agent yet it stays open for both, so any agent can be put on it later.
  const direction: OwnNumberDirection = chosenAgent?.direction === "outbound" ? "outbound" : "both";

  return (
    <div className="space-y-3 pt-1">
      {bought && (
        <div ref={boughtNotice} tabIndex={-1} className="scroll-mt-24 rounded-card focus:outline-none">
        <NoticeBox
          tone="ok"
          title={`${formatPhone(bought.e164)} is yours`}
        >
          {firstPeriodSentence(bought.first_period, bought.inr_per_month) && (
            <p className="mt-1">{firstPeriodSentence(bought.first_period, bought.inr_per_month)}</p>
          )}
          {bought.calling_number_confirmed ? (
            <p className="mt-1">Confirmed as a calling number.</p>
          ) : (
            boughtDeclaring && <p className="mt-1">Not confirmed as a calling number. Confirm it below.</p>
          )}
          {boughtTakesCalls && <BoughtNumberLine lineId={bought.inbound_line_id ?? null} />}
          {wayBack && (
            <Link href={wayBack.href} className={`${SECONDARY_BUTTON_SM} mt-3`}>
              {wayBack.onward}
            </Link>
          )}
        </NoticeBox>
        </div>
      )}

      {unconfirmed !== null && chosen === null && (
        <NoticeBox tone="warn" title={`${formatPhone(unconfirmed)} is not confirmed yet`}>
          <p className="mt-1">We got no clear answer to Buy. Nothing was charged.</p>
          <p className="mt-1">Finish it here. You get one number and pay once.</p>
          <button
            type="button"
            className={`mt-2 ${SECONDARY_BUTTON_SM}`}
            disabled={!canBuy}
            onClick={() =>
              open({
                number: unconfirmed.replace(/^\+/, ""),
                e164: unconfirmed,
                city: null,
                inr_per_month: inrPerMonth,
              })
            }
          >
            Finish buying it
          </button>
        </NoticeBox>
      )}

      {cities.data.length === 0 ? (
        <p className="text-body text-ink-muted">No numbers free right now. Check again later.</p>
      ) : (
        <form
          noValidate
          className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            if (!city) return;
            const next = { city, pattern: searchDigits(pattern) };
            // The same search again is a retry: setting an identical key would not re-run
            // a query that failed (retry is off for this rate-limited read).
            if (search !== null && search.city === next.city && search.pattern === next.pattern) {
              void available.refetch();
            } else {
              setSearch(next);
            }
          }}
        >
          <label className="block">
            <span className={FIELD_LABEL}>City</span>
            <select className={FIELD} value={city} onChange={(event) => setCity(event.target.value)}>
              <option value="">Choose a city…</option>
              {cities.data.map((option) => (
                <option key={option.name} value={option.name}>
                  {option.name} ({option.available} free)
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={FIELD_LABEL}>Digits it contains (optional)</span>
            <input
              className={FIELD}
              value={pattern}
              inputMode="numeric"
              maxLength={SEARCH_DIGITS_MAX}
              onChange={(event) => setPattern(searchDigits(event.target.value))}
            />
          </label>
          <ActionButton
            type="submit"
            variant="secondary"
            status={available.isFetching ? "pending" : "idle"}
            pendingLabel="Searching…"
            disabled={!city}
          >
            Show numbers
          </ActionButton>
        </form>
      )}

      {available.error && <OwnNumberProblem error={available.error} />}

      {search !== null &&
        !available.error &&
        (numbers === undefined ? (
          <Skeleton rows={3} label="Finding numbers" />
        ) : numbers.length === 0 ? (
          <p className="text-body text-ink-muted">
            {search.pattern
              ? `No free number in ${search.city} has ${search.pattern} in it. Try other digits.`
              : `No number is free in ${search.city} right now. Try another city.`}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {numbers.map((offer) => (
                <li key={offer.number} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="font-semibold tabular-nums text-ink">{formatPhone(offer.e164)}</p>
                    <p className="mt-0.5 text-meta tabular-nums text-ink-muted">
                      {offer.city}
                      {offer.city && offer.inr_per_month !== null ? " · " : null}
                      {offer.inr_per_month !== null && `${formatPayableINR(offer.inr_per_month)} a month`}
                    </p>
                  </div>
                  <button
                    type="button"
                    className={SECONDARY_BUTTON_SM}
                    disabled={!canBuy}
                    aria-label={`Buy ${formatPhone(offer.e164)}`}
                    onClick={() => open(offer)}
                  >
                    Buy
                  </button>
                </li>
              ))}
            </ul>
          </>
        ))}

      {chosen && (
        <ConfirmDialog
          title={`Buy ${formatPhone(chosen.e164)}`}
          confirmLabel="Buy this number"
          tone="primary"
          pendingLabel="Buying…"
          successLabel="Bought"
          status={purchaseFeedback.status}
          error={null}
          onCancel={() => setChosen(null)}
          onConfirm={() =>
            onePress((release) =>
              purchase.mutate(
                {
                  number: chosen.number,
                  agent_id: agentId === NO_AGENT ? null : agentId,
                  direction,
                  request_key: keyFor(chosen.number),
                  // The price this dialog showed: a rate changed since is refused, not charged.
                  inr_per_month: chosen.inr_per_month,
                  ...(declaring !== null ? { calling_numbers: declaring } : {}),
                },
                {
                  onError: (error) => {
                    if (clearlyRefused(error)) requestKeys.current.delete(chosen.number);
                  },
                  onSuccess: (result) => {
                    setBought(result);
                    setBoughtTakesCalls(direction !== "outbound");
                    setBoughtDeclaring(declaring !== null);
                    setChosen(null);
                    onBought();
                  },
                  onSettled: release,
                },
              ),
            )
          }
        >
          {chosen.inr_per_month !== null && (
            <BuyPrice inrPerMonth={chosen.inr_per_month} />
          )}
          <p>Registered in your business&apos;s name.</p>
          <label className="block">
            <span className={FIELD_LABEL}>Agent (optional)</span>
            <select
              className={FIELD}
              value={agentId}
              disabled={purchase.isPending}
              onChange={(event) => setAgentId(event.target.value)}
            >
              <option value={NO_AGENT}>No agent yet, I will choose later</option>
              {agents.data
                ?.filter((agent) => agent.status !== "archived")
                .map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
            </select>
          </label>
          {agents.error != null && !agents.data ? (
            <ProblemNotice
              what="Your agents did not load."
              note="You can buy now and choose the agent later."
              error={agents.error}
              onRetry={() => void agents.refetch()}
            />
          ) : null}
          {chosenAgent && (
            <p>
              {chosenAgent.direction === "outbound"
                ? `${chosenAgent.name} calls out from it.`
                : `Calls to it reach ${chosenAgent.name}.`}
            </p>
          )}
          <PurchaseCallingNumberTick e164={chosen.e164} value={declaring} disabled={purchase.isPending} onChange={setDeclaring} />
          <OwnNumberProblem error={purchase.error} />
          {codeOf(purchase.error) === "number_insufficient_credit" && (
            <Link href={creditsHref} className={SECONDARY_BUTTON_SM}>
              Add credit
            </Link>
          )}
          {/* A changed price is refused on the price this dialog sent, so pressing Buy
              again here would be refused again: the list has to be read afresh. */}
          {(codeOf(purchase.error) === "engine_number_unavailable" ||
            codeOf(purchase.error) === "number_price_changed") && (
            <button
              type="button"
              className={SECONDARY_BUTTON_SM}
              onClick={() => {
                setChosen(null);
                void available.refetch();
              }}
            >
              {codeOf(purchase.error) === "number_price_changed"
                ? "See the new price"
                : "See what is still free"}
            </button>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}

/**
 * What pressing Buy costs. A prepaid account is debited the first month on the spot
 * (`billing/number_rental.py`). An invoiced one is not, so it is told the monthly
 * price alone.
 */
function BuyPrice({ inrPerMonth }: { inrPerMonth: string }) {
  const { session } = useClientRealm();
  const wallet = useShellWallet(session);
  const price = formatPayableINR(inrPerMonth);
  // A trial's months are on us (`number_rental.collect_number_rental`), as the receipt then says.
  if (activeTrial(wallet) !== null) return <p className="text-ink">{firstPeriodSentence("trial", inrPerMonth)}</p>;
  if (!wallet?.prepaid) return <p className="text-ink">{price} a month while you keep it.</p>;
  return (
    <>
      <p className="text-ink">{price} from your credit now, then every month you keep it.</p>
      <p>You have {formatINR(wallet.balance_inr)} of credit.</p>
    </>
  );
}

/**
 * Which line answers the number just bought (founder, 16 Nov 2026: the account's first
 * inbound line). A draft line answers nobody until it is put live, so that is said with its
 * button; an account with no line yet is asked to make one. So does a live line whose agent is not
 * switched on, which is how a first agent stands when its number is bought.
 */
function BoughtNumberLine({ lineId }: { lineId: string | null }) {
  const { session, href } = useClientRealm();
  const line = useInboundLine(session, lineId ?? "", lineId !== null);
  const off = useVoiceOff(line.data);
  if (lineId === null) {
    return (
      <div className="mt-2 space-y-2">
        <p>No Inbound line answers it yet, so callers hear nothing.</p>
        <Link href={href(`/c/${session.orgSlug}/inbound`)} className={SECONDARY_BUTTON_SM}>
          New line
        </Link>
      </div>
    );
  }
  if (line.isError && !line.data) {
    return <ProblemNotice what="This line did not load." error={line.error} onRetry={() => void line.refetch()} />;
  }
  if (!line.data) return null;
  if (off) {
    return (
      <div className="mt-2 space-y-2">
        <p>{off.name} is not switched on, so callers hear nothing.</p>
        <Link href={href(`/c/${session.orgSlug}/go-live`)} className={SECONDARY_BUTTON_SM}>
          Switch it on
        </Link>
      </div>
    );
  }
  if (line.data.live) return <p className="mt-1">{line.data.name} answers it.</p>;
  return (
    <div className="mt-2">
      <PutLineLive line={line.data} />
    </div>
  );
}

/** The question before a number is given up: permanent, and this month is not refunded. */
export function ReleaseOwnNumber({
  numberId,
  e164,
  open,
  onClose,
}: {
  numberId: string;
  e164: string;
  /** Asked now. Mounted while it is not: what it did is said after the question has gone. */
  open: boolean;
  onClose: () => void;
}) {
  const { session } = useClientRealm();
  const release = useReleaseOwnNumber(session);
  // The row goes with the number, so the outcome is said in a toast.
  const releaseFeedback = useActionFeedback(release, {
    errorDisplay: "inline",
    // Also when it already was (`released: false`): the answer to an earlier press was lost.
    successToast: `${formatPhone(e164)} is given up. Its monthly charge has stopped.`,
  });
  if (!open) return null;
  return (
    <ConfirmDialog
      title={`Give up ${formatPhone(e164)}?`}
      confirmLabel="Give it up for good"
      pendingLabel="Giving it up…"
      successLabel="Given up"
      status={releaseFeedback.status}
      error={null}
      onCancel={() => {
        // A refusal belongs to the attempt it answered.
        if (!release.isPending) release.reset();
        onClose();
      }}
      onConfirm={() => release.mutate(numberId, { onSuccess: onClose })}
    >
      <p className="text-ink">It stops ringing now, and you cannot get it back.</p>
      <p>Anyone may take it next.</p>
      <p>No refund for this month. The monthly charge stops.</p>
      <OwnNumberProblem error={release.error} />
    </ConfirmDialog>
  );
}
