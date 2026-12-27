"use client";

import Link from "next/link";
import { Plus } from "lucide-react";

import {
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatINR,
  type NoticeTone,
} from "@/components/ui";
import { Metric } from "@/components/console/metric";
import {
  activeTrial,
  trialEndsAt,
  trialTimeLeft,
  useWallet,
  walletState,
  type Wallet,
  type WalletTrial,
} from "@/lib/api/wallet";
import { say, sayCount } from "@/lib/words/say";

import { MoneyRowPending } from "./moneyRow";
import { HOME } from "./_ui/copy";

/**
 * How much calling credit is left, and what that means today.
 *
 * **THE STATE IS NEVER CARRIED BY THE FIGURE ALONE.** ₹0.00 means nothing to somebody
 * skimming a dashboard on a phone; "outgoing calls have stopped" does. So each state has
 * a SENTENCE under the number, and colour only ever repeats what that sentence says
 * (WCAG 1.4.1) — which matters most on
 * the one tile where a misread is a business day of missed calls.
 *
 * **THE EMPTY STATE'S SENTENCE CARRIES THE REASSURANCE**, in the same order the wallet's
 * own screen uses: what still works, then what stopped. A client who reads "your credit
 * has run out" on a dashboard concludes their phone has stopped being answered, and
 * nothing on the tile is big enough to correct that afterwards.
 *
 * **AN INVOICED ACCOUNT GETS NO TILE.** `prepaid: false` is a tenant with nothing to top
 * up, not one whose balance is zero; a ₹0.00 here would be the same false alarm the
 * credit screen refuses to raise. It is a fact the read RETURNED, so nothing is being
 * hidden on our own ignorance — the loading and failed arms above it say so themselves.
 *
 * The figure is the rupees; how long they last and the minutes they buy are the line under it.
 *
 * Without `canAddCredit` the tile is the figure alone: the page its button opens shows those
 * people nothing but that spending is the owner's to see.
 */
export function CallingCreditTile({
  wallet,
  href,
  canAddCredit,
}: {
  wallet: ReturnType<typeof useWallet>;
  href: string;
  canAddCredit: boolean;
}) {
  if (wallet.isLoading) {
    return (
      <MoneyRowPending label={say("Credit left")}>
        <Skeleton rows={2} label={say("Loading your calling credit")} />
      </MoneyRowPending>
    );
  }
  // On `!wallet.data`, not on the error: a failed first read and the PAUSED query (offline:
  // not loading, no error, no data) both land here, and a tile that fell through would
  // print "—" to a client whose wallet may be empty (§52).
  if (!wallet.data) {
    return (
      <MoneyRowPending label={say("Credit left")}>
        <ProblemNotice
          what={say("Your calling credit did not load.")}
          error={wallet.error ?? new Error(HOME.offline)}
          onRetry={() => void wallet.refetch()}
        />
      </MoneyRowPending>
    );
  }

  // The status word comes from the same fact as the headline (L3-15): a wallet whose
  // minutes read "No minutes left" is never called healthy, whatever its rupee balance.
  const tiers = wallet.data.minutes_left;
  const minutes = Array.isArray(tiers) ? tiers.map((tier) => tier.minutes) : [];
  const noMinutes = minutes.length > 0 && Math.max(...minutes) === 0;
  const walletNow = walletState(wallet.data);
  const state = noMinutes && walletNow === "healthy" ? "low" : walletNow;
  if (state === "not-prepaid") return null;
  const trial = activeTrial(wallet.data);

  // How long, then how many minutes; a wallet that buys none says only that.
  // During a trial nothing is taken from the credit, so how long it lasts is not a question yet.
  const lasts = trial === null ? runwayWords(wallet.data) : null;
  const buys = minutesFigure(minutes);
  const quoted = noMinutes ? say("No minutes left") : lasts && buys ? `${lasts}, ${buys}` : (lasts ?? (buys && say("About {buys}", { buys })));
  // A trial with days to go asks nothing, and its last day says how long is left on the button itself.
  const button = canAddCredit && trial === null;
  const metric = (
    <div className="flex items-start justify-between gap-3">
      <Metric
        className="flex-1"
        label={say("Credit left")}
        value={formatINR(wallet.data.balance_inr)}
        flashValue={wallet.data.balance_inr}
        tone={
          state === "stopped"
            ? "danger"
            : state === "low" || (trial !== null && trialTimeLeft(trial).lastDay)
              ? "warn"
              : "default"
        }
        status={creditStatus(state, trial)}
        hint={
          <>
          {quoted ? <span className="block">{quoted}</span> : null}
          {trial === null ? null : !canAddCredit ? (
            trialHint(trial, false)
          ) : !trialTimeLeft(trial).lastDay ? (
            // Quiet, and still a way in.
            <Link href={href} className="underline decoration-ink/30 underline-offset-2 hover:text-ink touch:-my-3 touch:inline-flex touch:min-h-11 touch:items-center">
              {trialHint(trial, true)}
            </Link>
          ) : (
            <Link href={href} className={`${SECONDARY_BUTTON_SM} mt-2`}>
              {trialHint(trial, true)}
            </Link>
          )}
          </>
        }
      />
      {button ? (
        <Link
          href={href}
          aria-label={HOME.creditAction}
          className={`${state === "stopped" ? PRIMARY_BUTTON_SM : SECONDARY_BUTTON_SM} shrink-0`}
        >
          <Plus aria-hidden className="size-4 shrink-0" />
          {say("Add")}
        </Link>
      ) : null}
    </div>
  );
  // A re-read that failed after the balance arrived keeps it, under the notice.
  return wallet.error ? (
    <div>
      {metric}
      <ProblemNotice what={say("Your calling credit did not refresh.")} error={wallet.error} onRetry={() => void wallet.refetch()} />
    </div>
  ) : (
    metric
  );
}

