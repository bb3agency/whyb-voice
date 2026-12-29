"use client";

import { useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";

import { configHref } from "@/app/admin/ops/config/configSections";
import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { LinkRow, LinkRows } from "@/components/console/linkRows";
import { Metric } from "@/components/console/metric";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { StatusPill } from "@/components/admin/kit";
import {
  NoticeBox,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCountOf,
  formatDecimal,
  formatIST,
} from "@/components/ui";
import {
  useCostPerMinute,
  type CallSpan,
  type CostKind,
  type CostPerMinute,
  type CostPeriod,
  type CostUnit,
  type MinuteCost,
  type PartCost,
} from "@/lib/api/costPerMinute";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import type { Place } from "@/lib/places";
import { isZeroMoney } from "@/lib/api/spend";

import { CostBars } from "./CostBars";
import { DearestCalls } from "./DearestCalls";
import {
  KIND_NAME,
  PART_NAME,
  beforeName,
  changeWords,
  costsMore,
  minuteReason,
  partReason,
  periodName,
  riseWords,
  rupees,
} from "./costWords";

/**
 * WHAT A MINUTE REALLY COST US (D-1325): by week and month, by voice, and by the part of a call the
 * money went on, beside what it cost before. The founder reads it to see that something costs more
 * and what, so the reason stands beside every change the ledger can explain, and nothing is guessed
 * where it cannot.
 *
 * Every figure is the server's. Only the height of a bar is worked out here.
 */
export function CostPerMinuteScreen() {
  const [unit, setUnit] = useState<CostUnit>("month");
  const [kind, setKind] = useState<CostKind>("all");
  const [picked, setPicked] = useState<number | null>(null);
  const [calls, setCalls] = useState<CallSpan | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const read = useCostPerMinute(unit);
  const data = read.data;
  const periods = shown(data?.periods ?? []);
  const index = picked ?? periods.length - 1;
  const period = periods[index];

  // The list opens under a long page, so it is brought into view when it is asked for.
  useEffect(() => {
    if (calls) list.current?.scrollIntoView?.({ block: "nearest" });
  }, [calls]);

  useCopilotSurface({
    route: "/admin/spend/cost-per-minute",
    title: "Cost per minute",
    realm: "admin",
    fields: [],
    apply: noFill,
    facts: period
      ? (["all", "clear", "studio"] as const).map((voice) => ({
          key: voice,
          label: `${KIND_NAME[voice]}, ${periodName(unit, period)}: our cost of a minute (₹)`,
          value: [period[voice].inr_per_min ?? "no calls", changeWords(period[voice]), minuteReason(period[voice])]
            .filter(Boolean)
            .join(", "),
        }))
      : [{ key: "figures", label: "The figures", value: read.error ? "could not be read" : "still loading" }],
  });

  return (
    <PageStack>
      <CampaignTop list />
      <PageTop
        actions={
          <SegmentedControl
            fill
            label="Weeks or months"
            value={unit}
            onValueChange={(value) => {
              setUnit(value as CostUnit);
              setPicked(null);
            }}
            options={[
              { value: "week", label: "Week" },
              { value: "month", label: "Month" },
            ]}
          />
        }
      />
      {read.error ? (
        <Panel>
          <ProblemNotice error={read.error} what="The costs did not load." onRetry={() => void read.refetch()} />
        </Panel>
      ) : !data || !period ? (
        <Panel>
          <Skeleton rows={6} label="Reading what each minute cost" />
        </Panel>
      ) : data.periods.every((each) => each.all.inr_per_min === null) ? (
        <Panel>
          <EmptyState
            message={
              data.computed_at === null
                ? "The first figures are added up within the hour."
                : "No calls yet. What a minute costs shows here after the first one."
            }
          />
        </Panel>
      ) : (
        <>
          <Rise data={data} onCalls={setCalls} />
          <Figures unit={unit} period={period} before={periods[index - 1]} />
          <Section
            panel
            title="What a minute cost us"
            description={unit === "month" ? "Each month, from every call" : "Each week from Monday, from every call"}
            action={
              <SegmentedControl
                label="Which calls"
                value={kind}
                onValueChange={(value) => setKind(value as CostKind)}
                options={(["all", "clear", "studio"] as const).map((voice) => ({ value: voice, label: KIND_NAME[voice] }))}
              />
            }
          >
            <CostBars unit={unit} periods={periods} kind={kind} picked={index} onPick={setPicked} />
          </Section>
          <Parts
            unit={unit}
            kind={kind}
            period={period}
            before={periods[index - 1]}
            onCalls={() => setCalls({ start: period.start, end: period.end, voice: kind })}
          />
          {calls ? (
            <div ref={list}>
              <DearestCalls span={calls} onClose={() => setCalls(null)} />
            </div>
          ) : null}
        </>
      )}
      {data ? (
        <LinkRows>
          <LinkRow
            href={configHref("billing", { setting: "call_cost_rise_pct" })}
            icon={Bell}
            place="festival"
            title="Warn me when it rises"
            value={`By ${data.rise_pct}% over the last 4 weeks, by email and on Alerts`}
          />
        </LinkRows>
      ) : null}
      {data?.computed_at ? (
        <p className="-mt-2 pl-0.5 text-meta text-ink-muted">Added up {formatIST(data.computed_at)}, again every hour.</p>
      ) : null}
    </PageStack>
  );
}

/** The fewest bars drawn, so a first month does not stand alone. */
const FEWEST = 6;

/** The periods from the first one anybody called in: a year of empty places says nothing. */
function shown(periods: CostPeriod[]): CostPeriod[] {
  const first = periods.findIndex((period) => period.all.inr_per_min !== null);
  return periods.slice(Math.min(Math.max(first, 0), Math.max(periods.length - FEWEST, 0)));
}

function Rise({ data, onCalls }: { data: CostPerMinute; onCalls: (span: CallSpan) => void }) {
  const rise = data.rise;
  if (!rise) return null;
  const { title, reason } = riseWords(rise);
  return (
    // On its own tint: it is the one thing on the page that waits for a person.
    <div data-place="festival">
      <Panel className="border-transparent! bg-(--place-tint)!">
        <NoticeBox
          tone="warn"
          title={title}
          action={
            <button
              type="button"
              className={SECONDARY_BUTTON_SM}
              onClick={() => onCalls({ start: rise.start, end: rise.end, voice: rise.voice })}
            >
              See those calls
            </button>
          }
        >
          {rupees(rise.inr_per_min)} a minute in the last 7 days, usually {rupees(rise.usual_inr_per_min)}.
          {reason ? ` ${reason}` : null}
        </NoticeBox>
      </Panel>
    </div>
  );
}

const PLACE: Record<CostKind, Place> = { all: "green", clear: "sea", studio: "evening" };

function Figures({ unit, period, before }: { unit: CostUnit; period: CostPeriod; before: CostPeriod | undefined }) {
  return (
    <section aria-label={`A minute, ${periodName(unit, period)}`} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      {(["all", "clear", "studio"] as const).map((kind) => (
        <Figure
          key={kind}
          kind={kind}
          cost={period[kind]}
          period={`${periodName(unit, period)}${period.running ? " so far" : ""}`}
          before={beforeName(unit, before)}
        />
      ))}
    </section>
  );
}

function Figure({ kind, cost, period, before }: { kind: CostKind; cost: MinuteCost; period: string; before: string }) {
  const change = changeWords(cost);
  const losing = cost.keeps_inr_per_min?.startsWith("-") ?? false;
  return (
    <Metric
      label={kind === "all" ? `${KIND_NAME.all}, ${period}` : `${KIND_NAME[kind]}, sold at ${rupees(cost.sells_inr_per_min)}`}
      place={losing ? "sunrise" : PLACE[kind]}
      tone={losing ? "danger" : "default"}
      status={losing ? { tone: "stop", label: "Below cost" } : undefined}
      value={cost.inr_per_min === null ? "No calls" : rupees(cost.inr_per_min)}
      delta={
        change === null
          ? undefined
          : {
              text: change === "Same" ? "About the same" : change,
              direction: change === "Same" ? "flat" : costsMore(cost) ? "up" : "down",
              good: change === "Same" ? undefined : !costsMore(cost),
              context: change === "Same" ? `as ${before}` : `than ${before}`,
            }
      }
      hint={
        cost.inr_per_min === null
          ? undefined
          : kind === "all"
            ? `${formatCountOf(cost.calls, "call")}, ${formatDecimal(cost.minutes)} minutes sold`
            : losing
              ? `${rupees(cost.keeps_inr_per_min!.slice(1))} lost on each minute`
              : `You keep ${rupees(cost.keeps_inr_per_min)}`
      }
    />
  );
}

const num = "whitespace-nowrap tabular-nums";

function ChangePill({ part }: { part: PartCost }) {
  const words = changeWords(part);
  if (words === null) return <span className="text-ink-muted">{part.inr_per_min === null || isZeroMoney(part.inr_per_min) ? "None" : "New"}</span>;
  if (words === "Same") return <span className="text-ink-muted">Same</span>;
  return <StatusPill tone={costsMore(part) ? "warn" : "ok"}>{words}</StatusPill>;
}

function Parts({
  unit,
  kind,
  period,
  before,
  onCalls,
}: {
  unit: CostUnit;
  kind: CostKind;
  period: CostPeriod;
  before: CostPeriod | undefined;
  onCalls: () => void;
}) {
  const cost = period[kind];
  const reason = minuteReason(cost);
  const beside = beforeName(unit, before);
  const columns: DataColumn<PartCost>[] = [
    {
      id: "part",
      header: "Part",
      width: "grow",
      cell: (part) => (
        <span>
          <span className="font-semibold text-ink">{PART_NAME[part.part]}</span>
          {partReason(part) ? <span className="block text-meta text-ink-muted">{partReason(part)}</span> : null}
        </span>
      ),
    },
    {
      id: "before",
      header: beside.charAt(0).toUpperCase() + beside.slice(1),
      align: "right",
      cell: (part) => <span className={`${num} text-ink-muted`}>{rupees(part.before_inr_per_min)}</span>,
    },
    { id: "now", header: periodName(unit, period), align: "right", cell: (part) => <span className={num}>{rupees(part.inr_per_min)}</span> },
    { id: "change", header: "Change", align: "right", width: "fit", cell: (part) => <ChangePill part={part} /> },
  ];
  return (
    <Section
      panel
      title="Where the money goes, for each minute"
      description={`${KIND_NAME[kind]}, ${periodName(unit, period)}`}
      action={
        cost.inr_per_min === null ? undefined : (
          <button type="button" className={SECONDARY_BUTTON_SM} onClick={onCalls}>
            See the dearest calls
          </button>
        )
      }
    >
      {cost.inr_per_min === null ? (
        <EmptyState message={kind === "all" ? "No calls in this period." : `No calls on ${KIND_NAME[kind]} in this period.`} />
      ) : (
        <div className="space-y-4">
          {reason ? <p className="text-body text-ink">{reason}</p> : null}
          <DataTable
            rows={cost.parts}
            columns={columns}
            getRowId={(part) => part.part}
            label={`Where the money goes, ${periodName(unit, period)}`}
          />
          {cost.unpriced_calls > 0 ? (
            <NoticeBox tone="warn" title={`${formatCountOf(cost.unpriced_calls, "call")} had a part with no recorded price`}>
              They cost more than is counted here.
            </NoticeBox>
          ) : null}
          <p className="text-meta text-ink-muted">
            Number rent, {rupees(period.fixed_inr)}, is not in these figures.
            <InfoTip label="what is left out" align="start" afterWords>
              Rent is paid whether or not anybody calls. Our server and what is unused of a monthly voice plan are not
              here either. Minutes are the ones clients pay for.
            </InfoTip>
          </p>
        </div>
      )}
    </Section>
  );
}
