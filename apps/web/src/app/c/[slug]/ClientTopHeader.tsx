"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";
import { Menu } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { NotificationCenter, type NotificationItem } from "@/components/arc/notification-center";
import { ClientCopilotDock } from "@/components/copilot/CopilotDock";
import { BrandIcon } from "@/components/brand";
import { LIVE_STATUS, LIVE_PAGE, LiveCallsPill } from "@/components/console/liveCalls";
import { FrameGuard } from "@/components/frameGuard";
import { PhoneViewButton } from "@/components/MobilePreview";
import { BAR_STATUS } from "@/components/console/statusPill";
import { HeaderBrand } from "@/components/sidebarCollapse";
import {
  NOTICE_DOT,
  PRIMARY_BUTTON_SM,
  SECONDARY_BUTTON_SM,
  SHELL_RAIL_CLASS,
  SITE_STRIP,
  formatCount,
  formatCountOf,
  formatINR,
} from "@/components/ui";
import { ACCOUNT_TOUR_ATTR, ACCOUNT_TOUR_MENU } from "@/lib/accountTour";
import { useAttention } from "@/lib/api/attention";
import { useCalls, useWriteAccess } from "@/lib/api/hooks";
import {
  BELL_ROWS,
  useMarkNotificationsSeen,
  useNotifications,
  type Notification,
} from "@/lib/api/notifications";
import { useClientRealm } from "@/lib/api/session";
import { creditLeftPhrase, minutesLeftPhrase, useWallet, walletState, type Wallet } from "@/lib/api/wallet";
import { useLeadNouns } from "@/lib/businessCapabilities";
import { clientPageTitle } from "@/lib/clientPageTitle";
import { usePersonDesktopAlerts } from "@/lib/desktopAlerts";
import { useLook } from "@/lib/look";

import { useOnlyOwnerAddsCredit } from "./addCredit";
import { consoleHref } from "./ClientAnnouncements";
import { ClientFind } from "./ClientFind";
import { HelpMenu } from "./HelpMenu";
import { HOME } from "./_ui/copy";
import { TrialChip, trialView } from "./TrialBanner";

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

