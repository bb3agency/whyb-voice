"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Building2, ChevronRight, Play } from "lucide-react";

import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { AgentMark } from "@/components/console/agentMark";
import { EmptyState } from "@/components/console/emptyState";
import { RowActionFace } from "@/components/console/actionRow";
import { InfoTip } from "@/components/console/infoTip";
import { FiltersButton, IN_CARD, ListCard, QuickFilters } from "@/components/console/listTools";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { Combobox } from "@/components/arc/combobox";
import { TEXT_ACTION } from "@/components/console/section";
import { Pagination } from "@/components/interior/pagination";
import { PagedRows, StatusPill } from "@/components/admin/kit";
import {
  FIELD,
  FIELD_LABEL,
  NoticeBox,
  PRIMARY_BUTTON,
  ProblemNotice,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatDuration,
  formatIST,
} from "@/components/ui";
import {
  DEFAULT_FILTERS,
  QUEUE_MAX_OFFSET,
  QUEUE_PAGE_SIZE,
  VERDICTS,
  verdictCopy,
  filtersFromSearch,
  filtersToSearch,
  useNextWaiting,
  useQaQueue,
  type QaQueueClient,
  type QaQueuePage,
  type QaSample,
  type QaVerdict,
  type QueueFilters,
  type QueueStatus,
} from "@/lib/api/qaSamples";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";

import { calls, reviewHref, weekLabel } from "./queueWords";

const QUEUE_ROUTE = "/admin/qa-sampling";

/**
 * The QA sampling queue (SURFACES §1): about 5% of each client's calls per week, drawn by
 * `apps/api/quality/sampling.py` on the weekly tick in `apps/workers/qa_sampling.py`.
 *
 * A work queue built for a hundred clients and several hundred calls a week:
 *
 * 1. The quick filters say the work — how many calls are waiting — and one button starts on
 *    the first of them, under the filters on screen.
 * 2. Every filter is in the URL, so a filtered view can be shared and survives a refresh,
 *    and the review screen inherits it for its own "Next call to review".
 * 3. Rows are grouped by draw week, in the order the API merges them (week, client name, draw
 *    rank), so one client's calls stand together. Paging is the server's; nothing here filters
 *    a partial page.
 * 4. Empty is the good state and says what happens next. A failed or paused read is a
 *    third branch: "nobody is waiting" is a claim about the world, and a dead token is not
 *    evidence.
 *
 * The list carries ids, timings and tags only (hard rule 6): no phone number and no
 * transcript text. The conversation is on the review screen.
 */
