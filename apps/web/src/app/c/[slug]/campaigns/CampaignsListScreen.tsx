"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Archive, ArchiveRestore, Copy, ListChecks, MoreHorizontal, Pause, Play, Plus, Search, Trash2 } from "lucide-react";

import { ActionButton, useActionFeedback, useOnePress } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Menu, type MenuItem } from "@/components/arc/menu";
import { SearchField } from "@/components/arc/search-field";
import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { HowItWorks } from "@/components/console/howItWorks";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { FlashValue } from "@/components/console/valueFlash";
import { Pagination } from "@/components/interior/pagination";
import { SegmentedControl, type SegmentedOption } from "@/components/interior/segmented-control";
import {
  PRIMARY_BUTTON,
  PRIMARY_BUTTON_LG,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  RestrictionNote,
  formatCount,
} from "@/components/ui";
import {
  usePauseCampaign,
  useArchiveCampaign,
  useDeleteCampaign,
  useDuplicateCampaign,
  useCampaignPage,
  useCampaignProgress,
  type CampaignStatus,
  type CampaignSummary,
} from "@/lib/api/campaigns";
import { useWriteAccess } from "@/lib/api/hooks";
import { usePhoneServiceDown } from "@/lib/api/phoneService";
import { useClientRealm } from "@/lib/api/session";
import { useKeptState } from "@/lib/keptState";

import { useMedia } from "../agents/[agentId]/script/useMedia";
import { CallingOutNotice } from "../CallingOutNotice";
import { listBlockerNote } from "./blockerCopy";
import { CampaignTop } from "./CampaignTop";
import { CampaignStatusPill } from "./campaignStatus";
import { FROM_LIST } from "./jobBack";
import { needsReviewRead, reviewHoldsResume } from "./resumeHold";

const PAGE_SIZE = 25;
const ALL = "all";
/** The archived list (F-10), a choice beside the statuses rather than a status. */
const ARCHIVED = "archived";

/**
 * The status segments. Running and Paused lead because they are the two a person may have
 * to act on today; the rest follow the order a campaign moves through. A status nobody has
 * is not offered (see `segmentOptions`), so a new account sees two or three choices rather
 * than seven.
 */
const STATUS_FILTERS: { value: CampaignStatus; label: string }[] = [
  { value: "running", label: "Running" },
  { value: "paused", label: "Paused" },
  { value: "scheduled", label: "Scheduled" },
  { value: "draft", label: "Drafts" },
  { value: "completed", label: "Finished" },
  { value: "cancelled", label: "Stopped" },
];

function initialStatus(value: string | null): CampaignStatus | undefined {
  return STATUS_FILTERS.find((f) => f.value === value)?.value;
}

function segmentOptions(
  counts: Record<string, number> | undefined,
  everything: number,
  chosen: CampaignStatus | undefined,
  archivedTotal = 0,
  archivedChosen = false,
): SegmentedOption[] {
  const all: SegmentedOption = {
    value: ALL,
    label: "All",
    // On the archived list the counts are the archived ones, so "All" carries none.
    count: counts && !archivedChosen ? formatCount(everything) : undefined,
  };
  if (!counts) return [all];
  // F-10: archived campaigns are their own list, offered once there is one to show.
  const shelf: SegmentedOption[] =
    archivedTotal > 0 || archivedChosen
      ? [{ value: ARCHIVED, label: "Archived", count: formatCount(archivedTotal) }]
      : [];
  if (archivedChosen) return [all, ...shelf];
  return [
    all,
    ...STATUS_FILTERS.filter((f) => (counts[f.value] ?? 0) > 0 || f.value === chosen).map((f) => ({
      value: f.value,
      label: f.label,
      count: formatCount(counts[f.value] ?? 0),
    })),
    ...shelf,
  ];
}

/** Offered as they are; every other state is behind More until it is chosen. */
const IN_SIGHT: ReadonlySet<string> = new Set([ALL, "running", "paused", "draft"]);
const IN_SIGHT_ON_A_PHONE: ReadonlySet<string> = new Set([ALL, "running"]);

