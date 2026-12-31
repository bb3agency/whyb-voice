"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";

import { Popover } from "@/components/arc/popover";
import { UsageMeter } from "@/components/arc/usage-meter";
import { BAR_STATUS } from "@/components/console/statusPill";
import { NoticePill } from "@/components/noticePill";
import { TrialMeter, trialShareLeft } from "@/components/illustration/trialMeter";
import { FIELD_LABEL, PRIMARY_BUTTON, formatCount, istDateStamp } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";
import { useTrialPanel } from "@/lib/api/trialCalls";
import {
  activeTrial,
  trialEndsAt,
  trialTimeLeft,
  useWallet,
  type Wallet,
  type WalletTrial,
} from "@/lib/api/wallet";
import { say, sayCount } from "@/lib/words/say";

import { useOnlyOwnerAddsCredit } from "./addCredit";
import { HOME, TRIAL } from "./_ui/copy";

/**
 * The free trial in the shell: a chip in the top bar while it runs (D-536, D-697), and a
 * one-line notice at the head of the page ONLY when it needs acting on — the last day, under a tenth
 * of the free minutes, or a test-calls trial that ended unpaid.
 *
 * The full-width strip on every screen is gone: on a phone it took half the first screen
 * to say what the dashboard's trial card already said. Every figure still comes from
 * `GET /v1/billing/wallet` (the query the dashboard and billing screens share), plus the
 * trial panel read (`GET /v1/trial`) for today's test calls, asked only while the chip's
 * panel is open.
 */

/** What the shell knows about this account's trial. */
export type TrialView =
  | { kind: "running"; trial: WalletTrial; testCallsOnly: boolean; prepaid: boolean }
  /** A test-calls-only trial (D-697) that ended before the account paid. */
  | { kind: "ended" };

export function trialView(wallet: Wallet | undefined): TrialView | null {
  if (!wallet) return null;
  const trial = activeTrial(wallet);
  if (trial !== null) {
    return { kind: "running", trial, testCallsOnly: trial.test_calls_only, prepaid: wallet.prepaid };
  }
  // `test_calls_only` is only set while the account has not paid, so an inactive one is a
  // trial that ran out rather than one the first payment converted.
  return wallet.trial?.test_calls_only ? { kind: "ended" } : null;
}

/** Under a tenth of the free minutes: worth interrupting for. */
export function minutesRunningLow(trial: WalletTrial): boolean {
  const total = trial.free_minutes;
  const left = trial.minutes_left;
  if (total === null || total === undefined || total <= 0) return false;
  if (left === null || left === undefined) return false;
  return left < total * 0.1;
}

export type TrialUrgency =
  | { kind: "ended" }
  | { kind: "last-day"; endsToday: boolean }
  | { kind: "low-minutes"; minutesLeft: number };

/** The one thing worth a notice, or null on an ordinary trial day. */
export function trialUrgency(view: TrialView | null, now: Date = new Date()): TrialUrgency | null {
  if (view === null) return null;
  if (view.kind === "ended") return { kind: "ended" };
  if (trialTimeLeft(view.trial, now).lastDay) {
    return { kind: "last-day", endsToday: istDateStamp(new Date(view.trial.ends_at)) === istDateStamp(now) };
  }
  if (minutesRunningLow(view.trial)) return { kind: "low-minutes", minutesLeft: view.trial.minutes_left ?? 0 };
  return null;
}

function urgencyHeadline(urgency: TrialUrgency): string {
  switch (urgency.kind) {
    case "ended":
      return say("Your free trial has ended");
    case "last-day":
      // The last 24 hours can cross midnight in India, so "today" is said only when it is.
      return urgency.endsToday ? say("Your trial ends today") : say("Your trial ends tomorrow");
    case "low-minutes":
      if (urgency.minutesLeft <= 0) return say("Your free minutes are used up");
      return sayCount(urgency.minutesLeft, "Only {minutesLeft} free minute left", "Only {minutesLeft} free minutes left", { minutesLeft: urgency.minutesLeft });
  }
}

/** The same in the few words that follow "Free trial" on the line. */
function urgencyBrief(urgency: TrialUrgency): string {
  switch (urgency.kind) {
    case "ended":
      return say("Has ended");
    case "last-day":
      return urgency.endsToday ? say("Ends today") : say("Ends tomorrow");
    case "low-minutes":
      if (urgency.minutesLeft <= 0) return say("Minutes used up");
      return sayCount(urgency.minutesLeft, "{minutesLeft} minute left", "{minutesLeft} minutes left", { minutesLeft: urgency.minutesLeft });
  }
}

