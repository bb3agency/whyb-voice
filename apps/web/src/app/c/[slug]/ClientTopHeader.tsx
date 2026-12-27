"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";
import { Menu, Wallet as WalletIcon } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { NotificationCenter, type NotificationItem } from "@/components/arc/notification-center";
import { ClientCopilotDock } from "@/components/copilot/CopilotDock";
import { SHELL_BAR_ATTR } from "@/components/copilot/useSheetFit";
import { BrandIcon } from "@/components/brand";
import { LiveCallsPill, useLiveNow } from "@/components/console/liveCalls";
import { FrameGuard } from "@/components/frameGuard";
import { NoticePill } from "@/components/noticePill";
import { BAR_STATUS } from "@/components/console/statusPill";
import {
  NOTICE_DOT,
  SHELL_RAIL_CLASS,
  formatCount,
  formatCountOf,
  formatINR,
} from "@/components/ui";
import { ACCOUNT_TOUR_ATTR, ACCOUNT_TOUR_MENU } from "@/lib/accountTour";
import { useMe, useOwnAccess, useWriteAccess } from "@/lib/api/hooks";
import {
  BELL_ROWS,
  useMarkNotificationsSeen,
  useNotifications,
  type Notification,
} from "@/lib/api/notifications";
import { useClientRealm } from "@/lib/api/session";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { creditLeftPhrase, minutesLeftPhrase, runwaySentence, useWallet, walletState, type Wallet } from "@/lib/api/wallet";
import { usePersonDesktopAlerts } from "@/lib/desktopAlerts";
import { say, sayCount, wordsMark } from "@/lib/words/say";

import { AccountMenu } from "./AccountMenu";
import { useOnlyOwnerAddsCredit } from "./addCredit";
import { BusinessName } from "./BusinessSwitch";
import { consoleHref } from "./ClientAnnouncements";
import { ClientFind } from "./ClientFind";
import { HelpMenu } from "./HelpMenu";
import { NewMenu } from "./NewMenu";
import { HOME } from "./_ui/copy";
import { TrialChip, trialLabels, trialView } from "./TrialBanner";

/**
 * Failures read red, things slowing down read amber, good news green and news blue, so a
 * glance down the bell's list sorts "done" from "needs you" before any title is read.
 */
const TONE: Record<Notification["tone"], NotificationItem["tone"]> = {
  info: "info",
  success: "success",
  warning: "warn",
  critical: "danger",
};

/**
 * THE BAR OVER EVERY SCREEN (founder, 26 Dec 2026: "more functional as well as minimal … proper
 * information"): whose console this is, one field that finds anything, one box with the calls and the
 * credit, New, Pip, help, the bell and the person. Nothing in it is a box unless it is pressed or read as
 * one thing.
 */