function StatusFilter({ options, value, onValueChange }: { options: SegmentedOption[]; value: string; onValueChange: (next: string) => void }) {
  const phone = useMedia("(max-width: 639px)");
  const inSight = phone ? IN_SIGHT_ON_A_PHONE : IN_SIGHT;
  const shown = options.filter((option) => inSight.has(option.value) || option.value === value);
  const rest = options.filter((option) => !shown.includes(option));
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <SegmentedControl
        label="Show campaigns by status"
        // One look however many statuses there are, so it does not change as campaigns finish.
        labels
        options={shown}
        value={value}
        onValueChange={onValueChange}
        className="min-w-0 scroll-shadow-x [&_[role=radio]]:h-8.5 [&_[role=radio]]:rounded-lg [&_[role=radio]]:px-3.5 [&_[role=radio]]:text-body [&_[role=radio]_span]:text-[length:inherit] [&_[role=radio]_span]:text-inherit"
      />
      {rest.length > 0 ? (
        <Menu
          label="More states"
          align="start"
          items={rest.map((option) => ({
            id: option.value,
            label: option.label,
            hint: option.count,
            onSelect: () => onValueChange(option.value),
          }))}
          trigger={
            <button
              type="button"
              aria-label="More states"
              className="press inline-flex h-8.5 shrink-0 items-center rounded-lg border border-line bg-surface px-3.5 text-body text-ink-muted hover:border-ink-faint hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:h-11"
            >
              More
            </button>
          }
        />
      ) : null}
    </div>
  );
}

/** What the list was narrowed to when it was last left. */
type ListLeft = { status: string | null; archived: boolean; search: string; page: number };
const NOTHING_CHOSEN: ListLeft = { status: null, archived: false, search: "", page: 1 };

/**
 * `/c/{slug}/campaigns`: every campaign, a page at a time (FLOWS §5).
 *
 * The page, the search and the status filter are the server's (`GET /v1/campaigns/page`),
 * so a client with three hundred campaigns sees a true count and a true order; the status
 * filter starts from `?status=` so a link can open "Paused". Each name is a link to the
 * campaign's own address, so Back and a shared link both work.
 *
 * A row shows only what the page read returns: the state, how many of the list were
 * reached, and when it started. Anything else (who calls, results, spend) is one tap away
 * on the campaign, because fetching it per row would cost a request per campaign. The one
 * exception is a row paused for a complaint spike, which reads whether its opt-out review is
 * still owed, since that decides between Review and Resume.
 *
 * A row offers the one action its state allows: Pause or Resume, or the fix for a stuck
 * one. Launch is never a row action, because a launch restates what it will do and asks
 * for the count to be typed (`LaunchConfirm`), which a list row would skip.
 */
