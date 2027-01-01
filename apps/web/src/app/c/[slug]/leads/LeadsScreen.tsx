"use client";

import { BiggerFiles } from "@/components/askUs/BiggerFiles";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useState, useRef } from "react";
import { flushSync } from "react-dom";
import { useSearchParams } from "next/navigation";
import { useIsMutating } from "@tanstack/react-query";
import { Columns3, Download, FileUp, ListChecks, SquareKanban, TableProperties, UserPlus } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FilterToolbar, type ActiveFilter } from "@/components/arc/filter-toolbar";
import { formatDateRange } from "@/components/arc/ist-dates";
import type { MenuItem } from "@/components/arc/menu";
import { useFollowUpActions } from "@/components/calls/followUpActions";
import {
  FIELD,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  Skeleton,
  formatCount,
} from "@/components/ui";
import { EmptyState } from "@/components/console/emptyState";
import { EmptySketch } from "@/components/console/emptySketch";
import { InfoTip } from "@/components/console/infoTip";
import { PageTop } from "@/components/console/pageTop";
import { FiltersButton, IN_CARD, ListCard, PageMenu, QuickFilters, SearchButton } from "@/components/console/listTools";
import { PageStack, Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { PlanCard } from "@/components/copilot/PlanCard";
import { PipMark } from "@/components/illustration/pip";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { DIRECTIONS, FOLLOW_UP, OUTCOMES } from "@/lib/callFilters";
import { openAssistant } from "@/lib/copilot/launcher";
import { canDialOut } from "@/lib/agentState";
import { useAgents } from "@/lib/api/agents";
import { useFollowUps } from "@/lib/api/followUps";
import { useOwnWords } from "@/lib/api/ownWords";
import { capitalised, leadWords } from "@/lib/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { useActAccess, useMe, useWriteAccess } from "@/lib/api/hooks";
import {
  useBulkLeads,
  useExportLeads,
  useLeadFacets,
  useLeadRowEdit,
  useLeadsUnderLens,
  useMembers,
  usePrefetchLead,
  useSavedViews,
  type Lead,
  type LeadBulkResult,
  type LeadColumn,
  type LeadLens,
  type LeadStatus,
  lensKey,
} from "@/lib/api/leads";
import { useLeadFields } from "@/lib/api/leadFields";
import { lookup } from "@/lib/lookup";
import { useReadAhead } from "@/lib/readAhead";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { useFromHere } from "@/lib/useWayBack";
import { useStageLabel } from "@/lib/api/leadStages";
import { say, sayCount, sayWith } from "@/lib/words/say";

import { AddLead } from "./AddLead";
import { AddToCampaign, AddedNotice, type AddedToCampaign } from "./AddToCampaign";
import {
  START_FOLLOW_UP_PARAM,
  StartFollowUp,
  StartedNotice,
  startableByHand,
  type StartedFollowUp,
} from "./StartFollowUp";
import { choiceWords } from "./FacetPanel";
import { BulkActionBar, EMPTY_SELECTION, type BulkSelection } from "./BulkActionBar";
import { ColumnChooser } from "./ColumnChooser";
import { CampaignTop } from "../campaigns/CampaignTop";
import { CheckedFirst, DialerPicker } from "./DialerPicker";
import { LeadDesk } from "./LeadDesk";
import { LINE_ORDERS, LeadTable } from "./LeadTable";
import { LeadsFooter } from "./LeadsFooter";
import { LeadsSearch } from "./LeadsSearch";
import { MoreFilters, capturedFieldsOf, capturedWords } from "./MoreFilters";
import { STATUSES } from "./StatusSelect";
import { anyFilterInForce, narrowedBeyondStatus } from "./leadFilters";
import { LEADS_AS_LIST, PAGE_SIZE, exportRefusal } from "./leadsTable";
import { useLeadRowKit } from "./useLeadRowKit";
import { useLeadsCopilotSurface } from "./leadsCopilotSurface";
import { useLeadsLens } from "./useLeadsLens";

/** The file reader and its table, loaded by the few who open it. */
const BringCustomers = dynamic(() => import("./BringCustomers").then((m) => m.BringCustomers));

type LeadsView = "table" | "desk";

const NO_PARAMS = new URLSearchParams();

/** The lens without what a campaign's page holds it to, which nobody set as a filter. */
const unheld = (lens: LeadLens): LeadLens => ({ ...lens, campaign_id: undefined, leads_only: undefined });

/** "Diwali offer" is `diwali-offer-patients`; letters of any script stay. */
function fileNameOf(campaign: string, people: string): string {
  return `${campaign} ${people}`.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
}

/** Before the first answer: the same two empty lists each time, or every draw would be a new table. */
const NO_COLUMNS: LeadColumn[] = [];
const NO_LEADS: Lead[] = [];

/** Below `sm` two stages stand in sight and the rest wait under More. */
const PHONE = "(max-width: 639px)";
const EVERY_STAGE: ReadonlySet<string> = new Set(["", ...STATUSES]);
const STAGES_ON_A_PHONE: ReadonlySet<string> = new Set(["", "new"]);

/** The list on a campaign's own page. */
export interface OfCampaign {
  readonly id: string;
  readonly name: string;
  /** Its leads and everybody it called, as its results count them. */
  readonly leads: number | undefined;
  readonly called: number | undefined;
}

/** The stages a lead stands at (`crm/lead_definition.LEAD_BAND`); `lost` is one that was. */
const LEAD_STAGES = ["interested", "hot", "won"] as const satisfies readonly LeadStatus[];
const ITS_LEADS = "leads";
const EVERYONE = "everyone";
const ITS_CHOICES: ReadonlySet<string> = new Set([ITS_LEADS, ...LEAD_STAGES, EVERYONE]);
const ITS_CHOICES_ON_A_PHONE: ReadonlySet<string> = new Set([ITS_LEADS]);
/** What its table shows of the columns every lead has; what the campaign notes follows them. */
const ITS_COLUMNS: ReadonlySet<string> = new Set(["name", "phone", "status", "last_call"]);

/** Which view this browser last chose, per account. Storage can be absent or refuse. */
function viewKey(org: string): string {
  return `whyb:leads-view:${org}`;
}

function readView(org: string): LeadsView {
  try {
    return window.localStorage.getItem(viewKey(org)) === "desk" ? "desk" : "table";
  } catch {
    return "table";
  }
}

function keepView(org: string, view: LeadsView): void {
  try {
    window.localStorage.setItem(viewKey(org), view);
  } catch {
    // A browser that keeps nothing still shows the chosen view until the page is left.
  }
}

/**
 * The CRM table — every lead an agent captured, and the one place a client works them.
 *
 * PRIMARY JOB (UX-DOCTRINE §10): *work the queue* — find a lead, move its stage, ring it.
 *
 * ONE LINE PER PERSON (founder, 26 Dec 2026), under the stages with their counts. Search opens the two
 * ways to find somebody, and Filters what is used now and then (owner, call and captured-answer filters,
 * the order, saved views; `MoreFilters`). Whatever narrows the list is a chip under the stages that takes
 * it off, so a closed panel never hides that people are left out. The page's ⋯ holds the CSV, the columns
 * (choosing any turns the lines into a table with them, the business's own fields included), and the desk.
 *
 * Two properties belong to the SCREEN rather than to the components below:
 *
 * - **A changed lens or page clears the selection.** The server deliberately does not
 *   re-apply the filter to an id-scoped bulk action (`crm.service.resolve_bulk_targets`),
 *   so a set of ticks must not outlive the filter it was made under.
 * - **Editing and selecting are gated on the same `leads:write` the API asks for**, so a
 *   control is disabled with its reason rather than clicking into a 403.
 *
 * Numbers render in full (D-436), never in a URL: search is a POST body (`LeadLensIn`).
 * The CSV export stays behind `calls:read_raw` with an audit row, because taking the whole
 * list is a different act from reading one row.
 *
 * `campaign`: the same list on a campaign's page, held to that campaign. It opens on the people who
 * became leads, as a table of what the campaign notes, with the CSV as a button.
 */
export function LeadsScreen({ campaign }: { campaign?: OfCampaign } = {}) {
  const stageLabel = useStageLabel();
  // `href` carries the D-22 operator marker forward on the links to each lead.
  const { session, href } = useClientRealm();
  /** Which captured field is "what they want". A failed read falls back to the core key. */
  const leadFields = useLeadFields(session);
  const needKey = leadFields.data?.need_key ?? "need";
  // A campaign's results link here with `?campaign_id=` to show the leads it reached.
  const address = useSearchParams();
  // On a campaign's page the address is the campaign's, not this list's.
  const params = campaign ? NO_PARAMS : address;
  const from = useFromHere();
  const f = useLeadsLens(needKey, {
    ofCampaign: campaign?.id,
    campaignId: params.get("campaign_id") || undefined,
    status: params.get("status") || undefined,
    // As the call log's links spell it: the people behind a count that leaves test calls out.
    testCalls: params.get("test_calls") === "false" ? false : undefined,
    waiting: params.get("waiting") === "true" || undefined,
    memoryKey: campaign ? undefined : `${session.orgSlug}:leads`,
  });
  // Table first on every render the server makes; the remembered view arrives after mount,
  // so the first paint never disagrees with the server's HTML.
  const [view, setView] = useState<LeadsView>("table");
  // A link to one stage, or to tick people for a Follow-up, is about the table: the desk shows every
  // stage and has nothing to tick.
  const [forTable] = useState(() => campaign !== undefined || params.has(START_FOLLOW_UP_PARAM) || Boolean(params.get("status") || params.get("waiting")));
  useEffect(() => {
    if (!forTable) setView(readView(session.orgSlug));
  }, [forTable, session.orgSlug]);
  const [deskStage, setDeskStage] = useState<LeadStatus>("new");
  /** The rows on screen. On the desk the stages are the columns, so the table's stage narrows
      nothing there: neither the count, nor the export. */
  const lens =
    view === "desk"
      ? { ...f.lens, status: undefined }
      : campaign && f.chosenColumns === undefined
        ? { ...f.lens, columns: undefined }
        : f.lens;
  // What a campaign's list is held to is not a filter somebody set.
  const filtered = anyFilterInForce(campaign ? unheld(lens) : lens);
  const chooseView = (next: LeadsView) => {
    // A phone's desk is one stage at a time, so it opens on the stage being read.
    const stage = STATUSES.find((each) => each === f.status);
    if (next === "desk" && stage) setDeskStage(stage);
    setView(next);
    keepView(session.orgSlug, next);
  };

  const leads = useLeadsUnderLens(session, lens, { limit: PAGE_SIZE, offset: f.offset || undefined });
  const facets = useLeadFacets(session, lens);
  const savedViews = useSavedViews(session);
  const own = useOwnWords();
  const interested = leadWords(own);
  const bringIn = `Bring in your ${own.people}`;
  const exportLeads = useExportLeads(session, fileNameOf(campaign?.name ?? "", own.people));
  // Pressed in a menu, which has closed by the time the file is ready: a toast says it arrived.
  const exporting = useActionFeedback(exportLeads, {
    errorTitle: say("Could not export these {people}", { people: own.people }),
    successToast: say("Your {people} are downloaded", { people: own.people }),
  });
  const members = useMembers(session);
  /** One mutation for every inline edit, with each failure kept against its lead. */
  const rows = useLeadRowEdit(session);
  const bulk = useBulkLeads(session);
  // The batch's answer is the summary the bar keeps; a refused request shows in the dialog.
  const bulkRun = useActionFeedback(bulk, { errorDisplay: "inline" });
  const mayEditLead = useWriteAccess(session, "leads:write", say("edit a person"));
  const mayDispatch = useWriteAccess(session, "leads:dispatch", say("start or run campaigns"));
  const mayCall = useWriteAccess(session, "calls:place", say("call somebody from this table"));
  const me = useMe(session);
  /**
   * Saving a view asks TWO questions since D-587: `leads:write` is writable in a view-as
   * session, but the server refuses the act `leads.saved_view` there — a saved view is
   * owned by a `users.id`, which a view-as session does not have.
   */
  const mayApplyView = useActAccess(session, "leads:write", "leads.saved_view", say("save a view"));
  const exportAccess = useWriteAccess(session, "calls:read_raw", say("export this list"));
  const mayExport = exportAccess.allowed;
  /** On the button; what a question refuses is also said beside the question. */
  const exportRefused = exportRefusal(f.askTerm, mayExport, exportAccess.reason);
  const agents = useAgents(session);
  const [agentId, setAgentId] = useState("");

  /** `ids` (rows ticked on this page) or `wholeQuery` (every lead the filters match). */
  const [selection, setSelection] = useState<BulkSelection>(EMPTY_SELECTION);
  /** The batch's answer, kept until dismissed so a partial failure cannot scroll away. */
  const [bulkResult, setBulkResult] = useState<LeadBulkResult | null>(null);
  /** How many ticked people left the list by themselves, told once. */
  const [unticked, setUnticked] = useState(0);
  useEffect(() => {
    setSelection(EMPTY_SELECTION);
    setBulkResult(null);
    setUnticked(0);
  }, [f.currentLens, view]);
  /** A question about the chosen people is open, or its answer is on the way: they stay as they are. */
  const [asking, setAsking] = useState(false);
  const held = useIsMutating() > 0 || asking;
  // These answers outlive the selection, which is cleared once its people are handled.
  const [added, setAdded] = useState<AddedToCampaign | null>(null);
  const [started, setStarted] = useState<StartedFollowUp | null>(null);
  const rowsTop = useRef<HTMLDivElement>(null);
  const picking = selection.wholeQuery || selection.ids.length > 0;
  /** A Follow-up's "Start for leads" arrives with its id. */
  const followUpId = params.get(START_FOLLOW_UP_PARAM);
  const followUps = useFollowUps(session, picking || followUpId !== null);
  const startable = startableByHand(followUps.data);
  const startingName = startable.find((each) => each.id === followUpId)?.name;

  /*
   * A page that has lost its rows steps back to the last page that has some. Marking every
   * row on the last page of "New" as contacted takes them out of the filter, and the re-read
   * of that offset is empty while `total` still counts page one: without this the table
   * said "No people match" over a pager pointing past its own end. Only on the server's
   * answer for THIS offset, never on the previous page's placeholder.
   */
  const answer = leads.isPlaceholderData ? undefined : leads.data;
  const total = answer?.total;
  const { offset, setOffset } = f;
  useEffect(() => {
    if (held || total === undefined || offset === 0 || offset < total) return;
    setOffset(Math.max(0, Math.floor((total - 1) / PAGE_SIZE) * PAGE_SIZE));
  }, [held, total, offset, setOffset]);

  /*
   * Only people on the page are ticked. The list is read again while it is open, and somebody it no
   * longer shows (another stage by now, or pushed to the next page) would otherwise still be counted,
   * and called or changed, with nobody able to see it.
   */
  useEffect(() => {
    if (held || !answer || selection.wholeQuery) return;
    const here = new Set(answer.items.map((lead) => lead.id));
    const ids = selection.ids.filter((id) => here.has(id));
    if (ids.length === selection.ids.length) return;
    setUnticked(selection.ids.length - ids.length);
    setSelection(ids.length > 0 ? { ids, wholeQuery: false } : EMPTY_SELECTION);
  }, [held, answer, selection]);

  /** The filters and page the rows on screen are the answer to. While the next answer is read the old
      rows stand, and the old count with the new filters' words would be a number nobody sent. */
  const [shown, setShown] = useState({ lens, offset });
  if (answer && (shown.offset !== offset || lensKey(shown.lens) !== lensKey(lens))) setShown({ lens, offset });

  /** The SERVER's resolved columns — what the CSV header is built from — not our request. */
  const sent = leads.data?.columns ?? NO_COLUMNS;
  const itsOwn = campaign !== undefined && f.chosenColumns === undefined;
  const columns = useMemo(
    () => (itsOwn ? sent.filter((column) => column.kind !== "fixed" || ITS_COLUMNS.has(column.key)) : sent),
    [itsOwn, sent],
  );
  const items = leads.data?.items ?? NO_LEADS;

  /**
   * How many leads sit in each stage, from the server, over the search and the other
   * filters but NOT the stage itself — which is what a count beside a stage filter has
   * to mean. Read through `lookup`, so a stage the response omits shows "—" rather than
   * a confident zero.
   */
  const stageCounts: Record<string, number> = leads.data?.status_counts_matching_search ?? {};
  const stageCount = (s: LeadStatus): number | undefined => lookup(stageCounts, s);
  /** The export takes the same lens as the table, so the file holds `total` leads. */
  const exportTotal = total ?? null;
  /** False only for a member without `leads:write`; fails closed with a sentence. */
  const readOnly = !mayEditLead.allowed;
  /** "Assigned to me" needs the server's own id for this person; no id, no chip. */
  const myUserId = me.data?.user_id ?? undefined;
  // Kept for the tab, so after a colleague signs in on the same computer it still held the one before.
  const { assignedTo, setAssignedTo } = f;
  useEffect(() => {
    if (myUserId && assignedTo && assignedTo !== myUserId) setAssignedTo(myUserId);
  }, [myUserId, assignedTo, setAssignedTo]);

  /* `canDialOut` is the ONE definition of "this agent can place a call"
     (src/lib/agentState.ts), shared with the agents screen and the campaign picker. */
  const dialers = agents.data?.filter(canDialOut);
  const selectedAgentId = agentId || dialers?.[0]?.id || "";
  const canCall = mayCall.allowed && selectedAgentId !== "";

  /**
   * A read that did not answer is said out loud — otherwise the Call column, the agent
   * picker and "Assigned to me" vanish exactly as they would for an account without the
   * feature. A KNOWN refusal (staff without `calls:place`) is not this, and gets no
   * sentence: "you cannot" and "we could not find out" are different answers.
   */
  const unavailable =
    agents.error != null
      ? say("Your agents did not load. Reload to call.")
      : me.error != null
        ? say("Could not check your sign-in. Reload to call.")
        : null;

  const selectedDialer = dialers?.find((agent) => agent.id === selectedAgentId);
  const followUp = useFollowUpActions(session, {
    // Make a call opens with the agent chosen under this table, for a call now or later.
    dialerFor: useCallback(
      () => (selectedDialer ? { id: selectedDialer.id, name: selectedDialer.name } : null),
      [selectedDialer],
    ),
    noDialerReason: unavailable ?? undefined,
  });

  useLeadsCopilotSurface({
    declared: campaign === undefined,
    status: lens.status,
    setStatus: (next) => {
      // Asked for one stage: the desk has no such view of itself.
      if (next !== undefined) setView("table");
      f.setStatus(next);
    },
    search: f.search,
    leads,
    items,
    offset: f.offset,
    exportTotal,
    stageCount,
    columns,
    facetValues: f.facetValues,
    assignedTo: f.assignedTo,
    selection,
    readOnly,
    activeViewId: f.activeViewId,
  });

  /** No columns chosen: a line each. */
  const oneLine = f.chosenColumns === undefined && campaign === undefined;
  const readAhead = useReadAhead(usePrefetchLead(session));
  const backHere = useCallback((path: string) => from(href(path)), [from, href]);
  const kit = useLeadRowKit({
    session,
    href: campaign ? backHere : href,
    items,
    columns,
    rows,
    mayEditLead,
    members,
    readOnly,
    canCall,
    followUp,
    selection,
    setSelection: (update) => {
      setUnticked(0);
      setSelection(update);
    },
    filtered,
    askTerm: f.askTerm,
    onClearFilters: f.clearFilters,
    readAhead,
    oneLine,
  });

  const { orgSlug } = session;
  const [adding, setAdding] = useState(false);
  const [bringing, setBringing] = useState(false);
  const addSource = useMemo(
    () => (
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
        <Link href={href(`/c/${orgSlug}/lead-sources`)} className={SECONDARY_BUTTON}>
          {say("Set up Sources and hours")}
        </Link>
        {mayEditLead.allowed ? (
          <button type="button" className={TEXT_ACTION} onClick={() => setAdding(true)}>
            {say("Add one by hand")}
          </button>
        ) : null}
        {mayDispatch.allowed ? (
          <button type="button" className={TEXT_ACTION} onClick={() => setBringing(true)}>
            {bringIn}
          </button>
        ) : null}
      </div>
    ),
    [href, orgSlug, mayEditLead.allowed, mayDispatch.allowed, bringIn],
  );

  const plan = (planId: string, onDismiss: () => void) => (
    // Held over the list, so it needs the selection bar's ground: rows showed through its words.
    // A plan waiting for an answer brings a frame of its own.
    <div className="rounded-card border border-line bg-surface px-4 py-3 shadow-raised has-[[data-pip=decide]]:border-0 has-[[data-pip=decide]]:p-0">
      <PlanCard session={session} planId={planId} onDismiss={onDismiss} />
    </div>
  );
  /** Puts a note at the foot away and hands the keyboard to the rows: it would start the page again. */
  const backToList = (putAway: () => void) => {
    putAway();
    rowsTop.current?.focus({ preventScroll: true });
  };
  const nameFor = (leadId: string) => {
    const lead = items.find((row) => row.id === leadId);
    return lead ? (lead.name ?? lead.phone_e164) : null;
  };

  const exportNote =
    exportTotal === null
      ? say("These people: name, full phone, then these columns.")
      : sayCount(
          exportTotal,
          "{n} person: name, full phone, then these columns.",
          "{n} people: name, full phone, then these columns.",
          { n: formatCount(exportTotal) },
        );

  const phone = useMediaQuery(PHONE);
  const asList = useMediaQuery(LEADS_AS_LIST);
  // Somebody sent here to start a Follow-up came to choose people.
  const [choosing, setChoosing] = useState(followUpId !== null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [order, setOrder] = useState("");
  // Open while it holds words: rows narrowed by a hidden word would have no reason on screen.
  const [searching, setSearching] = useState(false);
  const searchOpen = searching || f.search !== "" || f.ask !== "";
  const searchBox = useRef<HTMLInputElement>(null);
  const openSearch = useCallback(() => {
    flushSync(() => setSearching(true));
    searchBox.current?.focus();
  }, []);
  const panelId = useId();

  /** The server said this account has nobody yet, filters or not: there is nothing to narrow. */
  const none = total === 0 && !filtered && !f.askTerm;
  const nobodyYet = none && campaign === undefined;
  const desk = view === "desk" && !nobodyYet;
  const needLabel = leads.data?.available_columns.find((column) => column.key === needKey)?.label ?? null;

  /** Everything narrowing the list but the stage and the words searched for, which their own controls show. */
  const calls = f.callFilters(capturedFieldsOf(leads.data));
  const labelOf = (options: readonly { value: string; label: string }[], value: string) =>
    options.find((each) => each.value === value)?.label ?? value;
  const narrowedBeyondStage = campaign !== undefined && narrowedBeyondStatus(unheld(lens));
  const active: ActiveFilter[] = [
    ...(f.campaignId && !campaign ? [{ id: "campaign", label: say("One campaign's {people}", { people: own.people }), onRemove: () => f.setCampaignId(undefined) }] : []),
    ...(f.leadsOnly && !campaign ? [{ id: "interested", label: capitalised(interested.leads), onRemove: () => f.setLeadsOnly(false) }] : []),
    ...(f.waiting ? [{ id: "waiting", label: say("Needs you"), onRemove: () => f.setWaiting(false) }] : []),
    ...(f.assignedTo ? [{ id: "mine", label: say("Assigned to me"), onRemove: () => f.setAssignedTo(undefined) }] : []),
    ...(f.created ? [{ id: "created", label: say("Came in {start}", { start: formatDateRange(f.created.start, f.created.end) }), onRemove: () => f.setCreated(null) }] : []),
    ...(f.lastCall ? [{ id: "last-call", label: say("Last called {start}", { start: formatDateRange(f.lastCall.start, f.lastCall.end) }), onRemove: () => f.setLastCall(null) }] : []),
    ...(f.lastOutcome ? [{ id: "ended", label: say("Last call: {OUTCOMES}", { OUTCOMES: labelOf(OUTCOMES, f.lastOutcome) }), onRemove: () => f.setLastOutcome(undefined) }] : []),
    ...(f.direction ? [{ id: "way", label: labelOf(DIRECTIONS, f.direction), onRemove: () => f.setDirection(undefined) }] : []),
    ...(f.followUp ? [{ id: "done", label: labelOf(FOLLOW_UP, f.followUp), onRemove: () => f.setFollowUp(undefined) }] : []),
    ...(f.callbackOpen !== undefined
      ? [{ id: "callback", label: f.callbackOpen ? say("Call-back waiting") : say("No call-back waiting"), onRemove: () => f.setCallbackOpen(undefined) }]
      : []),
    ...(f.testCalls ? [] : [{ id: "tests", label: say("Test calls left out"), onRemove: () => f.setTestCalls(true) }]),
    ...Object.entries(f.facetValues)
      .filter(([, values]) => values.length > 0)
      .map(([key, values]) => ({
        id: `field-${key}`,
        label: `${facets.data?.facets.find((facet) => facet.key === key)?.label ?? choiceWords(key)}: ${values.map(choiceWords).join(", ")}`,
        onRemove: () => f.setFacetValues(Object.fromEntries(Object.entries(f.facetValues).filter(([other]) => other !== key))),
      })),
    ...f.captured.map((one, index) => ({
      id: `captured-${index}`,
      label: capturedWords(calls.capturedFields.find((field) => field.key === one.key)?.label ?? choiceWords(one.key), one),
      onRemove: () => f.setCaptured(f.captured.filter((_, at) => at !== index)),
    })),
  ];
  const ordered = oneLine || asList ? LINE_ORDERS.find((each) => each.value === order) : undefined;
  const chips: ActiveFilter[] = ordered ? [...active, { id: "order", label: ordered.label, onRemove: () => setOrder("") }] : active;
  /** A read behind the closed panel failed, so its button alone would not say so. */
  const filtersUnread = facets.error != null || (savedViews.error != null && !savedViews.data);

  /** The lines' tick boxes are asked for; the table's always stand. */
  const chooser =
    (asList || oneLine) && !desk && kit.maySelect && items.length > 0 ? (
      <>
        {choosing ? (
          <button type="button" className={TEXT_ACTION} onClick={() => kit.setTicked(new Set(items.map((lead) => lead.id)))}>
            {say("Choose all on this page")}
          </button>
        ) : null}
        <button
          type="button"
          className={TEXT_ACTION}
          onClick={() => {
            if (choosing) kit.setTicked(new Set());
            setChoosing(!choosing);
          }}
        >
          {choosing ? say("Done") : say("Choose {people}", { people: own.people })}
        </button>
      </>
    ) : null;

  /** Which agent rings a person from this list, and the checks every such call passes: beside the
      rows it qualifies, and never folded away. */
  const dialerPicker = (
    <DialerPicker
      // Said once: with the list itself failed, its own notice is the one to act on.
      unavailable={leads.error && !leads.data ? null : unavailable}
      canCall={canCall}
      dialers={dialers}
      selectedAgentId={selectedAgentId}
      onSelect={setAgentId}
      beside={chooser}
      choosing={chooser !== null && choosing}
    />
  );
  /** The desk is not a list, so from `sm` up it says here what the list's foot would. */
  const whoRings = nobodyYet ? null : (
    <>
      {dialerPicker}
      {desk && canCall && unavailable === null ? <CheckedFirst /> : null}
    </>
  );
  /** Nothing stands between the tabs and the list, so from `xl` this shares the tabs' line. */
  const besideTabs = campaign === undefined && !exportAccess.reason && !mayEditLead.reason && unavailable === null;

  const more: MenuItem[] = [
    ...(mayEditLead.allowed
      ? [{ id: "add", label: say("Add {a_person}", { a_person: own.aPerson }), icon: <UserPlus className="h-4 w-4" />, onSelect: () => setAdding(true) }]
      : []),
    ...(mayDispatch.allowed
      ? [{ id: "bring", label: bringIn, icon: <FileUp className="h-4 w-4" />, onSelect: () => setBringing(true) }]
      : []),
    {
      id: "export",
      label: say("Export CSV"),
      icon: <Download className="h-4 w-4" />,
      disabled: !mayExport || Boolean(f.askTerm) || exporting.status === "pending",
      // The whole refusal is printed on the page; here it is what to do, or how much the file holds.
      hint: f.askTerm
        ? say("Clear the question first")
        : !mayExport
          ? exportAccess.reason
            ? say("Not allowed")
            : say("Checking…")
          : exportTotal === null
            ? undefined
            : sayCount(exportTotal, "{exportTotal} person", "{exportTotal} people", { exportTotal: formatCount(exportTotal) }),
      // WITHOUT `ask`. The API refuses a lens carrying a question on the export
      // (`_ASK_CANNOT_BE_EXPORTED`): a ranking is not "the whole filtered set" the file
      // promises. The item is disabled then, so this is the belt.
      // With the search as typed: the list follows it a moment later, and a press in that
      // moment took everybody.
      onSelect: () => exportFile(),
    },
    ...(desk
      ? []
      : [
          {
            id: "columns",
            label: say("Choose columns"),
            icon: <Columns3 className="h-4 w-4" />,
            disabled: !leads.data?.available_columns.length,
            onSelect: () => setColumnsOpen(true),
          },
          ...(chooser && !choosing
            ? [{ id: "choose", label: say("Choose {people}", { people: own.people }), icon: <ListChecks className="h-4 w-4" />, onSelect: () => setChoosing(true) }]
            : []),
        ]),
    {
      id: "view",
      label: desk ? (oneLine || asList ? say("Show as a list") : say("Show as a table")) : say("Show as a desk"),
      icon: desk ? <TableProperties className="h-4 w-4" /> : <SquareKanban className="h-4 w-4" />,
      separated: true,
      onSelect: () => chooseView(desk ? "table" : "desk"),
    },
  ];

  const exportFile = () => exporting.run({ ...lens, search: f.search.trim() || undefined, ask: undefined });
  const ON_THE_LISTS_PAGE: ReadonlySet<string> = new Set(["add", "bring", "export", "view"]);
  const itsMenu = more.filter((item) => !ON_THE_LISTS_PAGE.has(item.id));

  /** Everybody the other filters leave: each person is at one stage. Unknown if the server left a stage out. */
  const everyone = STATUSES.reduce<number | undefined>((sum, stage) => {
    const count = leads.data ? stageCount(stage) : undefined;
    return sum === undefined || count === undefined ? undefined : sum + count;
  }, 0);
  /** On a phone the desk shows one stage at a time, so there it has no "All". */
  const stages = [
    ...(desk ? [] : [{ value: "", label: say("All"), count: everyone === undefined ? undefined : formatCount(everyone) }]),
    ...STATUSES.map((s) => ({
      value: s,
      label: stageLabel(s),
      count: leads.data ? formatCount(stageCount(s)) : undefined,
    })),
  ];

  /** A campaign's two totals are its results' own, so they are left off once a filter narrows the rows. */
  const itsCount = (n: number | undefined) => (n === undefined || narrowedBeyondStage ? undefined : formatCount(n));
  const itsChoices = campaign
    ? [
        // The list's own total while it stands, so the number is the rows under it.
        { value: ITS_LEADS, label: say("All"), count: itsCount(f.leadsOnly && !f.status ? (total ?? campaign.leads) : campaign.leads) },
        ...LEAD_STAGES.map((s) => ({ value: s, label: stageLabel(s), count: leads.data ? formatCount(stageCount(s)) : undefined })),
        { value: EVERYONE, label: "Everyone called", count: itsCount(campaign.called) },
      ]
    : [];
  const chooseIts = (next: string) => {
    f.setStatus(LEAD_STAGES.find((stage) => stage === next));
    f.setLeadsOnly(next !== EVERYONE);
  };

  return (
    <PageStack>
      {campaign ? null : <CampaignTop list />}
      <AddLead open={adding} onClose={() => setAdding(false)} />
      {bringing ? <BringCustomers open onClose={() => setBringing(false)} /> : null}
      {campaign ? null : <PageTop
        actions={nobodyYet || (leads.error && !leads.data) ? undefined : (
          <>
            <button
              type="button"
              className={`${SECONDARY_BUTTON} min-h-9 max-sm:w-11 max-sm:px-0!`}
              onClick={() =>
                openAssistant({
                  prompt: picking
                    ? `Summarise the ${own.people} I've ticked and tell me who to call first.`
                    : `Summarise the ${own.people} on this screen and tell me who to call first.`,
                })
              }
            >
              <PipMark size={16} className="shrink-0" />
              <span className="max-sm:sr-only">{say("Who to call first")}</span>
            </button>
            <PageMenu label={say("More for your {people}", { people: own.people })} busy={exporting.status === "pending"} items={more} />
          </>
        )}
      />}
      <div className="space-y-2 empty:hidden">
        <RestrictionNote reason={exportAccess.reason} />
        <RestrictionNote reason={mayEditLead.reason} />
        <BiggerFiles session={session} error={exportLeads.error} code="lead_export_too_large" />
      </div>

      <div className="relative min-w-0">
        <div
          className={`mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 empty:hidden sm:justify-end ${
            besideTabs ? "xl:absolute xl:-top-13 xl:right-0 xl:mb-0 xl:h-9" : ""
          }`}
        >
          {whoRings}
          {campaign ? (
            <span className="flex items-center gap-2 max-sm:ml-auto">
              <ActionButton
                variant="secondary"
                className="min-h-9"
                status={exporting.status}
                pendingLabel="Preparing…"
                successLabel="Downloaded"
                disabled={!mayExport || Boolean(f.askTerm) || !total}
                title={exportRefused ?? undefined}
                onClick={exportFile}
              >
                <Download aria-hidden className="h-4 w-4" />
                {say("Download CSV")}
              </ActionButton>
              <PageMenu label={say("More for your {people}", { people: own.people })} busy={false} items={itsMenu} />
            </span>
          ) : null}
        </div>
        <ListCard>
          {nobodyYet ? null : (
            <div className="flex flex-col gap-3 px-(--panel-x) py-3.5">
              <div className="flex items-start justify-between gap-2">
                {desk && !phone ? (
                  <SegmentedControl
                    className="mr-auto shrink-0"
                    label={say("Show as")}
                    value={view}
                    onValueChange={(next) => chooseView(next === "desk" ? "desk" : "table")}
                    options={[
                      { value: "table", label: oneLine || asList ? say("List") : say("Table") },
                      { value: "desk", label: say("Desk") },
                    ]}
                  />
                ) : (
                  <QuickFilters
                    label={desk ? say("Stage to show") : say("Filter by stage")}
                    moreLabel={say("More stages")}
                    options={campaign ? itsChoices : stages}
                    inSight={campaign ? (phone ? ITS_CHOICES_ON_A_PHONE : ITS_CHOICES) : phone ? STAGES_ON_A_PHONE : EVERY_STAGE}
                    value={campaign ? (f.status ?? (f.leadsOnly ? ITS_LEADS : EVERYONE)) : desk ? deskStage : (f.status ?? "")}
                    onValueChange={(next) => {
                      if (campaign) return chooseIts(next);
                      const stage = STATUSES.find((each) => each === next);
                      if (!desk) f.setStatus(stage);
                      else if (stage) setDeskStage(stage);
                    }}
                  />
                )}
                <SearchButton
                  label={say("Find a person")}
                  open={searchOpen}
                  panelId={`${panelId}-find`}
                  onOpen={openSearch}
                  onToggle={() => {
                    if (!searchOpen) return openSearch();
                    // Closing it lets go of its words, or the list would stay narrowed by them unseen.
                    setSearching(false);
                    f.setSearch("");
                    f.setAsk("");
                    f.setAskTerm("");
                  }}
                />
                <FiltersButton
                  open={filtersOpen}
                  panelId={`${panelId}-more`}
                  count={active.length}
                  onToggle={() => setFiltersOpen(!filtersOpen)}
                />
              </div>

              <div id={`${panelId}-find`} hidden={!searchOpen}>
                <LeadsSearch
                  box={searchBox}
                  search={f.search}
                  onSearch={f.setSearch}
                  ask={f.ask}
                  onAsk={(value) => {
                    f.setAsk(value);
                    if (value === "") f.setAskTerm("");
                  }}
                  onAskSubmit={() => {
                    f.setAskTerm(f.ask.trim());
                    f.setOffset(0);
                  }}
                />
              </div>

              <div id={`${panelId}-more`} hidden={!filtersOpen}>
                <MoreFilters
                  myUserId={myUserId}
                  assignedToMe={f.assignedTo !== undefined}
                  onAssignedToMe={(on) => f.setAssignedTo(on ? myUserId : undefined)}
                  impersonating={me.data?.impersonating}
                  facets={facets}
                  facetValues={f.facetValues}
                  onFacetValues={f.setFacetValues}
                  calls={calls}
                  views={savedViews}
                  activeViewId={f.activeViewId}
                  canSaveView={mayApplyView.allowed}
                  saveViewReason={mayApplyView.reason}
                  onApplyView={(view) => f.applyView(view, myUserId)}
                  viewFilters={f.viewFilters}
                  columns={f.chosenColumns ?? null}
                  // The table's own column names order it.
                  order={
                    desk || (!oneLine && !asList) ? null : (
                      <select value={order} onChange={(e) => setOrder(e.target.value)} aria-label={say("Order")} className={`${FIELD} mt-0 w-full sm:w-auto`}>
                        <option value="">{say("As listed")}</option>
                        {LINE_ORDERS.map((each) => (
                          <option key={each.value} value={each.value}>
                            {each.label}
                          </option>
                        ))}
                      </select>
                    )
                  }
                />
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
                  onClearAll={() => {
                    f.clearFilters();
                    setOrder("");
                  }}
                  removeLabel={(filter) => (filter.id === "order" ? say("Back to the usual order, not {label}", { label: filter.label }) : say("Remove the filter: {label}", { label: filter.label }))}
                />
              ) : null}
              {ordered && leads.data && leads.data.total > items.length ? (
                <p className="text-meta text-ink-muted">{say("Sorted within this page's {n} {people}.", { n: formatCount(items.length), people: own.people })}</p>
              ) : null}

              {/* WHAT THE ROWS ARE when a question is in force: a ranked table looks exactly like
                a filtered one. `semantic_truncated` is the server's own "is this all of them". */}
              {f.askTerm && leads.data && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-muted">
                  <p className="min-w-0 [overflow-wrap:anywhere]">
                    {sayWith("Best matches for {asked}", { asked: <span className="font-emphasis text-ink">&ldquo;{f.askTerm}&rdquo;</span> })}
                    {leads.data.semantic_truncated ? `. ${say("There may be more.")}` : ""}
                    {/* Here rather than at the top of the page, which pushed the box being typed in down. */}
                    {mayExport && exportRefused ? ` ${exportRefused}` : ""}
                  </p>
                  <InfoTip label={say("this ranking")} align="start">
                    <p>{say("Ranked by how closely each person’s answers match.")}</p>
                    <p>{say("Names, numbers and dates aren’t searched here.")}</p>
                    <p>{say("Use the search box and filters for those.")}</p>
                  </InfoTip>
                  <button
                    type="button"
                    className={TEXT_ACTION}
                    onClick={() => {
                      f.setAsk("");
                      f.setAskTerm("");
                    }}
                  >
                    {say("Clear question")}
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="space-y-3 px-(--panel-x) pb-3.5 empty:hidden first:pt-3.5">
            {!picking && followUpId && !started && !desk ? (
              <NoticeBox tone="neutral" role="status">
                {startingName ? say("Tick the people for “{startingName}”.", { startingName }) : say("Tick the people to start the Follow-up for.")}
              </NoticeBox>
            ) : null}

            {leads.error && <ProblemNotice what={leads.data ? undefined : say("Your {people} did not load.", { people: own.people })} error={leads.error} onRetry={() => leads.refetch()} />}
            {/* The team list failing leaves the rows fine and only the owner picker dead. */}
            {members.error != null && <ProblemNotice what={say("Your team did not load.")} error={members.error} onRetry={() => void members.refetch()} />}
          </div>

          {/* Loading and failure are one answer for both views. `leads.data` can survive a
            failed REFETCH and those rows are real, so the guard is on data, not on error. */}
          {desk ? null : leads.isLoading || (leads.isPlaceholderData && items.length === 0) ? (
            <div className="border-t border-line px-(--panel-x) py-(--panel-y) first:border-0">
              <Skeleton rows={6} label={say("Loading your {people}", { people: own.people })} />
            </div>
          ) : !leads.data ? null : (
            // The page before stands in while the next one is read; it is dimmed, never passed off as it.
            <div
              ref={rowsTop}
              tabIndex={-1}
              aria-busy={leads.isPlaceholderData || undefined}
              className={`scroll-mt-4 border-t border-line outline-none transition-opacity ${leads.isPlaceholderData ? "opacity-50" : ""}`}
            >
            {campaign && none ? (
              <Panel className={IN_CARD}>
              <EmptyState
                illustration={<EmptySketch kind="leads" />}
                message={f.leadsOnly ? `No ${interested.leads} from this campaign yet.` : say("It has called nobody yet.")}
                hint={f.leadsOnly ? say("Anyone who shows interest on a call appears here.") : undefined}
                action={
                  f.leadsOnly && campaign.called ? (
                    <button type="button" className={SECONDARY_BUTTON} onClick={() => f.setLeadsOnly(false)}>
                      {say("See everyone it called")}
                    </button>
                  ) : undefined
                }
              />
              </Panel>
            ) : <LeadTable
              kit={kit}
              choosing={choosing}
              oneLine={oneLine}
              order={order}
              addSource={addSource}
              partialNote={
                leads.data.total > items.length
                  ? `Sorted within this page's ${formatCount(items.length)} ${own.people}.`
                  : undefined
              }
            />}
            </div>
          )}
          {/* Under the rows and held at the foot of the screen, so ticking somebody moves no row. */}
          <div className="sticky bottom-0 z-sticky space-y-2 bg-surface empty:hidden">
            {added ? (
              <AddedNotice
                {...added}
                slug={session.orgSlug}
                href={href}
                onDismiss={() => backToList(() => setAdded(null))}
                renderPlan={plan}
              />
            ) : null}
            {started ? (
              <StartedNotice
                {...started}
                slug={session.orgSlug}
                href={href}
                onDismiss={() => backToList(() => setStarted(null))}
                renderPlan={plan}
              />
            ) : null}
            {followUps.error != null && picking ? (
              <ProblemNotice what={say("Your Follow-ups did not load.")} error={followUps.error} onRetry={() => followUps.refetch()} />
            ) : null}
            {unticked > 0 ? (
              <NoticeBox
                tone="neutral"
                role="status"
                action={
                  <button type="button" className={TEXT_ACTION} onClick={() => backToList(() => setUnticked(0))}>
                    {say("Dismiss")}
                  </button>
                }
              >
                {unticked === 1
                  ? say("Someone you ticked is no longer on this page, so they are not chosen any more.")
                  : say("{unticked} people you ticked are no longer on this page, so they are not chosen any more.", { unticked: formatCount(unticked) })}
              </NoticeBox>
            ) : null}
            <BulkActionBar
              onAsking={setAsking}
              selection={selection}
              // `undefined` while unknown: the confirmation states how many rows it changes,
              // and a manufactured 0 there is the one number nobody would question (§52).
              filteredTotal={total}
              pageSize={items.length}
              members={members.data}
              canWrite={mayEditLead.allowed}
              writeReason={mayEditLead.reason}
              runStatus={bulkRun.status}
              error={bulk.error}
              result={bulkResult}
              nameFor={nameFor}
              onSelectWholeQuery={() => setSelection({ ids: [], wholeQuery: true })}
              onClear={() => setSelection(EMPTY_SELECTION)}
              onDismissResult={() => backToList(() => setBulkResult(null))}
              renderPlan={(planId) => plan(planId, () => backToList(() => setBulkResult(null)))}
              onRun={(body) =>
                bulk.mutate(
                  { lens, body },
                  {
                    onSuccess: (result) => {
                      setBulkResult(result);
                      setUnticked(0);
                      // The selection is spent, and leaving it ticked invites a second run. Only
                      // the ones that failed stay ticked, to be opened or tried again.
                      const failed = new Set((result.failures ?? []).map((failure) => failure.lead_id));
                      const ids = items.map((lead) => lead.id).filter((id) => failed.has(id));
                      setSelection(ids.length > 0 ? { ids, wholeQuery: false } : EMPTY_SELECTION);
                    },
                  },
                )
              }
              campaign={
                <AddToCampaign
                  session={session}
                  slug={session.orgSlug}
                  href={href}
                  selection={selection}
                  lens={lens}
                  filteredTotal={total}
                  onAsking={setAsking}
                  canAdd={mayDispatch.allowed}
                  addReason={mayDispatch.reason}
                  onAdded={(next) => {
                    setAdded(next);
                    setUnticked(0);
                    setSelection(EMPTY_SELECTION);
                  }}
                />
              }
              startWithFollowUp={followUpId !== null}
              followUp={
                startable.length > 0 ? (
                  <StartFollowUp
                    session={session}
                    startable={startable}
                    preselected={followUpId}
                    selection={selection}
                    lens={lens}
                    filteredTotal={total}
                    onAsking={setAsking}
                    canStart={mayDispatch.allowed}
                    startReason={mayDispatch.reason}
                    onStarted={(next) => {
                      setStarted(next);
                      setUnticked(0);
                      setSelection(EMPTY_SELECTION);
                    }}
                  />
                ) : null
              }
            />
          </div>

          {!desk && (
            <div className="border-t border-line px-(--panel-x) py-3 empty:hidden">
            <LeadsFooter
              checks={canCall && unavailable === null ? <CheckedFirst /> : null}
              about={
                <InfoTip label={say("these counts")} align="start">
                  <p>
                    {narrowedBeyondStatus(shown.lens)
                      ? say("Stage counts follow your other filters.")
                      : say("Stage counts cover every {person}.", { person: own.person })}
                  </p>
                  <p>{say("Columns follow what your agent captures.")}</p>
                </InfoTip>
              }
              leads={leads}
              items={items}
              offset={shown.offset}
              page={f.offset}
              lens={campaign ? unheld(shown.lens) : shown.lens}
              onOffsetChange={(next) => {
                f.setOffset(next);
                rowsTop.current?.scrollIntoView?.({ block: "start" });
              }}
            />
            </div>
          )}
        </ListCard>
      </div>

      {/* On the canvas, not in the panel: each stage is a column of its own. None while the leads
          themselves did not load: the notice above says it once, not once a stage. */}
      {desk && !(leads.error && !leads.data) ? (
        <LeadDesk
          session={session}
          lens={{ ...lens, columns: undefined }}
          rows={rows}
          readOnly={readOnly}
          readOnlyReason={mayEditLead.reason}
          needKey={needKey}
          needLabel={needLabel}
          phoneStage={deskStage}
          hrefFor={kit.hrefFor}
          onOpenStage={(stage) => {
            chooseView("table");
            f.setStatus(stage);
          }}
        />
      ) : null}

      {followUp.dialogs}
      {columnsOpen && leads.data ? (
        <ColumnChooser
          available={leads.data.available_columns}
          // What the list was read with: the server's resolved columns, so one it dropped is not shown ticked.
          chosen={leads.data.columns.map((c) => c.key)}
          onChange={f.setChosenColumns}
          onClose={() => setColumnsOpen(false)}
          exportNote={exportNote}
        />
      ) : null}
    </PageStack>
  );
}
