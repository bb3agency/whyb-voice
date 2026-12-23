"use client";

import Link from "next/link";
import { useEffect, useId, useState, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { useIsMutating } from "@tanstack/react-query";

import { useActionFeedback } from "@/components/arc/feedback";
import { useFollowUpActions } from "@/components/calls/followUpActions";
import {
  FIELD_INLINE,
  FilterChip,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  Skeleton,
  formatCount,
} from "@/components/ui";
import { InfoTip } from "@/components/console/infoTip";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { AskAssistant } from "@/components/copilot/AskAssistant";
import { PlanCard } from "@/components/copilot/PlanCard";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { canDialOut } from "@/lib/agentState";
import { useAgents } from "@/lib/api/agents";
import { useFollowUps } from "@/lib/api/followUps";
import { useLeadNouns } from "@/lib/businessCapabilities";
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
  type LeadBulkResult,
  type LeadColumn,
  type LeadStatus,
  lensKey,
} from "@/lib/api/leads";
import { useLeadFields } from "@/lib/api/leadFields";
import { lookup } from "@/lib/lookup";
import { stageDot } from "@/lib/resultTone";
import { useReadAhead } from "@/lib/readAhead";
import { unanswered, useHold } from "@/lib/useHold";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { useLeadStages, useStageLabel } from "@/lib/api/leadStages";

import { AddToCampaign, AddedNotice, type AddedToCampaign } from "./AddToCampaign";
import {
  START_FOLLOW_UP_PARAM,
  StartFollowUp,
  StartedNotice,
  startableByHand,
  type StartedFollowUp,
} from "./StartFollowUp";
import { BulkActionBar, EMPTY_SELECTION, type BulkSelection } from "./BulkActionBar";
import { DialerPicker } from "./DialerPicker";
import { LeadDesk } from "./LeadDesk";
import { LeadTable } from "./LeadTable";
import { LeadsFooter } from "./LeadsFooter";
import { ExportLeads, LeadsToolbar } from "./LeadsToolbar";
import { MoreFilters, capturedFieldsOf } from "./MoreFilters";
import { STATUSES } from "./StatusSelect";
import { anyFilterInForce, narrowedBeyondStatus } from "./leadFilters";
import { LEADS_AS_LIST, PAGE_SIZE, exportRefusal, scopeLabel } from "./leadsTable";
import { useLeadRowKit } from "./useLeadRowKit";
import { useLeadsCopilotSurface } from "./leadsCopilotSurface";
import { useLeadsLens } from "./useLeadsLens";

type LeadsView = "table" | "desk";

/** Below `sm` the filters start folded. */
const PHONE = "(max-width: 639px)";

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
 * Above the rows there is ONE toolbar (search, the question box, columns, Filters) and the
 * stage chips with their counts. "Filters" opens what is used now and then (owner, call and
 * captured-answer filters, saved views; `MoreFilters`), and on a phone the question box and
 * columns with it, so the rows start near the top of the screen. The table starts on five columns —
 * who, what they want, what is next, the last call and the stage — and the business's own
 * fields wait in the column chooser. On a phone the table scrolls sideways inside its own
 * region with the Name column pinned, and the page itself never does (founder, 10 Oct 2026).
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
 */