export function CampaignsListScreen({ slug }: { slug: string }) {
  const { session, href } = useClientRealm();
  const params = useSearchParams();
  // Opening a campaign and coming back finds the list as it was left; a link that names a status
  // opens on that alone.
  const [left, keep] = useKeptState<ListLeft>(`campaigns:${slug}`, NOTHING_CHOSEN);
  const [opened] = useState<ListLeft>(() =>
    params.has("status") || params.has("archived")
      ? { ...NOTHING_CHOSEN, status: params.get("status"), archived: params.get("archived") === "1" }
      : left,
  );
  const [status, setStatus] = useState<CampaignStatus | undefined>(() => initialStatus(opened.status));
  // What is typed, and the settled query the server is asked for (`SearchField.onSearch`).
  const [archived, setArchived] = useState(opened.archived);
  const [typed, setTyped] = useState(opened.search);
  const [search, setSearch] = useState(opened.search);
  const [page, setPage] = useState(opened.page);
  useEffect(() => keep({ status: status ?? null, archived, search, page }), [keep, status, archived, search, page]);
  const write = useWriteAccess(session, "leads:dispatch", "start or run campaigns");
  const refusal = write.allowed ? undefined : (write.reason ?? undefined);
  const campaigns = useCampaignPage(session, { page, pageSize: PAGE_SIZE, status, search, archived });

  const data = campaigns.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  // A page that lost its rows (a running campaign finished under the Running filter, one was
  // archived) steps back to the last page that has some, rather than saying none match. Only
  // on the server's answer for THIS page, never on the previous page's placeholder.
  const settledPages = data && !campaigns.isPlaceholderData ? pages : undefined;
  useEffect(() => {
    if (settledPages !== undefined && page > settledPages) setPage(settledPages);
  }, [page, settledPages]);
  const everything = data ? Object.values(data.status_counts).reduce((a, b) => a + b, 0) : 0;
  // `?from=list`: the campaign page then leads back here rather than to its agent.
  const detail = (id: string) => href(`/c/${slug}/campaigns/${id}?${FROM_LIST}`);
  const newHref = href(`/c/${slug}/campaigns/new`);
  const at = (path: string) => href(`/c/${slug}${path}`);
  const filtered = Boolean(status || search || archived);
  // Until the first answer arrives nobody knows whether this account has campaigns; after
  // it, an account with none gets the first-run panel and no toolbar over nothing.
  const firstRun = data !== undefined && everything === 0 && data.archived_total === 0 && !filtered;

  const chooseStatus = (next: CampaignStatus | undefined) => {
    setStatus(next);
    setPage(1);
  };
  const runSearch = (query: string) => {
    setSearch(query);
    setPage(1);
  };
  const clearAll = () => {
    setTyped("");
    runSearch("");
    setArchived(false);
    chooseStatus(undefined);
  };

  const newButton = write.allowed ? (
    <Link href={newHref} className={PRIMARY_BUTTON}>
      <Plus aria-hidden className="h-4 w-4" />
      <span>
        New{" "}<span className="max-sm:sr-only">campaign</span>
      </span>
    </Link>
  ) : (
    <span title={refusal} aria-disabled className={`${PRIMARY_BUTTON} cursor-not-allowed opacity-60`}>
      <Plus aria-hidden className="h-4 w-4" />
      <span>
        New{" "}<span className="max-sm:sr-only">campaign</span>
      </span>
    </span>
  );

  return (
    <PageStack>
      <CampaignTop list />
      <PageTop summary={firstRun ? "Your agent calls a list of people for you." : undefined} actions={firstRun ? undefined : newButton} />
      <Panel className="space-y-3 empty:hidden">
        <CallingOutNotice />
        <RestrictionNote reason={write.reason} />
      </Panel>
      <section aria-label="Campaigns" className="rounded-card border border-line bg-surface">

      {/* A failed first read leaves nothing to filter; a filter in use stays, so it can be let go. */}
      {!firstRun && (data !== undefined || campaigns.isLoading || filtered) && (
        <div className="space-y-3 px-(--panel-x) py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <StatusFilter
              options={segmentOptions(data?.status_counts, everything, status, data?.archived_total ?? 0, archived)}
              value={archived ? ARCHIVED : (status ?? ALL)}
              onValueChange={(next) => {
                setArchived(next === ARCHIVED);
                chooseStatus(next === ARCHIVED ? undefined : initialStatus(next));
              }}
            />
            <FoldedSearch value={typed} onValueChange={setTyped} onSearch={runSearch} />
          </div>
          {data && filtered && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-muted">
              <span className="tabular-nums">
                {formatCount(data.total)} of {formatCount(everything)} {everything === 1 ? "campaign" : "campaigns"}
                {search ? <> matching &ldquo;{search}&rdquo;</> : null}
              </span>
              <button
                type="button"
                onClick={clearAll}
                className="rounded-sm font-emphasis text-ink underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:-my-3 touch:min-h-11"
              >
                Show all
              </button>
            </p>
          )}
        </div>
      )}

      {campaigns.isLoading ? (
        <RowsSkeleton />
      ) : !data ? (
        <div className="px-(--panel-x) py-(--panel-y)">
        <ProblemNotice
          what="Your campaigns did not load."
          error={campaigns.error ?? new Error("Your campaigns did not load.")}
          onRetry={() => void campaigns.refetch()}
        />
        </div>
      ) : firstRun ? (
        <FirstRun canWrite={write.allowed} newHref={newHref} />
      ) : data.items.length === 0 ? (
        <div className="border-t border-line px-(--panel-x) py-(--panel-y)">
          <EmptyState variant="filtered" message="No campaign matches." onClear={clearAll} clearLabel="Show all campaigns" />
        </div>
      ) : (
        <div>
          {campaigns.error ? (
            <div className="px-(--panel-x) pb-(--panel-y)">
              <ProblemNotice what="Your campaigns did not load again." error={campaigns.error} onRetry={() => campaigns.refetch()} />
            </div>
          ) : null}
          <ul
            aria-label="Your campaigns"
            aria-busy={campaigns.isPlaceholderData || undefined}
            className={`divide-y divide-line border-t border-line transition-opacity duration-(--duration-fast) motion-reduce:transition-none ${
              campaigns.isPlaceholderData ? "opacity-60" : ""
            }`}
          >
            {data.items.map((row) => (
              <CampaignRow
                key={row.id}
                campaign={row}
                href={detail(row.id)}
                canWrite={write.allowed}
                refusal={refusal}
                at={at}
              />
            ))}
          </ul>
          {pages > 1 && (
            <div className="border-t border-line px-(--panel-x) py-3">
              <Pagination count={pages} page={page} onPageChange={setPage} label="Campaign pages" />
            </div>
          )}
        </div>
      )}
      </section>
    </PageStack>
  );
}