export function ClientTopHeader({ slug, onMenuToggle }: { slug: string; onMenuToggle: () => void }) {
  return (
    // The header spans the window, over the sidebar too: the product's name stands over the
    // panel and the rest rides the same rail as the content below (`SHELL_RAIL_CLASS`).
    // On a phone the controls keep their size when the words are set larger, or they do not fit.
    <header {...{ [SHELL_BAR_ATTR]: "top" }} {...wordsMark()} className="max-sm:[--spacing:4px] sticky top-0 z-header flex h-14 shrink-0 items-center border-b border-line bg-surface">
      <FrameGuard part="desktop alerts">
        <DesktopAlerts />
      </FrameGuard>
      <div data-header-brand className="hidden w-[15.9375rem] shrink-0 items-center gap-3 px-[1.125rem] lg:flex">
        <BrandIcon size={36} />
        <div className="min-w-0 flex-1">
          <span className="block truncate text-body font-semibold leading-5 text-ink">{"WHYB Voice"}</span>
          <BusinessName slug={slug} />
        </div>
      </div>
      <div className="min-w-0 flex-1 px-3 sm:px-4 lg:px-8">
        <div className={`${SHELL_RAIL_CLASS} flex items-center justify-between gap-2 sm:gap-3`}>
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
            <span className="flex shrink-0 lg:hidden">
              <BrandIcon size={32} />
            </span>
            {/* On a phone the menu button gives way: the bar at the bottom has the same menu under
                "More". */}
            <button
              type="button"
              onClick={onMenuToggle}
              aria-label={say("Open navigation")}
              {...{ [ACCOUNT_TOUR_ATTR]: ACCOUNT_TOUR_MENU }}
              className="press flex size-9 shrink-0 items-center justify-center rounded-[10px] text-ink-muted hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:size-11 max-sm:[@media(min-height:501px)]:hidden lg:hidden"
            >
              <Menu className="size-4.75" />
            </button>
            <PhoneTitle slug={slug} />
            <div className="hidden min-w-0 sm:block xl:max-w-[28.75rem] xl:flex-1">
              <ClientFind slug={slug} />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-0.5 sm:gap-2.5">
            <StatusBox slug={slug} />
            <span className="hidden sm:flex">
              <NewMenu slug={slug} />
            </span>
            {/* The screen assistant, in the bar rather than floating over the page. Inside
                `ClientRealmProvider` (it reads the realm session, view-as included); its panel opens
                under this bar. On a phone the bar at the foot opens it. */}
            <FrameGuard part="Pip">
              <ClientCopilotDock placement="header" />
            </FrameGuard>
            <span className="flex items-center sm:hidden">
              <ClientFind slug={slug} keys={false} />
            </span>
            <div className="flex items-center gap-0.5">
              <span className="hidden sm:flex">
                <HelpMenu slug={slug} />
              </span>
              <FrameGuard
                part="bell"
                fallback={(retry) => (
                  <NotificationCenter
                    heading={say("Notifications")}
                    label={say("Notifications: we could not check for new items. Open to try again.")}
                    state="error"
                    onRetry={retry}
                    items={[]}
                  />
                )}
              >
                <NotificationBell slug={slug} />
              </FrameGuard>
            </div>
            <FrameGuard part="account menu">
              <AccountMenu slug={slug} />
            </FrameGuard>
          </div>
        </div>
      </div>
    </header>
  );
}

/** Calls and credit in one outline. Each part draws nothing when it has nothing to say, and then so does the box. */
function StatusBox({ slug }: { slug: string }) {
  return (
    <div className="hidden h-9.5 shrink-0 items-stretch divide-x divide-line overflow-hidden rounded-[10px] border border-line empty:hidden sm:flex">
      <FrameGuard part="live calls">
        <LiveCallsPill slug={slug} />
      </FrameGuard>
      {/* While a trial runs (or a test-calls trial has run out unpaid) the trial stands in for the
          credit: the trial is what the balance means then. */}
      <FrameGuard part="trial chip">
        <TrialChip slug={slug} />
      </FrameGuard>
      <FrameGuard part="credit chip">
        <CreditChip slug={slug} />
      </FrameGuard>
    </div>
  );
}

/**
 * On a phone, where the box has no room: the business, and under its name the one thing worth knowing
 * now. Credit that is about to stop calls comes first, then the trial, then the calls.
 */
function PhoneTitle({ slug }: { slug: string }) {
  const { session, href } = useClientRealm();
  const name = useMe(session).data?.organization?.name;
  const wallet = useWallet(session).data;
  const now = useLiveNow(slug);
  const state = wallet && trialView(wallet) === null ? walletState(wallet) : undefined;
  const trial = trialView(wallet);
  const line =
    wallet && (state === "low" || state === "stopped")
      ? {
          words: state === "stopped" ? say("Calls stopped") : shortBalance(wallet),
          label: state === "stopped" ? say("Calls stopped") : creditLeftPhrase(wallet),
          href: href(`/c/${slug}/billing?tab=credits`),
          dot: NOTICE_DOT[state === "stopped" ? "stop" : "warn"],
        }
      : trial !== null
        ? {
            words: trial.kind === "ended" ? say("Trial ended") : say("Trial, {long} left", { long: trialLabels(trial.trial).long }),
            label: trial.kind === "ended" ? say("Free trial ended") : say("Free trial: {full}", { full: trialLabels(trial.trial).full }),
            href: href(`/c/${slug}/billing?tab=credits`),
            dot: trial.kind === "ended" ? NOTICE_DOT.warn : "bg-(--place)",
          }
        : now.words !== null
          ? { words: now.words, label: now.label, href: now.href, dot: now.live ? "bg-brand" : "bg-ink-faint" }
          : null;
  const title = <span className="block truncate text-body font-semibold leading-5 text-ink">{name ?? "WHYB Voice"}</span>;
  if (line === null) return <span className="min-w-0 sm:hidden">{title}</span>;
  return (
    <Link
      href={line.href}
      aria-label={`${name ?? "WHYB Voice"}. ${line.label}`}
      className="flex min-h-11 min-w-0 flex-col justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:hidden"
    >
      {title}
      <span className="flex min-w-0 items-center gap-1.5 text-meta leading-4 text-ink-muted">
        <span aria-hidden data-place="evening" className={`size-[7px] shrink-0 rounded-full ${line.dot}`} />
        <span className="truncate">{line.words}</span>
      </span>
    </Link>
  );
}

