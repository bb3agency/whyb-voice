"use client";

/**
 * THE CALL LOG: every call, newest first, filtered on the server (REDESIGN-2).
 *
 * PRIMARY JOB: find the calls that need you and open one.
 *
 * How the call ENDED stands over the rows as quick filters ("Needs you" first). Every other filter is
 * behind the filter button (founder, 26 Dec 2026: one line per call, nothing over it that is not used
 * daily): WHEN as a span of India-time days (`DateRangePicker`, `lib/callFilters`), WHICH WAY, FROM which
 * campaign or Inbound line (D-1006), whether free-trial test calls are included, the order, and the saved
 * views. Whatever narrows the list is a chip under the quick filters that takes it off, so a closed panel
 * never hides that calls are left out. One agent's calls arrive by link from that agent's page
 * (`?agent_id=`), and a STATUS (no answer, failed …) from the dashboard's "did not connect" row; both are
 * such chips. Every filter is a server query, never a slice of the loaded page, so a filtered count is a
 * fact about the business, not about our paging.
 *
 * "Export CSV" downloads the same filtered log (owner-only on the server, audited), so
 * the file is the table.
 *
 * Each call carries the follow-up actions (`components/calls/followUpActions`): a swipe on
 * a phone, where the log is a list rather than a table, and the row's ⋯ menu elsewhere.
 */

import { BiggerFiles } from "@/components/askUs/BiggerFiles";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Download, PhoneOutgoing } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { DateRangePicker, type DateRange } from "@/components/arc/calendar";
import { useActionFeedback } from "@/components/arc/feedback";
import { FilterToolbar, type ActiveFilter } from "@/components/arc/filter-toolbar";
import { daysBetween, formatDateRange } from "@/components/arc/ist-dates";
import { RowMenu } from "@/components/arc/menu";
import { useFollowUpActions, type Dialer, type FollowUpTarget } from "@/components/calls/followUpActions";
import { DataTable, sortRows, type SortState } from "@/components/console/dataTable";
import { FiltersButton, IN_CARD, LIST_TABLE, ListCard, PageMenu, QuickFilters, ROW_MENU } from "@/components/console/listTools";
import { SavedViewBar } from "@/components/console/savedViewBar";
import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { PipMark } from "@/components/illustration/pip";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { LoadMore } from "@/components/interior/load-more";
import { FIELD, PRIMARY_BUTTON, ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCount, istDateStamp } from "@/components/ui";
import { canDialOut } from "@/lib/agentState";
import { useAgents } from "@/lib/api/agents";
import { useCampaignProgress, useCampaigns } from "@/lib/api/campaigns";
import { useInboundLines } from "@/lib/api/inboundLines";
import type { CallSummary } from "@/lib/api/client";
import {
  queryKeys,
  useActAccess,
  useCallsLog,
  useExportCalls,
  usePrefetchCall,
  useWriteAccess,
  type CallsLogFilters,
} from "@/lib/api/hooks";
import { useReadAhead } from "@/lib/readAhead";
import { readScreenMemory, useRememberScreen } from "@/lib/screenMemory";
import {
  useCallViews,
  useDeleteCallView,
  useSaveCallView,
  type CallView,
  type CallViewBody,
  type CallViewFilters,
} from "@/lib/api/callViews";
import { useLiveCalls, type CallLive } from "@/lib/api/liveCalls";
import { useClientRealm } from "@/lib/api/session";
import {
  DIRECTIONS,
  FOLLOW_UP,
  OUTCOMES,
  RANGES,
  callWindow,
  shiftDay,
  type CallDirection,
  type CallOutcome,
} from "@/lib/callFilters";
import { callTitle } from "@/lib/callReview";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { makeCallHref } from "@/lib/api/oneCall";
import { openAssistant } from "@/lib/copilot/launcher";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";
import { lookup } from "@/lib/lookup";
import { describeViewDays, endsToday, fromViewDays, toViewDays } from "@/lib/viewDays";

import { CampaignTop } from "../campaigns/CampaignTop";

import { CallAgain, CallAgainOneByOne, type CallAgainScope } from "./CallAgain";
import { RetentionLine } from "./RetentionLine";
import { callColumns, liveOf } from "./callColumns";
import { CallsPhoneList } from "./CallsPhoneList";
import { callSource, sourcePath } from "./callSource";
import { endedReads, liveIds, withLive } from "./liveRows";
import { wordsFor } from "@/lib/plainWords";
import { say, sayCount, sayWith } from "@/lib/words/say";

/** Below `sm` the log is a swipeable list, not a table (different markup, so a query). */
const PHONE = "(max-width: 639px)";


/** The assistant's "When" words, as the span of days they mean. */
function rangeDays(value: string, today: string): DateRange | null {
  if (value === "today") return { start: today, end: today };
  if (value === "7d") return { start: shiftDay(today, -6), end: today };
  if (value === "30d") return { start: shiftDay(today, -29), end: today };
  return null;
}

/** "calls from the last 7 days, missed, incoming, not marked done" — a view's line. */
function describeCallView(
  filters: CallViewFilters,
  names: { agent?: string; campaign?: string; line?: string },
): string | null {
  const parts: string[] = [];
  const when = describeViewDays(filters.when);
  if (when) parts.push(say("calls from {when}", { when }));
  const outcome = OUTCOMES.find((o) => o.value === filters.outcome);
  if (outcome) parts.push(outcome.label.toLowerCase());
  const way = DIRECTIONS.find((d) => d.value === filters.direction);
  if (way) parts.push(way.label.toLowerCase());
  const follow = FOLLOW_UP.find((f) => f.value === filters.follow_up);
  if (follow) parts.push(follow.label.toLowerCase());
  if (filters.callback_open === true) parts.push(say("a call-back waiting"));
  if (filters.callback_open === false) parts.push(say("no call-back waiting"));
  if (filters.test_calls === false) parts.push(say("no test calls"));
  if (filters.agent_id) parts.push(say("agent {name}", { name: names.agent ?? say("no longer here") }));
  if (filters.campaign_id) parts.push(say("campaign {name}", { name: names.campaign ?? say("no longer here") }));
  if (filters.inbound_line_id) parts.push(say("line {name}", { name: names.line ?? say("no longer here") }));
  return parts.length ? parts.join(", ") : null;
}

