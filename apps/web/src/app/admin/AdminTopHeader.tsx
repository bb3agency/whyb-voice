"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BellRing, ChevronLeft, Menu, Plus } from "lucide-react";

import { adminAccess, useAdminAccess, useAdminMe } from "@/app/admin/access";
import { NotificationCenter, type NotificationItem } from "@/components/arc/notification-center";
import { Tooltip } from "@/components/arc/tooltip";
import { AdminCopilotDock } from "@/components/admin/adminCopilotDock";
import { SHELL_BAR_ATTR } from "@/components/copilot/useSheetFit";
import { BAR_STATUS } from "@/components/console/statusPill";
import { FrameGuard } from "@/components/frameGuard";
import { HeaderBrand } from "@/components/sidebarCollapse";
import { NOTICE_DOT, SHELL_RAIL_CLASS, formatCount } from "@/components/ui";
import { useHeldTenants, usePlatformState } from "@/lib/api/admin";
import { DEFAULT_WINDOW_DAYS, openCounts, useAlerts } from "@/lib/api/alerts";
import { callsStopped, useBalances } from "@/lib/api/balances";
import { callLinesPagePath, useOpenCallLineRequests } from "@/lib/api/callLines";
import { useWaitingMistakes, waitingMistakePath } from "@/lib/api/callMistakes";
import { waitBand, waitsOnUs } from "@/lib/api/holds";
import { useKycReviewQueue } from "@/lib/api/kycReview";

import { AdminAccountMenu } from "./AdminAccountMenu";
import { AdminCommandPalette } from "./AdminCommandPalette";
import { useClientOutOfView } from "./clientInBar";
import { CLIENT_REQUESTS_HREF, useClientRequestQueue } from "./clientRequestQueue";
import { useNewClient } from "./newClient";

/**
 * THE BAR OVER EVERY SCREEN, built like the client console's (`ClientTopHeader`) and sharing none of its
 * session code: which console this is, one field that finds a client or a page, one box with the calls
 * and the alerts, New client, Pip, the bell and the operator.
 *
 * "Operator console" stays in view on a computer whatever the menu does: it is the words that say which
 * of the two consoles this is. What says it without words is the operator's dark mark
 * (`ADMIN_REALM_MARK`), which is there on a phone too.
 */
export function AdminTopHeader({ onMenuToggle }: { onMenuToggle: () => void }) {
  const onClient = /^\/admin\/tenants\/[^/]+/.test(usePathname() ?? "");
  return (
    // The header spans the window, over the sidebar too; what it holds rides the same rail as the page
    // (`SHELL_RAIL_CLASS`). On a phone the controls keep their size when the words are set larger, or
    // they do not fit.
    <header {...{ [SHELL_BAR_ATTR]: "top" }} className="max-sm:[--spacing:4px] sticky top-0 z-header flex h-14 shrink-0 items-center border-b border-line bg-surface">
      <HeaderBrand title="WHYB Voice admin" subtitle="Operator console" />
      <div className="min-w-0 flex-1 px-3 sm:px-4 lg:px-8">
        <div className={`${SHELL_RAIL_CLASS} flex items-center justify-between gap-1 sm:gap-3`}>
          <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-3">
            {/* No product mark on a phone: this console has no bar at its foot, so its menu and Pip are
                both up here, and the mark is in the menu. */}
            <button
              type="button"
              onClick={onMenuToggle}
              aria-label="Open navigation"
              className="press flex size-9 shrink-0 items-center justify-center rounded-[10px] text-ink-muted hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:size-11 lg:hidden"
            >
              <Menu className="size-4.75" />
            </button>
            {onClient ? <BackToClients /> : <PhoneTitle />}
            {/* One of them at every width: each listens for Ctrl+K. */}
            <div className="shrink-0 xl:min-w-0 xl:max-w-[28.75rem] xl:flex-1">
              <AdminCommandPalette />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-0 sm:gap-2.5">
            <StatusBox />
            <span className="hidden sm:flex">
              <NewClientButton />
            </span>
            <FrameGuard part="Pip">
              <AdminCopilotDock />
            </FrameGuard>
            <FrameGuard
              part="bell"
              fallback={(retry) => (
                <NotificationCenter
                  heading="Waiting on us"
                  label="Waiting on us: some lists did not load"
                  state="error"
                  errorText="These lists did not load."
                  onRetry={retry}
                  items={[]}
                />
              )}
            >
              <AttentionBell />
            </FrameGuard>
            <FrameGuard part="account menu">
              <AdminAccountMenu />
            </FrameGuard>
          </div>
        </div>
      </div>
    </header>
  );
}

type Status = { words: string; label: string; href: string; tone: "ok" | "stop" | "unread" };