export function LeadsScreen() {
  const stageLabel = useStageLabel();
  // `href` carries the D-22 operator marker forward on the links to each lead.
  const { session, href } = useClientRealm();
  // The business's own stage names: the sentence above the table waits for them, or it says one
  // name, then another, and the longer one takes a second line.
  const unnamed = useHold(unanswered(useLeadStages(session)));
  /** Which captured field is "what they want". A failed read falls back to the core key. */
  const leadFields = useLeadFields(session);
  const needKey = leadFields.data?.need_key ?? "need";
  // A campaign's results link here with `?campaign_id=` to show the leads it reached.
  const params = useSearchParams();
  const f = useLeadsLens(needKey, {
    campaignId: params.get("campaign_id") || undefined,
    status: params.get("status") || undefined,
    memoryKey: `${session.orgSlug}:leads`,
  });
  // Table first on every render the server makes; the remembered view arrives after mount,
  // so the first paint never disagrees with the server's HTML.
  const [view, setView] = useState<LeadsView>("table");
  // A link to one stage, or to tick people for a Follow-up, is about the table: the desk shows every
  // stage and has nothing to tick.
  const [forTable] = useState(() => params.has(START_FOLLOW_UP_PARAM) || Boolean(params.get("status")));
  useEffect(() => {
    if (!forTable) setView(readView(session.orgSlug));
  }, [forTable, session.orgSlug]);
  const [deskStage, setDeskStage] = useState<LeadStatus>("new");
  /** The rows on screen. On the desk the stages are the columns, so the table's stage narrows
      nothing there: neither the count, nor the export. */
  const lens = view === "desk" ? { ...f.lens, status: undefined } : f.lens;
  const filtered = anyFilterInForce(lens);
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
  const exportLeads = useExportLeads(session);
  const nouns = useLeadNouns();
  // The file arriving is the success; the button's tick says the export ran.
  const exporting = useActionFeedback(exportLeads, { errorTitle: `Could not export these ${nouns.leads}` });
  const members = useMembers(session);
  /** One mutation for every inline edit, with each failure kept against its lead. */
  const rows = useLeadRowEdit(session);
  const bulk = useBulkLeads(session);
  // The batch's answer is the summary the bar keeps; a refused request shows in the dialog.
  const bulkRun = useActionFeedback(bulk, { errorDisplay: "inline" });
  const mayEditLead = useWriteAccess(session, "leads:write", "edit a lead");
  const mayDispatch = useWriteAccess(session, "leads:dispatch", "call a lead from this table");
  const me = useMe(session);
  /**
   * Saving a view asks TWO questions since D-587: `leads:write` is writable in a view-as
   * session, but the server refuses the act `leads.saved_view` there — a saved view is
   * owned by a `users.id`, which a view-as session does not have.
   */
  const mayApplyView = useActAccess(session, "leads:write", "leads.saved_view", "save a view");
  const exportAccess = useWriteAccess(session, "calls:read_raw", "export leads");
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
  const columns: LeadColumn[] = leads.data?.columns ?? [];
  const items = leads.data?.items ?? [];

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
  const canCall = mayDispatch.allowed && selectedAgentId !== "";

  /**
   * A read that did not answer is said out loud — otherwise the Call column, the agent
   * picker and "Assigned to me" vanish exactly as they would for an account without the
   * feature. A KNOWN refusal (staff without `leads:dispatch`) is not this, and gets no
   * sentence: "you cannot" and "we could not find out" are different answers.
   */
  const unavailable =
    agents.error != null
      ? "Your agents did not load. Reload to call."
      : me.error != null
        ? "Could not check your sign-in. Reload to call."
        : null;

  const selectedDialer = dialers?.find((agent) => agent.id === selectedAgentId);
  const followUp = useFollowUpActions(session, {
    // Make a call opens with the agent chosen under this table, for a call now or later.
    dialerFor: () => (selectedDialer ? { id: selectedDialer.id, name: selectedDialer.name } : null),
    noDialerReason: unavailable ?? undefined,
  });

  useLeadsCopilotSurface({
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

  const readAhead = useReadAhead(usePrefetchLead(session));
  const kit = useLeadRowKit({
    session,
    href,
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
    stageCount,
    readAhead,
  });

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
      ? "These people: name, full phone, then these columns."
      : `${exportTotal === 1 ? "1 person" : `${formatCount(exportTotal)} people`}: name, full phone, then these columns.`;

  const { moreInUse } = f;
  const phone = useMediaQuery(PHONE);
  const asList = useMediaQuery(LEADS_AS_LIST);
  // Somebody sent here to start a Follow-up came to choose people.
  const [choosing, setChoosing] = useState(followUpId !== null);
  const [filtersChosen, setFiltersChosen] = useState<boolean | null>(null);
  // Open by itself while a filter is in force, until someone closes it. A phone has no room for
  // that: its button carries the count.
  const filtersOpen = filtersChosen ?? (!phone && moreInUse > 0);
  const panelId = useId();

  /** The server said this account has nobody yet, filters or not: there is nothing to narrow. */
  const nobodyYet = total === 0 && !filtered && !f.askTerm;
  const desk = view === "desk" && !nobodyYet;
  const needLabel = leads.data?.available_columns.find((column) => column.key === needKey)?.label ?? null;

  const interested = stageCount("interested") ?? 0;
  const reached = stageCount("hot") ?? 0;

  /** The list's tick boxes are asked for; the table's always stand. */
  const chooser =
    asList && !desk && kit.maySelect && items.length > 0 ? (
      <>
        {choosing ? (
          <button type="button" className={TEXT_ACTION} onClick={() => kit.setTicked(new Set(items.map((lead) => lead.id)))}>
            Choose all on this page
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
          {choosing ? "Done" : "Choose people"}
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
  /** The desk has no stage chips, so from `sm` up this stands where they were, not under a gap. */
  const dialerBeside = desk && !phone;

  return (
    <PageStack>
      <PageTop
        summaryPending={(leads.isLoading || unnamed) && "120 people. 12 at Interested, 8 at Ready to book."}
        // No count until there IS one: "0 leads" while loading is a statement about the
        // business, and the wrong one.
        summary={
          leads.data && !unnamed ? (
            <>
              <b className="tabular-nums">{formatCount(leads.data.total)}</b>{" "}
              {scopeLabel(shown.lens, leads.data.total, stageLabel)}.
              {/* What each stage holds, said only over a list no stage narrows. */}
              {!shown.lens.status && interested + reached > 0 ? (
                <>
                  {" "}
                  {[
                    interested > 0 ? `${formatCount(interested)} at ${stageLabel("interested")}` : null,
                    reached > 0 ? `${formatCount(reached)} at ${stageLabel("hot")}` : null,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  .
                </>
              ) : null}{" "}
              <span className="inline-flex align-middle">
                <InfoTip label="these counts" align="end">
                  <p>
                    {narrowedBeyondStatus(shown.lens)
                      ? "Stage counts follow your other filters."
                      : `Stage counts cover every ${nouns.lead}.`}
                  </p>
                  <p>Columns follow what your agent captures.</p>
                </InfoTip>
              </span>
            </>
          ) : undefined
        }
        actions={nobodyYet || (leads.error && !leads.data) ? undefined : (
          <>
            <AskAssistant
              size="md"
              label="Who to call first"
              prompt={
                selection.wholeQuery || selection.ids.length > 0
                  ? `Summarise the ${nouns.leads} I've ticked and tell me who to call first.`
                  : `Summarise the ${nouns.leads} on this screen and tell me who to call first.`
              }
            />
            <ExportLeads
              status={exporting.status}
              // WITHOUT `ask`. The API refuses a lens carrying a question on the export
              // (`_ASK_CANNOT_BE_EXPORTED`): a ranking is not "the whole filtered set" the file
              // promises. The button is disabled with that sentence, so this is the belt.
              // With the search as typed: the table follows it a moment later, and a press in that
              // moment took everybody.
              onExport={() => exporting.run({ ...lens, search: f.search.trim() || undefined, ask: undefined })}
              mayExport={mayExport}
              ranked={Boolean(f.askTerm)}
              refusal={exportRefused}
              note={exportNote}
            />
          </>
        )}
      />
      <div className="space-y-2 empty:hidden">
        <RestrictionNote reason={exportAccess.reason} />
        <RestrictionNote reason={mayEditLead.reason} />
      </div>

      <Panel className="flex flex-col gap-3">
        {nobodyYet ? null : (
          <>
            <LeadsToolbar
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
              leads={leads}
              // What the table is SHOWING: the server's resolved list once it has answered, so a
              // column the server dropped is not shown ticked.
              chosenColumns={leads.data?.columns.map((c) => c.key) ?? lens.columns}
              onColumns={f.setChosenColumns}
              columnsShown={!desk}
              filtersOpen={filtersOpen}
              onFiltersOpen={setFiltersChosen}
              filtersInUse={(f.askTerm ? 1 : 0) + moreInUse}
              filtersPanelIds={`${panelId}-find ${panelId}-more`}
            />

            {/* STAGE, with the server's count for each beside it — the one filter a client
              uses most, and the stage tally in the same place. */}
            <div className="flex items-start gap-3 max-[18rem]:flex-wrap">
              <SegmentedControl
                label="Filter by stage"
                value={f.status ?? ""}
                onValueChange={(next) => f.setStatus(next === "" ? undefined : next)}
                options={[
                  { value: "", label: "All" },
                  ...STATUSES.map((s) => ({
                    value: s,
                    label: stageLabel(s),
                    dot: stageDot(s),
                    count: leads.data ? formatCount(stageCount(s)) : undefined,
                  })),
                ]}
                className={desk ? "hidden!" : "min-w-0 flex-1 max-sm:hidden!"}
              />
              {/* L3-12: seven stages do not fit 375px, and a strip scrolled sideways hides the
                stages a client looks for most. A phone gets the native picker instead, with
                the same counts; `display: none` keeps only one of the two in the page. */}
              <label className="flex min-w-0 flex-1 items-center gap-2 text-meta text-ink-muted max-[18rem]:basis-full sm:hidden">
                Stage
                <select
                  value={desk ? deskStage : (f.status ?? "")}
                  onChange={(e) => {
                    if (desk) setDeskStage(e.target.value as LeadStatus);
                    else f.setStatus(e.target.value === "" ? undefined : e.target.value);
                  }}
                  className={`${FIELD_INLINE} w-full min-w-0`}
                >
                  {/* The desk shows one stage at a time on a phone, so there is no "All" there. */}
                  {desk ? null : <option value="">All</option>}
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {stageLabel(s)}
                      {leads.data ? ` (${formatCount(stageCount(s))})` : ""}
                    </option>
                  ))}
                </select>
              </label>
              {dialerBeside ? <div className="min-w-0 flex-1">{dialerPicker}</div> : null}
              <SegmentedControl
                className="ml-auto shrink-0"
                label="Show as"
                value={view}
                onValueChange={(next) => chooseView(next === "desk" ? "desk" : "table")}
                options={[
                  { value: "table", label: asList ? "List" : "Table" },
                  { value: "desk", label: "Desk" },
                ]}
              />
            </div>

            {f.campaignId && (
              <div role="group" aria-label="Campaign filter" className="flex flex-wrap items-center gap-2">
                <FilterChip label={`One campaign's ${nouns.leads}`} active onClick={() => f.setCampaignId(undefined)} />
                <button type="button" className={TEXT_ACTION} onClick={() => f.setCampaignId(undefined)}>
                  Show all {nouns.leads}
                </button>
              </div>
            )}

            <div id={`${panelId}-more`} className={filtersOpen ? undefined : "hidden"}>
              <MoreFilters
                myUserId={myUserId}
                assignedToMe={f.assignedTo !== undefined}
                onAssignedToMe={(on) => f.setAssignedTo(on ? myUserId : undefined)}
                impersonating={me.data?.impersonating}
                facets={facets}
                facetValues={f.facetValues}
                onFacetValues={f.setFacetValues}
                calls={f.callFilters(capturedFieldsOf(leads.data))}
                views={savedViews}
                activeViewId={f.activeViewId}
                canSaveView={mayApplyView.allowed}
                saveViewReason={mayApplyView.reason}
                onApplyView={(view) => f.applyView(view, myUserId)}
                viewFilters={f.viewFilters}
                columns={f.chosenColumns ?? null}
              />
            </div>

            {/* WHAT THE ROWS ARE when a question is in force: a ranked table looks exactly like
              a filtered one. `semantic_truncated` is the server's own "is this all of them". */}
            {f.askTerm && leads.data && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-muted">
                <p className="min-w-0 [overflow-wrap:anywhere]">
                  Best matches for <span className="font-emphasis text-ink">&ldquo;{f.askTerm}&rdquo;</span>
                  {leads.data.semantic_truncated ? ". There may be more." : ""}
                  {/* Here rather than at the top of the page, which pushed the box being typed in down. */}
                  {mayExport && exportRefused ? ` ${exportRefused}` : ""}
                </p>
                <InfoTip label="this ranking" align="start">
                  <p>Ranked by how closely each lead&rsquo;s answers match.</p>
                  <p>Names, numbers and dates aren&rsquo;t searched here.</p>
                  <p>Use the search box and filters for those.</p>
                </InfoTip>
                <button
                  type="button"
                  className={TEXT_ACTION}
                  onClick={() => {
                    f.setAsk("");
                    f.setAskTerm("");
                  }}
                >
                  Clear question
                </button>
              </div>
            )}

            {dialerBeside ? null : dialerPicker}
          </>
        )}

        {!picking && followUpId && !started && !desk ? (
          <NoticeBox tone="neutral" role="status">
            {startingName ? `Tick the people for “${startingName}”.` : "Tick the people to start the Follow-up for."}
          </NoticeBox>
        ) : null}

        {leads.error && <ProblemNotice what={leads.data ? undefined : `Your ${nouns.leads} did not load.`} error={leads.error} onRetry={() => leads.refetch()} />}
        {/* The team list failing leaves the rows fine and only the owner picker dead. */}
        {members.error != null && <ProblemNotice error={members.error} onRetry={() => void members.refetch()} />}

        {/* Loading and failure are one answer for both views. `leads.data` can survive a
          failed REFETCH and those rows are real, so the guard is on data, not on error. */}
        {desk ? null : leads.isLoading || (leads.isPlaceholderData && items.length === 0) ? (
          <Skeleton rows={6} label={`Loading your ${nouns.leads}`} />
        ) : !leads.data ? null : (
          // The page before stands in while the next one is read; it is dimmed, never passed off as it.
          <div
            ref={rowsTop}
            tabIndex={-1}
            aria-busy={leads.isPlaceholderData || undefined}
            className={`scroll-mt-4 outline-none transition-opacity ${leads.isPlaceholderData ? "opacity-50" : ""}`}
          >
          <LeadTable
            kit={kit}
            choosing={choosing}
            addSource={
              <Link href={href(`/c/${session.orgSlug}/lead-sources`)} className={SECONDARY_BUTTON}>
                Set up Lead sources &amp; hours
              </Link>
            }
            partialNote={
              leads.data.total > items.length
                ? `Sorted within this page's ${formatCount(items.length)} leads.`
                : undefined
            }
          />
          </div>
        )}
        {/* Under the rows and held at the foot of the screen, so ticking somebody moves no row. */}
        <div className="sticky bottom-0 z-sticky space-y-2 rounded-card bg-surface empty:hidden">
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
            <ProblemNotice what="Your Follow-ups did not load." error={followUps.error} onRetry={() => followUps.refetch()} />
          ) : null}
          {unticked > 0 ? (
            <NoticeBox
              tone="neutral"
              role="status"
              action={
                <button type="button" className={TEXT_ACTION} onClick={() => backToList(() => setUnticked(0))}>
                  Dismiss
                </button>
              }
            >
              {unticked === 1
                ? "Someone you ticked is no longer on this page, so they are not chosen any more."
                : `${formatCount(unticked)} people you ticked are no longer on this page, so they are not chosen any more.`}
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
          <LeadsFooter
            leads={leads}
            items={items}
            offset={shown.offset}
            page={f.offset}
            lens={shown.lens}
            onOffsetChange={(next) => {
              f.setOffset(next);
              rowsTop.current?.scrollIntoView?.({ block: "start" });
            }}
          />
        )}
      </Panel>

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
    </PageStack>
  );
}
