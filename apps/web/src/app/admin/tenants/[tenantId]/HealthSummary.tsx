"use client";

import type { ReactNode } from "react";

import Link from "next/link";
import {
  CircleAlert,
  Gauge,
  PhoneIncoming,
  PhoneOff,
  PhoneOutgoing,
  Stethoscope,
  TrendingDown,
  Unplug,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { StatusPill } from "@/components/admin/kit";
import { AgentName } from "@/components/console/agentMark";
import { EmptyState } from "@/components/console/emptyState";
import { Metric, MetricRow } from "@/components/console/metric";
import { Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import {
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  StatusBadge,
  formatCount,
  formatCountOf,
  formatDuration,
  formatIST,
  type NoticeTone,
} from "@/components/ui";
import { useMargin, useTenantHealth, viewAsSession, type TenantSummary } from "@/lib/api/admin";
import {
  ON_TRIAL_LABEL,
  causeCta,
  causeHref,
  causeLabel,
  signalCopy,
  signalCount,
  signalLabel,
  signalStatus,
  type HealthSignal,
} from "@/lib/api/clientHealth";
import { useLineIncidents } from "@/lib/api/healer";
import { useCalls } from "@/lib/api/hooks";
import { viewAsHref } from "@/lib/api/session";
import { useAdminTenantWallet } from "@/lib/api/adminAccount";
import { lookup } from "@/lib/lookup";
import { formatPayableINR } from "@/lib/numberDisplay";

import { ClientRow } from "./clientRows";
import { recordPaymentHref } from "./credits/acts";
import { ROW } from "./tenantSections";

/** How many of the client's calls the summary lists. */
const RECENT_CALLS = 5;

/**
 * THE TOP OF A CLIENT'S PAGE (founder, 10 Oct 2026): is this account working, what is
 * wrong with it now, how long its credit lasts and its last few calls.
 *
 * Every figure is the server's own:
 * - what is wrong is `GET /v1/admin/client-health/{id}` — the board's judgement for this
 *   one account, so the two screens cannot disagree — plus the open line incidents the
 *   auto-healer recorded (`/v1/healer/incidents`) and a low or empty wallet;
 * - credit is the directory row's, and its runway in days the admin read of the wallet's; the
 *   minutes it buys are in the client's header;
 * - the calls are the client's own call list, read through the view-as session like every
 *   other client-scoped read on this page (D-22).
 *
 * The holds and the account state keep their own banners over the rows: their wording
 * is the gate's and is not repeated here.
 *
 * Pausing and recording a payment are LINKS to the screens that act, so each keeps its own
 * confirmation and step-up. Viewing as the client is in the header above every tab.
 */
function useHealthSummary(tenant: TenantSummary) {
  const health = useTenantHealth(tenant.id);
  const session = viewAsSession(tenant.slug);
  // The admin read, not the client's wallet route: that one refuses view-as.
  const wallet = useAdminTenantWallet(tenant.id);
  const incidents = useLineIncidents(session);
  const calls = useCalls(session, { limit: RECENT_CALLS });

  const prepaid = tenant.plan_tier !== "managed";
  // A free trial spends no credit, so an empty wallet is nothing to act on there.
  const lowCredit = prepaid && wallet.data?.is_low === true && health.data?.on_trial !== true;
  const outboundStopped = prepaid && wallet.data?.outbound_stopped === true;
  // Each count only from a read that ARRIVED (§52): an unanswered or failed read is not
  // "no incidents" and not "no failed calls", so it can never produce "nothing is wrong".
  const openIncidents = incidents.data === undefined ? null : incidents.data.open;
  const failedCalls =
    calls.data === undefined ? null : calls.data.filter((call) => call.status === "failed").length;
  const signals = health.data === undefined ? [] : health.data.signals;
  // A prepaid wallet that was not read cannot vouch for "credit is fine".
  const walletKnown = !prepaid || wallet.data !== undefined;
  const walletFailed = prepaid && wallet.isError;
  const nothingWrong =
    health.data !== undefined &&
    signals.length === 0 &&
    walletKnown &&
    !lowCredit &&
    openIncidents === 0 &&
    failedCalls === 0;
  return {
    health,
    wallet,
    incidents,
    calls,
    prepaid,
    lowCredit,
    outboundStopped,
    openIncidents,
    failedCalls,
    signals,
    walletFailed,
    nothingWrong,
  };
}

/** The four figures over the rows. */
export function OverviewFigures({ tenant }: { tenant: TenantSummary }) {
  const { wallet, prepaid } = useHealthSummary(tenant);
  const margin = useMargin(tenant.id);
  // Read gently: a malformed answer must not stop the figures beside it.
  const kept = typeof margin.data?.paid_margin_inr === "string" ? margin.data.paid_margin_inr : null;
  const losing = kept?.trim().startsWith("-") === true;
  const runway = prepaid ? (wallet.data?.runway?.days ?? null) : null;
  const overdrawn = tenant.credit_inr?.trim().startsWith("-") === true;
  return (
    <MetricRow className="gap-3! border-b-0 pb-0!">
      <Metric
        place="green"
        label="Credit left"
        value={creditFigure(tenant)}
        tone={overdrawn ? "danger" : "default"}
        hint={runway == null ? undefined : `About ${formatCountOf(runway, "day")} at the recent rate`}
      />
      <Metric
        place="sea"
        label="Calls, 7 days"
        value={formatCount(tenant.calls_7d)}
        hint={tenant.last_call_at ? `Last ${formatIST(tenant.last_call_at)}` : "None yet"}
      />
      <Metric
        place="garden"
        label="Live agents"
        value={
          <Link
            href={`/admin/tenants/${tenant.id}/agents`}
            aria-label={`${formatCount(tenant.live_agents)} live, open agents`}
            className="rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            {formatCount(tenant.live_agents)}
          </Link>
        }
        flashValue={String(tenant.live_agents)}
      />
      <Metric
        place="festival"
        label="Margin this month"
        // A loss is said in a word as well as in red.
        tone={losing ? "danger" : "default"}
        status={losing ? { tone: "stop", label: "Losing money" } : undefined}
        value={
          <Link
            href={`/admin/tenants/${tenant.id}/money#${ROW.month}`}
            aria-label={`Margin this month: ${kept === null ? "open it" : formatPayableINR(kept)}`}
            className="rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            {kept === null ? "—" : formatPayableINR(kept)}
          </Link>
        }
        flashValue={kept}
        hint={margin.isError ? "Did not load" : undefined}
      />
    </MetricRow>
  );
}

/**
 * What is wrong now, a row each. Said over the rows, because no row can say it: that nothing is, that
 * the health read has not answered, and the free trial, which is a state and not a fault.
 */
export function HealthLine({ tenant }: { tenant: TenantSummary }) {
  const { health, nothingWrong } = useHealthSummary(tenant);
  if (health.isLoading) {
    return (
      <Panel>
        <Skeleton rows={2} />
      </Panel>
    );
  }
  if (health.error || !health.data) {
    return (
      <Panel>
        {/* Never "nothing is wrong" from a read that did not arrive. */}
        <ProblemNotice
          what="This account's health did not load."
          error={health.error ?? new Error("No answer came back.")}
          onRetry={() => void health.refetch()}
        />
      </Panel>
    );
  }
  if (!health.data.on_trial && !nothingWrong) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-body text-ink-muted">
      {health.data.on_trial && (
        <p className="flex flex-wrap items-center gap-2">
          <StatusPill tone="info">{ON_TRIAL_LABEL}</StatusPill>
          Campaigns and live calls open once they add credit.
        </p>
      )}
      {nothingWrong && (
        <p className="flex items-center gap-2 text-ink">
          <span aria-hidden className="h-2 w-2 rounded-full bg-brand" />
          Nothing is wrong with this account right now.
        </p>
      )}
    </div>
  );
}

/** The signal the knowledge row already is, with the documents and the buttons that settle it. */
const KNOWLEDGE_SIGNAL = "knowledge_waiting";

/** Whether the health board says this client's knowledge waits on us. */
export function useKnowledgeWaits(tenant: TenantSummary): boolean {
  return useHealthSummary(tenant).signals.some((signal) => signal.rule === KNOWLEDGE_SIGNAL);
}

export function WrongRows({ tenant }: { tenant: TenantSummary }) {
  const { calls, incidents, signals, lowCredit, outboundStopped, walletFailed, openIncidents, failedCalls } =
    useHealthSummary(tenant);
  const asClient = viewAsHref(tenant.slug, "/calls");
  return (
    <>
      {signals
        .filter((signal) => signal.rule !== KNOWLEDGE_SIGNAL)
        .map((signal) => (
          <SignalRow key={signal.rule} signal={signal} tenant={tenant} />
        ))}
      {lowCredit && (
        <ProblemRow
          id="credit-low"
          icon={Wallet}
          stopped={outboundStopped}
          title={outboundStopped ? "Credit used up" : "Credit is low"}
          value={outboundStopped ? "Outgoing calls refused" : "Calls stop at zero"}
          href={recordPaymentHref(tenant.id)}
          cta="Record a payment"
        >
          {outboundStopped
            ? "Outgoing calls refused; callers hear an apology until credit is added."
            : "Below the low-balance line. Calls stop when it reaches zero."}
        </ProblemRow>
      )}
      {walletFailed && (
        <ProblemRow
          id="credit-unread"
          icon={Wallet}
          title="Credit did not load"
          value="Cannot tell if the wallet is low"
          href={`/admin/tenants/${tenant.id}/credits`}
          cta="Open credits"
        >
          Cannot tell if the wallet is low.
        </ProblemRow>
      )}
      {calls.isError && (
        <ProblemRow
          id="calls-unread"
          icon={PhoneOff}
          title="Recent calls did not load"
          value="Cannot tell if any failed"
          href={asClient}
          cta="Open calls as the client"
        >
          Cannot tell if any failed.
        </ProblemRow>
      )}
      {failedCalls !== null && failedCalls > 0 && (
        <ProblemRow
          id="calls-failed"
          icon={PhoneOff}
          title="Failed calls"
          value={`${failedCalls} of the last ${calls.data?.length ?? RECENT_CALLS} calls failed`}
          href={asClient}
          cta="Open calls as the client"
        >
          See the latest calls beside this; open one as the client for its detail.
        </ProblemRow>
      )}
      {incidents.isError && (
        <ProblemRow
          id="line-problems"
          icon={Stethoscope}
          title="Line problems"
          value="Did not load"
          href="/admin/ops/healer"
          cta="Open the auto-healer"
        >
          Line problems did not load. Cannot tell if the auto-healer found any.
        </ProblemRow>
      )}
      {openIncidents !== null && openIncidents > 0 && (
        <ProblemRow
          id="line-problems"
          icon={Stethoscope}
          title="Line problems"
          value={`${formatCount(openIncidents)} open`}
          href="/admin/ops/healer"
          cta="Auto-healer"
        >
          Recorded by the auto-healer in the last 30 days.
        </ProblemRow>
      )}
    </>
  );
}

/** How a finished call went, or that it is still on. */
function CallEnd({ status, seconds }: { status: string; seconds: number | null | undefined }) {
  if (status === "in_progress") return <StatusPill tone="ok">On now</StatusPill>;
  if (status === "completed" && seconds) return <StatusPill tone="neutral">{formatDuration(seconds)}</StatusPill>;
  return <StatusBadge value={status} kind="call" />;
}

export function LastCalls({ tenant }: { tenant: TenantSummary }) {
  const { calls } = useHealthSummary(tenant);
  return (
    <Panel className="p-0!">
      <div className="flex items-center justify-between gap-4 px-(--panel-x) py-2.5">
        <h2 className="text-body font-semibold text-ink">Latest calls</h2>
        <a href={viewAsHref(tenant.slug, "/calls")} className={TEXT_ACTION} aria-label="All calls, as the client">
          All
        </a>
      </div>
      <div className="border-t border-line">
        {calls.isLoading ? (
          <div className="px-(--panel-x) py-3">
            <Skeleton rows={3} />
          </div>
        ) : calls.error || !calls.data ? (
          <div className="px-(--panel-x) py-3">
            <ProblemNotice
              what="This client's calls did not load."
              error={calls.error ?? new Error("No answer came back.")}
              onRetry={() => void calls.refetch()}
            />
          </div>
        ) : calls.data.length === 0 ? (
          <EmptyState message="No calls yet." />
        ) : (
          <ul aria-label="Latest calls" className="divide-y divide-line">
            {calls.data.slice(0, RECENT_CALLS).map((call) => (
              // Hard rule 6 in spirit: the caller's number is not needed to judge whether
              // the account works, so it is not on this summary.
              <li key={call.id} className="relative flex min-h-11 items-center gap-x-3 px-(--panel-x) py-2 hover:bg-ink/[0.03]">
                {/* The whole row opens the call, in the client's own console. */}
                <a
                  href={viewAsHref(tenant.slug, `/calls/${call.id}`)}
                  aria-label={`Open the call of ${formatIST(call.started_at)}, ${call.agent_name ?? "Agent"}, as the client`}
                  className="min-w-0 rounded-sm after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand"
                >
                  <AgentName id={call.agent_id} name={call.agent_name ?? "Agent"} className="text-body text-ink" />
                </a>
                <span className="ml-auto flex shrink-0 items-center gap-1.5 whitespace-nowrap text-meta tabular-nums text-ink-muted">
                  {call.direction === "inbound" ? (
                    <PhoneIncoming role="img" aria-label="Incoming" className="size-3.5" />
                  ) : (
                    <PhoneOutgoing role="img" aria-label="Outgoing" className="size-3.5" />
                  )}
                  {formatIST(call.started_at)}
                </span>
                <CallEnd status={call.status} seconds={call.duration_s} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

/** What is left, as money: the minutes it buys are beside the client's name. */
function creditFigure(tenant: TenantSummary): string {
  if (tenant.plan_tier === "managed") return "Invoiced";
  return tenant.credit_inr == null ? "—" : formatPayableINR(tenant.credit_inr);
}

/**
 * The health board links a signal or a cause to "the account" when it has no narrower screen.
 * This page IS that account's overview, so such a link would reload the page the operator
 * is reading; it is left out and the line stays.
 */
function elsewhere(href: string, tenant: TenantSummary): string | null {
  return href.replace(/\/$/, "") === `/admin/tenants/${tenant.id}` ? null : href;
}

/** A signal's own sign and colour, by how bad it is. */
const SIGNAL_ICON: Record<string, LucideIcon> = {
  calls_stopped: TrendingDown,
  deliveries_failing: Unplug,
  spend_cap_near: Gauge,
};

function SignalRow({ signal, tenant }: { signal: HealthSignal; tenant: TenantSummary }) {
  const copy = signalCopy(signal.rule);
  const status = signalStatus(signal);
  const href = copy ? elsewhere(copy.screen(tenant.id, tenant.slug), tenant) : null;
  return (
    <ProblemRow
      id={`signal-${signal.rule}`}
      icon={lookup(SIGNAL_ICON, signal.rule) ?? CircleAlert}
      stopped={status.tone === "stop"}
      chip={status.label}
      chipTone={status.tone}
      title={signalLabel(signal)}
      value={signalCount(signal) || signal.causes.map(causeLabel).join(", ")}
      href={href}
      cta={copy?.cta ?? "Open the account"}
      info="The same judgement as the Client health board, for this account only."
    >
      <p>{copy?.meaning ?? "Unknown signal. It still flags the account."}</p>
      {signal.causes.length > 0 && (
        <ul className="mt-2 space-y-1">
          {signal.causes.map((cause) => {
            const to = elsewhere(causeHref(cause, tenant.id), tenant);
            return (
              <li key={cause} className="flex flex-wrap items-baseline gap-x-3">
                <span className="text-ink">{causeLabel(cause)}</span>
                {to && (
                  <Link href={to} className={TEXT_ACTION}>
                    {causeCta(cause)}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </ProblemRow>
  );
}

function ProblemRow({
  id,
  icon,
  stopped = false,
  chip,
  chipTone,
  title,
  value,
  href,
  cta,
  info,
  children,
}: {
  id: string;
  icon: LucideIcon;
  /** Broken now, and not only about to be. */
  stopped?: boolean;
  chip?: string;
  chipTone?: NoticeTone;
  title: string;
  value: string;
  /** Null when the only place to send the operator is the page they are on. */
  href: string | null;
  cta: string;
  info?: string;
  children: ReactNode;
}) {
  const go = (className: string) =>
    href === null ? null : href.startsWith("http") ? (
      <a href={href} className={className}>
        {cta}
      </a>
    ) : (
      <Link href={href} className={className}>
        {cta}
      </Link>
    );
  return (
    <ClientRow
      id={id}
      title={title}
      tone={stopped ? "test" : "task"}
      icon={icon}
      value={value}
      // What is only a warning is a row in this list already; what is broken says so in red.
      chip={stopped ? (chip ?? "Broken now") : chipTone === "neutral" ? chip : undefined}
      chipTone={stopped ? "stop" : "neutral"}
      action={go(SECONDARY_BUTTON_SM) ?? undefined}
      info={info}
    >
      <div className="text-body text-ink-muted">{children}</div>
      {href !== null && <div className="mt-3 sm:hidden">{go(SECONDARY_BUTTON_SM)}</div>}
    </ClientRow>
  );
}
