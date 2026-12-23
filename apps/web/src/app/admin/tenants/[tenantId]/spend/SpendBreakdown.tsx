"use client";

import { useState } from "react";

import { sentenceCase } from "@/components/admin/kit";
import { Section } from "@/components/console/section";
import { formatCount, formatINRExact, formatIST, formatDecimal } from "@/components/ui";
import { AgentName } from "@/components/console/agentMark";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { formatCacheShare } from "@/app/admin/ops/voices/hosted/cacheShare";
import { useCallCacheShares } from "@/lib/api/opsHostedVoices";
import {
  isZeroMoney,
  type AgentSpend,
  type CallSpend,
  type TenantSpend,
  type UnitSpend,
} from "@/lib/api/spend";
import { lookup } from "@/lib/lookup";

type View = "agents" | "calls" | "units";

/** Three peer views of one month's attribution (D-655): who, which calls, which meters. */
export function Breakdown({ data, tenantId }: { data: TenantSpend; tenantId: string }) {
  const [view, setView] = useState<View>("agents");
  return (
    <Section panel headingLevel={3} title="Where it went">
      <div className="pb-3">
        <SegmentedControl
          label="Break down by"
          value={view}
          onValueChange={(value) => setView(value as View)}
          options={[
            // Short enough that all three fit a phone's width: the third was cut to "Our cos".
            { value: "agents", label: "Agents", count: String(data.by_agent.length) },
            { value: "calls", label: "Costliest", count: String(data.top_calls.length) },
            { value: "units", label: "Units", count: String(data.by_unit.length) },
          ]}
        />
      </div>
      <div className="settings-enter" key={view}>
        {view === "agents" && <AgentsTable rows={data.by_agent} />}
        {view === "calls" && (
          <>
            {data.top_calls_truncated && (
              <p className="pb-2 text-meta text-ink-muted">
                The {formatCount(data.top_calls.length)} that cost us most, of{" "}
                {formatCount(data.calls)}.
              </p>
            )}
            <CallsTable rows={data.top_calls} tenantId={tenantId} />
          </>
        )}
        {view === "units" && <UnitsTable rows={data.by_unit} />}
      </div>
    </Section>
  );
}

/** An assumed cost currency, marked on the ROW that carries it (OPERATIONS §2 gate 7). */
function AssumedMark({ assumed }: { assumed: boolean }) {
  if (!assumed) return null;
  return (
    <abbr
      title="At least one cost row here was priced in a currency the vendor's data did not state."
      className="ml-1 cursor-help text-ink-muted no-underline"
    >
      *
    </abbr>
  );
}

function MarginCell({ value }: { value: string }) {
  const negative = value.trim().startsWith("-");
  return (
    <span className={`whitespace-nowrap font-semibold tabular-nums ${negative ? "text-danger" : ""}`}>
      {negative && <span className="sr-only">Losing money: </span>}
      {formatINRExact(value)}
    </span>
  );
}

const num = "whitespace-nowrap tabular-nums";

function AgentsTable({ rows }: { rows: AgentSpend[] }) {
  if (rows.length === 0) return <EmptyState message="No calls to attribute this month" />;
  const columns: DataColumn<AgentSpend>[] = [
    {
      id: "agent",
      header: "Agent",
      cell: (agent) =>
        agent.agent_id ? (
          <AgentName id={agent.agent_id} name={agent.agent_name ?? "Unnamed agent"} />
        ) : (
          agent.agent_name ?? "Not attributed to an agent"
        ),
    },
    {
      id: "calls",
      header: "Calls",
      align: "right",
      cell: (agent) => (
        <span className={`block text-right ${num}`}>
          {formatCount(agent.calls)}
          <span className="block text-meta text-ink-muted">{formatDecimal(agent.minutes)} min</span>
        </span>
      ),
    },
    {
      // What it cost us stands under what was charged: with a column each, the margin was off
      // the edge where this table shares the page's width.
      id: "charged",
      header: "Charged, our cost",
      align: "right",
      cell: (agent) => (
        <span className={`block text-right ${num}`}>
          {formatINRExact(agent.charged_inr)}
          <span className="block text-meta text-ink-muted">
            <span className="sr-only">Our cost </span>
            {formatINRExact(agent.cost_inr)}
            <AssumedMark assumed={agent.cost_currency_assumed} />
          </span>
        </span>
      ),
    },
    {
      id: "margin",
      header: "Margin",
      align: "right",
      // On paid calls: what a free trial covered is named under it, never subtracted as a loss.
      cell: (agent) => (
        // One block, so a phone's card keeps the note under its figure and not beside it.
        <span className="block text-right">
          <MarginCell value={agent.paid_margin_inr} />
          {!isZeroMoney(agent.trial_cost_inr) && (
            <span className="block text-meta text-ink-muted sm:whitespace-nowrap">
              {" "}
              <span className={num}>{formatINRExact(agent.trial_cost_inr)}</span> trial covered
            </span>
          )}
        </span>
      ),
    },
  ];
  return (
    <DataTable
      rows={rows}
      columns={columns}
      getRowId={(agent) => agent.agent_id ?? "unattributed"}
      label="Charge, cost and margin by agent"
    />
  );
}

