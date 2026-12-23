"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

import { EmptyState } from "@/components/console/emptyState";
import { RowActionFace } from "@/components/console/actionRow";
import { InfoTip } from "@/components/console/infoTip";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { Combobox } from "@/components/arc/combobox";
import { TEXT_ACTION } from "@/components/console/section";
import { Pagination } from "@/components/interior/pagination";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { PagedRows, StatusPill } from "@/components/admin/kit";
import {
  FIELD,
  FIELD_LABEL,
  NoticeBox,
  PRIMARY_BUTTON,
  ProblemNotice,
  SECONDARY_BUTTON,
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

import { RowFacts } from "./RowFacts";
import { calls, directionLabel, reviewHref, weekLabel } from "./queueWords";

const QUEUE_ROUTE = "/admin/qa-sampling";

/**
 * The QA sampling queue (SURFACES §1): about 5% of each client's calls per week, drawn by
 * `apps/api/quality/sampling.py` on the weekly tick in `apps/workers/qa_sampling.py`.
 *
 * A work queue built for a hundred clients and several hundred calls a week:
 *
 * 1. The headline is the work — how many calls are waiting — and one button starts on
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
    <PageStack rows>
      <WorkBand
        data={data}
        failed={queue.error !== null}
        filters={filters}
        search={search}
      />

      <Filters data={data} filters={filters} update={update} />

      <div className="flex flex-col gap-(--panel-gap,1.25rem)">
        {queue.isLoading ? (
          <Panel>
            <Skeleton rows={6} label="Loading the sampling queue" />
          </Panel>
        ) : /* `!data` as well as `error`: an offline browser PAUSES the query, which reports
               neither loading nor error with no data — and "every call reviewed" off a
               request nobody made is the sentence this branch exists to refuse. */
        queue.error ? (
          <Panel>
            <ProblemNotice
              what="The calls to check did not load."
              note="Calls may still be waiting for review."
              error={queue.error}
              onRetry={() => void queue.refetch()}
            />
          </Panel>
        ) : !data ? (
          <Panel>
            <NoticeBox tone="warn" title="The calls to check did not load">
              <p>You look to be offline. Calls may still be waiting for review.</p>
            </NoticeBox>
          </Panel>
        ) : data.total === 0 ? (
          <Panel>
            <Empty filters={filters} data={data} onClear={() => update(DEFAULT_FILTERS)} />
          </Panel>
        ) : (
          <PagedRows busy={queue.isPlaceholderData}>
            <Results data={data} filters={filters} search={search} update={update} />
          </PagedRows>
        )}
      </div>
    </PageStack>
  );
}

const STATUS_OPTIONS: { value: QueueStatus; label: string }[] = [
  { value: "waiting", label: "Waiting" },
  { value: "reviewed", label: "Reviewed" },
  { value: "all", label: "All" },
];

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