export function ClientTopHeader({ slug, onMenuToggle }: { slug: string; onMenuToggle: () => void }) {
  const pathname = usePathname();
  const title = clientPageTitle(slug, pathname, useLeadNouns());
  // Under the WHYB look the page says its own name (`ClientPageTop`). Beside the live calls, the
  // trial and the bell the bar had about 90px left for it at 1440px.
  const look = useLook();

  return (
    // The header spans the window, over the sidebar too: the product's name stands over the
    // panel and the rest rides the same rail as the content below (`SHELL_RAIL_CLASS`).
    // On a phone the controls keep their size when the words are set larger, or five of them do not fit.
    // The trial's words take the room of one more: the live calls give way to them first, then Pip,
    // which the bar at the foot has.
    <header className={`group/bar @container max-sm:[--spacing:4px] sticky top-0 z-header flex ${look ? "h-14" : "h-[72px]"} shrink-0 items-center border-b border-line bg-surface`}>
      <FrameGuard part="desktop alerts">
        <DesktopAlerts />
      </FrameGuard>
      <HeaderBrand title="WHYB Voice" subtitle="AI agents" />
      <div className="min-w-0 flex-1 px-4 lg:px-8">
        <div className={`${SHELL_RAIL_CLASS} flex items-center justify-between gap-2 sm:gap-3`}>
          {/* `shrink-0` until the Find box has words to give up: the bar's right side grows with a live
              call and low credit, and squeezed this side to nothing, drawing one over the other. */}
          <div className={`flex items-center gap-1.5 sm:gap-3 ${look ? "min-w-0 max-xl:shrink-0" : "min-w-0 sm:shrink-0"}`}>
            {look ? (
              <span className="flex sm:hidden">
                <BrandIcon size={32} />
              </span>
            ) : null}
            <button
              type="button"
              onClick={onMenuToggle}
              aria-label="Open navigation"
              {...{ [ACCOUNT_TOUR_ATTR]: ACCOUNT_TOUR_MENU }}
              className="press flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-ink-muted hover:bg-ink/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:h-11 touch:w-11 max-sm:[@media(min-height:501px)]:hidden lg:hidden dark:hover:bg-white/5"
            >
              <Menu className="h-5 w-5" />
            </button>
            {/* On a phone the menu button gives way: the bar at the bottom has the same menu under
                "More". The old look's title is a step down there, and allowed a second line. */}
            {look ? (
              <ClientFind slug={slug} compact />
            ) : (
              <h1 className="line-clamp-2 text-heading text-ink max-[22rem]:text-body max-[22rem]:font-semibold [overflow-wrap:anywhere] sm:line-clamp-1 sm:text-title">{title}</h1>
            )}
          </div>

          <div className={`flex items-center gap-1.5 sm:gap-2 ${look ? "shrink-0 lg:gap-3" : "shrink-0 sm:min-w-0 sm:shrink lg:gap-1 xl:gap-3 *:shrink-0"}`}>
            {/* Find a person, call or screen (W7.4): Ctrl/Cmd+K, an icon on a phone. */}
            {look ? null : <ClientFind slug={slug} compact />}
            {/* Calls in progress now, from the existing 20-second call poll. Renders
                nothing unless at least one call is live. */}
            <span className="contents *:shrink-0 group-has-[[data-trial]]/bar:@max-[22rem]:hidden">
              <FrameGuard part="live calls">
                <LiveCallsPill slug={slug} compact />
              </FrameGuard>
            </span>
            {/* While a trial runs (or a test-calls trial has run out unpaid) the trial chip
                stands in for the credit chip: the trial is what the balance means then. */}
            <FrameGuard part="trial chip">
              <TrialChip slug={slug} />
            </FrameGuard>
            <FrameGuard part="credit chip">
              <CreditChip slug={slug} />
            </FrameGuard>
            {/* The page as a phone shows it, from 1024px up only (global rule 13). */}
            <PhoneViewButton />
            {/* Help (W12.3): from `sm` up; on a phone the same help is a row in the menu. */}
            <span className="hidden sm:flex">
              <HelpMenu slug={slug} />
            </span>
            <FrameGuard
              part="bell"
              fallback={(retry) => (
                <NotificationCenter
                  heading="Notifications"
                  label="Notifications: we could not check for new items. Open to try again."
                  state="error"
                  onRetry={retry}
                  items={[]}
                />
              )}
            >
              <NotificationBell slug={slug} />
            </FrameGuard>
            {/* The screen assistant, in the bar rather than floating over the page: a floating
                button sat on top of whatever filled the bottom-right corner. Inside
                \`ClientRealmProvider\` (it reads the realm session, view-as included); its panel opens
                under this bar. */}
            <span className="contents *:shrink-0 group-has-[[data-trial]]/bar:@max-[16rem]:hidden">
              <FrameGuard part="Pip">
                <ClientCopilotDock placement="header" />
              </FrameGuard>
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}

/**
 * New attention items also become desktop notifications, once turned on in Alerts, for the rows this
 * person left on (D-1048). Draws nothing.
 */
function DesktopAlerts() {
  const { session, href } = useClientRealm();
  const attention = useAttention(session);
  usePersonDesktopAlerts(session, attention.data, href);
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
  const mayMark = useWriteAccess(session, "leads:write", "mark notifications read").allowed;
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
      heading="Notifications"
      label={
        feed.error != null
          ? "Notifications: we could not check for new items. Open to try again."
          : unread !== undefined && unread > 0
            ? `Notifications: ${formatCount(unread)} unread`
            : "Notifications"
      }
      title={feed.error != null ? "We could not check for new items. Open to try again." : undefined}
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
      emptyText="Nothing new."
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
          ? `${formatCountOf(data.attention_total, "thing")} need${data.attention_total === 1 ? "s" : ""} attention in all.`
          : undefined
      }
      seeAll={
        data && data.items.length === 0 && data.attention_total === 0
          ? undefined
          : { href: href(`/c/${slug}/attention`), label: "Open everything that needs you" }
      }
    />
  );
}

/**
 * The credit chip's phone twin: the bar has no room for the chip under `sm`, so on a phone
 * the same warning is a strip under the bar, one line and one button, on every screen but
 * the dashboard, whose "Next steps" already says it with the same button, and Billing, whose
 * balance and own Add credit stand right under it.
 */