/**
 * Whether calls can go out: the platform's own switch, and a service every call needs that has run out.
 * Both are reads the strips under the bar already make.
 *
 * Null while nothing is known and for an account that may not read it; a read that failed says so. It
 * is never "running" by default.
 */
function useCallStatus(): Status | null {
  const may = useAdminAccess("ops:manage", "see the platform switches").allowed;
  const platform = usePlatformState({ enabled: may });
  const balances = useBalances(may);
  if (!may) return null;
  // Error before data: a halt made since the last answer must not stand under "running".
  if (platform.error)
    return {
      words: "Calls not checked",
      label: "Outgoing calls: could not check. Open Operations to try again.",
      href: "/admin/ops",
      tone: "unread",
    };
  if (!platform.data) return null;
  if (platform.data.outbound_halted)
    return { words: "Calls halted", label: "Outgoing calls are halted for every client. Open Operations.", href: "/admin/ops", tone: "stop" };
  const stopped = callsStopped(balances);
  if (stopped === "reading") return null;
  if (stopped === "stopped")
    return { words: "Calls stopped", label: "Calls have stopped. Open balances.", href: "/admin/balances", tone: "stop" };
  if (stopped === "unread")
    return {
      words: "Calls not checked",
      label: "Whether a service has stopped calls: could not check. Open balances to try again.",
      href: "/admin/balances",
      tone: "unread",
    };
  return { words: "Calls running", label: "Outgoing calls are running. Open Operations.", href: "/admin/ops", tone: "ok" };
}

/** The alarms that ask for somebody. "Noted" ones ask nothing, so they are not in the number. */
function useAlertStatus(): Status | null {
  const may = useAdminAccess("ops:manage", "read the platform's alerts").allowed;
  const alerts = useAlerts(DEFAULT_WINDOW_DAYS, may);
  const href = "/admin/ops/alerts";
  if (!may) return null;
  const counted = alerts.error || !alerts.data?.open_by_severity ? null : openCounts(alerts.data);
  if (counted === null)
    return alerts.isPending
      ? null
      : { words: "Alerts not checked", label: "Alerts: could not check. Open Alerts to try again.", href, tone: "unread" };
  const open = counted.filter((each) => each.severity !== "record").reduce((sum, each) => sum + each.total, 0);
  if (open === 0) return { words: "No alerts", label: "No open alerts", href, tone: "ok" };
  const words = `${formatCount(open)} ${open === 1 ? "alert" : "alerts"}`;
  return { words, label: `${words} open`, href, tone: "stop" };
}

const PART: Record<Status["tone"], string> = {
  ok: "text-ink",
  stop: "bg-danger-soft text-danger hover:bg-danger-soft",
  unread: "bg-warn-soft text-warn hover:bg-warn-soft",
};

/** The calls and the alerts in one outline. Each part draws nothing while it has nothing to say, and then so does the box. */
function StatusBox() {
  return (
    <div className="hidden h-9.5 shrink-0 items-stretch divide-x divide-line overflow-hidden rounded-[10px] border border-line empty:hidden sm:flex">
      <FrameGuard part="calls">
        <CallsPart />
      </FrameGuard>
      <FrameGuard part="alerts">
        <AlertsPart />
      </FrameGuard>
    </div>
  );
}

function CallsPart() {
  const calls = useCallStatus();
  if (calls === null) return null;
  return (
    <Link href={calls.href} aria-label={calls.label} title={calls.label} className={`${BAR_STATUS} ${PART[calls.tone]}`}>
      <span aria-hidden className={`size-2 rounded-full ${DOT[calls.tone]}`} />
      {calls.words}
    </Link>
  );
}

const DOT: Record<Status["tone"], string> = {
  ok: `${NOTICE_DOT.ok} ring-[3px] ring-brand-soft`,
  stop: NOTICE_DOT.stop,
  unread: NOTICE_DOT.warn,
};

function AlertsPart() {
  const alerts = useAlertStatus();
  if (alerts === null) return null;
  return (
    <Link href={alerts.href} aria-label={alerts.label} title={alerts.label} className={`${BAR_STATUS} ${PART[alerts.tone]}`}>
      <BellRing aria-hidden className={`size-4 ${alerts.tone === "ok" ? "text-ink-muted" : ""}`} />
      <span className="tabular-nums">{alerts.words}</span>
    </Link>
  );
}

/**
 * On a phone, where the box has no room: which console this is, and under it the one thing worth knowing
 * now. Calls that cannot go out come first, then the alerts, then that calls run. The narrowest phones
 * have room for one of the two, and there it is the state, on two lines.
 */
