"use client";

import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Bot, CircleAlert } from "lucide-react";

import { StatusPill } from "@/components/admin/kit";
import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { FoldGroup, FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import { configHref } from "@/app/admin/ops/config/configSections";
import { PageStack, Panel } from "@/components/console/panel";
import { EVEN_ROWS, OPEN_ALL_UNDER, RowBody } from "@/components/console/rowValue";
import {
  NoticeBox,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatCountOf,
  formatINRExact,
  formatDecimal,
} from "@/components/ui";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { Why } from "@/components/why";
import { Metric } from "@/components/console/metric";
import { MonthField, useBillingMonth, withMonth } from "@/components/monthField";
import { PageTop } from "@/components/console/pageTop";
import { planLabel } from "@/lib/api/admin";
import {
  isZeroMoney,
  marginPctLabel,
  useFleetSpend,
  type FleetSpend,
  type FleetTenant,
} from "@/lib/api/spend";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { VoiceCostModel } from "./VoiceCostModel";

/**
 * THE MONEY BOARD — each client's month, worst margin first: the live ones, and those that closed in it or since. It answers one question:
 * **which client is costing us money?** The margin is the margin on PAID calling: a free
 * trial's calls charge nothing by design, so their cost is its own column and total ("Trial
 * cost we cover"), an acquisition cost, and a trial client never reads as losing money.
 *
 * NOTHING TRUNCATES. The server walks every client one `tenant_session` at a time
 * (`usage_events` is FORCE RLS'd, so a cross-tenant `SUM` is unaskable in app code), so it is
 * the slowest read in this console and is not polled — and it hides nobody. The server's
 * order is kept: re-sorting here would be a second opinion about triage.
 *
 * MONEY: every figure is an exact decimal STRING formatted by `formatINRExact`, and nothing is
 * summed in the browser — the totals are the server's own sums of the rows.
 */
export function FleetSpendScreen() {
  const [month, setMonth] = useBillingMonth();
  const board = useFleetSpend(month);
  const data = board.data;

  /*
   * FLEET TOTALS, NO CLIENT ROWS. Every row below belongs to a DIFFERENT client, so sending
   * the table would drop one client's revenue into a conversation about another — hard
   * rule 1's leak with no query to blame. The sums and counts are WHYB VOICE's own margin, so
   * they go. The month is read-only: changing it re-walks every client.
   */
  useCopilotSurface({
    route: "/admin/spend",
    title: "Spend and margin, every client",
    realm: "admin",
    fields: [
      {
        id: "fleet-spend-month",
        label: "Billing month",
        type: "text",
        value: month,
        writable: false,
        help: "IST billing month as YYYY-MM. Changing it walks every client again.",
      },
    ],
    facts: data
      ? [
          { key: "month", label: "Month shown", value: data.month },
          { key: "clients", label: "Clients counted", value: String(data.clients) },
          { key: "revenue_inr", label: "Fleet revenue (₹)", value: data.revenue_inr },
          { key: "cost_inr", label: "What the fleet cost us (₹)", value: data.cost_inr },
          { key: "paid_cost_inr", label: "What the fleet's paid calls cost us (₹)", value: data.paid_cost_inr },
          {
            key: "trial_cost_inr",
            label: "Free trial calls we covered across the fleet (₹), an acquisition cost outside the margin",
            value: data.trial_cost_inr,
          },
          { key: "paid_margin_inr", label: "Fleet margin on paid calls (₹)", value: data.paid_margin_inr },
          {
            key: "paid_margin_pct",
            label: "Fleet margin on paid calls (%)",
            value: data.paid_margin_pct ?? "nothing billed this month",
          },
          { key: "margin_inr", label: "Fleet margin all in, trial cost included (₹)", value: data.margin_inr },
          {
            key: "ai_absorbed_inr",
            label: "Dashboard AI we absorbed across the fleet (₹), outside revenue, cost and margin",
            value: data.ai_absorbed_inr,
          },
          {
            key: "absorbed_other_inr",
            label:
              "Forwarding checks, WhatsApp messages and voice notes we absorbed across the fleet (₹), outside revenue, cost and margin",
            value: data.absorbed_other_inr,
          },
          {
            key: "loss_making",
            label: "Clients whose month is losing money",
            value: String(data.tenants.filter((row) => losing(row.paid_margin_inr)).length),
          },
        ]
      : [
          {
            key: "board",
            label: "The board",
            // Never "₹0": a read that did not arrive is not a month with no revenue (§52).
            value: board.error ? "could not be read" : "still loading",
          },
        ],
    apply: noFill,
  });

  return (
    <PageStack>
      <CampaignTop list />
      <PageTop
        actions={
          <MonthField month={month} onChange={setMonth} />
        }
      />

      {/* §52: a skeleton is not a fleet total and a failed walk is not "we made ₹0". */}
      {board.error ? (
        <Panel>
          <ProblemNotice error={board.error} what="The money board did not load." onRetry={() => void board.refetch()} />
        </Panel>
      ) : !data ? (
        <Panel>
          <Skeleton rows={6} label="Adding up every client's month" />
        </Panel>
      ) : (
        <>
          <UnpricedNotice count={data.unpriced_rows} />
          <Totals data={data} />
          <Clients data={data} />
        </>
      )}

      <div className={OPEN_ALL_UNDER}>
        <FoldGroup rows className={EVEN_ROWS}>
          {data && !board.error ? (
            <>
              <NotCounted board={data} />
              <Absorbed data={data} />
            </>
          ) : null}
          <VoiceCostModel board={data} />
        </FoldGroup>
      </div>
    </PageStack>
  );
}

function losing(margin: string): boolean {
  return margin.trim().startsWith("-");
}

/** The month in four figures, the margin first: it is what the board is for. */
function Totals({ data }: { data: FleetSpend }) {
  const negative = losing(data.paid_margin_inr);
  const trialCost = !isZeroMoney(data.trial_cost_inr);
  return (
    <div className={`grid grid-cols-2 gap-3 ${trialCost ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
      <Metric
        label="Margin"
        // A tile that is losing money leaves the green, and says so in words too (F-18).
        place={negative ? "sunrise" : "green"}
        tone={negative ? "danger" : "default"}
        status={negative ? { tone: "stop", label: "Losing money" } : undefined}
        value={formatINRExact(data.paid_margin_inr)}
        // null, not 0%: "nothing billed across the fleet" and "we made nothing" differ.
        hint={data.paid_margin_pct === null ? "not billed yet" : `${data.paid_margin_pct}%`}
      />
      <Metric label="Revenue" place="festival" value={formatINRExact(data.revenue_inr)} />
      <Metric
        label={trialCost ? "Our cost of paid calls" : "Our cost"}
        place="sunrise"
        value={formatINRExact(data.paid_cost_inr)}
      />
      {trialCost && <Metric label="Trials we pay for" place="evening" value={formatINRExact(data.trial_cost_inr)} />}
    </div>
  );
}

/** What we pay beside the margin, under its own name: none of it may be added to the figures above. */
function Absorbed({ data }: { data: FleetSpend }) {
  const other = !isZeroMoney(data.absorbed_other_inr);
  return (
    <FoldSection
      id="absorbed"
      title="Other costs we absorb"
      tone="script"
      icon={Bot}
      value={[`AI ${formatINRExact(data.ai_absorbed_inr)}`, other ? `other ${formatINRExact(data.absorbed_other_inr)}` : null].filter(Boolean).join(", ")}
    >
      <RowBody className="space-y-4">
        <p className="text-body text-ink-muted">What we pay outside the margin. Extra AI help a client bought is in Revenue.</p>
        <dl className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
          <Cost label="AI we absorb" value={data.ai_absorbed_inr}>
            {ASSISTANT_NAME}, AI tools, the standby model and reading details from each call.
          </Cost>
          {/* The same absorbed line each client's Spend screen shows ("all in"); hidden at zero. */}
          {other && (
            <Cost label="Other costs" value={data.absorbed_other_inr}>
              Forwarding checks, WhatsApp messages and voice notes.
            </Cost>
          )}
          {!isZeroMoney(data.trial_cost_inr) && (
            <Cost label="Trials we pay for" value={data.trial_cost_inr}>
              Calls made on a free trial.
            </Cost>
          )}
        </dl>
      </RowBody>
    </FoldSection>
  );
}

function Cost({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-body text-ink-muted">{label}</dt>
      <dd>
        <span className="block text-body font-semibold tabular-nums text-ink">{formatINRExact(value)}</span>
        <span className="block text-meta text-ink-muted">{children}</span>
      </dd>
    </div>
  );
}

const num = "whitespace-nowrap tabular-nums";

function marginWithShare(tenant: FleetTenant) {
  return (
    <span className="block whitespace-nowrap text-right tabular-nums">
      <span className={`font-semibold ${losing(tenant.paid_margin_inr) ? "text-danger" : ""}`}>
        {formatINRExact(tenant.paid_margin_inr)}
      </span>
      <span className="block text-meta text-ink-muted">
        {marginPctLabel(tenant.paid_margin_pct, tenant.trial_in_month)}
      </span>
    </span>
  );
}

/**
 * One line for each client, linking to the screen that says WHERE that margin came from: the figures
 * that answer "which client is costing us money", each beside its own name. Everything else about each
 * month is a press away, in a table.
 */
function Clients({ data }: { data: FleetSpend }) {
  const [every, setEvery] = useState(false);
  if (data.tenants.length === 0) {
    return (
      <Panel>
        <EmptyState message="No clients this month." />
      </Panel>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <Panel>
        {every ? (
          <EveryColumn data={data} />
        ) : (
          <ul aria-label="Every client's month" className="-mx-(--panel-x) -my-(--panel-y) divide-y divide-line">
            {data.tenants.map((tenant) => (
              <ClientLine
                key={tenant.tenant_id}
                tenant={tenant}
                month={data.month}
                sameName={data.tenants.some((other) => other !== tenant && other.name === tenant.name)}
              />
            ))}
          </ul>
        )}
      </Panel>
      <div className="flex items-center justify-between gap-3 pl-0.5">
        <p className="text-meta text-ink-muted">
          {formatCountOf(data.clients, "client")}, worst margin first.
          <InfoTip label="who is on this board" align="start" afterWords>
            A client that closed is in every month up to the one it closed in. Suspended accounts are not included.
          </InfoTip>
        </p>
        <button type="button" className={`${SECONDARY_BUTTON_SM} shrink-0`} onClick={() => setEvery((was) => !was)}>
          {every ? "Show fewer" : "Every column"}
        </button>
      </div>
    </div>
  );
}

/** The client's name, and the way to its month: an erased account has no pages left to open. */
function ClientName({ tenant, month, className }: { tenant: FleetTenant; month: string; className: string }) {
  if (tenant.ended === "erased") return <span className="font-semibold text-ink [overflow-wrap:anywhere]">{tenant.name}</span>;
  return (
    <Link href={withMonth(`/admin/tenants/${tenant.tenant_id}/spend`, month)} className={className}>
      {tenant.name}
    </Link>
  );
}

function EndedPill({ ended }: { ended: NonNullable<FleetTenant["ended"]> }) {
  return <StatusPill tone="neutral">{ended === "erased" ? "Closed, erased" : "Closed"}</StatusPill>;
}

function ClientLine({ tenant, month, sameName }: { tenant: FleetTenant; month: string; sameName: boolean }) {
  const negative = losing(tenant.paid_margin_inr);
  const figures = [
    ["Revenue", tenant.revenue_inr],
    ["Cost", tenant.paid_cost_inr],
    ["Margin", tenant.paid_margin_inr],
  ] as const;
  return (
    <li className="relative flex flex-wrap items-center gap-x-4 gap-y-1 px-(--panel-x) py-3 text-body lg:flex-nowrap">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 max-lg:basis-[60%]">
        <span className="min-w-0">
          <ClientName
            tenant={tenant}
            month={month}
            className="font-semibold text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 after:transition-colors after:duration-(--duration-fast) hover:after:bg-ink/[0.03] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand"
          />
          {sameName && tenant.ended !== "erased" ? <span className="block text-meta text-ink-muted [overflow-wrap:anywhere]">/c/{tenant.slug}</span> : null}
        </span>
        {tenant.ended ? <EndedPill ended={tenant.ended} /> : null}
        {negative && <StatusPill tone="stop">Losing money</StatusPill>}
        {/* D-840: usage rows with no cost, shown rather than silently counted as free. */}
        {tenant.unpriced_rows > 0 && <StatusPill tone="warn">{formatCount(tenant.unpriced_rows)} not priced</StatusPill>}
      </div>
      <dl className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 max-lg:order-last max-lg:basis-full lg:gap-x-6">
        {figures.map(([label, value]) => (
          <div key={label} className="flex items-baseline gap-1.5 lg:min-w-36 lg:justify-end">
            <dt className="text-meta text-ink-muted">{label}</dt>
            <dd className={`${num} ${label === "Margin" ? `font-semibold ${negative ? "text-danger" : "text-ink"}` : "text-ink"}`}>
              {formatINRExact(value)}
            </dd>
          </div>
        ))}
      </dl>
      <span
        className={`shrink-0 text-right lg:min-w-20 ${num} ${tenant.paid_margin_pct === null ? "text-meta text-ink-muted" : `font-semibold ${negative ? "text-danger" : "text-success"}`}`}
      >
        {marginPctLabel(tenant.paid_margin_pct, tenant.trial_in_month)}
      </span>
    </li>
  );
}

/**
 * Every figure of each client's month. The whole row is the link (one target, UX-DOCTRINE §4). The
 * phone's cards have room for all of them, and where the table scrolls sideways the client stays in
 * view.
 */
function EveryColumn({ data }: { data: FleetSpend }) {
  const columns: DataColumn<FleetTenant>[] = [
    {
      id: "client",
      header: "Client",
      cell: (tenant) => (
        <div className="min-w-0 sm:min-w-48">
          <ClientName
            tenant={tenant}
            month={data.month}
            className="rounded-sm font-semibold text-ink underline-offset-2 after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          />
          {tenant.ended === "erased" ? null : (
            <span className="block text-meta text-ink-muted [overflow-wrap:anywhere]">/c/{tenant.slug}</span>
          )}
          {tenant.ended ? (
            <span className="mt-1 block">
              <EndedPill ended={tenant.ended} />
            </span>
          ) : null}
          {losing(tenant.paid_margin_inr) && (
            <span className="mt-1 block">
              <StatusPill tone="stop">Losing money</StatusPill>
            </span>
          )}
        </div>
      ),
    },
    { id: "revenue", header: "Revenue", align: "right", cell: (tenant) => <span className={num}>{formatINRExact(tenant.revenue_inr)}</span> },
    { id: "cost", header: "Our cost", align: "right", cell: (tenant) => <span className={`${num} text-ink-muted`}>{formatINRExact(tenant.paid_cost_inr)}</span> },
    {
      id: "margin",
      header: "Margin, %",
      align: "right",
      // Its share stands under it, or the last column is off the edge at 1440px. A losing row keeps its other cells in ink: the margin alone turns red, and the chip
      // under the client's name says why.
      cell: marginWithShare,
    },
    {
      id: "trial",
      header: "Trial cost we cover",
      align: "right",
      cell: (tenant) => (
        <span className={`${num} text-ink-muted`}>
          {isZeroMoney(tenant.trial_cost_inr) && !tenant.trial_in_month ? "—" : formatINRExact(tenant.trial_cost_inr)}
        </span>
      ),
    },
    {
      id: "ai",
      header: "AI we absorb",
      align: "right",
      cell: (tenant) => (
        <span className={`${num} text-ink-muted`}>
          {formatINRExact(tenant.ai_absorbed_inr)}
          {/* The space keeps the count a separate word for screen readers and copy-paste. */}
          {tenant.ai_requests > 0 && " "}
          {tenant.ai_requests > 0 && (
            <span className="block text-meta">
              {formatCount(tenant.ai_requests)} {tenant.ai_requests === 1 ? "action" : "actions"}
            </span>
          )}
        </span>
      ),
    },
    {
      id: "absorbed-other",
      header: "Other we absorb",
      align: "right",
      cell: (tenant) => (
        <span className={`${num} text-ink-muted`}>
          {isZeroMoney(tenant.absorbed_other_inr) ? "—" : formatINRExact(tenant.absorbed_other_inr)}
        </span>
      ),
    },
    { id: "plan", header: "Plan", cell: (tenant) => <span className="text-ink-muted">{planLabel(tenant.plan_tier)}</span> },
    { id: "calls", header: "Calls", align: "right", cell: (tenant) => (
      <span className={`block text-right ${num}`}>
        {formatCount(tenant.calls)}
        <span className="block text-meta text-ink-muted">{formatDecimal(tenant.minutes_used)} min</span>
      </span>
    ) },
    {
      // D-840: usage rows with no cost, shown rather than silently counted as free.
      id: "unpriced",
      header: "Not priced",
      align: "right",
      cell: (tenant) => (
        <span className={`${num} text-ink-muted`}>
          {tenant.unpriced_rows > 0 ? (
            <span className="font-semibold text-warn">
              {formatCount(tenant.unpriced_rows)} not priced
            </span>
          ) : (
            "—"
          )}
        </span>
      ),
    },
  ];
  const shown = columns.map((column) => ({
    ...column,
    pin: column.id === "client" ? ("left-0" as const) : undefined,
  }));
  return (
    <DataTable
      rows={data.tenants}
      columns={shown}
      getRowId={(tenant) => tenant.tenant_id}
      label="Every client's month"
    />
  );
}

/**
 * THE CLIENTS THE TOTALS LEAVE OUT, named with the server's own reason. A board that silently
 * walked 59 of 60 clients under-reports revenue and says nothing. Renders NOTHING when the
 * list is empty, which is normal: an always-present "0 problems" row trains an operator to
 * stop reading this spot.
 */
/**
 * USAGE THE COSTS ABOVE LEAVE OUT (D-840): rows the meter wrote with no cost because a rate
 * or a fee was not recorded. Counted, never priced at ₹0. Renders nothing when there are none.
 */
export function UnpricedNotice({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <NoticeBox tone="warn" title={`${formatCount(count)} usage ${count === 1 ? "row has" : "rows have"} no cost this month`}>
      <p>
        Costs shown are too low until fixed.{" "}
        <Link
          href={configHref("voice-engine", { panel: "engine_minute_price" })}
          className="font-semibold text-ink underline underline-offset-2"
        >
          Add the missing rate
        </Link>
      </p>
      <Why className="mt-1">
        <p>
          A rate or fee was not recorded, so the real costs are higher and the real margins
          lower. The rate goes under Per-minute rates in Platform configuration.
        </p>
      </Why>
    </NoticeBox>
  );
}

function NotCounted({ board }: { board: FleetSpend }) {
  const rows = board.undecidable ?? [];
  if (rows.length === 0) return null;
  return (
    <FoldSection
      id="not-counted"
      title="Not counted"
      tone="details"
      icon={CircleAlert}
      value={`${formatCountOf(rows.length, "client")} could not be priced`}
      aside="Look"
    >
      <RowBody className="space-y-3">
        <p className="text-body text-ink-muted">
          {rows.length === 1 ? "This client is" : "These clients are"} not in the totals above: their month could not be priced. All other figures are complete.
        </p>
        <ul className="divide-y divide-line">
          {rows.map((row) => (
            <li key={row.tenant_id} className="py-3 first:pt-0 last:pb-0">
              <Link
                href={withMonth(`/admin/tenants/${row.tenant_id}/spend`, board.month)}
                // The press area grows on touch without taking height from the words.
                className="relative rounded-sm text-body font-semibold text-ink underline-offset-2 [overflow-wrap:anywhere] after:absolute after:-inset-x-2 after:-inset-y-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
              >
                {row.name}
              </Link>
              <p className="mt-1 text-meta text-ink-muted">{row.reason}</p>
            </li>
          ))}
        </ul>
      </RowBody>
    </FoldSection>
  );
}
