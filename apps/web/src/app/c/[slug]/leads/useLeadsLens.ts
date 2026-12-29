"use client";

import { useEffect, useRef, useState } from "react";

import type { DateRange } from "@/components/arc/calendar";
import { istDateStamp } from "@/components/ui";
import {
  lensKey,
  type CapturedFilter,
  type LeadLens,
  type SavedView,
  type SavedViewFilters,
} from "@/lib/api/leads";
import { DEFAULT_LEAD_COLUMNS } from "@/lib/leadLabels";
import { pageMemory } from "@/lib/pageMemory";
import { readScreenMemory, useRememberScreen } from "@/lib/screenMemory";
import { fromViewDays, toViewDays } from "@/lib/viewDays";

import { anyFilterInForce, type LeadFilterKey } from "./leadFilters";
import { PAGE_SIZE } from "./leadsTable";
import type { LeadCallFilters } from "./MoreFilters";

type LeadStatus = NonNullable<SavedViewFilters["status"]>;
type Outcome = NonNullable<SavedViewFilters["last_outcome"]>;

/**
 * The lens as `lib/screenMemory` keeps it between visits in one tab. NOT the search box or
 * the question: a search can be a phone number, which does not go into the browser's storage.
 * Both are kept in memory instead (`lib/pageMemory`), so Back from a person finds them.
 */