function PhoneTitle() {
  const calls = useCallStatus();
  const alerts = useAlertStatus();
  const line =
    calls && calls.tone !== "ok" ? calls : alerts && alerts.tone !== "ok" ? alerts : (calls ?? alerts);
  const name = "Operator console";
  if (line === null) return <span className="min-w-0 flex-1 truncate text-body font-semibold text-ink sm:hidden">{name}</span>;
  return (
    <Link
      href={line.href}
      aria-label={`${name}. ${line.label}`}
      className="flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:hidden"
    >
      <span className="block truncate text-body font-semibold leading-5 text-ink max-[23rem]:hidden">{name}</span>
      <span className="flex min-w-0 items-center gap-1.5 text-meta leading-4 text-ink-muted">
        <span aria-hidden className={`size-[7px] shrink-0 rounded-full ${NOTICE_DOT[line.tone === "ok" ? "ok" : line.tone === "stop" ? "stop" : "warn"]}`} />
        <span className="min-w-0 truncate max-[23rem]:whitespace-normal">{line.words}</span>
      </span>
    </Link>
  );
}

/**
 * The way back from one client's pages while the menu is a drawer. On a computer the menu's lit entry is
 * that way back, and the client's own name is the page's `h1` (`tenants/[tenantId]/layout.tsx`).
 *
 * On a phone the name takes the word's place once that heading is scrolled away, or nothing on the
 * screen says whose money is being read. A screen reader has the heading, so it is not told again.
 */
function BackToClients() {
  const client = useClientOutOfView();
  return (
    <nav aria-label="Breadcrumb" className="min-w-0 max-sm:flex max-sm:flex-1 max-sm:items-center lg:hidden">
      <Link
        href="/admin"
        className={`inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md pr-1.5 text-body max-[23rem]:min-w-11 max-[23rem]:justify-center font-semibold text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:min-h-11 ${client ? "max-sm:min-w-11 max-sm:justify-center max-sm:pr-0" : ""}`}
      >
        <ChevronLeft aria-hidden className="size-4.75 shrink-0" />
        {/* The narrowest phones have no room for the word beside the tools. */}
        <span className={client ? "max-sm:sr-only" : "max-[23rem]:sr-only"}>Clients</span>
      </Link>
      {client ? (
        <span aria-hidden className="line-clamp-2 min-w-0 text-meta font-semibold leading-4 text-ink [overflow-wrap:anywhere] sm:hidden">
          {client}
        </span>
      ) : null}
    </nav>
  );
}

const NEW_CLIENT =
  "press inline-flex h-9 items-center gap-1.5 rounded-[10px] pl-2.5 pr-3 text-body font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 max-lg:w-9 max-lg:justify-center max-lg:px-0 touch:h-11 max-lg:touch:w-11";

/** Closed with its reason for an account that may not, as in the menu; live while that is not known. */
function NewClientButton() {
  const { href, refused, reason } = useNewClient();
  const inside = (
    <>
      <Plus aria-hidden className="size-4" />
      <span className="max-lg:hidden">New client</span>
    </>
  );
  if (refused)
    return (
      <Tooltip content={reason} side="bottom" at="once" opensOnPress>
        <button type="button" aria-disabled="true" aria-label="New client" className={`${NEW_CLIENT} cursor-default bg-ink/[0.06] text-ink-faint`}>
          {inside}
        </button>
      </Tooltip>
    );
  return (
    <Link href={href} aria-label="New client" className={`${NEW_CLIENT} bg-brand-strong text-white hover:bg-brand-deep`}>
      {inside}
    </Link>
  );
}

/**
 * The header's bell: everything waiting on an operator, one number, one list.
 *
 * Five queues feed it: held accounts (`admin/holds.py`), clients asking for more calls at
 * once (`tenancy/call_line_requests`, one row per client, linking to its control), call mistakes the
 * healer could not settle (`agents/mistakes_waiting`, one row each, D-1224), what else clients
 * asked us for (`clientRequestQueue`, one row per request, D-1225), and
 * identity checks waiting for a reviewer (`compliance/kyc_admin_routes.kyc_review_queue`).
 * All are things nobody opens unprompted, which is why they belong in shell chrome rather
 * than only in the sidebar.
 * Each reuses its screen's query key, so the bell adds no request of its own.
 *
 * "We do not know" is never shown as "none" (§52): a queue whose read failed marks the
 * badge `?` and says so in its row, and the badge counts only queues that answered. The
 * identity queue is not asked at all for an operator without `admin:tenants`, since that
 * request could only be refused.
 */