/**
 * New attention items also become desktop notifications, once turned on in Alerts, for the rows this
 * person left on (D-1048). Draws nothing.
 */
function DesktopAlerts() {
  const { session, href } = useClientRealm();
  usePersonDesktopAlerts(session, href);
  return null;
}

/**
 * The bell: the account's one feed of what needs attention and what we announced, newest
 * first (`/v1/notifications`), with this person's unread count as the badge.
 *
 * Closing it records what was shown as seen. A failed mark costs nothing but the badge staying up, so it is not
 * raised as an error; a failed READ is said on the bell (warn dot, words in its name),
 * never drawn as an all-clear.
 */
function NotificationBell({ slug }: { slug: string }) {
  const { session, href } = useClientRealm();
  const feed = useNotifications(session, BELL_ROWS);
  const markSeen = useMarkNotificationsSeen(session);
  const markFeedback = useActionFeedback(markSeen, { errorDisplay: "inline-only" });
  // Recording "seen" is a write (`leads:write`); a session without it, such as an operator
  // viewing the account, only reads the bell.
  const mayMark = useOwnAccess(session, "leads:write", say("mark notifications read")).allowed;
  const data = feed.data;
  const unread = data?.unread;
  const attentionShown = data?.items.filter((item) => item.source === "attention").length ?? 0;
  const newest = data?.items[0]?.occurred_at;
  // Marked on CLOSE, through the newest item that was on screen when it opened: the rows
  // keep their "new" look while they are being read, and anything that arrived meanwhile
  // stays unread.
  const shownThrough = useRef<string | undefined>(undefined);

  return (
    <NotificationCenter
      heading={say("Notifications")}
      label={
        feed.error != null
          ? say("Notifications: we could not check for new items. Open to try again.")
          : unread !== undefined && unread > 0
            ? say("Notifications: {unread} unread", { unread: formatCount(unread) })
            : say("Notifications")
      }
      title={feed.error != null ? say("We could not check for new items. Open to try again.") : undefined}
      state={feed.error != null && !data ? "error" : data ? "ready" : "loading"}
      partial={feed.error != null && data !== undefined}
      count={unread}
      onRetry={() => void feed.refetch()}
      onOpenChange={(open) => {
        if (open) {
          shownThrough.current = unread !== undefined && unread > 0 ? newest : undefined;
          return;
        }
        if (shownThrough.current && mayMark) markFeedback.run(shownThrough.current);
        shownThrough.current = undefined;
      }}
      emptyText={say("Nothing new.")}
      items={(data?.items ?? []).map((item) => ({
        id: `${item.source}-${item.id}`,
        title: item.title,
        detail: item.detail ?? undefined,
        at: item.occurred_at,
        href: item.href ? consoleHref(item.href, slug, href) : null,
        tone: TONE[item.tone],
        unread: item.unread,
      }))}
      shortfall={
        data && data.attention_total > attentionShown
          ? sayCount(data.attention_total, "{attentionTotal} needs attention in all.", "{attentionTotal} need attention in all.", { attentionTotal: formatCountOf(data.attention_total, "thing") })
          : undefined
      }
      seeAll={
        data && data.items.length === 0 && data.attention_total === 0
          ? undefined
          : { href: href(`/c/${slug}/attention`), label: say("Open everything that needs you") }
      }
    />
  );
}

/**
 * The credit chip's phone twin: the bar has no room for the chip under `sm`, so on a phone
 * the same warning is a notice at the head of the page, one line and one button, on every screen but
 * the dashboard, whose "Next steps" already says it with the same button, and Billing, whose
 * balance and own Add credit stand right under it.
 */