/** The headline and the one action the screen exists for. */
function WorkBand({
  data,
  failed,
  filters,
  search,
}: {
  data: QaQueuePage | undefined;
  /** The last read failed: with nothing held, the notice below says so and the headline is not drawn. */
  failed: boolean;
  filters: QueueFilters;
  search: string;
}) {
  // The first waiting call under this client and week. On the default view that is the
  // first row of the page already on screen; any other view asks for it.
  const onDefaultView =
    filters.status === "waiting" && filters.order === "oldest" && filters.page === 1;
  const asked = useNextWaiting(filters, { enabled: !onDefaultView });
  const first = onDefaultView ? (data ? (data.items[0] ?? null) : undefined) : asked.next;
  const client = data?.clients.find((row) => row.tenant_id === filters.client);
  const waitingHere = client ? client.waiting : data?.waiting_total;

  return (
    // The page's own sentence and its one main action: the page top, not a band of its own.
    <PageTop
      summaryPending={waitingHere === undefined && !failed}
      summary={
        waitingHere === undefined ? undefined : (
          <>
            <b>{waitingHere === 0 ? "Nothing waiting for review" : `${calls(waitingHere)} waiting for review`}</b>
            {client ? `, of ${formatCount(client.sampled)} picked for ${client.tenant_name}.` : "."}
            <InfoTip label="How calls are picked">
              <p>
                Each Monday at 07:20 IST we pick about 5% of every client&apos;s finished calls
                from the week before, at least one per client. Oldest week first.
              </p>
              <p>&ldquo;1 of 5 picked&rdquo; is a call&apos;s place in its client&apos;s pick for that week.</p>
              {data && !client ? <p>Clients with picked calls: {formatCount(data.clients.length)}.</p> : null}
            </InfoTip>
          </>
        )
      }
      actions={
        first ? (
          <Link href={reviewHref(first, search)} className={`${PRIMARY_BUTTON} justify-center`}>
            Start reviewing
            <ChevronRight aria-hidden className="h-4 w-4" />
          </Link>
        ) : undefined
      }
    />
  );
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

  // Neither narrows the everyday view: a waiting call has no verdict, and waiting calls
  // are worked oldest week first. Looking at reviewed calls, or a link that carries one, opens
  // them; they then stay, or choosing "All weeks" would take the select from under the keyboard.
  const narrowed = (filters.verdict ? 1 : 0) + (filters.week ? 1 : 0);
  const wanted = narrowed > 0 || filters.status !== "waiting";
  const [more, setMore] = useState(wanted);
  useEffect(() => {
    if (wanted) setMore(true);
  }, [wanted]);

  return (
    // One grid, so the boxes behind "More filters" stand under the ones they narrow.
    <div className="grid grid-cols-1 gap-3 md:grid-cols-[20rem_minmax(0,1fr)]">
      <Combobox
        label="Client"
        allLabel="All clients"
        placeholder="Type a client's name"
        options={clientOptions}
        value={filters.client}
        onChange={(client) => update({ client })}
      />
      <div className="min-w-0 sm:grid sm:w-fit sm:grid-cols-[auto_auto] sm:items-center sm:gap-x-2">
        {/* On a phone it shares the label's line, so it takes no row of its own; from `sm` it stands
            beside the switch, where it has the room. */}
        <div className="flex items-center justify-between gap-4 sm:contents">
          <span className={`${FIELD_LABEL} sm:col-start-1`}>Show</span>
          <button
            type="button"
            className={`${TEXT_ACTION} max-sm:-my-3 sm:col-start-2 sm:row-start-2`}
            aria-expanded={more}
            aria-controls="qa-more-filters"
            onClick={() => setMore((was) => !was)}
          >
            {narrowed > 0 ? `More filters (${narrowed} on)` : "More filters"}
            <ChevronDown aria-hidden className={`h-4 w-4 motion-safe:transition-transform ${more ? "rotate-180" : ""}`} />
          </button>
        </div>
        <div className="mt-1 sm:col-start-1 sm:row-start-2">
          <SegmentedControl
            fill
            label="Show"
            value={filters.status}
            onValueChange={(value) => update({ status: value as QueueStatus })}
            options={STATUS_OPTIONS}
          />
        </div>
      </div>
      <div id="qa-more-filters" hidden={!more} className={more ? "contents" : undefined}>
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
          <label className="block sm:max-w-80">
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
        message="No calls match these filters"
        hint={data.waiting_total > 0 ? `${calls(data.waiting_total)} ${data.waiting_total === 1 ? "is" : "are"} waiting across every client.` : undefined}
        action={
          <button type="button" onClick={onClear} className={TEXT_ACTION}>
            Clear the filters
          </button>
        }
      />
    );
  }
  return (
    <EmptyState
      message="Every picked call has been reviewed"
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
  filters,
  search,
  update,
}: {
  data: QaQueuePage;
  filters: QueueFilters;
  search: string;
  update: (change: Partial<QueueFilters>) => void;
}) {
  const weeks = group(data.items);
  const from = data.offset + 1;
  const to = data.offset + data.items.length;
  // The API answers offsets up to QUEUE_MAX_OFFSET; past that the filters narrow it.
  const reachable = Math.min(data.total, QUEUE_MAX_OFFSET + QUEUE_PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(reachable / QUEUE_PAGE_SIZE));

  // A page past the end: a stale link, or reviews elsewhere shrank a "Waiting" view.
  if (data.items.length === 0) {
    return (
      <div className="space-y-3">
        <p className="text-body text-ink">This page is past the end of the list.</p>
        <button type="button" className={SECONDARY_BUTTON} onClick={() => update({ page: 1 })}>
          Go to the first page
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-(--panel-gap,1.25rem)">
      <p className="-mb-2 text-meta text-ink-muted" aria-live="polite">
        Showing {from}–{to} of {calls(data.total)}
      </p>
      {weeks.map((week) => (
        <Panel key={week.week}>
          <section aria-labelledby={`qa-week-${week.week}`}>
            <h3 id={`qa-week-${week.week}`} className="text-heading text-ink">
              Week of {weekLabel(week.week)}
            </h3>
            {/* Pulled into the panel's foot by the last row's own padding, so the space above and
                below the list is the same. */}
            <ul className="-mb-3 mt-1 divide-y divide-line">
              {week.rows.map((row) => (
                <SampleRow key={row.id} row={row} search={search} />
              ))}
            </ul>
          </section>
        </Panel>
      ))}
      {pages > 1 && (
        <div className="flex flex-col items-start gap-2">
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
        </div>
      )}
    </div>
  );
}

/** One call: the whole row is the link into its review (UX-DOCTRINE §4, one target). */
function SampleRow({ row, search }: { row: QaSample; search: string }) {
  const verdict = row.verdict ? verdictCopy(row.verdict) : null;
  return (
    <li>
      <Link
        href={reviewHref(row, search)}
        aria-label={`${row.tenant_name}, ${row.agent_name}, ${formatIST(row.started_at)}: ${
          verdict ? `reviewed as ${verdict.label}` : "review this call"
        }`}
        className="group -mx-2 flex items-center gap-3 rounded-md px-2 py-3 transition-colors duration-(--duration-fast) hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand touch:min-h-11"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-body font-semibold text-ink [overflow-wrap:anywhere]">{row.tenant_name}</span>
          <RowFacts
            facts={[
              row.agent_name,
              formatIST(row.started_at),
              directionLabel(row.direction),
              formatDuration(row.duration_s),
              `${row.selection_rank} of ${row.target} picked`,
            ]}
          />
        </span>
        {verdict ? (
          <span className="flex shrink-0 flex-col items-end">
            {/* The verdict is the row's outcome, so it carries its tone: a defect is
                found on a scan of a reviewed week without reading each label. */}
            <StatusPill tone={verdict.tone}>{verdict.label}</StatusPill>
            <span className="block text-meta text-ink-muted">{formatIST(row.reviewed_at)}</span>
          </span>
        ) : (
          <span className="shrink-0">
            <RowActionFace>Review</RowActionFace>
          </span>
        )}
      </Link>
    </li>
  );
}