function CallsTable({ rows, tenantId }: { rows: CallSpend[]; tenantId: string }) {
  // What share of each own-model call's input was cached (D-839); absent for other calls.
  const shares = useCallCacheShares(
    tenantId,
    rows.map((call) => call.call_id),
  ).data;
  const cached = new Map((shares?.calls ?? []).map((share) => [share.call_id, share]));
  if (rows.length === 0) return <EmptyState message="No calls this month" />;
  const columns: DataColumn<CallSpend>[] = [
    {
      // Which way it went, how long it ran and how much of it was cached stand under its time:
      // with a column each, the margin was off the edge on a desktop.
      id: "when",
      header: "Call",
      cell: (call) => {
        const share = cached.get(call.call_id);
        return (
          <>
            <span className="whitespace-nowrap">{formatIST(call.started_at)}</span>
            <span className="block whitespace-nowrap text-meta font-normal text-ink-muted">
              {call.direction ? `${sentenceCase(call.direction)}, ` : ""}
              {formatDecimal(call.minutes)} min
            </span>
            {share?.share && (
              <span
                className="block whitespace-nowrap text-meta font-normal text-ink-muted"
                title={`${formatCount(share.cached_input_tokens)} of ${formatCount(share.input_tokens)} input tokens cached`}
              >
                {formatCacheShare(share.share)}
              </span>
            )}
          </>
        );
      },
    },
    { id: "agent", header: "Agent", cell: (call) => (call.agent_name ? <AgentName id={call.agent_id} name={call.agent_name} /> : <span className="text-ink-muted">—</span>) },
    // OUR COST IS NEVER HIDDEN: it is what this list is ranked by (`_by_cost`). With it
    // dropped on a phone, a trial's calls all read "Charged ₹0.00" in an order that looked
    // random.
    {
      id: "cost",
      header: "Our cost",
      align: "right",
      cell: (call) => (
        <span className={num}>
          {formatINRExact(call.cost_inr)}
          <AssumedMark assumed={call.cost_currency_assumed} />
        </span>
      ),
    },
    { id: "charged", header: "Charged", align: "right", cell: (call) => <span className={`${num} text-ink-muted`}>{formatINRExact(call.charged_inr)}</span> },
    {
      id: "margin",
      header: "Margin",
      align: "right",
      // A free trial call charged nothing by design: its cost is ours to carry, not a loss.
      cell: (call) =>
        call.trial_covered ? (
          <span className="whitespace-nowrap text-ink-muted">Free trial</span>
        ) : (
          <MarginCell value={call.margin_inr} />
        ),
    },
  ];
  return <DataTable rows={rows} columns={columns} getRowId={(call) => call.call_id} label="Costliest calls" />;
}

/** What each metered unit counts, with its measure (`billing/models.UNIT_TYPES`). */
const UNIT_NAME: Record<string, string> = {
  telephony_s: "Phone line, seconds",
  stt_s: "Hearing the caller, seconds",
  stt_min: "Hearing the caller, minutes",
  tts_chars: "Agent's voice, characters",
  tts_kchars: "Agent's voice, thousand characters",
  llm_tok_in: "Model reading, tokens",
  llm_tok_out: "Model writing, tokens",
  llm_ktok_in: "Model reading, thousand tokens",
  llm_ktok_out: "Model writing, thousand tokens",
  llm_10ktok_cached_in: "Model reading from its cache, ten thousand tokens",
  platform_min: "Call service, minutes",
  number_rental: "Phone number rental",
  other: "Other",
};

/** A voice or a hearing metered apart is named for its supplier (`<name>_voice_kchars`). */
function unitName(unit: string): string {
  const known = lookup(UNIT_NAME, unit);
  if (known) return known;
  const apart = /^(.+)_(voice_kchars|hearing_min)$/.exec(unit);
  if (!apart) return sentenceCase(unit);
  return `${sentenceCase(apart[1]!)} ${apart[2] === "voice_kchars" ? "voice, thousand characters" : "hearing, minutes"}`;
}

function UnitsTable({ rows }: { rows: UnitSpend[] }) {
  if (rows.length === 0) return <EmptyState message="No metered units this month" />;
  const columns: DataColumn<UnitSpend>[] = [
    {
      id: "unit",
      header: "Unit",
      cell: (unit) => (
        <>
          {unitName(unit.unit_type)}
          <InfoTip label={unitName(unit.unit_type)} afterWords>
            In the ledger as <span className="font-mono">{unit.unit_type}</span>.
          </InfoTip>
        </>
      ),
    },
    // `qty` is not money and is not rounded like it: printed as the ledger holds it.
    { id: "qty", header: "Quantity", align: "right", cell: (unit) => <span className={`${num} text-ink-muted`}>{unit.qty}</span> },
    { id: "cost", header: "Our cost", align: "right", cell: (unit) => <span className={`${num} font-semibold`}>{formatINRExact(unit.cost_inr)}</span> },
  ];
  return <DataTable rows={rows} columns={columns} getRowId={(unit) => unit.unit_type} label="Our cost by metered unit" />;
}