export function CreditStrip({ slug }: { slug: string }) {
  const pathname = usePathname();
  const { session, href } = useClientRealm();
  const wallet = useWallet(session);
  const askOwner = useOnlyOwnerAddsCredit(session);
  // Not by a class: the notices are counted by what is drawn (`ShellNotices`).
  const phone = useMediaQuery("(max-width: 639px)");
  if (!phone || pathname === `/c/${slug}` || pathname === `/c/${slug}/billing`) return null;
  if (!wallet.data) return null;
  if (trialView(wallet.data) !== null) return null;
  const state = walletState(wallet.data);
  if (state !== "low" && state !== "stopped") return null;
  const stopped = state === "stopped";
  const left = wallet.data.minutes_left?.length ? shortBalance(wallet.data) : null;
  return (
      <NoticePill
        icon={WalletIcon}
        tone={stopped ? "stop" : "look"}
        title={stopped ? HOME.creditOut : (left ?? HOME.creditLow)}
        brief={stopped ? HOME.creditStopped : left ? HOME.creditLow : undefined}
        details={
          <>
            <p className="font-semibold text-ink">{stopped ? HOME.creditStopped : HOME.creditLow}</p>
            {stopped ? null : <p className="mt-0.5">{runwaySentence(wallet.data.runway)}.</p>}
            {askOwner ? <p className="mt-0.5">{HOME.creditOwner}</p> : null}
          </>
        }
        action={askOwner ? undefined : { href: href(`/c/${slug}/billing?tab=credits`), label: HOME.creditAction }}
      />
  );
}

/**
 * The credit part of the box: what is left, for those who may see money; amber when it is about to stop
 * calls and red when it has, for everybody. Words carry the state, the colour only repeats them. Not on a
 * phone: `PhoneTitle` and `CreditStrip` say it there.
 */
function CreditChip({ slug }: { slug: string }) {
  const { session, href } = useClientRealm();
  const wallet = useWallet(session);
  const billing = useWriteAccess(session, "billing:read", say("see what calls cost")).allowed;
  const askOwner = useOnlyOwnerAddsCredit(session);
  if (!wallet.data) return null;
  if (trialView(wallet.data) !== null) return null;
  const state = walletState(wallet.data);
  if (state === "not-prepaid") return null;
  if (state !== "low" && state !== "stopped") {
    if (!billing) return null;
    return (
      <Link
        href={href(`/c/${slug}/billing`)}
        aria-label={minutesLeftPhrase(wallet.data) ?? say("{balance} left", { balance: formatINR(wallet.data.balance_inr) })}
        title={minutesLeftPhrase(wallet.data) ?? undefined}
        className={`${BAR_STATUS} text-ink`}
      >
        <WalletIcon aria-hidden className="size-4 text-ink-muted" />
        {shortBalance(wallet.data)}
      </Link>
    );
  }
  const stopped = state === "stopped";
  const text = stopped ? say("Calls stopped") : creditLeftPhrase(wallet.data);
  return (
    <Link
      href={href(`/c/${slug}/billing?tab=credits`)}
      aria-label={`${text}. ${askOwner ? HOME.creditOwner : HOME.creditAction}`}
      title={askOwner ? HOME.creditOwner : undefined}
      className={`${BAR_STATUS} ${stopped ? "bg-danger-soft text-danger hover:bg-danger-soft" : "bg-warn-soft text-warn hover:bg-warn-soft"}`}
    >
      <WalletIcon aria-hidden className="size-4" />
      {stopped ? say("Calls stopped") : shortBalance(wallet.data)}
      {askOwner ? null : <span className="font-semibold text-brand-strong">{HOME.creditAction}</span>}
    </Link>
  );
}

/** "171 min left": the least that is left, because the voice chosen decides the rest. Rupees when no minutes may be quoted. */
function shortBalance(wallet: Wallet): string {
  const counts = wallet.minutes_left?.map((tier) => tier.minutes) ?? [];
  if (counts.length === 0) return formatINR(wallet.balance_inr);
  return say("{min} min left", { min: formatCount(Math.min(...counts)) });
}
