"use client";

import Link from "next/link";
import { useId, useState } from "react";

import { formatDateRange, formatMonth } from "@/components/arc/ist-dates";
import { AgentMark, AgentName } from "@/components/console/agentMark";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { TintCard } from "@/components/console/lightCards";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { ShowAll } from "@/components/showAll";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { ArrowRight, CalendarDays, ChevronRight, Download, Phone, Users } from "lucide-react";

import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, ToggleSwitch, formatCount, formatCountOf, formatINR, formatIST, initialsOf } from "@/components/ui";
import {
  useActivitySummary,
  useCallGroups,
  type AnalyticsRange,
  type CallGroup,
  type CallGroupBy,
  type SummaryBucket,
  type SummaryRow,
} from "@/lib/api/analytics";
import { useClientRealm } from "@/lib/api/session";
import { capitalised } from "@/lib/ownWords";
import { saveCsv, tableCsv } from "@/lib/csvDownload";
import { formatDaysOfAxis, formatISTDayShort } from "@/lib/istTime";
import { useKeptState } from "@/lib/keptState";
import { OUTCOME_ORDER, callOutcome } from "@/lib/callReview";

import { CardInfo, Headline, PERIOD_NOTE, TableToggle, endedWords } from "./PerformanceCharts";
import { PERFORMANCE_COPY as COPY, PERIOD_TITLE } from "./copy";

const BUCKETS: { value: SummaryBucket; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
];

const GROUPS: { value: CallGroupBy; label: string }[] = [
  { value: "caller", label: "Person" },
  { value: "outcome", label: "Outcome" },
  { value: "agent", label: "Agent" },
];

/** Rows a grouped table shows; its counts still cover every call. */
const GROUP_LIMIT = 25;