/** The quick filters in sight; the rest wait under More. A phone has room for two. */
const IN_SIGHT: ReadonlySet<string> = new Set(["", "needs_you", "missed", "call_back_booked"]);
const IN_SIGHT_ON_A_PHONE: ReadonlySet<string> = new Set(["", "needs_you"]);
const QUICK = [
  { value: "", get label() { return say("All"); } },
  ...(["needs_you", "missed", "call_back_booked", "answered", "transferred", "hung_up_early"] as const).flatMap((value) =>
    OUTCOMES.filter((outcome) => outcome.value === value),
  ),
];

/** The orders the rows can be put in, over the calls loaded. The log itself is newest first. */
const ORDERS = [
  { value: "started asc", get label() { return say("Oldest first"); } },
  { value: "duration desc", get label() { return say("Longest first"); } },
  { value: "duration asc", get label() { return say("Shortest first"); } },
  { value: "status asc", get label() { return say("Outcome, A to Z"); } },
  { value: "status desc", get label() { return say("Outcome, Z to A"); } },
];
function orderOf(value: string): SortState {
  const [id, direction] = value.split(" ");
  return id ? { id, direction: direction === "desc" ? "desc" : "asc" } : null;
}

const SUMMARISE = "Summarise my latest calls: what callers wanted, and what I should follow up.";

/**
 * One page of the log. A paged read rather than the whole history: the log grows without
 * bound, and the reader asks for older calls with "Show older calls".
 */
const CALLS_PAGE_SIZE = 100;

/** Statuses a link may ask for; only shown as a chip that clears them. */
const STATUS_WORDS: Record<string, string> = {
  // The home screen's "missed calls": unanswered, busy, voicemail and failed together.
  missed: "missed",
  get in_progress() { return say("in progress"); },
  completed: "completed",
  no_answer: "unanswered",
  busy: "busy",
  voicemail: "voicemail",
  failed: "failed",
};

function initialStatus(param: string | null): string | undefined {
  return param && Object.hasOwn(STATUS_WORDS, param) ? param : undefined;
}

