"use client";

import { formatPayableINR } from "@/lib/numberDisplay";
import { useState } from "react";
import { RotateCcw } from "lucide-react";

import { Section, TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import {
  MonoValue,
  ProblemNotice,
  SECONDARY_BUTTON,
  formatIST,
  type NoticeTone,
} from "@/components/ui";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { lookup } from "@/lib/lookup";
import { useTopUpAttempts, type TopUpAttempt } from "@/lib/api/wallet";
import type { Session } from "@/lib/api/client";

import { Why } from "@/components/why";
import { say } from "@/lib/words/say";

/**
 * Payments that were started and did not become credit — and what to do about each.
 *
 * **WHY THIS PANEL EXISTS AT ALL.** A declined card moves no money, so it has no ledger
 * entry, so before `topup_attempts` a client whose payment failed came back to a screen
 * indistinguishable from one they had never touched: no credit, no failure, nothing. The
 * only way to find out what had happened was to ask us.
 *
 * **THREE OUTCOMES, THREE DIFFERENT SENTENCES, AND ONLY ONE OF THEM IS A PROBLEM.**
 *
 * - `settling` — we have not heard back yet. This is the state a client who closed the tab
 *   mid-payment is in (a window closed with nothing paid is not listed at all, D-1187), and the sentence has to say the thing they most need to know: their
 *   credit lands on its own if the payment went through, WITHOUT this page. The browser is
 *   not what credits a wallet (`billing/payment_routes.py` — the signed webhook is), so
 *   "do not pay again" is a fact about our system rather than reassurance.
 * - `unfinished` — old enough that nothing is coming. Offer another go.
 * - `failed` — the provider told us it did not go through. Offer another go.
 *
 * **THE PANEL HIDES ITSELF WHEN THERE IS NOTHING TO SAY.** A card headed "Payments that
 * did not finish" reading "none" on every visit is a permanent invitation to worry. A
 * captured attempt is not shown either: it is on the ledger, one card down, where money
 * belongs.
 *
 * **THE RETRY OPENS THE ADD CREDIT DRAWER; IT MINTS NOTHING.** Starting a payment is
 * `TopUp`'s job, the one place money is spent, so "Try again" opens that drawer rather than
 * creating an intent of its own. Two controls that both start a payment is how a client
 * ends up with two orders for one top-up.
 */
export function UnfinishedPayments({
  session,
  onAddCredit,
  held = false,
}: {
  session: Session;
  /** Draws nothing until everything above the views is known, so it all arrives at once. */
  held?: boolean;
  /** Opens the Add credit drawer, the one place a payment starts, so a retry here cannot
      mint a second order beside it. */
  onAddCredit?: () => void;
}) {
  const attempts = useTopUpAttempts(session);
  const [all, setAll] = useState(false);

  // Most accounts have none, so nothing is drawn until there is something to say.
  if (held || attempts.isLoading) return null;
  // `|| !attempts.data` and not `attempts.error` alone: TanStack PARKS a query rather than
  // starting it while the browser is offline, and a paused query reports
  // `isLoading === false` AND `error === null` with `data === undefined` — so an `?? []`
  // here would quietly tell a client that no payment of theirs is outstanding, which on
  // this panel is the one claim it exists to avoid making (§52).
  // With an answer already here, a re-read that failed keeps it: "Don't pay again yet" must not
  // go because one poll did.
  if (!attempts.data) {
    return (
      <Section panel title={say("Unfinished payments")}>
        <ProblemNotice what={say("Your unfinished payments did not load.")} error={attempts.error ?? new Error("Your unfinished payments did not load.")} onRetry={() => void attempts.refetch()} />
      </Section>
    );
  }
  // Captured attempts belong on the ledger, not here. Nothing outstanding means no card.
  const open = attempts.data.filter((row) => row.outcome !== "captured");
  if (open.length === 0) return null;
  // Never under a payment that may still land: "Don't pay again" and a button to pay are opposites.
  const retryable =
    onAddCredit !== undefined &&
    RETRYABLE.has(open[0]!.outcome) &&
    !open.some((row) => MAY_STILL_LAND.has(row.outcome));

  return (
    <Section panel title={say("Unfinished payments")}>
      <ReadAgainFailed className="mb-4" what={say("Your unfinished payments did not load again.")} read={attempts} />
      <ul className="divide-y divide-line">
        {/* The newest one, so the page's views stay in reach under it. */}
        {(all ? open : open.slice(0, 1)).map((attempt) => (
          <li key={attempt.id} className="py-3.5 text-body first:pt-0 last:pb-0">
            <AttemptRow attempt={attempt} />
          </li>
        ))}
      </ul>
      {(retryable || open.length > 1) && (
        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-line pt-4">
          {retryable ? (
          <button
            type="button"
            onClick={onAddCredit}
            className={`${SECONDARY_BUTTON} w-full justify-center sm:w-auto`}
          >
            <RotateCcw aria-hidden className="h-4 w-4" />
            {say("Try again")}
          </button>
          ) : null}
          {open.length > 1 ? (
            <button type="button" aria-expanded={all} aria-label={all ? say("Show the newest unfinished payment only") : say("Show all {n} unfinished payments", { n: open.length })} className={TEXT_ACTION} onClick={() => setAll((was) => !was)}>
              {all ? say("Show the newest only") : say("Show all {n}", { n: open.length })}
            </button>
          ) : null}
          {retryable ? (
          <Why label={say("Is it safe?")}>
            <p>
              {say("A new payment is always safe: credit is only ever added once for each payment that goes through.")}
            </p>
          </Why>
          ) : null}
        </div>
      )}
    </Section>
  );
}

/** The outcomes a new payment answers. */
const RETRYABLE = new Set(["unfinished", "failed"]);
/** The outcomes whose own line says not to pay again. */
const MAY_STILL_LAND = new Set(["settling", "authorized"]);

const OUTCOMES: Record<string, { tone: NoticeTone; title: string; line: string; body: string }> = {
  settling: {
    tone: "info",
    get title() { return say("Still settling"); },
    get line() { return say("Don't pay again yet."); },
    get body() { return say("No answer from your bank yet. If it went through, credit is added automatically. You can leave this page."); },
  },
  authorized: {
    tone: "info",
    get title() { return say("Verifying"); },
    get line() { return say("Bank approved it. Don't pay again."); },
    // No vendor named in client copy (D-679).
    get body() { return say("We are completing it. Credit is added within minutes."); },
  },
  unfinished: {
    tone: "warn",
    get title() { return say("Never finished"); },
    get line() { return say("We could not confirm this payment."); },
    get body() { return say("No credit was added. If your bank shows the money taken, send us the reference below."); },
  },
  failed: {
    tone: "stop",
    get title() { return say("Did not go through"); },
    get line() { return say("Nothing was charged."); },
    get body() { return say("No credit was added. Try again with any payment method."); },
  },
  captured: {
    tone: "ok",
    get title() { return say("Paid"); },
    get line() { return say("Credit added."); },
    get body() { return say("This payment went through and the credit is on your balance."); },
  },
};

/** Said for an outcome this build cannot name. */
export const UNKNOWN_OUTCOME = () => say("Being checked");

function AttemptRow({ attempt }: { attempt: TopUpAttempt }) {
  // THROUGH `lookup()`, never `OUTCOMES[value]`: the key is a WIRE string, and a plain
  // index reads the prototype chain — an outcome of `constructor` would resolve to the
  // `Object` function and render as source code (`lib/lookup.ts`).
  //
  // And it fails VISIBLE: an outcome this build has no word for still renders a plain word,
  // the amount and the reference rather than a blank row — never the wire code itself
  // (e2e audit OB-27), because the reference below is what a client quotes to us.
  const copy = lookup(OUTCOMES, attempt.outcome);
  return (
    <>
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-semibold tabular-nums text-ink">
          {formatPayableINR(attempt.amount_inr)}
          <StatusPill tone={copy?.tone ?? "neutral"}>{copy?.title ?? UNKNOWN_OUTCOME()}</StatusPill>
        </p>
        <p className="text-meta text-ink-muted">{say("Started {startedAt}", { startedAt: formatIST(attempt.started_at) })}</p>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-6">
        <p className="text-ink-muted">{copy?.line ?? say("No final answer yet.")}</p>
        <Why label={say("Details")}>
          <p>
            {copy?.body ??
              say("Send us the reference below and we will check it.")}
          </p>
          <p>
            {say("Reference")}{" "}<MonoValue>{attempt.receipt}</MonoValue>
          </p>
        </Why>
      </div>
    </>
  );
}