/** A month cut short by the range names its days, so a part-month never reads as whole. */
function wholeMonth(row: SummaryRow, bucket: SummaryBucket): boolean {
  if (bucket !== "month" || !row.from_date.endsWith("-01")) return false;
  const next = new Date(`${row.to_date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.getUTCDate() === 1;
}

/** In the table and the file, which are read on their own. */
function rowLabel(row: SummaryRow, bucket: SummaryBucket): string {
  return wholeMonth(row, bucket) ? formatMonth(row.from_date) : formatDateRange(row.from_date, row.to_date);
}

/** In the card, under the page's dates, which say the year. */
function rowDays(row: SummaryRow, bucket: SummaryBucket): string {
  return wholeMonth(row, bucket) ? formatMonth(row.from_date) : formatDaysOfAxis(row.from_date, row.to_date);
}

/** At the head of a column. */
const NEWLY = capitalised(COPY.newlyInterested);

/** Rows drawn before "Show all": twelve weeks, or a year of months. */
const ROWS_FIRST = 12;

/**
 * THE PERIOD, ROW BY ROW: calls, answered, people who first showed interest and what left the wallet,
 * per IST day, Monday-first week or month (`/v1/analytics/summary`). The same numbers Pip quotes when
 * asked "how did last week go", so the two never disagree. Every bar is on one scale, so a long one is
 * a busy week and not a busy row.
 */
export function PeriodCard({ range }: { range: AnalyticsRange }) {
  const { session, href } = useClientRealm();
  const slug = session.orgSlug;
  const [bucket, setBucket] = useKeptState<SummaryBucket>(`performance:${slug}:totals`, "week");
  const [asTable, setAsTable] = useState(false);
  const [all, setAll] = useState(false);
  const listId = useId();
  const summary = useActivitySummary(session, { ...range, bucket });
  const data = summary.data;
  const showSpend = data !== undefined && data.spend_withheld === null;

  const title = PERIOD_TITLE[bucket];

  const columns: DataColumn<SummaryRow>[] = [
    { id: "period", header: bucket === "day" ? "Day" : bucket === "week" ? "Week" : "Month", cell: (row) => rowLabel(row, bucket) },
    { id: "calls", header: "Calls", align: "right", card: "half", cell: (row) => formatCount(row.calls), sort: { value: (row) => row.calls, kind: "number" } },
    { id: "answered", header: "Answered", align: "right", card: "half", cell: (row) => formatCount(row.answered), sort: { value: (row) => row.answered, kind: "number" } },
    { id: "leads", header: NEWLY, align: "right", card: "half", cell: (row) => formatCount(row.leads), sort: { value: (row) => row.leads, kind: "number" } },
    ...(showSpend
      ? [
          {
            id: "spent",
            header: "Spent",
            card: "half" as const,
            align: "right" as const,
            cell: (row: SummaryRow) => formatINR(row.spent_inr),
            sort: { value: (row: SummaryRow) => row.spent_inr, kind: "decimal" as const },
          },
        ]
      : []),
  ];

  const nothing = data !== undefined && (data.rows.length === 0 || (data.calls === 0 && data.leads === 0 && Number(data.spent_inr ?? 0) === 0));
  const newest = data && !nothing ? [...data.rows].reverse() : [];
  const most = Math.max(1, ...newest.map((row) => row.calls));

  return (
    <TintCard
      icon={CalendarDays}
      place="green"
      plain
      title={title}
      info={<CardInfo name={title}>{PERIOD_NOTE}</CardInfo>}
      endUnder
      end={
        <div className="flex flex-wrap items-center gap-2.5">
          <SegmentedControl
            label={COPY.periodGroup}
            value={bucket}
            onValueChange={(next) => setBucket(next === "day" ? "day" : next === "month" ? "month" : "week")}
            options={BUCKETS}
          />
          {data && newest.length > 0 ? (
            <button
              type="button"
              aria-label={`${COPY.download}: ${title}`}
              className={SECONDARY_BUTTON_SM}
              onClick={() => saveCsv(periodCsv(data.rows, bucket, showSpend, NEWLY), `performance-by-${bucket}`)}
            >
              <Download aria-hidden className="h-3.5 w-3.5" />
              <span className="max-sm:sr-only">{COPY.download}</span>
            </button>
          ) : null}
        </div>
      }
    >
      {summary.error && !data ? (
        <div className="mt-4">
          <ProblemNotice what={COPY.periodError} error={summary.error} onRetry={() => void summary.refetch()} />
        </div>
      ) : !data ? (
        <div className="mt-4">
          <Skeleton rows={5} label={COPY.loadingFigures} />
        </div>
      ) : nothing ? (
        <p className="mt-4 text-body text-ink-muted">{COPY.periodEmpty}</p>
      ) : (
        <>
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p className="text-meta text-ink-muted">
              {formatCount(data.calls)} {data.calls === 1 ? "call" : "calls"}, {formatCount(data.answered)} answered,{" "}
              {formatCount(data.leads)} {COPY.newlyInterested}
              {data.spent_inr !== null ? `, ${formatINR(data.spent_inr)} spent` : ""}.
            </p>
            <TableToggle name={title} shown={asTable} onChange={setAsTable} />
          </div>
          {asTable ? (
            <div className="mt-2">
              <DataTable
                rows={newest}
                columns={columns}
                getRowId={(row) => row.from_date}
                label={`Calls, answered and newly interested by ${bucket}, newest first`}
              />
            </div>
          ) : (
            <div className="@container mt-1">
              <ul id={listId} aria-label={`${title}, newest first`} className="divide-y divide-line">
                {(all ? newest : newest.slice(0, ROWS_FIRST)).map((row) => (
                  <PeriodRow key={row.from_date} row={row} days={rowDays(row, bucket)} most={most} showSpend={showSpend} />
                ))}
              </ul>
              <ShowAll count={newest.length} shown={ROWS_FIRST} all={all} onChange={setAll} listId={listId} />
            </div>
          )}
          {data.spend_withheld === "no_billing_access" ? (
            <p className="mt-3 text-meta text-ink-muted">{COPY.spendNoAccess}</p>
          ) : data.spend_withheld === "one_agent" || data.spend_withheld === "narrowed" ? (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              <p className="text-meta text-ink-muted">{COPY.spendWholeAccount}</p>
              <Link href={href(`/c/${slug}/billing?tab=usage`)} className={SECONDARY_BUTTON_SM}>
                {COPY.spendLink}
                <ArrowRight aria-hidden className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : null}
        </>
      )}
    </TintCard>
  );
}

/** One day, week or month. On a phone its days and its spend are the first line, its bar the second. */
function PeriodRow({ row, days, most, showSpend }: { row: SummaryRow; days: string; most: number; showSpend: boolean }) {
  return (
    <li
      className={`grid grid-cols-[4.75rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2.5 text-body text-ink @2xl:gap-x-5 ${
        showSpend ? "@2xl:grid-cols-[8rem_5.5rem_minmax(3rem,1fr)_6.5rem_9.5rem_5.5rem]" : "@2xl:grid-cols-[8rem_5.5rem_minmax(3rem,1fr)_6.5rem_9.5rem]"
      }`}
    >
      <span className="font-semibold @max-2xl:col-span-2">{days}</span>{" "}
      <Figure n={row.calls} words={row.calls === 1 ? "call" : "calls"} className="@max-2xl:row-start-2" />{" "}
      <span aria-hidden className="relative h-3 overflow-hidden rounded-full bg-surface-muted @max-2xl:col-span-2 @max-2xl:row-start-2">
        {row.calls > 0 ? (
          <span className="absolute inset-y-0 left-0 min-w-3 overflow-hidden rounded-full bg-brand/35" style={{ width: `${(row.calls / most) * 100}%` }}>
            {row.answered > 0 ? (
              <span className="absolute inset-y-0 left-0 min-w-3 rounded-full bg-brand" style={{ width: `${(row.answered / row.calls) * 100}%` }} />
            ) : null}
          </span>
        ) : null}
      </span>
      <span className="col-span-3 row-start-3 flex flex-wrap gap-x-4 @max-2xl:text-meta @2xl:contents">
        <Figure n={row.answered} words="answered" />{" "}
        <Figure n={row.leads} words={COPY.newlyInterested} />
      </span>{" "}
      {showSpend ? (
        <span className="text-right tabular-nums @max-2xl:col-start-3 @max-2xl:row-start-1">
          {formatINR(row.spent_inr)}
          <span className="sr-only"> spent</span>
        </span>
      ) : null}
    </li>
  );
}

function Figure({ n, words, className = "" }: { n: number; words: string; className?: string }) {
  return (
    <span className={`whitespace-nowrap tabular-nums ${className}`}>
      <span className="font-semibold">{formatCount(n)}</span> <span className="text-ink-muted">{words}</span>
    </span>
  );
}

/** The period table as CSV, oldest first, with spend only where the screen shows it. */
export function periodCsv(rows: SummaryRow[], bucket: SummaryBucket, withSpend: boolean, leadsLabel: string): string {
  const headers = [bucket === "day" ? "Day" : bucket === "week" ? "Week" : "Month", "Calls", "Answered", leadsLabel];
  return tableCsv(
    withSpend ? [...headers, "Spent (INR)"] : headers,
    rows.map((row) => {
      const base = [rowLabel(row, bucket), String(row.calls), String(row.answered), String(row.leads)];
      return withSpend ? [...base, row.spent_inr ?? ""] : base;
    }),
  );
}

/** Outcome and agent groups as CSV. People are not offered: their names leave only
 *  through the Leads export, which is the owner's and is audited. */
export function groupsCsv(groups: CallGroup[], by: Exclude<CallGroupBy, "caller">): string {
  return tableCsv(
    [by === "outcome" ? "Outcome" : "Agent", "Calls", "Answered"],
    groups.map((group) => [groupName(group, by), String(group.calls), String(group.answered)]),
  );
}

/**
 * A person by name when their lead or a campaign list names them, else by the last two
 * digits of their number. Neutral about direction: half these people were rung by a
 * campaign, so "caller" and "lead" would both misname them.
 */
function groupName(group: CallGroup, by: CallGroupBy): string {
  if (by === "outcome") return group.key ? endedWords(group.key) : COPY.groupsUntagged;
  if (by === "agent") return group.label ?? "An agent since removed";
  const tail = group.number_tail;
  if (group.label) return tail ? `${group.label} · ends ${tail}` : group.label;
  return tail ? `Number ending ${tail}` : "Number not known";
}

/** How the latest call went, in the call log's words: a fact, else the business's own outcome. */
function latestCallWords(group: CallGroup): string {
  const tag = OUTCOME_ORDER.find((known) => known === group.latest_outcome) ?? null;
  return callOutcome({
    status: group.latest_status,
    outcome_tag: tag,
    business_outcome_label: group.latest_business_outcome_label,
    summary_state: "ready",
  }).words;
}

/** A person's row opens their lead, or their latest call when no lead was filed. */
function personHref(slug: string, group: CallGroup): string {
  return group.lead_id ? `/c/${slug}/leads/${group.lead_id}` : `/c/${slug}/calls/${group.latest_call_id}`;
}

const GROUPS_TITLE: Record<Exclude<CallGroupBy, "caller">, string> = { outcome: COPY.groupsOutcome, agent: COPY.groupsAgent };

/** The rows that stand in the card; the whole list opens under them. */
const TOP: Record<CallGroupBy, number> = { caller: 3, outcome: 5, agent: 5 };

/**
 * WHO WAS ON THE CALL, HOW CALLS ENDED, WHICH AGENT TOOK THEM: every call in the period counted per
 * group by the server (`/v1/analytics/call-groups`), never from the page of calls a list
 * happens to hold. It follows the page's "Include your own test calls" switch through `range`, like
 * every other panel on the page (L3-16).
 *
 * `open` is the whole list, which takes the width of the page; the page holds it because the card
 * beside moves with it.
 */
export function CallGroupsCard({ range, open, onOpen }: { range: AnalyticsRange; open: boolean; onOpen: (open: boolean) => void }) {
  const { session, href } = useClientRealm();
  const slug = session.orgSlug;
  const listId = useId();
  const [by, setBy] = useKeptState<CallGroupBy>(`performance:${slug}:who`, "caller");
  const [repeatOnly, setRepeatOnly] = useKeptState(`performance:${slug}:repeat-only`, true);
  const minCalls = by === "caller" && repeatOnly ? 2 : 1;
  const groups = useCallGroups(session, {
    ...range,
    by,
    minCalls,
    limit: GROUP_LIMIT,
  });
  const data = groups.data;
  const title = by !== "caller" ? GROUPS_TITLE[by] : repeatOnly ? COPY.groupsRepeat : COPY.groupsEveryone;

  const columns: DataColumn<CallGroup>[] = [
    {
      id: "name",
      header: by === "caller" ? "Person" : by === "outcome" ? "Outcome" : "Agent",
      cell: (group) =>
        by === "caller" ? (
          <Link href={href(personHref(slug, group))} className="font-semibold underline-offset-2 hover:underline [overflow-wrap:anywhere] after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand">
            {groupName(group, by)}
          </Link>
        ) : by === "agent" && group.label ? (
          <AgentName id={group.key} name={group.label} />
        ) : (
          <span className="[overflow-wrap:anywhere]">{groupName(group, by)}</span>
        ),
    },
    { id: "calls", header: "Calls", align: "right", card: "half", cell: (group) => formatCount(group.calls), sort: { value: (g) => g.calls, kind: "number", first: "desc" } },
    { id: "answered", header: "Answered", align: "right", card: "half", cell: (group) => formatCount(group.answered), sort: { value: (g) => g.answered, kind: "number", first: "desc" } },
    { id: "latest", header: "Latest call", cell: (group) => formatIST(group.latest_at), sort: { value: (g) => g.latest_at, kind: "time", first: "desc" }, hideBelow: "sm" },
    ...(by !== "outcome"
      ? [{ id: "went", header: "How it went", cell: (group: CallGroup) => latestCallWords(group) }]
      : []),
  ];

  const people = (n: number) => `${formatCount(n)} ${n === 1 ? "person" : "people"}`;
  const counted = data ? (by === "caller" ? people(repeatOnly ? data.repeat_groups : data.groups_total) : formatCountOf(data.groups_total, by)) : "";
  const rowKey = (group: CallGroup) => (by === "caller" ? (group.lead_id ?? group.latest_call_id) : `${by}:${group.key}`);

  return (
    <TintCard
      icon={Users}
      place="rose"
      title={title}
      className={open ? "@2xl:col-span-2" : ""}
      info={range.testCalls === false ? <CardInfo name={title}>{COPY.groupsNote}</CardInfo> : null}
      endUnder
      end={
        <SegmentedControl
          label={COPY.groupsCountBy}
          value={by}
          onValueChange={(next) => setBy(next === "outcome" ? "outcome" : next === "agent" ? "agent" : "caller")}
          options={GROUPS}
        />
      }
    >
      {groups.error && !data ? (
        <div className="mt-4">
          <ProblemNotice what={COPY.groupsError} error={groups.error} onRetry={() => void groups.refetch()} />
        </div>
      ) : !data ? (
        <div className="mt-4">
          <Skeleton rows={4} label={COPY.groupsLoading} />
        </div>
      ) : (
        <div aria-live="polite">
          {data.calls === 0 ? (
            <p className="mt-4 text-body text-ink-muted">{COPY.groupsNone}</p>
          ) : by === "caller" && repeatOnly && data.repeat_groups === 0 ? (
            <p className="mt-4 text-body text-ink-muted">{COPY.groupsNoRepeat}</p>
          ) : (
            <Headline under={by === "caller" && repeatOnly ? `with more than one of the ${formatCountOf(data.calls, "call")}` : `across ${formatCountOf(data.calls, "call")}`}>
              {counted}
            </Headline>
          )}
        </div>
      )}
      {by === "caller" && data && data.calls > 0 ? (
        <div className="mt-3">
          <ToggleSwitch label={COPY.repeatOnly} checked={repeatOnly} onChange={setRepeatOnly} />
        </div>
      ) : null}
      {data && data.groups.length > 0 ? (
        <>
          <div id={listId} className="mt-2">
            {open ? (
              <div className="mt-3 rounded-card bg-surface">
                <DataTable
                  rows={data.groups}
                  columns={columns}
                  getRowId={rowKey}
                  label={`Calls by ${by === "caller" ? "person" : by}, most calls first`}
                  partialNote={
                    data.groups.length < (by === "caller" && repeatOnly ? data.repeat_groups : data.groups_total)
                      ? `Showing the ${formatCount(data.groups.length)} with the most calls.`
                      : undefined
                  }
                />
              </div>
            ) : (
              <ul aria-label={`${title}, most calls first`} className="divide-y divide-ink/[0.07]">
                {data.groups.slice(0, TOP[by]).map((group) => (
                  <GroupRow key={rowKey(group)} group={group} by={by} href={by === "caller" ? href(personHref(slug, group)) : null} />
                ))}
              </ul>
            )}
          </div>
          <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-3">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={listId}
              onClick={() => onOpen(!open)}
              className={`${TEXT_ACTION_SM} -mx-2 text-(--place)!`}
            >
              {open ? COPY.seeFewer : by === "caller" ? COPY.seeEveryone : COPY.seeAll}
              <ChevronRight aria-hidden className={`size-4 ${open ? "-rotate-90" : ""}`} />
            </button>
            {by !== "caller" ? (
              <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => saveCsv(groupsCsv(data.groups, by), `calls-by-${by}`)}>
                <Download aria-hidden className="h-3.5 w-3.5" />
                {COPY.download}
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </TintCard>
  );
}

/** One group: who, how their last call ended and when, and how many there were. */
function GroupRow({ group, by, href }: { group: CallGroup; by: CallGroupBy; href: string | null }) {
  const day = formatISTDayShort(group.latest_at);
  const last = [...(by === "outcome" ? [] : [latestCallWords(group)]), ...(day ? [by === "outcome" ? `Last on ${day}` : day] : [])].join(", ");
  const name = by === "caller" && group.label ? group.label : groupName(group, by);
  return (
    <li className="relative flex items-center gap-3 py-2.5">
      {by === "caller" ? (
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-surface text-body font-semibold text-(--place)">
          {group.label ? Array.from(initialsOf(group.label))[0] : <Phone className="size-4" />}
        </span>
      ) : by === "agent" ? (
        <AgentMark id={group.key} name={name} size="sm" />
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="block text-body font-semibold text-ink [overflow-wrap:anywhere]">
          {href ? (
            <Link href={href} className="underline-offset-2 hover:underline after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand">
              {name}
            </Link>
          ) : (
            name
          )}
        </span>{" "}
        <span className="block text-meta text-ink-muted">{last}</span>
      </span>{" "}
      <span className="shrink-0 text-right tabular-nums">
        <span className="block text-body font-semibold text-ink">{formatCountOf(group.calls, "call")}</span>{" "}
        <span className="block text-meta text-ink-muted">{formatCount(group.answered)} answered</span>
      </span>
    </li>
  );
}