function AttentionBell() {
  const me = useAdminMe();
  const mayReview = adminAccess(me, "admin:tenants", "open the identity review queue").allowed;
  const held = useHeldTenants();
  const reviews = useKycReviewQueue({ enabled: mayReview });
  const lineRequests = useOpenCallLineRequests();
  const asked = useClientRequestQueue(mayReview);
  const mayOps = adminAccess(me, "ops:manage", "decide about call mistakes").allowed;
  const mistakes = useWaitingMistakes(mayOps);

  const queues: AttentionQueue[] = [
    {
      label: "Held accounts",
      href: "/admin/holds",
      count: held.data?.filter(waitsOnUs).length,
      late: held.data?.some((account) => waitsOnUs(account) && isLate(account.signed_up_at)),
      failed: held.error != null,
    },
    {
      label: "Requests for more call lines",
      href: null,
      count: lineRequests.data?.length,
      failed: lineRequests.error != null,
    },
    ...(mayOps
      ? [
          {
            label: "Call mistakes to decide",
            href: "/admin/ops/call-mistakes",
            count: mistakes.data?.length,
            failed: mistakes.error != null,
          },
        ]
      : []),
    ...(mayReview
      ? [
          asked.queue,
          {
            label: "Identity checks to review",
            href: "/admin/kyc-reviews",
            count: reviews.data?.length,
            late: reviews.data?.some((review) => isLate(review.submitted_at)),
            failed: reviews.error != null,
          },
        ]
      : []),
  ];
  const failed = queues.some((q) => q.failed);
  const allFailed = queues.every((q) => q.failed);
  // A badge is a claim about every queue, so it waits until each one has answered (or
  // failed, which the warn dot says) rather than showing a partial sum as the total.
  const settled = queues.every((q) => q.failed || q.count !== undefined);
  const total = queues.reduce((sum, q) => sum + (q.count ?? 0), 0);
  const answered = queues.some((q) => q.count !== undefined);

  return (
    <NotificationCenter
      heading="Waiting on us"
      label={
        failed
          ? "Waiting on us: some lists did not load"
          : settled && total > 0
            ? `Waiting on us: ${total}`
            : "Waiting on us"
      }
      state={allFailed ? "error" : answered || failed ? "ready" : "loading"}
      errorText="These lists did not load."
      onRetry={() => {
        void held.refetch();
        void lineRequests.refetch();
        if (mayOps) void mistakes.refetch();
        if (mayReview) void reviews.refetch();
        if (mayReview) asked.refetch();
      }}
      partial={failed && !allFailed}
      count={settled ? total : undefined}
      items={queues.flatMap<NotificationItem>((queue) =>
        // A client asking for more lines is one row each, whose link opens that client's
        // control at the number asked for: the operator acts from the bell, not a list.
        queue.href === CLIENT_REQUESTS_HREF && asked.rows && asked.rows.length > 0
          ? asked.rows
          : queue.href === null && lineRequests.data && lineRequests.data.length > 0
          ? lineRequests.data.map((ask) => ({
              id: `call-lines:${ask.tenant_id}`,
              title: `${ask.name} wants ${ask.wanted_lines ?? "more"} call ${ask.wanted_lines === 1 ? "line" : "lines"} (had ${ask.lines_at_request})`,
              href: callLinesPagePath(ask.tenant_id),
              tone: isLate(ask.created_at) ? "danger" : "warn",
              at: ask.created_at,
            }))
          : queue.href === "/admin/ops/call-mistakes" && mistakes.data && mistakes.data.length > 0
            ? mistakes.data.map((mistake) => ({
                id: `call-mistake:${mistake.id}`,
                title: `“${mistake.label}” is not fixed`,
                detail:
                  mistake.where === "decide"
                    ? "Every automatic fix was tried. Decide what to do."
                    : `Its opening causes it${mistake.client_name ? `, at ${mistake.client_name}` : ""}.`,
                href: waitingMistakePath(mistake),
                tone: "warn",
                at: mistake.since,
              }))
            : [
              {
                id: queue.href ?? queue.label,
                title: queue.label,
                href: queue.href,
                tone: queue.late
                  ? "danger"
                  : queue.failed || queue.count
                    ? "warn"
                    : "default",
                meta: queue.failed
                  ? "Could not read"
                  : queue.count === undefined
                    ? "…"
                    : queue.count === 0
                      ? "None"
                      : `${queue.count} waiting`,
              },
            ],
      )}
    />
  );
}

interface AttentionQueue {
  label: string;
  /** Null for a queue with no page of its own; its rows link to each client instead. */
  href: string | null;
  /** `undefined` until the queue answers. Never coalesced to 0: see `AttentionBell`. */
  count: number | undefined;
  /** Somebody in it has waited past the point `lib/api/holds` calls a breach. */
  late?: boolean;
  failed: boolean;
}

/** Red is kept for these: a red dot on everything that waits makes nothing stand out. */
function isLate(since: string | null): boolean {
  return since !== null && waitBand(since) === "stop";
}
