"use client";

import { CircleDashed } from "lucide-react";
import type { ReactNode } from "react";

import { Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { FlashValue } from "@/components/console/valueFlash";
import { formatCountOf, formatINR, hasNonZeroDigit } from "@/components/ui";
import {
  activeTrial,
  trialEndsAt,
  walletState,
  type Runway,
  type Wallet as WalletData,
} from "@/lib/api/wallet";

import { lightGround } from "@/lib/light/palettes";
import { formatPayableINR } from "@/lib/numberDisplay";

import { Why } from "@/components/why";
import { say } from "@/lib/words/say";
import { firstLapse, formatISTDate, formatWhole, pricedTiers, type WalletLots } from "./lots";

/**
 * The calling credit panel, across the page: the balance, how long it lasts, the minutes it is on
 * each voice, what this month has cost and when any of it lapses.
 * `WalletNotice`, over the page, says when calls have stopped or the credit is low.
 *
 * **The runway line is printed only when the server made a projection.** "We need 7 days of
 * history" and "nothing to work a pace from" are true and useless to an owner glancing at
 * a balance, so they are not shown at all; a projection that is shown is never invented
 * (`days` and `beyond_horizon` are the server's). The copilot still reads the full reason
 * through `runwaySentence`.
 *
 * **MONEY IS NEVER CONVEYED BY COLOUR ALONE.** Every state carries an icon and a sentence
 * (WCAG 1.4.1). The run-out notice is `role="alert"` because something has already stopped.
 *
 * **THE EMPTY-WALLET NOTICE MAY NOT REASSURE ABOUT INCOMING CALLS.** At zero the agents
 * are silenced at the engine (`agents/service.py::reconcile_inbound_answering`, D-551), so
 * the notice states, in this order, the same three facts as
 * `crm/attention.BLOCK_REMEDIES["no_credits"]` and the low-balance email: both directions
 * have stopped, callers hear an apology that says nothing about the account, and adding
 * credit restarts both.
 *
 * **AN EMPTY WALLET AND A BRAND-NEW ONE ARE THE SAME NUMBER AND DIFFERENT NEWS.**
 * `outbound_stopped` is true on both; `funded` (has anything ever moved on this wallet)
 * tells them apart, so day one reads as "not started", never as "ran out".
 */
export function WalletHero({
  wallet,
  lots,
  spentThisMonth,
}: {
  wallet: WalletData;
  /**
   * The lot queue, when the server can answer for it: the minutes per voice quality and
   * each lot's lapse date. Absent, no minutes figure is printed — `wallet.minutes_left`
   * divides one balance by one list rate, which lots exist to stop being true (D-547).
   */
  lots: WalletLots | undefined;
  /** What this month's calls took, the server's own (a number's rent is not in it); absent for a session that may not see spending. */
  spentThisMonth?: string;
}) {
  const trial = activeTrial(wallet);
  const negative = wallet.balance_inr.trimStart().startsWith("-");
  /* What is owed, from the lot queue when it was read, else from the sign of the balance —
     string work only, no arithmetic on money (hard rule 7). */
  const owed =
    lots && hasNonZeroDigit(lots.overdraft_inr)
      ? lots.overdraft_inr
      : negative && hasNonZeroDigit(wallet.balance_inr)
        ? wallet.balance_inr.trimStart().slice(1)
        : null;
  // Nothing is left to last, so "about 0 days" would only repeat the balance.
  const spent = owed !== null || !hasNonZeroDigit(wallet.balance_inr);
  // A trial takes nothing from the credit, so how long it lasts is not a question yet, as on Home.
  const runway = spent || trial !== null ? null : runwayFigure(wallet.runway);
  const lapse = firstLapse(lots);
  const lapseDay = lapse ? formatISTDate(lapse.expires_at) : null;

  return (
    // The one thing this page is about stands on our light.
    <section aria-label={say("Your calling credit")} className="rounded-[20px] p-3 sm:p-3.5 print:p-0" style={lightGround("green")}>
      <Panel>
        <div className="flex flex-wrap items-center gap-x-10 gap-y-4">
          <div className="min-w-0 sm:mr-auto">
            <h2 className="text-body text-ink-muted">{say("Calling credit")}</h2>
            {/* `formatINR` formats the server's digits and never parses them (hard rule 7). */}
            <p
              className={`pt-1.5 text-[clamp(1.75rem,8vw,2.25rem)] font-semibold leading-none tracking-tight tabular-nums [overflow-wrap:anywhere] ${
                negative ? "text-danger" : "text-ink"
              }`}
            >
              <FlashValue value={wallet.balance_inr}>{formatINR(wallet.balance_inr)}</FlashValue>
            </p>
          </div>
          <dl className="grid min-w-0 grid-cols-2 gap-x-6 gap-y-3 max-sm:w-full sm:flex sm:flex-wrap sm:gap-x-12 lg:gap-x-16">
            {runway && (
              <Figure
                label={runway.label}
                value={runway.value}
                // The working, so an owner who doubts the days can see what they came from.
                hint={
                  wallet.runway.daily_burn_inr !== null && !wallet.runway.beyond_horizon
                    ? say("about {dailyBurn} a day", { dailyBurn: formatINR(wallet.runway.daily_burn_inr) })
                    : undefined
                }
              />
            )}
            {/* One figure per voice quality, from the lot queue (D-547). */}
            {pricedTiers(lots).map((tier) => (
              <Figure key={tier.voice_tier} label={say("On {label}", { label: tier.label })} value={say("About {n} min", { n: formatWhole(tier.minutes_left ?? "") })} />
            ))}
            {spentThisMonth !== undefined && <Figure label={say("Spent on calls this month")} value={formatINR(spentThisMonth)} />}
          </dl>
        </div>
        {(owed !== null || (lapse && lapseDay) || trial !== null) && (
          <div className="mt-3 space-y-1.5 border-t border-line pt-3">
            {owed !== null && (
              <div className="text-body">
                <p className="font-semibold text-danger">{say("You owe {owed}", { owed: formatPayableINR(owed) })}</p>
                {/* Read off the SIGN of the server's string, never a parsed number. */}
                <p className="text-ink-muted">{say("Your next top-up clears this first.")}</p>
                <Why>
                  <p>
                    {say("A call in progress is finished rather than cut off, so the balance can dip a little below zero. What is left of your next top-up opens as new credit at that purchase’s rates.")}
                  </p>
                </Why>
              </div>
            )}
            {lapse && lapseDay && (
              /* D-900: the date is on screen; the term behind it is under "Your credit, by
                 purchase" and in "What calls cost". */
              <p className="text-meta text-ink-muted">
                {say("{creditsRemaining} expires on {lapseDay} if unused", { creditsRemaining: formatINR(lapse.credits_remaining), lapseDay })}
              </p>
            )}
            {trial !== null && (
              /* D-536: while a trial runs nothing is debited and an empty balance stops no
                 calls, so the trial is a quiet fact here rather than a paragraph. */
              <p className="flex items-center gap-1.5 text-meta text-brand-strong dark:text-brand-bright">
                <CircleDashed aria-hidden className="h-3.5 w-3.5 shrink-0" />
                <span>{say("Free trial · calls free until {trial}", { trial: trialEndsAt(trial) })}</span>
              </p>
            )}
          </div>
        )}
      </Panel>
    </section>
  );
}

function Figure({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta text-ink-muted">{label}</dt>
      <dd className="text-body font-semibold tabular-nums text-ink">{value}</dd>
      {hint ? <dd className="text-meta text-ink-muted">{hint}</dd> : null}
    </div>
  );
}

/**
 * Calls have stopped, have not started, or are about to stop: said over the whole page, whose
 * top carries Add credit. Draws nothing while the credit is in order.
 */
export function WalletNotice({
  wallet,
  funded,
}: {
  wallet: WalletData;
  /** Has this wallet ever had anything on it? `null` while the history is in flight. */
  funded: boolean | null;
}) {
  const state = walletState(wallet);
  const dayOne = state === "stopped" && funded === false;
  if (state === "stopped")
    return (
      <Notice
        /* `alert` interrupts; `status` waits its turn. Something has stopped on an
           account that was running, and nothing has on a new one. */
        role={dayOne ? "status" : "alert"}
        tone={dayOne ? "neutral" : "stop"}
        word={dayOne ? say("Not started") : say("Stopped")}
        title={dayOne ? HERO_COPY.dayOneTitle : HERO_COPY.stoppedTitle}
        why={
          /* `funded === null`: the history has not arrived, so the sentence must be
             true of both a spent wallet and one that never had credit. */
          wallet.payment_disputed ? HERO_COPY.disputedWhy : dayOne || funded === null ? HERO_COPY.dayOneWhy : HERO_COPY.stoppedWhy
        }
      >
        {dayOne ? HERO_COPY.dayOneLine : HERO_COPY.stoppedLine}
      </Notice>
    );
  if (state === "low")
    return (
      <Notice role="status" tone="warn" word={say("Low")} title={HERO_COPY.lowTitle}>
        {say("{balance} left. All calls stop at ₹0.", { balance: formatPayableINR(wallet.balance_inr) })}
      </Notice>
    );
  return null;
}

/**
 * The hero's words. The empty-wallet pair says the same three facts as
 * `crm/attention.BLOCK_REMEDIES["no_credits"]` and the low-balance email: both directions
 * have stopped (D-551), callers hear an apology that says nothing about the account, and
 * adding credit restarts both. The first is on screen; the other two are behind "Why?".
 */
export const HERO_COPY = {
  get stoppedTitle() { return say("Credit ran out. All calls stopped."); },
  get stoppedLine() { return say("No outgoing calls. Agents don't answer incoming ones."); },
  get stoppedWhy() { return say("Callers hear a short apology that gives no reason and says nothing about your account. Add credit and answering, campaigns and call-backs all start again straight away."); },
  /** Credit starts the answering again and not the calls out, as the low-credit email says. */
  disputedWhy:
    "Callers hear a short apology that gives no reason and says nothing about your account. Add credit and your agents answer again straight away. Outgoing calls stay paused until the bank decides the disputed payment.",
  get dayOneTitle() { return say("Add credit to start calling"); },
  get dayOneLine() { return say("Until then, agents won't call or answer."); },
  get dayOneWhy() { return say("Callers hear a short apology that gives no reason and says nothing about your account. Add credit and answering, campaigns and call-backs start straight away."); },
  get lowTitle() { return say("Credit is running low"); },
} as const;

/**
 * How long the credit lasts, or `null` when the server made no projection. Only the
 * `projected` basis and the beyond-a-year cap are printed: every other basis is a reason
 * there is no number, and a reason is not worth a line on the balance.
 */
function runwayFigure(runway: Runway): { label: string; value: string } | null {
  if (runway.beyond_horizon) return { label: say("Lasts at this pace"), value: say("Over a year") };
  if (runway.basis !== "projected" || runway.days === null) return null;
  return runway.days < 1
    ? { label: say("Lasts"), value: say("Less than a day") }
    : { label: say("Lasts about"), value: formatCountOf(runway.days, "day") };
}

/** The state of the credit: its word as a chip, a bold line, one short line, "Why?". */
function Notice({
  role,
  tone,
  word,
  title,
  why,
  children,
}: {
  role: "alert" | "status";
  tone: "stop" | "warn" | "neutral";
  word: string;
  title: string;
  why?: string;
  children: ReactNode;
}) {
  return (
    <Panel>
      <div role={role} className="flex flex-wrap items-start gap-x-3 gap-y-1.5">
        <StatusPill tone={tone}>{word}</StatusPill>
        <div className="min-w-0 flex-1 basis-60 text-body">
          <p className="font-semibold text-ink">{title}</p>
          <p className="mt-0.5 text-ink-muted">{children}</p>
          {why && (
            <Why className="mt-0.5">
              <p>{why}</p>
            </Why>
          )}
        </div>
      </div>
    </Panel>
  );
}