/** The log's filters as `lib/screenMemory` keeps them between visits in one tab. */
interface CallsMemory {
  status: string;
  agentId: string;
  campaignId: string;
  inboundLineId: string;
  outcome: string;
  direction: string;
  dates: DateRange | null;
  testCalls: boolean;
  followUp: string;
  callbackOpen: boolean;
  activeViewId: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The filters a link may name; a link that names any opens on what it names alone. */
const LINK_FILTERS = ["status", "agent_id", "campaign_id", "inbound_line_id", "outcome", "day", "test_calls"];

/** The "From" control's value: one campaign or one Inbound line, never both. */
type SourceChoice = { campaignId?: string; inboundLineId?: string };

function sourceValue({ campaignId, inboundLineId }: SourceChoice): string {
  if (campaignId) return `campaign:${campaignId}`;
  if (inboundLineId) return `line:${inboundLineId}`;
  return "";
}

function sourceOf(value: string): SourceChoice {
  const [kind, id] = value.split(":", 2);
  if (kind === "campaign" && id) return { campaignId: id };
  if (kind === "line" && id) return { inboundLineId: id };
  return {};
}

/** `?day=` (an IST date): the home screen's "missed calls today" opens on that day only. */
function linkedDay(param: string | null): DateRange | null {
  return param && DAY.test(param) ? { start: param, end: param } : null;
}

/**
 * Where the log was left, read once at mount, every value checked against what the
 * controls offer. A link that names a filter opens on that filter alone, as it always did.
 */
function rememberedCalls(slug: string, params: URLSearchParams): Partial<CallsMemory> {
  if (LINK_FILTERS.some((name) => params.has(name))) return {};
  const kept = readScreenMemory<CallsMemory>(`${slug}:calls`) ?? {};
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
  const dates = kept.dates;
  return {
    status: initialStatus(text(kept.status) ?? null),
    agentId: text(kept.agentId),
    campaignId: text(kept.campaignId),
    inboundLineId: text(kept.inboundLineId),
    outcome: OUTCOMES.find((o) => o.value === kept.outcome)?.value,
    direction: DIRECTIONS.find((d) => d.value === kept.direction)?.value,
    dates:
      dates && typeof dates === "object" && DAY.test(String(dates.start)) && DAY.test(String(dates.end))
        ? { start: dates.start, end: dates.end }
        : null,
    testCalls: typeof kept.testCalls === "boolean" ? kept.testCalls : undefined,
    followUp: FOLLOW_UP.find((f) => f.value === kept.followUp)?.value,
    callbackOpen: typeof kept.callbackOpen === "boolean" ? kept.callbackOpen : undefined,
    activeViewId: text(kept.activeViewId),
  };
}

const targetOf = (call: CallSummary): FollowUpTarget => ({
  key: call.id,
  name: callTitle(call),
  phone: call.caller_e164,
  leadId: call.lead_id ?? null,
  callId: call.id,
  played: call.played != null,
  followUpState: call.follow_up_state as FollowUpTarget["followUpState"],
  agentId: call.agent_id,
});

export function CallsScreen({ slug }: { slug: string }) {
  // `href` keeps the D-22 operator session across in-realm links (session.tsx).
  const { session, href } = useClientRealm();
  const params = useSearchParams();
  // Opening a call and pressing Back comes back to the same filters (`lib/screenMemory`).
  const [kept] = useState(() => rememberedCalls(slug, params));
  const [status, setStatus] = useState<string | undefined>(() => initialStatus(params.get("status")) ?? kept.status);
  const [agentId, setAgentId] = useState<string | undefined>(() => params.get("agent_id") || kept.agentId);
  const [campaignId, setCampaignId] = useState<string | undefined>(() => params.get("campaign_id") || kept.campaignId);
  // A line's page links here with `?inbound_line_id=` (D-1006), as a campaign's results do.
  const [inboundLineId, setInboundLineId] = useState<string | undefined>(() =>
    params.get("campaign_id") ? undefined : params.get("inbound_line_id") || kept.inboundLineId,
  );
  const setSource = (choice: SourceChoice) => {
    setCampaignId(choice.campaignId);
    setInboundLineId(choice.inboundLineId);
  };
  const [outcome, setOutcome] = useState<CallOutcome | undefined>(
    () => OUTCOMES.find(({ value }) => value === params.get("outcome"))?.value ?? (kept.outcome as CallOutcome | undefined),
  );
  const [direction, setDirection] = useState<CallDirection | undefined>(kept.direction as CallDirection | undefined);
  const [dates, setDates] = useState<DateRange | null>(() => linkedDay(params.get("day")) ?? kept.dates ?? null);
  // On by default: a trial account has only test calls, and a log that hid every one of
  // them would read as "nobody has called". Each one carries a "Test call" tag.
  const [testCalls, setTestCalls] = useState(() =>
    params.get("test_calls") === "false" ? false : (kept.testCalls ?? true),
  );
  /** Marked done or not yet (D-893), and whether a call-back is waiting. */
  const [followUpFilter, setFollowUpFilter] = useState<"done" | "not_done" | undefined>(
    kept.followUp as "done" | "not_done" | undefined,
  );
  const [callbackOpen, setCallbackOpen] = useState<boolean | undefined>(kept.callbackOpen);

  const today = istDateStamp();
  const filters: CallsLogFilters = {
    status,
    agentId,
    campaignId,
    inboundLineId,
    outcome,
    direction,
    testCalls,
    followUp: followUpFilter,
    callbackOpen,
    ...(dates ? callWindow("custom", today, dates.start, dates.end) : {}),
  };
  const calls = useCallsLog(session, { ...filters, pageSize: CALLS_PAGE_SIZE });
  const readAhead = useReadAhead(usePrefetchCall(session));
  const exportCalls = useExportCalls(session);
  // Pressed in a menu, which has closed by the time the file is ready: a toast says it arrived.
  const exporting = useActionFeedback(exportCalls, {
    errorTitle: say("Could not export your calls"),
    successToast: say("Your calls are downloaded"),
  });
  const exportAccess = useWriteAccess(session, "calls:read_raw", say("export your calls"));
  const dispatch = useWriteAccess(session, "leads:dispatch", say("call people again"));
  const place = useWriteAccess(session, "calls:place", say("place calls"));
  const filtered = Boolean(
    status ||
    agentId ||
    campaignId ||
    inboundLineId ||
    outcome ||
    direction ||
    dates ||
    !testCalls ||
    followUpFilter ||
    callbackOpen !== undefined,
  );
  const phone = useMediaQuery(PHONE);
  const panelId = useId();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [order, setOrder] = useState("");

  /* SAVED VIEWS (D-893 L2): every filter on this screen, under a name only this person
     sees. Saving and applying are exact inverses, so a view puts back what it held and
     clears the rest. */
  const callViews = useCallViews(session);
  const [activeViewId, setActiveViewId] = useState<string | undefined>(kept.activeViewId);
  useRememberScreen(`${slug}:calls`, {
    status,
    agentId,
    campaignId,
    inboundLineId,
    outcome,
    direction,
    dates,
    testCalls,
    followUp: followUpFilter,
    callbackOpen,
    activeViewId,
  } satisfies Partial<CallsMemory>);
  const mayView = useActAccess(session, "leads:write", "leads.saved_view", say("save a view"));
  const callViewFilters = (rolling: boolean): CallViewFilters => ({
    status: status ?? null,
    agent_id: agentId ?? null,
    campaign_id: campaignId ?? null,
    inbound_line_id: inboundLineId ?? null,
    outcome: outcome ?? null,
    direction: direction ?? null,
    when: toViewDays(dates, today, rolling),
    test_calls: testCalls,
    follow_up: followUpFilter ?? null,
    callback_open: callbackOpen ?? null,
  });
  const applyCallView = (view: CallView | undefined) => {
    const saved = view?.filters;
    setActiveViewId(view?.id);
    setStatus(saved?.status ?? undefined);
    setAgentId(saved?.agent_id ?? undefined);
    setCampaignId(saved?.campaign_id ?? undefined);
    setInboundLineId(saved?.inbound_line_id ?? undefined);
    setOutcome(saved?.outcome ?? undefined);
    setDirection(saved?.direction ?? undefined);
    setDates(fromViewDays(saved?.when, today));
    setTestCalls(saved?.test_calls ?? true);
    setFollowUpFilter(saved?.follow_up ?? undefined);
    setCallbackOpen(saved?.callback_open ?? undefined);
  };

  /* Who rings a caller back: the agent that took the call when it places calls, else the
     account's first agent that does (`canDialOut`, the one definition). */
  const agents = useAgents(session);
  const campaigns = useCampaigns(session);
  const lines = useInboundLines(session);
  const dialers = useMemo(() => agents.data?.filter(canDialOut), [agents.data]);
  const dialerFor = useCallback(
    (target: FollowUpTarget): Dialer | null => {
      const chosen = dialers?.find((agent) => agent.id === target.agentId) ?? dialers?.[0];
      return chosen ? { id: chosen.id, name: chosen.name } : null;
    },
    [dialers],
  );
  const followUp = useFollowUpActions(session, {
    dialerFor,
    // "None of your agents places calls" only once the list has arrived and says so.
    noDialerReason:
      agents.error != null
        ? say("Your agents did not load. Reload to call.")
        : !agents.data
          ? say("Checking your agents…")
          : undefined,
  });

  // Flattened across the loaded pages, deduped by id: a call landing mid-read shifts
  // rows across an offset boundary, and a duplicate React key would crash the log.
  const seen = new Set<string>();
  const loaded = (calls.data?.pages ?? [])
    .flatMap((page) => page)
    .filter((call) => (seen.has(call.id) ? false : (seen.add(call.id), true)));

  /* LIVE ROWS (D-886). The rows the server calls live are asked about every few seconds;
     a call the read says has ended is kept as ended, no longer asked about, and the log is
     re-read once so the row turns into the finished call in place. */
  const [ended, setEnded] = useState<Readonly<Record<string, CallLive>>>({});
  const live = useLiveCalls(
    session,
    liveIds(loaded).filter((id) => !Object.hasOwn(ended, id)),
  );
  const queryClient = useQueryClient();
  useEffect(() => {
    const fresh = endedReads(live.data).filter((read) => !Object.hasOwn(ended, read.id));
    if (!fresh.length) return;
    setEnded((before) => ({ ...before, ...Object.fromEntries(fresh.map((read) => [read.id, read])) }));
    void queryClient.invalidateQueries({ queryKey: queryKeys.callsLog(session.orgSlug) });
  }, [live.data, ended, queryClient, session.orgSlug]);
  // A failed live read leaves each live row on its own status; the sentence under the count
  // says why "Dialling…" may not move.
  const rows = withLive(loaded, [...(live.isSuccess ? live.data : []), ...Object.values(ended)]);
  /** From the account's agents; an agent no longer there is named by its own rows. */
  const agentName = agentId
    ? (agents.data?.find((agent) => agent.id === agentId)?.name ??
      rows.find((call) => call.agent_id === agentId)?.agent_name ??
      undefined)
    : undefined;
  /* The "From" control's choices: the campaigns and Inbound lines in use. An archived one
     chosen by a link or a saved view is named from its rows, so the chip still says which. */
  const campaignChoices = (campaigns.isSuccess ? campaigns.data : []).filter((c) => !c.archived_at || c.id === campaignId);
  const lineChoices = lines.isSuccess ? lines.data : [];
  const sourcesUnread = campaigns.isError || lines.isError;
  const campaignName = campaignId
    ? (campaignChoices.find((c) => c.id === campaignId)?.name ??
      rows.find((call) => call.campaign?.id === campaignId)?.campaign?.name)
    : undefined;
  const lineName = inboundLineId
    ? (lineChoices.find((l) => l.id === inboundLineId)?.name ??
      rows.find((call) => call.inbound_line?.id === inboundLineId)?.inbound_line?.name)
    : undefined;
  const offerSource = campaignChoices.length + lineChoices.length > 0 || Boolean(campaignId || inboundLineId);

  /*
   * THE CALL LOG, DECLARED TO THE ASSISTANT. The filters are the writable things on this
   * screen ("show me yesterday's missed calls"); each field's options are the same lists
   * the controls render, and `apply` ignores anything else. NOT ONE ROW IS DECLARED: every
   * row carries a caller's number (hard rule 6).
   */
  useCopilotSurface({
    route: "/c/{slug}/calls",
    title: "Call log",
    realm: "client",
    saves: "view",
    fields: [
      {
        id: "calls-outcome",
        label: "How the call ended",
        type: "select",
        value: outcome ?? "",
        options: [{ value: "", label: "Any" }, ...OUTCOMES.map((o) => ({ value: o.value, label: o.label }))],
      },
      {
        id: "calls-range",
        label: "When",
        type: "select",
        value: dates ? "custom" : "all",
        options: RANGES.map((r) => ({ value: r.value, label: r.label })),
        help: "India time. Custom uses the two dates below.",
      },
      { id: "calls-from", label: "From (custom range)", type: "date", value: dates?.start ?? "" },
      { id: "calls-to", label: "To (custom range)", type: "date", value: dates?.end ?? "" },
      {
        id: "calls-direction",
        label: "Which way",
        type: "select",
        value: direction ?? "",
        options: [{ value: "", label: "Both" }, ...DIRECTIONS.map((d) => ({ value: d.value, label: d.label }))],
      },
      {
        id: "calls-follow-up",
        label: "Marked done",
        type: "select",
        value: followUpFilter ?? "",
        options: [{ value: "", label: "Any" }, ...FOLLOW_UP.map((f) => ({ value: f.value, label: f.label }))],
      },
      {
        id: "calls-source",
        label: "From (campaign or Inbound line)",
        type: "select",
        value: sourceValue({ campaignId, inboundLineId }),
        options: [
          { value: "", label: "Any" },
          ...lineChoices.map((l) => ({ value: `line:${l.id}`, label: `Inbound line: ${l.name}` })),
          ...campaignChoices.map((c) => ({ value: `campaign:${c.id}`, label: `Campaign: ${c.name}` })),
        ],
      },
      {
        id: "calls-callback",
        label: "Call-back",
        type: "select",
        value: callbackOpen === undefined ? "" : String(callbackOpen),
        options: [
          { value: "", label: "Any" },
          { value: "true", label: "Waiting" },
          { value: "false", label: "None waiting" },
        ],
      },
    ],
    facts: [
      {
        key: "state",
        label: "What is on screen",
        value: calls.data
          ? "the log below has loaded"
          : calls.error
            ? "the log failed to load, so no call is listed"
            : "still loading",
      },
      { key: "status_link", label: "Status chosen by a link", value: status ? (lookup(STATUS_WORDS, status) ?? status) : "none" },
      { key: "agent_link", label: "Agent chosen by a link", value: agentId ? (agentName ?? agentId) : "none" },
      { key: "campaign_link", label: "Only one campaign's calls?", value: campaignId ? `yes: ${campaignName ?? "one campaign"}` : "no" },
      { key: "line_link", label: "Only one Inbound line's calls?", value: inboundLineId ? `yes: ${lineName ?? "one line"}` : "no" },
      { key: "test_calls", label: "Are test calls included?", value: testCalls ? "yes" : "no" },
      { key: "rows_loaded", label: "Call rows loaded so far", value: String(rows.length) },
      {
        key: "more_pages",
        label: "Are there older calls behind this page?",
        value: calls.hasNextPage ? "yes — the count above is this page, not the total" : "no — the count above is the total",
      },
    ],
    apply: (items) => {
      for (const item of items) {
        const wanted = asText(item.value);
        if (item.field_id === "calls-outcome") {
          setOutcome(OUTCOMES.find((o) => o.value === wanted)?.value);
        } else if (item.field_id === "calls-follow-up") {
          setFollowUpFilter(FOLLOW_UP.find((f) => f.value === wanted)?.value);
        } else if (item.field_id === "calls-source") {
          const offered =
            wanted === "" ||
            lineChoices.some((l) => `line:${l.id}` === wanted) ||
            campaignChoices.some((c) => `campaign:${c.id}` === wanted);
          if (offered) setSource(sourceOf(wanted));
        } else if (item.field_id === "calls-callback") {
          setCallbackOpen(wanted === "true" ? true : wanted === "false" ? false : undefined);
        } else if (item.field_id === "calls-direction") {
          setDirection(DIRECTIONS.find((d) => d.value === wanted)?.value);
        } else if (item.field_id === "calls-range") {
          if (wanted === "all") setDates(null);
          else if (wanted !== "custom") setDates(rangeDays(wanted, today));
        } else if (item.field_id === "calls-from" && /^\d{4}-\d{2}-\d{2}$/.test(wanted)) {
          setDates((prev) => ({ start: wanted, end: prev && prev.end >= wanted ? prev.end : wanted }));
        } else if (item.field_id === "calls-to" && /^\d{4}-\d{2}-\d{2}$/.test(wanted)) {
          setDates((prev) => ({ start: prev && prev.start <= wanted ? prev.start : wanted, end: wanted }));
        }
      }
    },
  });

  const callHref = useCallback((id: string) => href(`/c/${slug}/calls/${id}`), [href, slug]);
  // A menu asks for its items as it opens, so they are the actions of that moment and the columns, with
  // every row they draw, stay as they are.
  const latest = useRef(followUp);
  latest.current = followUp;
  const columns = useMemo(() => callColumns({
    callHref,
    readAhead,
    menu: (call) => {
      const source = callSource(call);
      return (
        <RowMenu
          label={callTitle(call)}
          className={ROW_MENU}
          items={() => [
            ...latest.current.menuItems(targetOf(call)),
            ...(source
              ? [
                  {
                    id: "source",
                    label: source.kind === "campaign" ? say("Open the campaign") : say("Open the Inbound line"),
                    hint: source.name,
                    href: href(sourcePath(slug, source)),
                    separated: true,
                  },
                ]
              : []),
          ]}
        />
      );
    },
  }), [callHref, readAhead, href, slug]);
  const clearAll = () => {
    setStatus(undefined);
    setAgentId(undefined);
    setSource({});
    setOutcome(undefined);
    setDirection(undefined);
    setDates(null);
    setTestCalls(true);
    setFollowUpFilter(undefined);
    setCallbackOpen(undefined);
    setOrder("");
    // Left chosen, its "Update" would save the emptied filters over it.
    setActiveViewId(undefined);
  };

  /** Everything narrowing the list but how the call ended, which its own quick filter shows. */
  const active: ActiveFilter[] = [
    ...(dates ? [{ id: "dates", label: formatDateRange(dates.start, dates.end), onRemove: () => setDates(null) }] : []),
    ...(direction ? [{ id: "direction", label: DIRECTIONS.find((d) => d.value === direction)?.label ?? direction, onRemove: () => setDirection(undefined) }] : []),
    ...(followUpFilter
      ? [{ id: "follow-up", label: FOLLOW_UP.find((f) => f.value === followUpFilter)?.label ?? followUpFilter, onRemove: () => setFollowUpFilter(undefined) }]
      : []),
    ...(callbackOpen !== undefined
      ? [{ id: "callback", label: callbackOpen ? say("Call-back waiting") : say("No call-back waiting"), onRemove: () => setCallbackOpen(undefined) }]
      : []),
    ...(!testCalls ? [{ id: "tests", label: say("Test calls left out"), onRemove: () => setTestCalls(true) }] : []),
    ...(agentId ? [{ id: "agent", label: agentName ? say("Agent: {agentName}", { agentName }) : say("Agent: the chosen agent"), onRemove: () => setAgentId(undefined) }] : []),
    ...(campaignId
      ? [{ id: "campaign", label: campaignName ? say("Campaign: {campaignName}", { campaignName }) : say("One campaign's calls"), onRemove: () => setSource({}) }]
      : []),
    ...(inboundLineId
      ? [{ id: "line", label: lineName ? say("Inbound line: {lineName}", { lineName }) : say("One Inbound line's calls"), onRemove: () => setSource({}) }]
      : []),
    ...(status ? [{ id: "status", label: say("Only {statusWords} calls", { statusWords: wordsFor(STATUS_WORDS, status) }), onRemove: () => setStatus(undefined) }] : []),
  ];

  /* Offered only where the list IS the unanswered: with another way of ending, or another status, chosen
     as well, the list is shorter than the people it would ring. */
  const showsMissed =
    outcome === "missed" ? status === undefined || status === "missed" : outcome === undefined && status === "missed";
  const ofCampaign = useCampaignProgress(session, showsMissed && campaignId ? campaignId : null);
  const againScope: CallAgainScope = {
    direction,
    fromDay: dates?.start,
    toDay: dates?.end,
    testCalls,
    agentId,
    campaignId,
    inboundLineId,
    followUp: followUpFilter,
    callbackOpen,
  };

  const ordered = ORDERS.find((each) => each.value === order);
  const chips: ActiveFilter[] = ordered ? [...active, { id: "order", label: ordered.label, onRemove: () => setOrder("") }] : active;
  const nothingYet = calls.data !== undefined && rows.length === 0 && !filtered;
  const tests = rows.filter((call) => call.test_call).length;

  // As Needs attention counts them: the server's word until somebody marks the call, then theirs.
  const needYou = rows.filter((call) => (call.follow_up_state ?? call.outcome_tag) === "needs_you").length;
  const toCallBack = rows.filter((call) => call.callback?.status === "scheduled").length;

  /* A quick filter's count is what the server would answer for it (`crm/lens.py` matches `outcome_tag`), so
     it is counted only over a log that has every call the other filters leave. Kept while an ending is
     chosen, or the row of filters would lose its figures and move under the finger that pressed it. */
  const whole = calls.data !== undefined && !calls.hasNextPage;
  const others = JSON.stringify({ ...filters, outcome: undefined });
  const [tally, setTally] = useState<{ others: string; all: number; by: Record<string, number> } | null>(null);
  const fresh =
    whole && outcome === undefined
      ? { others, all: rows.length, by: Object.fromEntries(OUTCOMES.map(({ value }) => [value, rows.filter((call) => call.outcome_tag === value).length])) }
      : null;
  if (fresh && JSON.stringify(fresh) !== JSON.stringify(tally)) setTally(fresh);
  const countFor = (value: string): string | undefined => {
    if (whole && value === (outcome ?? "")) return formatCount(rows.length);
    const counted = tally?.others === others ? tally : null;
    return counted ? formatCount(value === "" ? counted.all : counted.by[value]) : undefined;
  };

  const savedViews = (
    <SavedViewBar<CallView, CallViewBody>
      views={callViews.data}
      error={callViews.error}
      onRetry={() => void callViews.refetch()}
      activeViewId={activeViewId}
      canWrite={mayView.allowed}
      writeReason={mayView.reason}
      onApply={applyCallView}
      bodyFor={(name, rolling) => ({ name, filters: callViewFilters(rolling) })}
      session={session}
      useSave={useSaveCallView}
      useRemove={useDeleteCallView}
      allLabel={say("All calls")}
      describe={(view) =>
        describeCallView(view.filters, {
          agent: agents.data?.find((one) => one.id === view.filters.agent_id)?.name,
          campaign: campaigns.data?.find((one) => one.id === view.filters.campaign_id)?.name,
          line: lines.data?.find((one) => one.id === view.filters.inbound_line_id)?.name,
        })
      }
      rollingNote={
        dates && endsToday(dates, today)
          ? say("saved as the last {start} days, so it stays up to date", { start: daysBetween(dates.start, dates.end) })
          : null
      }
    />
  );

  /* The denominator, only once the query has answered. With more pages behind it the loaded length is a
     statement about our query, not their business, so it is not called a total. */
  const says = calls.data ? (
    <p role="status" className="text-meta text-ink-muted">
      {callsShown(formatCount(rows.length), {
        one: rows.length === 1,
        more: calls.hasNextPage,
        filtered,
        tests: !calls.hasNextPage && tests > 0 && tests < rows.length ? sayCount(tests, "{tests} of them a test", "{tests} of them tests", { tests: formatCount(tests) }) : null,
      })}
      {!calls.hasNextPage && needYou + toCallBack > 0 ? (
        <>
          {" "}
          {[
            needYou > 0 ? sayCount(needYou, "{n} needs you", "{n} need you", { n: formatCount(needYou) }) : null,
            toCallBack > 0 ? say("{n} to call back", { n: formatCount(toCallBack) }) : null,
          ]
            .filter(Boolean)
            .join(", ")}
          .
        </>
      ) : null}
    </p>
  ) : null;

  const shownRows = sortRows(rows, columns, orderOf(order));
  /** A read behind a closed panel failed, so its button alone would not say so. */
  const filtersUnread = sourcesUnread || (callViews.error != null && !callViews.data);

  return (
    <PageStack>
      <CampaignTop list />
      <PageTop
        actions={
          <>
            {place.allowed ? (
              <Link
                href={href(makeCallHref(slug))}
                // White beside the title on a phone, where a green square alone reads as "answer".
                className={`${PRIMARY_BUTTON} min-h-9 max-sm:w-11 max-sm:border-(--button-line)! max-sm:bg-surface! max-sm:px-0! max-sm:text-ink! max-sm:shadow-(--button-shadow)!`}
              >
                <PhoneOutgoing aria-hidden className="h-4 w-4" />
                <span className="max-sm:sr-only">{say("Make a call")}</span>
              </Link>
            ) : null}
            {/* With no call yet there is nothing to summarise or export. */}
            {nothingYet ? null : (
              <PageMenu
                label={say("More for your calls")}
                busy={exporting.status === "pending"}
                items={[
                  {
                    id: "summarise",
                    label: say("Summarise my calls"),
                    icon: <PipMark size={16} />,
                    onSelect: () => openAssistant({ prompt: SUMMARISE }),
                  },
                  ...(exportAccess.allowed
                    ? [
                        {
                          id: "export",
                          label: say("Export CSV"),
                          icon: <Download className="h-4 w-4" />,
                          hint: exporting.status === "pending" ? say("Preparing…") : undefined,
                          disabled: exporting.status === "pending",
                          onSelect: () => exporting.run(filters),
                        },
                      ]
                    : []),
                ]}
              />
            )}
          </>
        }
      />
      <BiggerFiles session={session} error={exportCalls.error} code="call_export_too_large" />
      {/* Retrying the unanswered: offered on the views that show them, the Missed filter (D-893 L1)
          and the dashboard's "missed calls" link, which is the same calls by their status. */}
      {showsMissed && dispatch.allowed && (calls.data ? rows.length > 0 : !calls.error) ? (
        // A plan waiting for an answer brings a frame of its own.
        <Panel className="has-[[data-pip=decide]]:border-0 has-[[data-pip=decide]]:p-0">
          {ofCampaign.isLoading ? (
            <Skeleton rows={1} label="Loading the campaign" />
          ) : campaignId && ofCampaign.data?.plays_message ? (
            <CallAgainOneByOne />
          ) : (
            <CallAgain
              session={session}
              dialers={dialers}
              dialersUnread={agents.error != null && !agents.data}
              scope={againScope}
            />
          )}
        </Panel>
      ) : null}
      <ListCard>
        {nothingYet ? null : (
          <div className="flex flex-col gap-3 px-(--panel-x) py-3.5">
            <div className="flex items-start justify-between gap-2">
              <QuickFilters
                label={say("Show calls by how they ended")}
                moreLabel={say("More ways a call ended")}
                options={QUICK.map((each) => ({ ...each, count: countFor(each.value) }))}
                inSight={phone ? IN_SIGHT_ON_A_PHONE : IN_SIGHT}
                value={outcome ?? ""}
                onValueChange={(next) => setOutcome(OUTCOMES.find((o) => o.value === next)?.value)}
              />
              <FiltersButton open={filtersOpen} panelId={panelId} count={active.length} onToggle={() => setFiltersOpen(!filtersOpen)} />
            </div>
            <div id={panelId} hidden={!filtersOpen} role="group" aria-label={say("Filters")}>
              <div className="space-y-3 border-t border-line pt-3.5">
                {/* Two to a row on a phone, all one width: each on its own row was a ragged stack. The
                    longest words get a whole row, so no choice is cut. */}
                <div className="flex flex-wrap items-center gap-2 max-sm:grid max-sm:grid-cols-2">
                  <DateRangePicker
                    label={say("Dates")}
                    hideLabel
                    value={dates}
                    onChange={setDates}
                    max={today}
                    placeholder={say("Any time")}
                    clearLabel={say("Show calls from any time")}
                    className="max-sm:col-span-2 max-sm:w-full [&>div]:mt-0"
                  />
                  {offerSource ? (
                    <label className="block min-w-0 max-w-full max-sm:col-span-2">
                      <span className="sr-only">{say("From a campaign or an Inbound line")}</span>
                      <select
                        value={sourceValue({ campaignId, inboundLineId })}
                        onChange={(e) => setSource(sourceOf(e.target.value))}
                        className={`${FIELD} mt-0 w-full max-w-full sm:w-auto`}
                      >
                        <option value="">{say("Any campaign or line")}</option>
                        {lineChoices.length > 0 || inboundLineId ? (
                          <optgroup label={say("Inbound lines")}>
                            {lineChoices.map((l) => (
                              <option key={l.id} value={`line:${l.id}`}>
                                {l.name}
                              </option>
                            ))}
                            {inboundLineId && !lineChoices.some((l) => l.id === inboundLineId) ? (
                              <option value={`line:${inboundLineId}`}>{lineName ?? say("The chosen line")}</option>
                            ) : null}
                          </optgroup>
                        ) : null}
                        {campaignChoices.length > 0 || campaignId ? (
                          <optgroup label={say("Campaigns")}>
                            {campaignChoices.map((c) => (
                              <option key={c.id} value={`campaign:${c.id}`}>
                                {c.name}
                              </option>
                            ))}
                            {campaignId && !campaignChoices.some((c) => c.id === campaignId) ? (
                              <option value={`campaign:${campaignId}`}>{campaignName ?? say("The chosen campaign")}</option>
                            ) : null}
                          </optgroup>
                        ) : null}
                      </select>
                    </label>
                  ) : null}
                  {sourcesUnread ? (
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-muted max-sm:col-span-2">
                      {say("Your lines and campaigns did not load.")}
                      <button
                        type="button"
                        className={SECONDARY_BUTTON_SM}
                        onClick={() => [campaigns, lines].forEach((list) => list.isError && void list.refetch())}
                      >
                        {say("Try again")}
                      </button>
                    </p>
                  ) : null}
                  <label className="block">
                    <span className="sr-only">{say("Which way")}</span>
                    <select
                      value={direction ?? ""}
                      onChange={(e) => setDirection(DIRECTIONS.find((d) => d.value === e.target.value)?.value)}
                      className={`${FIELD} mt-0 w-full max-sm:px-2 sm:w-auto`}
                    >
                      <option value="">{say("Both ways")}</option>
                      {DIRECTIONS.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="sr-only">{say("Marked done")}</span>
                    <select
                      value={followUpFilter ?? ""}
                      onChange={(e) => setFollowUpFilter(FOLLOW_UP.find((f) => f.value === e.target.value)?.value)}
                      className={`${FIELD} mt-0 w-full max-sm:px-2 sm:w-auto`}
                    >
                      <option value="">{say("Done or not")}</option>
                      {FOLLOW_UP.map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="sr-only">{say("Call-back")}</span>
                    <select
                      value={callbackOpen === undefined ? "" : String(callbackOpen)}
                      onChange={(e) =>
                        setCallbackOpen(e.target.value === "" ? undefined : e.target.value === "true")
                      }
                      className={`${FIELD} mt-0 w-full max-sm:px-2 sm:w-auto`}
                    >
                      <option value="">{say("Any call-back")}</option>
                      <option value="true">{say("Call-back waiting")}</option>
                      <option value="false">{say("No call-back waiting")}</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="sr-only">{say("Order")}</span>
                    <select
                      value={order}
                      onChange={(e) => setOrder(e.target.value)}
                      className={`${FIELD} mt-0 w-full max-sm:px-2 sm:w-auto`}
                    >
                      <option value="">{say("Newest first")}</option>
                      {ORDERS.map((each) => (
                        <option key={each.value} value={each.value}>
                          {each.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-meta text-ink-muted max-sm:col-span-2 sm:ml-2 touch:min-h-11">
                    <input type="checkbox" checked={testCalls} onChange={(e) => setTestCalls(e.target.checked)} />
                    {say("Include test calls")}
                  </label>
                </div>
                {savedViews}
              </div>
            </div>
            {filtersUnread && !filtersOpen ? (
              <p role="status" className="flex flex-wrap items-center gap-x-3 text-meta text-ink-muted">
                {say("Some filters did not load.")}
                <button type="button" className={TEXT_ACTION} onClick={() => setFiltersOpen(true)}>
                  {say("Open filters")}
                </button>
              </p>
            ) : null}
            {chips.length > 0 ? (
              <FilterToolbar
                className="space-y-0!"
                active={chips}
                onClearAll={clearAll}
                removeLabel={(filter) => (filter.id === "order" ? say("Back to newest first, not {label}", { label: filter.label }) : say("Remove the filter: {label}", { label: filter.label }))}
              />
            ) : null}
            {filtered ? says : null}
            {order && calls.hasNextPage ? (
              <p className="text-meta text-ink-muted">{say("Sorted within the {n} calls loaded.", { n: formatCount(rows.length) })}</p>
            ) : null}
          </div>
        )}
        {live.isError || calls.error ? (
          <div className="space-y-3 px-(--panel-x) pb-3.5 first:pt-3.5">
            {live.isError ? (
              <p role="status" className="text-meta text-ink-muted">
                {say("Live status paused. Rows update when calls end.")}
              </p>
            ) : null}
            {calls.error ? (
              <ProblemNotice
                what={calls.data ? undefined : say("Your calls did not load.")}
                error={calls.error}
                onRetry={() => void calls.refetch()}
              />
            ) : null}
          </div>
        ) : null}
        {calls.isLoading ? (
          <div className="border-t border-line px-(--panel-x) py-(--panel-y)">
            <Skeleton rows={6} />
          </div>
        ) : /* A PAUSED query (offline) is neither loading nor failed and has no data;
               `!calls.data` keeps it from printing "No calls yet" (§52). With an error and
               no rows the notice above is the whole answer; rows that survive a failed
               poll are real and stay under it, as on the Leads page. */
        !calls.data ? (
          calls.error ? null : (
            <div className="px-(--panel-x) pb-(--panel-y)">
              <ProblemNotice error={new Error("Your calls did not load.")} onRetry={() => void calls.refetch()} />
            </div>
          )
        ) : rows.length && phone ? (
          <CallsPhoneList
            rows={shownRows}
            callHref={callHref}
            readAhead={readAhead}
            actions={followUp}
            targetOf={targetOf}
          />
        ) : rows.length ? (
          <div className="border-t border-line">
            <DataTable
              rows={shownRows}
              columns={columns}
              getRowId={(call) => call.id}
              // `isolate` keeps the live sheen (`LiveSheen`, `z-below`) above the row's own
              // background and below its content.
              rowClassName={(call) => (liveOf(call)?.state === "live" ? "isolate bg-brand-soft/40" : "")}
              label={say("Calls, newest first")}
              className={LIST_TABLE}
            />
          </div>
        ) : (
          <Panel className={IN_CARD}>
            {filtered ? (
              <EmptyState variant="filtered" message={say("No calls match these filters.")} onClear={clearAll} clearLabel={say("Show all calls")} />
            ) : (
              <EmptyState
                illustration={<EmptySketch kind="calls" />}
                message={say("No calls yet.")}
                hint={say("Calls show here as they happen.")}
                action={
                  <Link href={href(`/c/${slug}/agents`)} className={SECONDARY_BUTTON_SM}>
                    {say("Open Agents")}
                  </Link>
                }
              />
            )}
          </Panel>
        )}
        {/* The way to yesterday. Manual: a log the reader is scanning grows when asked,
            not while their scroll passes a sentinel. */}
        {calls.hasNextPage && rows.length > 0 && (
          <div className="border-t border-line px-(--panel-x) py-3">
            <LoadMore
              auto={false}
              hasMore={calls.hasNextPage}
              labels={{ idle: say("Show older calls") }}
              onLoad={async () => {
                const result = await calls.fetchNextPage();
                if (result.isError) throw result.error;
                return result.hasNextPage;
              }}
            />
          </div>
        )}
      </ListCard>
      <div className="-mt-1 flex flex-wrap gap-x-4 gap-y-1 empty:hidden">
        {filtered || nothingYet ? null : says}
        <RetentionLine />
      </div>
      {followUp.dialogs}
    </PageStack>
  );
}

/** "Showing the 100 most recent calls matching these filters." The figure is drawn, the rest is worded:
 *  each shape is a sentence of its own, because Telugu puts the words in another order. */
function callsShown(
  figure: string,
  { one, more, filtered, tests }: { one: boolean; more: boolean; filtered: boolean; tests: string | null },
): ReactNode {
  const n = <b className="font-semibold tabular-nums text-ink">{figure}</b>;
  if (more) {
    return filtered
      ? sayWith("Showing the {n} most recent matching these filters.", { n })
      : sayWith("Showing the {n} most recent.", { n });
  }
  if (tests !== null) {
    return filtered ? sayWith("{n} calls matching these filters, {tests}.", { n, tests }) : sayWith("{n} calls, {tests}.", { n, tests });
  }
  if (one) return filtered ? sayWith("{n} call matching these filters.", { n }) : sayWith("{n} call.", { n });
  return filtered ? sayWith("{n} calls matching these filters.", { n }) : sayWith("{n} calls.", { n });
}