export function QaQueueScreen() {
  const [filters, update] = useQueueFilters();
  const queue = useQaQueue(filters);
  const data = queue.data;
  const search = filtersToSearch({ ...filters, page: 1 });

  /*
   * The draw spans every client, so counts leave and names do not — no client, agent or
   * call id. The status filter is writable: a three-value toggle over a list the person
   * is already looking at.
   */
  useCopilotSurface({
    route: QUEUE_ROUTE,
    title: "Call quality checks",
    realm: "admin",
    saves: "view",
    fields: [
      {
        id: "qa-filter-status",
        label: "Which calls are listed",
        type: "select",
        value: filters.status,
        options: STATUS_OPTIONS.map(({ value, label }) => ({ value, label })),
      },
    ],
    facts: data
      ? [
          { key: "waiting", label: "Calls waiting for review, every client", value: String(data.waiting_total) },
          { key: "listed", label: "Calls matching the filters", value: String(data.total) },
          { key: "clients", label: "Clients with sampled calls", value: String(data.clients.length) },
        ]
      : [
          {
            key: "queue",
            label: "The sampling queue",
            value: queue.error ? "could not be read" : "still loading",
          },
        ],
    apply: (items) => {
      const status = items.find((item) => item.field_id === "qa-filter-status");
      if (status !== undefined) {
        const value = asText(status.value) as QueueStatus;
        if (STATUS_OPTIONS.some((option) => option.value === value)) update({ status: value });
      }
    },
  });

  return (
    <PageStack>
      <CampaignTop list />
      <PageTop actions={<Start data={data} filters={filters} search={search} />} />
      <ListCard>
        <Filters data={data} filters={filters} update={update} />
        {queue.isLoading ? (
          <div className="border-t border-line px-(--panel-x) py-(--panel-y)">
            <Skeleton rows={6} label="Loading the sampling queue" />
          </div>
        ) : /* `!data` as well as `error`: an offline browser PAUSES the query, which reports
               neither loading nor error with no data — and "every call reviewed" off a
               request nobody made is the sentence this branch exists to refuse. */
        queue.error ? (
          <Panel className={IN_CARD}>
            <ProblemNotice
              what="The calls to check did not load."
              note="Calls may still be waiting for review."
              error={queue.error}
              onRetry={() => void queue.refetch()}
            />
          </Panel>
        ) : !data ? (
          <Panel className={IN_CARD}>
            <NoticeBox tone="warn" title="The calls to check did not load">
              <p>You look to be offline. Calls may still be waiting for review.</p>
            </NoticeBox>
          </Panel>
        ) : data.total === 0 ? (
          <Panel className={IN_CARD}>
            <Empty filters={filters} data={data} onClear={() => update(DEFAULT_FILTERS)} />
          </Panel>
        ) : (
          <PagedRows busy={queue.isPlaceholderData}>
            <Results data={data} search={search} update={update} />
          </PagedRows>
        )}
      </ListCard>
      {data && !queue.error ? <Below data={data} filters={filters} busy={queue.isPlaceholderData} update={update} /> : null}
    </PageStack>
  );
}

const STATUS_OPTIONS: { value: QueueStatus; label: string }[] = [
  { value: "waiting", label: "Waiting" },
  { value: "reviewed", label: "Reviewed" },
  { value: "all", label: "All" },
];

const ALL_IN_SIGHT: ReadonlySet<string> = new Set(STATUS_OPTIONS.map((option) => option.value));

/**
 * The filters, held in the URL. State first and the URL second, so a change is drawn at
 * once and the address follows; a Back or a pasted link re-reads the URL.
 */
function useQueueFilters(): [QueueFilters, (change: Partial<QueueFilters>) => void] {
  const router = useRouter();
  const params = useSearchParams();
  const fromUrl = params.toString();
  const [filters, setFilters] = useState(() => filtersFromSearch(new URLSearchParams(fromUrl)));
  useEffect(() => {
    setFilters(filtersFromSearch(new URLSearchParams(fromUrl)));
  }, [fromUrl]);
  const update = (change: Partial<QueueFilters>) => {
    // Any change but the page itself starts again at page 1.
    const next = { ...filters, ...change, page: change.page ?? 1 };
    if (change.status === "waiting") next.verdict = null;
    setFilters(next);
    const query = filtersToSearch(next);
    router.replace(query ? `${QUEUE_ROUTE}?${query}` : QUEUE_ROUTE, { scroll: false });
  };
  return [filters, update];
}

/** The one action the screen exists for: the first call waiting, under the filters on screen. */
function Start({
  data,
  filters,
  search,
}: {
  data: QaQueuePage | undefined;
  filters: QueueFilters;
  search: string;
}) {
  // The first waiting call under this client and week. On the default view that is the
  // first row of the page already on screen; any other view asks for it.
  const onDefaultView =
    filters.status === "waiting" && filters.order === "oldest" && filters.page === 1;
  const asked = useNextWaiting(filters, { enabled: !onDefaultView });
  const first = onDefaultView ? (data ? (data.items[0] ?? null) : undefined) : asked.next;
  return first ? (
    <Link href={reviewHref(first, search)} aria-label="Start reviewing" className={`${PRIMARY_BUTTON} justify-center`}>
      <Play aria-hidden className="h-4 w-4" />
      {/* One word on a phone, where the page's name stands beside it. */}
      <span>
        Start<span className="max-sm:sr-only"> reviewing</span>
      </span>
    </Link>
  ) : null;
}