/**
 * Search behind its own button, so a short list is not headed by an empty box. "/" opens it too, and
 * it stays open while it holds a word.
 */
function FoldedSearch({ value, onValueChange, onSearch }: { value: string; onValueChange: (next: string) => void; onSearch: (query: string) => void }) {
  const [open, setOpen] = useState(value !== "");
  const box = useRef<HTMLInputElement>(null);
  const show = useCallback(() => {
    flushSync(() => setOpen(true));
    box.current?.focus();
  }, []);
  useEffect(() => {
    if (open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if ((event.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable='true']")) return;
      event.preventDefault();
      show();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, show]);
  if (!open) {
    return (
      <button type="button" aria-label="Search campaigns by name" title="Search" className={ICON_BUTTON} onClick={show}>
        <Search aria-hidden className="h-4 w-4" />
      </button>
    );
  }
  return (
    <SearchField
      ref={box}
      label="Search campaigns by name"
      hideLabel
      placeholder="Search by name"
      value={value}
      onValueChange={onValueChange}
      onSearch={onSearch}
      slashToFocus
      onBlur={() => {
        if (value === "") setOpen(false);
      }}
      className="w-full sm:w-64 sm:shrink-0"
    />
  );
}

const ICON_BUTTON = `${SECONDARY_BUTTON_SM} size-8.5 shrink-0 justify-center px-0! touch:size-11`;

/**
 * One campaign on one line: its name, its state, how far it has got, and its actions. The whole row
 * opens it (the name's link is stretched over the row), and the actions sit above that link so
 * pressing one does not navigate. The kind of call and its dates are on the campaign's own page.
 *
 * From `md` the reach and the buttons take fixed columns, so the bars of every row line up and can be
 * compared down the page; below that they stand under the name.
 */
function CampaignRow({
  campaign,
  href,
  canWrite,
  refusal,
  at,
}: {
  campaign: CampaignSummary;
  href: string;
  canWrite: boolean;
  refusal: string | undefined;
  at: (path: string) => string;
}) {
  const { session } = useClientRealm();
  const phoneServiceDown = usePhoneServiceDown(session);
  const note = listBlockerNote(campaign);
  const readReview = campaign.archived_at == null && needsReviewRead(campaign);
  const review = useCampaignProgress(session, readReview ? campaign.id : null);
  // Until the campaign has been read, a complaint pause offers its Review rather than a
  // Resume that may flip to Review a moment later.
  const held = readReview && (review.data === undefined || reviewHoldsResume(review.data));
  const over = campaign.archived_at != null || campaign.status === "completed" || campaign.status === "cancelled";
  const fix = over ? null : rowFix(campaign, at, href, held);
  const state =
    note && !over ? (
      <StatusPill tone={note.tone} wrap>
        {note.badge}
      </StatusPill>
    ) : (
      <CampaignStatusPill
        status={campaign.status}
        pauseReason={campaign.pause_reason}
        startsAt={campaign.scheduled_start_at}
        phoneServiceDown={phoneServiceDown}
      />
    );
  return (
    <li
      data-status={campaign.status}
      className="relative flex flex-wrap items-center gap-x-4 gap-y-2 px-(--panel-x) py-3 transition-colors duration-(--duration-fast) hover:bg-ink/[0.02] motion-reduce:transition-none md:grid md:grid-cols-[minmax(0,1fr)_15.25rem_4.75rem] touch:md:grid-cols-[minmax(0,1fr)_15.25rem_6rem]"
    >
      <div className="flex min-w-0 basis-full flex-wrap items-center gap-x-2.5 gap-y-1">
        <Link
          href={href}
          className="min-w-0 rounded-sm text-body font-semibold text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          {campaign.name}
        </Link>
        <FlashValue value={`${campaign.status}:${campaign.pause_reason ?? ""}`}>
          {fix ? (
            // One mark for what it needs, and it is the way to put it right.
            <Link
              href={fix.href}
              title={fix.label}
              aria-label={`${fix.label}: ${campaign.name}`}
              className="relative z-raised rounded-[7px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:after:absolute touch:after:-inset-x-1 touch:after:-inset-y-4 touch:after:content-['']"
            >
              {state}
            </Link>
          ) : (
            state
          )}
        </FlashValue>
      </div>
      <Reach campaign={campaign} />
      <RowActions campaign={campaign} canWrite={canWrite} refusal={refusal} fix={fix} held={held} />
    </li>
  );
}

/**
 * How far the campaign has got: who was reached out of everyone on its list, as a bar and its
 * figure. A campaign that has not started has nothing to measure, so it says how many people are
 * on it instead of drawing an empty bar.
 *
 * Hand-drawn rather than the kit's `ProgressBar`: that is a single-task bar with a heading
 * and an 8px track, and twenty-five of them read as a wall; this one is a 6px track whose
 * fill takes the row's state (brand while it calls or once it finished, amber while
 * paused, grey once stopped). A running campaign's fill carries the call log's `live-sheen`
 * band, the same "still going" mark a live call has; reduced motion drops the band and
 * the Running word says it.
 */
function Reach({ campaign }: { campaign: CampaignSummary }) {
  const { status, connected, contacts } = campaign;
  if (status === "draft" || status === "scheduled" || contacts === 0) {
    return (
      <p className="min-w-0 flex-1 text-meta tabular-nums text-ink-muted">
        {contacts === 0 ? "No people yet" : `${formatCount(contacts)} ${contacts === 1 ? "person" : "people"}`}
      </p>
    );
  }
  const fraction = Math.min(1, connected / contacts);
  const fill = status === "paused" ? "bg-chart-warn" : status === "cancelled" ? "bg-chart-neutral" : "bg-brand";
  const words = `${formatCount(connected)} of ${formatCount(contacts)} reached`;
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3" title={words}>
      <div
        role="progressbar"
        aria-label={`${campaign.name}: reached`}
        aria-valuemin={0}
        aria-valuemax={contacts}
        aria-valuenow={connected}
        aria-valuetext={words}
        className="relative h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-ink/[0.07]"
      >
        <div
          className={`absolute inset-0 origin-left overflow-hidden rounded-full ${fill} transition-transform duration-(--duration-slow) ease-(--ease-out-strong) motion-reduce:transition-none`}
          style={{ transform: `scaleX(${fraction})` }}
        >
          {status === "running" && (
            <span aria-hidden data-live-sheen className="live-sheen absolute inset-y-0 -left-1/2 w-1/2" />
          )}
        </div>
      </div>
      <FlashValue value={`${connected}/${contacts}`} className="shrink-0 text-right text-meta tabular-nums text-ink-muted md:min-w-18">
        {formatCount(connected)} / {formatCount(contacts)}
      </FlashValue>
    </div>
  );
}

/**
 * THE FIRST VISIT: the account has never made a campaign.
 *
 * Three steps and one button. The steps are a real sequence (the new-campaign flow asks
 * for them in this order), so they are numbered; everything a person needs only once sits
 * behind "How it works". A reader who may not start campaigns is told by `RestrictionNote`
 * above and gets no button that would be refused.
 */
const FIRST_STEPS = ["Pick the agent who calls", "Add the people to call", "Check and start"];

function FirstRun({ canWrite, newHref }: { canWrite: boolean; newHref: string }) {
  return (
    <section
      aria-labelledby="campaigns-first-run"
      className="py-6"
    >
      <div className="mx-auto flex max-w-md flex-col items-center text-center">
        <div className="w-full max-w-60">
          <EmptySketch kind="campaigns" />
        </div>
        <h2 id="campaigns-first-run" className="mt-6 text-heading text-ink">
          No campaigns yet
        </h2>
        <p className="mt-1 text-body text-ink-muted">Start one in three steps.</p>
        <ol className="mt-6 grid w-full grid-cols-1 gap-2 text-left sm:grid-cols-3 sm:gap-3">
          {FIRST_STEPS.map((step, index) => (
            <li
              key={step}
              className="flex items-center gap-3 py-1 sm:flex-col sm:items-start sm:gap-2"
            >
              <span
                aria-hidden
                className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line text-xs font-semibold tabular-nums text-ink-muted"
              >
                {index + 1}
              </span>
              <span className="text-meta font-emphasis text-ink">{step}</span>
            </li>
          ))}
        </ol>
        {canWrite && (
          <Link href={newHref} className={`${PRIMARY_BUTTON_LG} mt-6 justify-center max-sm:w-full`}>
            <Plus aria-hidden className="h-4 w-4" />
            New campaign
          </Link>
        )}
        <HowItWorks
          headingLevel={3}
          className="mt-5 w-full text-left"
          items={[
            "People on your do-not-call list are skipped.",
            "You see who was reached, and can pause or stop at any time.",
          ]}
        />
      </div>
    </section>
  );
}

/** The loading rows: the shape of a campaign row, so nothing jumps when the real ones land. */
function RowsSkeleton() {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">Loading your campaigns…</span>
      <div aria-hidden className="divide-y divide-line border-t border-line">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="grid grid-cols-1 gap-x-6 gap-y-3 px-(--panel-x) py-5 md:grid-cols-[minmax(0,1fr)_15.25rem_4.75rem] touch:md:grid-cols-[minmax(0,1fr)_15.25rem_6rem] md:items-center">
            <div className="h-4 w-48 max-w-full animate-pulse rounded bg-ink/[0.08] motion-reduce:animate-none" />
            <div>
              <div className="h-1.5 w-full animate-pulse rounded-full bg-ink/[0.07] motion-reduce:animate-none" />
            </div>
            <span />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The fix for a row that is stuck, as a button-styled link: the way out of an automatic
 * pause (add credit, raise the limit, review the opt-outs while the review is owed) or the
 * draft's missing consent answer, which is given on the campaign's own page.
 */
function rowFix(
  campaign: CampaignSummary,
  at: (path: string) => string,
  detail: string,
  reviewOwed: boolean,
): { href: string; label: string } | null {
  if (campaign.status === "paused") {
    if (campaign.pause_reason === "out_of_credit") return { href: at("/billing?tab=credits"), label: "Add credit" };
    if (campaign.pause_reason === "spend_cap") return { href: at("/billing?tab=usage#spending-limit"), label: "Raise limit" };
    if (reviewOwed) return { href: detail, label: "Review" };
  }
  // The row shows no question, so the button names what it asks for: "Answer" alone
  // answered nothing the owner could see.
  if (campaign.consent_provenance_blocker === "consent_provenance_missing") return { href: `${detail}&tab=checks`, label: "Add list source" };
  if (campaign.consent_provenance_blocker === "consent_source_refused") return { href: `${detail}&tab=checks`, label: "Fix list source" };
  if ((campaign.launch_blockers ?? 0) > 0) return { href: `${detail}&tab=checks`, label: "See what to fix" };
  return null;
}

/**
 * The statuses `campaigns/archive.delete_campaign` can ever delete. An archived campaign in any
 * other (one paused by its archiving) is refused whatever the switch says, so it gets no button.
 */
const DELETABLE_WHEN_ARCHIVED: ReadonlySet<string> = new Set(["draft", "completed", "cancelled"]);

type RowProps = {
  campaign: CampaignSummary;
  canWrite: boolean;
  refusal: string | undefined;
  /** The way to put right what stopped it, which its state's own mark opens too. */
  fix: ReturnType<typeof rowFix>;
  /** An opt-out review is still owed, so it is not resumed from here. */
  held: boolean;
};

/**
 * Pause or Resume is a button, and Restore on an archived one. Everything else is in the menu beside
 * it: the fix for a campaign something holds, Duplicate on every row (founder, 16 Nov 2026), Archive,
 * Delete.
 *
 * Archive, and a delete, are confirmed in one line first. Delete is for a draft that never called
 * anyone (founder, 15 Nov 2026), or an archived campaign while the build-phase switch
 * `campaign_delete_started` is on; the server decides (`DELETE /v1/campaigns/{id}`) and a refusal
 * shows in the dialog.
 */
function RowActions({ campaign, canWrite, refusal, fix, held }: RowProps) {
  const { session, href } = useClientRealm();
  const router = useRouter();
  const [confirming, setConfirming] = useState<"archive" | "delete" | null>(null);

  const duplicate = useDuplicateCampaign(session, campaign.id);
  const onePress = useOnePress();
  useActionFeedback(duplicate, {
    errorTitle: "Could not copy this campaign",
    successToast: "Copy made as a new draft",
  });
  // Archive's refusal is said in its confirm dialog; Restore has no dialog, and a row has no
  // room for a notice, so Restore is its own mutation whose refusal is toasted.
  const shelve = useArchiveCampaign(session, campaign.id);
  const shelving = useActionFeedback(shelve, {
    errorDisplay: "inline",
    successToast: (out) =>
      out.call_backs_called_off > 0
        ? `Campaign archived. ${out.call_backs_called_off === 1 ? "1 call-back" : `${formatCount(out.call_backs_called_off)} call-backs`} called off.`
        : "Campaign archived",
    successDescription: (out) =>
      out.call_backs_called_off > 0 ? "Undo brings the campaign back, not the call-backs." : undefined,
    undo: () => restoring.run("restore"),
  });
  const restore = useArchiveCampaign(session, campaign.id);
  const restoring = useActionFeedback(restore, {
    errorTitle: `Could not restore ${campaign.name}`,
    successToast: "Campaign restored",
  });
  // The row carries no count, so the campaign is read when Archive is asked for.
  const asked = useCampaignProgress(session, confirming === "archive" ? campaign.id : null);
  const remove = useDeleteCampaign(session, campaign.id);
  const removing = useActionFeedback(remove, {
    errorDisplay: "inline",
    successToast: campaign.status === "draft" ? "Draft deleted" : "Campaign deleted",
  });

  const archived = campaign.archived_at != null;
  // Stop pauses, so a campaign its owner is done with half-way is `paused` for good, and a draft
  // whose repeat ran has calls to keep and is never deleted. Both are put away like a finished one.
  const canPutAway =
    campaign.status === "completed" ||
    campaign.status === "cancelled" ||
    campaign.status === "paused" ||
    (campaign.status === "draft" && campaign.launched_at != null);
  const deletable = archived
    ? DELETABLE_WHEN_ARCHIVED.has(campaign.status)
    : campaign.status === "draft" && campaign.launched_at == null;

  const more: MenuItem[] = [
    ...(fix
      ? [{ id: "fix", label: fix.label, icon: <ListChecks aria-hidden className="h-4 w-4" />, href: fix.href }]
      : []),
    {
      id: "duplicate",
      label: "Duplicate",
      icon: <Copy aria-hidden className="h-4 w-4" />,
      disabled: !canWrite || duplicate.isPending || duplicate.isSuccess,
      hint: refusal,
      onSelect: () =>
        onePress((release) =>
          duplicate.mutate(
            { with_unreached: false },
            { onSuccess: (made) => router.push(href(`/c/${session.orgSlug}/campaigns/${made.id}?${FROM_LIST}`)), onError: release },
          ),
        ),
    },
    // F-10: one that is calling, or has a start planned, is stopped first.
    ...(canPutAway && !archived
      ? [
          {
            id: "archive",
            label: "Archive",
            icon: <Archive aria-hidden className="h-4 w-4" />,
            disabled: !canWrite,
            hint: refusal,
            onSelect: () => setConfirming("archive"),
          },
        ]
      : []),
    ...(deletable
      ? [
          {
            id: "delete",
            label: "Delete",
            icon: <Trash2 aria-hidden className="h-4 w-4" />,
            tone: "danger" as const,
            separated: true,
            disabled: !canWrite,
            hint: refusal,
            onSelect: () => setConfirming("delete"),
          },
        ]
      : []),
  ];

  return (
    <div className="relative z-raised ml-auto flex items-center justify-end gap-2">
      {archived ? (
        <ActionButton
          variant="secondary-sm"
          title={refusal}
          disabled={!canWrite}
          status={restoring.status}
          pendingLabel="Restoring…"
          successLabel="Restored"
          onClick={() => restoring.run("restore")}
          aria-label={`Restore ${campaign.name}`}
        >
          <ArchiveRestore aria-hidden className="h-3.5 w-3.5" />
          Restore
        </ActionButton>
      ) : (campaign.status === "running" || campaign.status === "paused") && !held ? (
        <PauseOrResume campaign={campaign} canWrite={canWrite} refusal={refusal} />
      ) : null}
      <Menu
        label={`More for ${campaign.name}`}
        items={more}
        trigger={
          <button type="button" aria-label={`More for ${campaign.name}`} className={ICON_BUTTON}>
            <MoreHorizontal aria-hidden className="h-4 w-4" />
          </button>
        }
      />
      {confirming === "archive" && (
        <ConfirmDialog
          title="Archive this campaign?"
          confirmLabel="Archive"
          pendingLabel="Archiving"
          cancelLabel="Keep it"
          status={shelving.status}
          error={shelving.error ?? null}
          onCancel={() => {
            shelving.reset();
            setConfirming(null);
          }}
          tone="primary"
          onConfirm={() => shelve.mutate("archive", { onSuccess: () => setConfirming(null) })}
        >
          <span className="block">Its calls and results are kept. You can restore it.</span>
          {asked.data && asked.data.call_backs_waiting > 0 && (
            <span className="block">
              {asked.data.call_backs_waiting === 1
                ? "The call-back it promised is called off. Restore does not bring it back."
                : `The ${formatCount(asked.data.call_backs_waiting)} call-backs it promised are called off. Restore does not bring them back.`}
            </span>
          )}
          {asked.isError && !asked.data && (
            <span className="block">Any call-backs it promised are called off. Restore does not bring them back.</span>
          )}
        </ConfirmDialog>
      )}
      {confirming === "delete" && (
        <ConfirmDialog
          title={campaign.status === "draft" ? "Delete this draft?" : "Delete this campaign?"}
          confirmLabel="Delete"
          pendingLabel="Deleting"
          cancelLabel="Keep it"
          status={removing.status}
          error={removing.error ?? null}
          onCancel={() => {
            removing.reset();
            setConfirming(null);
          }}
          onConfirm={() => remove.mutate(undefined, { onSuccess: () => setConfirming(null) })}
        >
          <span className="block">
            {campaign.status === "draft"
              ? "The draft and its list are removed. This cannot be undone."
              : "Its list of people and sources are removed for good. Its calls and charges stay in your call logs and bills."}
          </span>
        </ConfirmDialog>
      )}
    </div>
  );
}

/**
 * Pause or Resume, bound to the row's own id. Resume waits only on an opt-out review still owed
 * (`reviewHoldsResume`, as the campaign page's Start); after a credit or spending-limit pause it
 * sits beside the fix, and whether the cause still holds is the server's answer. The new state shows
 * in the row's own status.
 */
function PauseOrResume({ campaign, canWrite, refusal }: Pick<RowProps, "campaign" | "canWrite" | "refusal">) {
  const { session } = useClientRealm();
  const setStatus = usePauseCampaign(session, campaign.id);
  const feedback = useActionFeedback(setStatus, {
    errorTitle: `Could not change ${campaign.name}`,
  });
  const action = campaign.status === "running" ? "pause" : "resume";
  // The row is read again before the button's word goes, so the word is the press's, not the row's.
  const said = setStatus.variables ?? action;
  const Icon = action === "pause" ? Pause : Play;
  return (
    <ActionButton
      variant="secondary-sm"
      title={refusal ?? (action === "pause" ? "Pause" : "Resume")}
      disabled={!canWrite}
      status={feedback.status}
      // The icon alone is drawn; the words are heard, as the press's own and not the row's next action's.
      pendingLabel={said === "pause" ? "Pausing…" : "Resuming…"}
      successLabel={said === "pause" ? "Paused" : "Resumed"}
      className="size-8.5 justify-center px-0! touch:size-11"
      onClick={() => {
        // While it still reads "Paused", the row's next action is already Resume: a second press
        // of the same finger must not start the calls again.
        if (feedback.status !== "success") feedback.run(action);
      }}
      aria-label={`${action === "pause" ? "Pause" : "Resume"} ${campaign.name}`}
    >
      <Icon aria-hidden className="h-4 w-4" />
    </ActionButton>
  );
}