/** Closing the strip hides it for the rest of this IST day, on this browser, for this account. */
export function trialStripClosedKey(slug: string, now: Date = new Date()): string {
  return `whyb:trial-strip-closed:${slug}:${istDateStamp(now)}`;
}

function readClosed(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeClosed(key: string): void {
  try {
    window.localStorage.setItem(key, "1");
  } catch {
    // Storage blocked (private window, site data off): the strip still closes for this visit.
  }
}

/** Mounted among the client shell's notices. */
export function TrialBanner() {
  const { session, href } = useClientRealm();
  const wallet = useWallet(session);
  return (
    <TrialStrip
      askOwner={useOnlyOwnerAddsCredit(session)}
      wallet={wallet.data}
      slug={session.orgSlug}
      creditsHref={href(`/c/${session.orgSlug}/billing?tab=credits`)}
    />
  );
}

/** The strip itself, separate from the read so its states can be tested against a clock. */
export function TrialStrip({
  wallet,
  slug,
  creditsHref,
  askOwner = false,
  now,
}: {
  /** This person cannot add credit: they are told who can. */
  askOwner?: boolean;
  wallet: Wallet | undefined;
  slug: string;
  creditsHref: string;
  now?: Date;
}) {
  const view = trialView(wallet);
  const urgency = trialUrgency(view, now);
  const key = trialStripClosedKey(slug, now);
  const [closed, setClosed] = useState(false);
  // Read after mount: storage does not exist on the server, and the key moves at IST midnight.
  useEffect(() => setClosed(readClosed(key)), [key]);

  if (view === null || urgency === null || closed) return null;
  // An invoiced account on a trial has no wallet to top up; its calls go on the invoice.
  const asksForCredit = view.kind === "ended" || view.testCallsOnly || view.prepaid;
  // A test-calls-only trial (every ended one) never answered calls, so it is not promised
  // that they keep answering.
  const testCallsOnly = view.kind === "ended" || view.testCallsOnly;
  // One free trial for each login (D-1295): nothing of this business's own has ended.
  const usedBefore = wallet?.trial?.used_before === true;
  const tail = !asksForCredit
    ? say("After that, calls go on your monthly invoice.")
    : testCallsOnly
      ? say("Add credit to go live with your own number.")
      : say("Add credit to keep your agents answering.");

  return (
    <NoticePill
      icon={Sparkles}
      tone="look"
      title={say("Free trial")}
      brief={usedBefore ? say("Used by your other business") : urgencyBrief(urgency)}
      details={
        <>
          <p className="font-semibold text-ink">
            {usedBefore ? say("Your free trial was used by your other business") : urgencyHeadline(urgency)}
          </p>
          <p className="mt-0.5">{asksForCredit && askOwner ? HOME.creditOwner : tail}</p>
        </>
      }
      action={asksForCredit && !askOwner ? { href: creditsHref, label: HOME.creditAction } : undefined}
      dismissLabel={say("Close until tomorrow")}
      onDismiss={() => {
        writeClosed(key);
        setClosed(true);
      }}
    />
  );
}

/** "4 days" / "5 hours", which is all a phone's bar holds, and the whole line: "Trial · 4 days · 14 min". */
export function trialLabels(trial: WalletTrial, now?: Date): { long: string; full: string } {
  const long = trialTimeLeft(trial, now).text.replace(/ left$/, "");
  const minutes = trial.minutes_left;
  const full = ["Trial", long, minutes === null || minutes === undefined ? null : `${minutes} min`].filter(Boolean).join(" · ");
  return { long, full };
}

/** The chip in the top bar: the trial at a glance, with its details one tap away. */
export function TrialChip({ slug }: { slug: string }) {
  const { session, href } = useClientRealm();
  const wallet = useWallet(session);
  const view = trialView(wallet.data);
  const askOwner = useOnlyOwnerAddsCredit(session);
  const [open, setOpen] = useState(false);
  // Today's test calls live on the trial panel read; asked only once somebody looks.
  const panel = useTrialPanel(session, open && view?.kind === "running" && view.testCallsOnly);
  if (view === null) return null;
  return (
    <TrialChipView
      view={view}
      askOwner={askOwner}
      creditsHref={href(`/c/${slug}/billing?tab=credits`)}
      open={open}
      onOpenChange={setOpen}
      callsToday={
        panel.data?.on_trial
          ? { used: panel.data.calls_today, cap: panel.data.daily_cap }
          : panel.isPending && open
            ? "loading"
            : null
      }
    />
  );
}

/** The free minutes as a meter filled with what is left, as its words say; no limit draws no bar. */
export function FreeMinutesMeter({ free, left, usedUp }: { free: number; left: number; usedUp: string }) {
  return (
    <UsageMeter
      label={say("Free minutes")}
      used={left}
      limit={free}
      // Amber in the last tenth, however short the bar: a full one is a good sign here.
      warnAt={left <= free / 10 ? 0 : 2}
      usedText={formatCount(left)}
      limitText={formatCount(free)}
      caption={TRIAL.minutesLeft(formatCount(left), formatCount(free))}
      noLimitText={say("No minute limit")}
      hint={free > 0 && left === 0 ? usedUp : undefined}
    />
  );
}

export function TrialChipView({
  view,
  creditsHref,
  open,
  onOpenChange,
  callsToday,
  askOwner = false,
  now,
}: {
  /** This person cannot add credit: they are told who can. */
  askOwner?: boolean;
  view: TrialView;
  creditsHref: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Today's test calls; "loading" while the read is out, null when it did not come back. */
  callsToday?: { used: number; cap: number } | "loading" | null;
  now?: Date;
}) {
  // An ended trial has one next step, so the bar item IS that step: one tap to credits,
  // not a panel to open first.
  if (view.kind === "ended") {
    return (
      <Link data-trial href={creditsHref} aria-label={say("Free trial ended. {creditOwner}", { creditOwner: askOwner ? HOME.creditOwner : HOME.creditAction })} title={askOwner ? HOME.creditOwner : undefined} className={`${BAR_STATUS} bg-warn-soft text-warn hover:bg-warn-soft`}>
        <TrialMeter left={0} className="h-4 w-4" />
        <span>{say("Trial ended")}</span>
        {askOwner ? null : <span className="font-semibold text-brand-strong">{HOME.creditAction}</span>}
      </Link>
    );
  }
  const running = view;
  const labels = trialLabels(running.trial, now);
  const long = labels.full;
  const asksForCredit = running.testCallsOnly || running.prepaid;
  const free = running.trial.free_minutes;
  const left = running.trial.minutes_left;
  // No count of what is left: the trial runs by its days alone (a paying client's), whatever minutes
  // it was opened with, so a bar of them would stand full for ever.
  const freeMinutes = free == null || free <= 0 || left == null ? null : free;
  const minutesLeft = Math.max(0, Math.min(freeMinutes ?? 0, left ?? 0));

  return (
    <Popover
      label={say("Your free trial")}
      align="end"
      open={open}
      onOpenChange={onOpenChange}
      className="w-80 max-w-[calc(100vw-1rem)]"
      trigger={
        <button
          type="button"
          data-trial
          aria-label={say("Free trial: {long}. Show details", { long })}
          data-place="evening"
          className={`${BAR_STATUS} bg-(--place-tint) text-(--place) hover:bg-(--place-tint)`}
        >
          <TrialMeter left={trialShareLeft(running.trial)} className="h-4 w-4" />
          {say("Trial, {long} left", { long: labels.long })}
        </button>
      }
    >
      <div className="space-y-3 text-body">
        <p className="font-semibold text-ink">{say("Your free trial")}</p>
        <dl className="space-y-2">
          <div className="flex items-baseline justify-between gap-3">
            <dt className={FIELD_LABEL}>{say("Ends")}</dt>
            <dd className="text-right text-ink">{trialEndsAt(running.trial)}</dd>
          </div>
          {running.testCallsOnly && callsToday === "loading" && (
            <div className="flex items-baseline justify-between gap-3">
              <dt className={FIELD_LABEL}>{say("Test calls today")}</dt>
              <dd className="text-right text-ink">{say("Checking…")}</dd>
            </div>
          )}
        </dl>
        {freeMinutes !== null ? (
          // Its own button says Add credit, so the line under the bar does not.
          <FreeMinutesMeter free={freeMinutes} left={minutesLeft} usedUp={say("Your free minutes are used up.")} />
        ) : null}
        {running.testCallsOnly && callsToday !== null && callsToday !== undefined && callsToday !== "loading" ? (
          <UsageMeter
            label={say("Test calls today")}
            used={callsToday.used}
            limit={callsToday.cap}
            usedText={formatCount(callsToday.used)}
            limitText={formatCount(callsToday.cap)}
            hint={callsToday.used >= callsToday.cap ? say("Today's limit. More tomorrow.") : undefined}
          />
        ) : null}
        <p className="text-ink-muted">
          {!running.testCallsOnly
            ? say("Free until then. Your credit isn't used.")
            : say("Add credit to open your number, incoming calls, campaigns and verification.")}
        </p>
        {asksForCredit && askOwner ? <p className="text-ink-muted">{HOME.creditOwner}</p> : null}
        {asksForCredit && !askOwner && (
          <Link href={creditsHref} className={`${PRIMARY_BUTTON} w-full justify-center`}>
            {say("Add credit")}
          </Link>
        )}
      </div>
    </Popover>
  );
}