/**
 * What is wrong with the credit, in a word or two beside the figure. None while it is healthy: the
 * figure and how long it lasts say that. None during a trial either: the trial line under the figure
 * is the status then (D-536).
 */
function creditStatus(
  state: ReturnType<typeof walletState>,
  trial: WalletTrial | null,
): { tone: NoticeTone; label: string } | undefined {
  if (trial !== null) return undefined;
  if (state === "stopped") return { tone: "stop", label: HOME.creditStatusStopped };
  if (state === "low") return { tone: "warn", label: HOME.creditStatusLow };
  return undefined;
}

/**
 * During a trial the balance limits nothing (D-536), so the low-credit warning would be
 * false. The tile says why a ₹0.00 wallet is still calling, and on the last day asks for
 * the top-up that keeps it calling afterwards.
 */
function trialHint(trial: WalletTrial, canAddCredit: boolean): string {
  const left = trialTimeLeft(trial);
  // The last day counts down in hours ("5 hours left"), which a date would hide.
  return left.lastDay && canAddCredit ? HOME.trialLastDay(left.text) : HOME.trialFree(trialEndsAt(trial));
}

/**
 * How long the credit lasts at the account's recent pace, null while there is no estimate: the page
 * the credit is added on says why.
 */
function runwayWords({ runway }: Wallet): string | null {
  if (runway.beyond_horizon) return say("More than a year");
  if (runway.basis !== "projected" || runway.days === null) return null;
  if (runway.days < 1) return say("Less than a day");
  return sayCount(runway.days, "About {days} day", "About {days} days", { days: formatCount(runway.days) });
}

/**
 * The minutes as a figure ("171 to 240 min"), null where none may be quoted. Short, unlike
 * `minutesLeftPhrase`: at a figure's size that sentence breaks in two, and the label above has
 * said "left" already.
 */
function minutesFigure(minutes: number[]): string | null {
  if (minutes.length === 0) return null;
  const low = Math.min(...minutes);
  const high = Math.max(...minutes);
  return low === high ? say("{low} min", { low: formatCount(low) }) : say("{low} to {high} min", { low: formatCount(low), high: formatCount(high) });
}