interface LensMemory {
  status?: string;
  assignedTo?: string;
  facetValues: Record<string, string[]>;
  chosenColumns?: string[];
  created: DateRange | null;
  lastCall: DateRange | null;
  lastOutcome?: string;
  direction?: "inbound" | "outbound";
  testCalls: boolean;
  followUp?: "done" | "not_done";
  callbackOpen?: boolean;
  captured: CapturedFilter[];
  campaignId?: string;
  leadsOnly?: boolean;
  waiting?: boolean;
  activeViewId?: string;
  offset: number;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function dayRange(value: unknown): DateRange | null {
  if (!value || typeof value !== "object") return null;
  const { start, end } = value as Record<string, unknown>;
  return typeof start === "string" && typeof end === "string" && DAY.test(start) && DAY.test(end)
    ? { start, end }
    : null;
}

function strings(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : undefined;
}

/**
 * What the screen held when it was left, each value checked for shape. A link that names
 * a stage or a campaign opens on that filter alone; a screen with no memory key keeps none.
 */
function rememberedLens(initial: {
  campaignId?: string;
  status?: string;
  waiting?: boolean;
  memoryKey?: string;
}): Partial<LensMemory> {
  if (!initial.memoryKey || initial.campaignId || initial.status || initial.waiting) return {};
  const kept = readScreenMemory<LensMemory>(initial.memoryKey);
  if (!kept) return {};
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
  const facetValues: Record<string, string[]> = {};
  if (kept.facetValues && typeof kept.facetValues === "object") {
    for (const [key, values] of Object.entries(kept.facetValues)) {
      const list = strings(values);
      if (list) facetValues[key] = list;
    }
  }
  return {
    status: text(kept.status),
    assignedTo: text(kept.assignedTo),
    facetValues,
    chosenColumns: strings(kept.chosenColumns),
    created: dayRange(kept.created),
    lastCall: dayRange(kept.lastCall),
    lastOutcome: text(kept.lastOutcome),
    direction: kept.direction === "inbound" || kept.direction === "outbound" ? kept.direction : undefined,
    testCalls: typeof kept.testCalls === "boolean" ? kept.testCalls : undefined,
    followUp: kept.followUp === "done" || kept.followUp === "not_done" ? kept.followUp : undefined,
    callbackOpen: typeof kept.callbackOpen === "boolean" ? kept.callbackOpen : undefined,
    captured: Array.isArray(kept.captured) ? kept.captured : undefined,
    campaignId: text(kept.campaignId),
    leadsOnly: kept.leadsOnly === true,
    waiting: kept.waiting === true,
    activeViewId: text(kept.activeViewId),
    offset:
      typeof kept.offset === "number" && Number.isInteger(kept.offset) && kept.offset > 0 ? kept.offset : undefined,
  };
}

/**
 * WHICH ROWS AND WHICH COLUMNS — the leads screen's filter state, and the one `LeadLens`
 * built from it that the table, the facet counts and the CSV export all read. That
 * sharing is the screen's correctness claim: the file cannot disagree with the table about
 * the filters when one object spells them (`lib/api/leads.ts::lensBody`).
 *
 * Every filter here is SERVER-side. A page holds 100 rows, so a filter applied in the
 * browser would be a filter over whatever happened to load.
 *
 * A saved view holds the whole lens except the search box and the question
 * (`crm.schemas.SavedViewFilters`), so `viewFilters` and `applyView` are exact inverses.
 */
export function useLeadsLens(
  needKey: string = "need",
  initial: {
    campaignId?: string;
    status?: string;
    testCalls?: false;
    waiting?: boolean;
    memoryKey?: string;
    /** The list on a campaign's own page: its people only, whatever is cleared. */
    ofCampaign?: string;
  } = {},
) {
  // Opening a lead and pressing Back comes back to the same filters and page
  // (`lib/screenMemory`). A link that names a stage or a campaign opens on that alone.
  const [kept] = useState(() => rememberedLens(initial));
  // `?status=` comes from a link that opens this table on one stage (a Pip chart, D-934).
  const [status, setStatus] = useState<string | undefined>(initial.status ?? kept.status);
  const linked = Boolean(initial.campaignId || initial.status || initial.waiting);
  const searchKey = initial.memoryKey ? `${initial.memoryKey}:search` : null;
  const [search, setSearch] = useState(() => (searchKey && !linked ? (pageMemory.getItem(searchKey) ?? "") : ""));
  const [searchTerm, setSearchTerm] = useState(search);
  useEffect(() => {
    if (searchKey) pageMemory.setItem(searchKey, searchTerm);
  }, [searchKey, searchTerm]);
  /**
   * THE QUESTION (D-504). Submitted, never debounced: each submission buys an embedding
   * against the account's AI ceiling, so it fires when the person says so. `ask` is the
   * box, `askTerm` what the server was told.
   */
  const askKey = initial.memoryKey ? `${initial.memoryKey}:ask` : null;
  // Back from a person finds the words again, and sends nothing: asking again is one press.
  const [ask, setAsk] = useState(() => (askKey && !linked ? (pageMemory.getItem(askKey) ?? "") : ""));
  useEffect(() => {
    if (askKey) pageMemory.setItem(askKey, ask);
  }, [askKey, ask]);
  const [askTerm, setAskTerm] = useState("");
  /** "Assigned to me" — a member id sent to the server, never a slice of the page. */
  const [assignedTo, setAssignedTo] = useState<string | undefined>(kept.assignedTo);
  /** Extraction-schema key → chosen values. */
  const [facetValues, setFacetValues] = useState<Record<string, string[]>>(kept.facetValues ?? {});
  /**
   * `undefined` means "nothing chosen", and the table then asks for the usual five
   * (`DEFAULT_LEAD_COLUMNS`, with the business's own "what they want" key). Every other
   * column, the business's own fields included, is one tick away in the chooser.
   */
  const [chosenColumns, setChosenColumns] = useState<string[] | undefined>(kept.chosenColumns);
  /** When the lead came in, as India days, both ends included (D-893). */
  const [created, setCreated] = useState<DateRange | null>(kept.created ?? null);
  /** When the lead's latest call happened. */
  const [lastCall, setLastCall] = useState<DateRange | null>(kept.lastCall ?? null);
  /** How the lead's latest call ended (`lib/callFilters.OUTCOMES`). */
  const [lastOutcome, setLastOutcome] = useState<string | undefined>(kept.lastOutcome);
  const [direction, setDirection] = useState<"inbound" | "outbound" | undefined>(kept.direction);
  /** False leaves out leads whose latest call was a free-trial test call. */
  const [testCalls, setTestCalls] = useState(initial.testCalls ?? kept.testCalls ?? true);
  const [followUp, setFollowUp] = useState<"done" | "not_done" | undefined>(kept.followUp);
  const [callbackOpen, setCallbackOpen] = useState<boolean | undefined>(kept.callbackOpen);
  /** Captured details the rows must match ("city contains Hyd"). */
  const [captured, setCaptured] = useState<CapturedFilter[]>(kept.captured ?? []);
  /** The leads one campaign reached, set by the link from its results (D-905). */
  const [linkedCampaign, setCampaignId] = useState<string | undefined>(initial.campaignId ?? kept.campaignId);
  const campaignId = initial.ofCampaign ?? linkedCampaign;
  /** Only the people who became a lead, which is how a campaign's own list opens. */
  const [leadsOnly, setLeadsOnly] = useState(initial.ofCampaign !== undefined || kept.leadsOnly === true);
  /** Only the people the home screen counts as waiting, set by its link. */
  const [waiting, setWaiting] = useState(initial.waiting ?? kept.waiting ?? false);
  const [activeViewId, setActiveViewId] = useState<string | undefined>(kept.activeViewId);
  const [offset, setOffset] = useState(kept.offset ?? 0);
  useRememberScreen(initial.memoryKey ?? null, {
    status,
    assignedTo,
    facetValues,
    chosenColumns,
    created,
    lastCall,
    lastOutcome,
    direction,
    testCalls,
    followUp,
    callbackOpen,
    captured,
    campaignId,
    leadsOnly,
    waiting,
    activeViewId,
    offset,
  } satisfies LensMemory);

  // The search box drives the query key; a short pause is "finished typing", so one
  // keystroke is not one server-side LIKE.
  useEffect(() => {
    const timer = setTimeout(() => setSearchTerm(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const lens: LeadLens = {
    status,
    search: searchTerm || undefined,
    ask: askTerm || undefined,
    assigned_to: assignedTo,
    fields: facetValues,
    created_from: created?.start,
    created_to: created?.end,
    last_call_from: lastCall?.start,
    last_call_to: lastCall?.end,
    last_outcome: lastOutcome,
    direction,
    test_calls: testCalls ? undefined : false,
    follow_up: followUp,
    callback_open: callbackOpen,
    captured: captured.length ? captured : undefined,
    campaign_id: campaignId,
    leads_only: leadsOnly || undefined,
    waiting: waiting || undefined,
    columns: chosenColumns ?? DEFAULT_LEAD_COLUMNS.map((key) => (key === "need" ? needKey : key)),
  };

  /**
   * HOW EACH FILTER IS PUT BACK. A `Record<LeadFilterKey, …>` cannot regress: a new
   * narrowing key on `LeadLens` makes this object incomplete and `tsc` refuses the build
   * until somebody writes how it is cleared. Search and question reset both the box and
   * the term — clearing only one is how a cleared-looking screen keeps a filter on.
   */
  const clearFilter: Record<LeadFilterKey, () => void> = {
    status: () => setStatus(undefined),
    search: () => {
      setSearch("");
      setSearchTerm("");
    },
    ask: () => {
      setAsk("");
      setAskTerm("");
    },
    assigned_to: () => setAssignedTo(undefined),
    // Never set by this screen (the lens carries it for agent-scoped reads), but it is a
    // filter, so it is answered rather than skipped.
    agent_id: () => {},
    fields: () => setFacetValues({}),
    // One picker sets both ends, so either end clears the range.
    created_from: () => setCreated(null),
    created_to: () => setCreated(null),
    last_call_from: () => setLastCall(null),
    last_call_to: () => setLastCall(null),
    last_outcome: () => setLastOutcome(undefined),
    direction: () => setDirection(undefined),
    test_calls: () => setTestCalls(true),
    follow_up: () => setFollowUp(undefined),
    callback_open: () => setCallbackOpen(undefined),
    captured: () => setCaptured([]),
    campaign_id: () => setCampaignId(undefined),
    leads_only: () => setLeadsOnly(initial.ofCampaign !== undefined),
    waiting: () => setWaiting(false),
  };
  const clearFilters = () => {
    for (const clear of Object.values(clearFilter)) clear();
    // The view goes with its filters: left chosen it named rows that are not shown, "Update"
    // would have saved it empty, and choosing it again changed nothing.
    setActiveViewId(undefined);
  };

  /**
   * The lens as a saved view stores it. `rolling` keeps a range that ends today as "the
   * last N days". The owner filter is a boolean on the view, resolved against whoever is
   * signed in; a stored id would dangle the day that colleague leaves.
   */
  const viewFilters = (rolling: boolean): SavedViewFilters => {
    const today = istDateStamp();
    return {
      status: (status as LeadStatus | undefined) ?? null,
      assigned_to_me: Boolean(assignedTo),
      fields: facetValues,
      created: toViewDays(created, today, rolling),
      last_call: toViewDays(lastCall, today, rolling),
      last_outcome: (lastOutcome as Outcome | undefined) ?? null,
      direction: direction ?? null,
      test_calls: testCalls,
      follow_up: followUp ?? null,
      callback_open: callbackOpen ?? null,
      captured,
      campaign_id: campaignId ?? null,
      leads_only: leadsOnly,
      waiting,
    };
  };

  /** Puts back every filter the view holds, and clears the ones it does not. */
  const applyView = (view: SavedView | undefined, myUserId: string | undefined) => {
    const filters = view?.filters;
    const today = istDateStamp();
    setActiveViewId(view?.id);
    setStatus(filters?.status ?? undefined);
    setFacetValues(filters?.fields ?? {});
    setChosenColumns(view?.columns ?? undefined);
    setAssignedTo(filters?.assigned_to_me ? myUserId : undefined);
    setCreated(fromViewDays(filters?.created, today));
    setLastCall(fromViewDays(filters?.last_call, today));
    setLastOutcome(filters?.last_outcome ?? undefined);
    setDirection(filters?.direction ?? undefined);
    setTestCalls(filters?.test_calls ?? true);
    setFollowUp(filters?.follow_up ?? undefined);
    setCallbackOpen(filters?.callback_open ?? undefined);
    setCaptured(filters?.captured ?? []);
    // On a campaign's own page the list stays held to that campaign.
    setCampaignId(filters?.campaign_id ?? undefined);
    setLeadsOnly(filters?.leads_only ?? initial.ofCampaign !== undefined);
    setWaiting(filters?.waiting ?? false);
  };

  // A changed FILTER returns to page one — page 4 of "hot" is not page 4 of "won". Keyed
  // without the offset, or this would undo every page turn, and without the columns,
  // which change what each row shows and never which rows are on the page.
  // Not on the first render either: that is the page the screen was left on.
  const filterKey = lensKey({ ...lens, columns: undefined }, { limit: PAGE_SIZE });
  const lastFilterKey = useRef(filterKey);
  useEffect(() => {
    if (lastFilterKey.current === filterKey) return;
    lastFilterKey.current = filterKey;
    setOffset(0);
  }, [filterKey]);

  /** `MoreFilters`' call half, given the details this account captures. */
  const callFilters = (capturedFields: LeadCallFilters["capturedFields"]): LeadCallFilters => ({
    created,
    onCreated: setCreated,
    lastCall,
    onLastCall: setLastCall,
    lastOutcome,
    onLastOutcome: setLastOutcome,
    direction,
    onDirection: setDirection,
    testCalls,
    onTestCalls: setTestCalls,
    followUp,
    onFollowUp: setFollowUp,
    callbackOpen,
    onCallbackOpen: setCallbackOpen,
    captured,
    onCaptured: setCaptured,
    capturedFields,
  });

  return {
    lens,
    filtered: anyFilterInForce(lens),
    callFilters,
    /** The key a selection must be cleared on: the lens AND the page. */
    currentLens: lensKey(lens, { limit: PAGE_SIZE, offset: offset || undefined }),
    clearFilters,
    applyView,
    viewFilters,
    status,
    setStatus,
    search,
    setSearch,
    ask,
    setAsk,
    askTerm,
    setAskTerm,
    assignedTo,
    setAssignedTo,
    facetValues,
    setFacetValues,
    chosenColumns,
    setChosenColumns,
    leadsOnly,
    setLeadsOnly,
    waiting,
    setWaiting,
    created,
    setCreated,
    lastCall,
    setLastCall,
    lastOutcome,
    setLastOutcome,
    direction,
    setDirection,
    testCalls,
    setTestCalls,
    followUp,
    setFollowUp,
    callbackOpen,
    setCallbackOpen,
    captured,
    setCaptured,
    campaignId,
    setCampaignId,
    activeViewId,
    offset,
    setOffset,
  };
}

/** The lens state one screen holds; the campaign picker takes it from the form. */
export type LeadsLensState = ReturnType<typeof useLeadsLens>;