export function CreditStrip({ slug }: { slug: string }) {
  const pathname = usePathname();
  const { session, href } = useClientRealm();
  const wallet = useWallet(session);
  const askOwner = useOnlyOwnerAddsCredit(session);
  if (pathname === `/c/${slug}` || pathname === `/c/${slug}/billing`) return null;
  if (!wallet.data) return null;
  if (trialView(wallet.data) !== null) return null;
  const state = walletState(wallet.data);
  if (state !== "low" && state !== "stopped") return null;
  const stopped = state === "stopped";
  return (
    <div
      role="status"
      // One line beside a taller button stands level with it; two lines start at the top.
      className={`${SITE_STRIP} sm:hidden ${askOwner ? "" : "items-center!"}`}
    >
      <span aria-hidden className={`${askOwner ? "mt-1.5" : ""} h-2 w-2 shrink-0 rounded-full ${NOTICE_DOT[stopped ? "stop" : "warn"]}`} />
      <span className="min-w-0 flex-1 font-semibold">
        {stopped ? HOME.creditStopped : HOME.creditLow}
        {askOwner ? <span className="block font-normal text-ink-muted">{HOME.creditOwner}</span> : null}
      </span>
      {askOwner ? null : (
        <Link
          href={href(`/c/${slug}/billing?tab=credits`)}
          className={`${stopped ? PRIMARY_BUTTON_SM : SECONDARY_BUTTON_SM} shrink-0`}
        >
          {HOME.creditAction}
        </Link>
      )}
    </div>
  );
}

/**
 * Credit in the bar, ONLY when it is about to stop calls or already has: a healthy balance is
 * in the menu (`BalanceRow`), because in the bar it is usually not news. Words carry the state,
 * the warn colour only repeats them.
 */
function CreditChip({ slug }: { slug: string }) {
  const { session, href } = useClientRealm();
  const wallet = useWallet(session);
  // The campaigns bar, whose menu has no balance, shows the minutes left while calls run (W9.3).
  // Same query as the live pill.
  const live = useCalls(session, { status: LIVE_STATUS, limit: LIVE_PAGE });
  const billing = useWriteAccess(session, "billing:read", "see what calls cost").allowed;
  // Not on a phone: `CreditStrip` under the bar (on the dashboard, "Next steps") says it there with
  // the same button.
  const look = useLook() !== undefined;
  const askOwner = useOnlyOwnerAddsCredit(session);
  if (!wallet.data) return null;
  if (trialView(wallet.data) !== null) return null;
  const state = walletState(wallet.data);
  if (state !== "low" && state !== "stopped") {
    if (look) return null;
    // A failed live read is said by the live pill beside this ("couldn't check").
    if (live.isPending || live.isError) return null;
    const minutes = minutesLeftPhrase(wallet.data);
    if (!billing || !minutes || live.data.length === 0) return null;
    return (
      <Link
        href={href(`/c/${slug}/billing?tab=credits`)}
        aria-label={minutes}
        className={`${BAR_STATUS} max-sm:hidden text-ink`}
      >
        <ShortWhenTight titled words={minutes} short={shortBalance(wallet.data)} />
      </Link>
    );
  }
  const text = state === "stopped" ? "Calls stopped" : creditLeftPhrase(wallet.data);
  const short = state === "stopped" ? "Stopped" : shortBalance(wallet.data);
  return (
    <Link
      href={href(`/c/${slug}/billing?tab=credits`)}
      aria-label={`${text}. ${askOwner ? HOME.creditOwner : HOME.creditAction}`}
      title={askOwner ? HOME.creditOwner : undefined}
      className={`${BAR_STATUS} max-sm:hidden text-ink`}
    >
      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${NOTICE_DOT[state === "stopped" ? "stop" : "warn"]}`} />
      <ShortWhenTight titled={!look} words={text} short={short} />
      {askOwner ? null : <span className="text-brand-strong">{HOME.creditAction}</span>}
    </Link>
  );
}

/** "171 min left": the least that is left, because the voice chosen decides the rest. Rupees when no minutes may be quoted. */
function shortBalance(wallet: Wallet): string {
  const counts = wallet.minutes_left?.map((tier) => tier.minutes) ?? [];
  if (counts.length === 0) return formatINR(wallet.balance_inr);
  return `${formatCount(Math.min(...counts))} min left`;
}

/**
 * The figure alone where the whole phrase has no room: up to 1280px, and up to 1536px in a bar
 * that also holds the page's title (`titled`), where the phrase pushed the bell and Pip off the
 * screen's edge.
 */
function ShortWhenTight({ words, short, titled }: { words: string; short: string; titled: boolean }) {
  return (
    <>
      <span className={titled ? "max-2xl:hidden" : "max-xl:hidden"}>{words}</span>
      <span className={titled ? "2xl:hidden" : "xl:hidden"}>{short}</span>
    </>
  );
}