/**
 * How many calls each quick filter would list. The server counts a client's calls whatever the week
 * and the verdict, so with either of those on only the list on screen has a figure.
 */
function countOf(status: QueueStatus, data: QaQueuePage | undefined, filters: QueueFilters): string | undefined {
  if (!data) return undefined;
  if (status === filters.status) return formatCount(data.total);
  if (filters.week || filters.verdict) return undefined;
  const clients = filters.client ? data.clients.filter((row) => row.tenant_id === filters.client) : data.clients;
  const waiting = clients.reduce((sum, row) => sum + row.waiting, 0);
  const all = clients.reduce((sum, row) => sum + row.sampled, 0);
  return formatCount(status === "waiting" ? waiting : status === "all" ? all : all - waiting);
}

function Filters({
  data,
  filters,
  update,
}: {
  data: QaQueuePage | undefined;
  filters: QueueFilters;
  update: (change: Partial<QueueFilters>) => void;
}) {
  const clientOptions = useMemo(
    () =>
      (data?.clients ?? []).map((client: QaQueueClient) => ({
        value: client.tenant_id,
        label: client.tenant_name,
        hint:
          client.waiting === 0
            ? "all reviewed"
            : `${client.waiting} of ${client.sampled} to review`,
      })),
    [data?.clients],
  );
  // A week the URL names but the recent list does not still shows as chosen.
  const weeks = data?.weeks ?? [];
  const weekOptions = filters.week && !weeks.includes(filters.week) ? [filters.week, ...weeks] : weeks;

  // A link that carries a verdict or a week opens their boxes; they then stay, or choosing
  // "All weeks" would take the select from under the keyboard.
  const narrowed = (filters.verdict ? 1 : 0) + (filters.week ? 1 : 0);
  const [more, setMore] = useState(narrowed > 0);
  useEffect(() => {
    if (narrowed > 0) setMore(true);
  }, [narrowed]);
  const [choosing, setChoosing] = useState(false);
  const chosen = data?.clients.find((row) => row.tenant_id === filters.client);
  const clientWords = filters.client ? (chosen?.tenant_name ?? "One client") : "All clients";

  return (
    <div className="flex flex-col gap-3 px-(--panel-x) py-3.5">
      <div className="flex items-start justify-between gap-2 max-sm:flex-wrap">
        <QuickFilters
          label="Show"
          moreLabel="More"
          options={STATUS_OPTIONS.map((option) => ({ ...option, count: countOf(option.value, data, filters) }))}
          inSight={ALL_IN_SIGHT}
          value={filters.status}
          onValueChange={(value) => update({ status: value as QueueStatus })}
        />
        <div className="flex min-w-0 shrink-0 items-center gap-2 max-sm:w-full">
          <button
            type="button"
            aria-label={`Client: ${clientWords}`}
            aria-expanded={choosing}
            aria-controls="qa-client"
            onClick={() => setChoosing((was) => !was)}
            className={`${SECONDARY_BUTTON_SM} h-8.5 min-w-0 aria-expanded:bg-ink/[0.06] max-sm:flex-1 touch:h-11`}
          >
            <Building2 aria-hidden className="h-4 w-4 shrink-0" />
            <span className="min-w-0 truncate sm:max-w-48">{clientWords}</span>
          </button>
          <FiltersButton open={more} panelId="qa-more-filters" count={narrowed} onToggle={() => setMore((was) => !was)} />
        </div>
      </div>
      <div id="qa-client" hidden={!choosing} className="border-t border-line pt-3.5">
        <div className="sm:max-w-80">
          <Combobox
            label="Client"
            allLabel="All clients"
            placeholder="Type a client's name"
            options={clientOptions}
            value={filters.client}
            onChange={(client) => update({ client })}
          />
        </div>
      </div>
      <div id="qa-more-filters" hidden={!more} role="group" aria-label="Filters">
        <div className="grid grid-cols-1 gap-3 border-t border-line pt-3.5 sm:grid-cols-[20rem_20rem]">
          <label className="block">
            <span className={FIELD_LABEL}>Week picked</span>
            <select
              className={`${FIELD} min-h-9`}
              value={filters.week ?? ""}
              onChange={(event) => update({ week: event.target.value || null })}
            >
              <option value="">All weeks</option>
              {weekOptions.map((week) => (
                <option key={week} value={week}>
                  Week of {weekLabel(week)}
                </option>
              ))}
            </select>
          </label>
          {/* A waiting call has no verdict yet, so the box comes with the reviewed ones. */}
          {filters.status !== "waiting" && (
            <label className="block">
              <span className={FIELD_LABEL}>Verdict</span>
              <select
                className={`${FIELD} min-h-9`}
                value={filters.verdict ?? ""}
                onChange={(event) =>
                  update({ verdict: (event.target.value || null) as QaVerdict | null })
                }
              >
                <option value="">Any result</option>
                {(Object.keys(VERDICTS) as QaVerdict[]).map((verdict) => (
                  <option key={verdict} value={verdict}>
                    {VERDICTS[verdict].label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>
    </div>
  );
}

function Empty({
  filters,
  data,
  onClear,
}: {
  filters: QueueFilters;
  data: QaQueuePage;
  onClear: () => void;
}) {
  const filtered =
    filters.client !== null || filters.week !== null || filters.verdict !== null || filters.status !== "waiting";
  if (filtered) {
    return (
      <EmptyState
        message="No calls match these filters."
        hint={data.waiting_total > 0 ? `${calls(data.waiting_total)} ${data.waiting_total === 1 ? "is" : "are"} waiting across every client.` : undefined}
        action={
          <button type="button" onClick={onClear} className={TEXT_ACTION}>
            Clear filters
          </button>
        }
      />
    );
  }
  return (
    <EmptyState
      message="Every picked call has been reviewed."
      hint="New calls are picked Monday at 07:20 IST."
    />
  );
}

/** One block per draw week, in the API's merge order. */
interface WeekRun {
  week: string;
  rows: QaSample[];
}

function group(rows: QaSample[]): WeekRun[] {
  const weeks: WeekRun[] = [];
  for (const row of rows) {
    const week = weeks.at(-1);
    if (week?.week === row.week_start) week.rows.push(row);
    else weeks.push({ week: row.week_start, rows: [row] });
  }
  return weeks;
}

function Results({
  data,
  search,
  update,
}: {
  data: QaQueuePage;
  search: string;
  update: (change: Partial<QueueFilters>) => void;
}) {
  const weeks = group(data.items);

  // A page past the end: a stale link, or reviews elsewhere shrank a "Waiting" view.
  if (data.items.length === 0) {
    return (
      <div className="space-y-3 border-t border-line px-(--panel-x) py-(--panel-y)">
        <p className="text-body text-ink">This page is past the end of the list.</p>
        <button type="button" className={SECONDARY_BUTTON} onClick={() => update({ page: 1 })}>
          Go to the first page
        </button>
      </div>
    );
  }

  return weeks.map((week) => (
    <section key={week.week} aria-labelledby={`qa-week-${week.week}`} className="border-t border-line">
      {/* Read out always; drawn only where the calls of several weeks stand together. */}
      <h2
        id={`qa-week-${week.week}`}
        className={weeks.length > 1 ? "bg-ink/[0.02] px-(--panel-x) py-2 text-meta font-semibold text-ink-muted" : "sr-only"}
      >
        Week of {weekLabel(week.week)}
      </h2>
      <ul className={`divide-y divide-line ${weeks.length > 1 ? "border-t border-line" : ""}`}>
        {week.rows.map((row) => (
          <SampleRow key={row.id} row={row} search={search} />
        ))}
      </ul>
    </section>
  ));
}

/** Under the list: which of the calls are on screen, how they were picked, and the pages. */
function Below({
  data,
  filters,
  busy,
  update,
}: {
  data: QaQueuePage;
  filters: QueueFilters;
  busy: boolean;
  update: (change: Partial<QueueFilters>) => void;
}) {
  // The API answers offsets up to QUEUE_MAX_OFFSET; past that the filters narrow it.
  const reachable = Math.min(data.total, QUEUE_MAX_OFFSET + QUEUE_PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(reachable / QUEUE_PAGE_SIZE));
  const weeks = group(data.items);
  const shown = data.items.length;
  return (
    <div className="-mt-1 flex flex-col items-start gap-2" aria-busy={busy || undefined}>
      <p className="text-meta text-ink-muted" aria-live="polite">
        {shown === 0
          ? null
          : shown < data.total
            ? `Showing ${data.offset + 1} to ${data.offset + shown} of ${calls(data.total)}.`
            : `${calls(data.total)}${weeks.length === 1 ? `, week of ${weekLabel(weeks[0]!.week)}` : ""}.`}
        <InfoTip label="How calls are picked">
          <p>
            Each Monday at 07:20 IST we pick about 5% of every client&apos;s finished calls
            from the week before, at least one per client. Oldest week first.
          </p>
          <p>&ldquo;1 of 5 picked&rdquo; on a call is its place in its client&apos;s pick for that week.</p>
          <p>Clients with picked calls: {formatCount(data.clients.length)}.</p>
        </InfoTip>
      </p>
      {pages > 1 && shown > 0 && (
        <>
          <Pagination
            count={pages}
            page={Math.min(filters.page, pages)}
            onPageChange={(page) => update({ page })}
            label="Queue pages"
          />
          {data.total > reachable && (
            <p className="text-meta text-ink-muted">
              The first {reachable} are listed. Pick a client or a week to see the rest.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** The list has no agent id, so an agent's colour here comes from its client and its name. */
function markOf(row: QaSample): string {
  return [...`${row.tenant_id} ${row.agent_name}`]
    .reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) >>> 0, 7)
    .toString(16);
}

/**
 * One call, one line: whose it is, the agent, how long, and where its review stands. The whole row is
 * the link into its review (UX-DOCTRINE §4, one target), which says when the call was, which way it
 * went and its place in the pick.
 */
function SampleRow({ row, search }: { row: QaSample; search: string }) {
  const verdict = row.verdict ? verdictCopy(row.verdict) : null;
  return (
    <li>
      <Link
        href={reviewHref(row, search)}
        aria-label={`${row.tenant_name}, ${row.agent_name}, ${formatIST(row.started_at)}: ${
          verdict ? `reviewed as ${verdict.label}` : "review this call"
        }`}
        className="group flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 px-(--panel-x) py-2.5 transition-colors duration-(--duration-fast) hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand sm:flex-nowrap"
      >
        <span className="min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere] max-sm:flex-1 max-sm:basis-[calc(100%-9rem)] sm:w-1/4 sm:min-w-40">
          {row.tenant_name}
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-2 text-body text-ink max-sm:order-last max-sm:basis-full max-sm:text-meta max-sm:text-ink-muted">
          <AgentMark id={markOf(row)} name={row.agent_name} />
          <span className="min-w-0 truncate">{row.agent_name}</span>
          <span className="tabular-nums sm:hidden">{formatDuration(row.duration_s)}</span>
        </span>
        <span className="shrink-0 text-right text-body tabular-nums text-ink-muted max-sm:hidden">{formatDuration(row.duration_s)}</span>
        <span className="flex w-20 shrink-0 max-sm:hidden">
          {/* The verdict is the row's outcome, so it carries its tone: a defect is
              found on a scan of a reviewed week without reading each label. */}
          <StatusPill tone={verdict?.tone ?? "warn"}>{verdict?.label ?? "Waiting"}</StatusPill>
        </span>
        <span className="flex shrink-0 items-center justify-end sm:w-20">
          {verdict ? (
            <>
              <StatusPill tone={verdict.tone} className="mr-2 sm:hidden">
                {verdict.label}
              </StatusPill>
              <ChevronRight aria-hidden className="h-4 w-4 text-ink-faint" />
            </>
          ) : (
            <RowActionFace>Review</RowActionFace>
          )}
        </span>
      </Link>
    </li>
  );
}
