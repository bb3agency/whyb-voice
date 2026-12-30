"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowDownUp, CalendarClock, CircleAlert, Clock, ExternalLink, Pause, PhoneOff, PhoneOutgoing, ShieldCheck } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { SelectionBar } from "@/components/arc/filter-toolbar";
import { Menu, RowMenu } from "@/components/arc/menu";
import type { SwipeAction } from "@/components/arc/swipe-actions";
import { CancelCallbackDialog, MoveCallbackDialog } from "@/components/calls/callbackDialogs";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { EmptySketch } from "@/components/console/emptySketch";
import { TEXT_ACTION } from "@/components/console/section";
import { InfoTip } from "@/components/console/infoTip";
import { LiveDot } from "@/components/console/liveCalls";
import { PageStack, Panel } from "@/components/console/panel";
import { AgentName } from "@/components/console/agentMark";
import { ResultChip } from "@/components/console/resultChip";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  MonoValue,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatIST,
  formatPhone,
} from "@/components/ui";
import {
  CALLBACK_LIST_LIMIT,
  useCallbacks,
  useCancelCallback,
  useChangeCallbacks,
  useMoveCallback,
  type CallbacksBulkResult,
  type ScheduledCallback,
} from "@/lib/api/callbacks";
import { useOpenPage } from "@/components/leaveGuard";
import { useAgents } from "@/lib/api/agents";
import { makeCallHref } from "@/lib/api/oneCall";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useKeptState } from "@/lib/keptState";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";
import { lookup } from "@/lib/lookup";
import { wordsFor } from "@/lib/plainWords";
import { callbackFamily } from "@/lib/resultTone";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { windowWords } from "../campaigns/callingWindow";
import { CallbacksPhoneList, type CallbackFact } from "./CallbacksPhoneList";
import { serverNow } from "@/lib/serverClock";

/**
 * THE CALL-BACKS PROMISED TO CALLERS AND LEADS (D-514, D-893).
 *
 * PRIMARY JOB: see which call-backs are coming, and move or stop one — or many — before
 * it goes out.
 *
 * - Every row says WHY in the API's own `explanation` (the compliance gate's client-facing
 *   sentence for a refusal). This screen prints it and never composes one.
 * - Moving offers only the times the server accepts (9am–9pm India time, `useCallbackWhen`,
 *   the same picker as "Call back later"). Cancelling is a confirmation that states the
 *   consequence. Both close only on success: a failure leaves the dialog and the promise.
 * - Ticked rows change each on its own: one already being placed, ended or refused by a
 *   calling rule stays as it was, and the result says which and why, in the server's words.
 * - Loading, failure and empty are three states. "No call-backs" is said only from rows
 *   the server sent, never under a failed request.
 * - The checks a call-back passes (do-not-call, calling hours, credit) qualify a compliance
 *   control, so they stay visible as chips under the title rather than folding away.
 * - One short line per item (founder, Oct 2026: "buttons, not paragraphs"): the row actions
 *   are real buttons, and the detail sits behind the ⓘ.
 */

/** The heading a row sits under. Our status words never reach the screen; these do. */
const HEADINGS: Record<string, string> = {
  scheduled: "Waiting",
  dialing: "Calling now",
  completed: "Called",
  cancelled: "Cancelled",
  refused: "Not allowed",
  missed: "Ran out of time",
  failed: "Could not be placed",
};

/** How far ahead "soon" reaches: within the hour, the owner can still act before it rings. */
const SOON_MINUTES = 60;

/**
 * When a waiting call-back rings, said only when it matters: within the hour ("In 25 min") or past its time ("Overdue", the warning tone, the call log's word for a
 * late call back). Anything later says nothing beyond the time beside it.
 */
export function dueSoon(
  row: Pick<ScheduledCallback, "status" | "held" | "requested_at">,
  now: Date = new Date(serverNow()),
): { overdue: boolean; words: string } | null {
  if (row.status !== "scheduled" || row.held) return null;
  const due = Date.parse(row.requested_at);
  if (!Number.isFinite(due)) return null;
  const minutes = Math.ceil((due - now.getTime()) / 60_000);
  if (minutes < 0) return { overdue: true, words: "Overdue" };
  if (minutes <= SOON_MINUTES) return { overdue: false, words: minutes <= 1 ? "Any moment" : `In ${minutes} min` };
  return null;
}

/** How often the due marks are re-measured: "In 25 min" counts down by the minute. */
const DUE_TICK_MS = 30_000;

/** The instant the due marks are measured from, moved on every `DUE_TICK_MS`, so a mark
 * counts down and turns into "Overdue" on an open screen instead of keeping the minute the
 * list was fetched. */
function useNow(everyMs: number): Date {
  const [now, setNow] = useState(() => new Date(serverNow()));
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date(serverNow())), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}

function DueMark({ row, now }: { row: ScheduledCallback; now: Date }) {
  const due = dueSoon(row, now);
  if (!due) return null;
  const Icon = due.overdue ? CircleAlert : Clock;
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap text-meta font-semibold ${due.overdue ? "text-warn" : "text-ink-muted"}`}
    >
      <Icon aria-hidden className="h-3.5 w-3.5 shrink-0" />
      {due.words}
    </span>
  );
}

/** The checks every call-back passes before it rings: a compliance control, always shown. */
const CHECKS = ["Do-not-call list", "Calling hours", "Your credit"];

/** Peer views of one list (D-655): the live promises, or every one. */
const VIEWS = [
  { value: "open", label: "Upcoming" },
  { value: "all", label: "All" },
];

/** The orders a phone offers, whose rows have no headings to press. */
const PHONE_ORDERS = [
  { id: "", label: "As listed" },
  { id: "asc", label: "Oldest first" },
  { id: "desc", label: "Newest first" },
] as const;

/** What is being moved: one row from its own button, or the ticked ones. */
type Moving = { ids: string[]; one: ScheduledCallback | null };

/** Where a call-back stands. One being placed is a call on the line, not a result, so it is live. */
function Status({ row }: { row: ScheduledCallback }) {
  if (row.status === "dialing")
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-semibold text-brand-strong">
        <LiveDot />
        {HEADINGS.dialing}
      </span>
    );
  return (
    <ResultChip family={callbackFamily(row.status)} icon={row.held ? <Pause aria-hidden className="size-3 shrink-0" /> : undefined}>
      {row.held ? "On hold" : wordsFor(HEADINGS, row.status)}
    </ResultChip>
  );
}

function leftOutOf(result: CallbacksBulkResult): CallbacksBulkResult["results"] {
  return result.results.filter((r) => r.status !== "moved" && r.status !== "cancelled");
}

/** "Moved 3 call-backs", or null when none changed. */
function changedWords(result: CallbacksBulkResult): string | null {
  const moved = result.results.filter((r) => r.status === "moved").length;
  const cancelled = result.results.filter((r) => r.status === "cancelled").length;
  if (moved) return `Moved ${plural(moved, "call-back", "call-backs")}`;
  return cancelled ? `Cancelled ${plural(cancelled, "call-back", "call-backs")}` : null;
}

function plural(n: number, one: string, many: string): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

/** Who a call-back is for, in one line: their name, or the number when no name is known. */
const whoFor = (row: ScheduledCallback) => row.name?.trim() || formatPhone(row.phone_e164);

/** The person, name first and number under it, as Leads and Calls show them. */
function Person({ row }: { row: ScheduledCallback }) {
  const named = Boolean(row.name?.trim());
  const number = (
    <MonoValue className={`whitespace-nowrap tabular-nums ${named ? "text-meta text-ink-muted" : "text-ink"}`}>
      {formatPhone(row.phone_e164)}
    </MonoValue>
  );
  if (!named) return number;
  return (
    <>
      <span className="block font-semibold text-ink [overflow-wrap:anywhere]">{row.name}</span>
      {number}
    </>
  );
}

/** Only a call-back still waiting can be moved or cancelled. */
const canChange = (row: ScheduledCallback) => row.status === "scheduled";

export function CallbacksScreen() {
  // `href` keeps the D-22 operator session on the link to the agents screen.
  const { session, href } = useClientRealm();
  const [view, setView] = useKeptState<string>(`callbacks:${session.orgSlug}`, "all");
  const openOnly = view === "open";
  const callbacks = useCallbacks(session, openOnly);
  // The list the menu already holds: a row carries only its agent's id.
  const agents = useAgents(session).data;
  const now = useNow(DUE_TICK_MS);
  const cancel = useCancelCallback(session);
  const move = useMoveCallback(session);
  const change = useChangeCallbacks(session);
  // The refusal is shown inside the dialog; the toast confirms once the dialog has closed.
  const cancelFeedback = useActionFeedback(cancel, {
    errorDisplay: "inline",
    successToast: "Call-back cancelled",
    successDescription: "Nobody will call them for it.",
  });
  const moveFeedback = useActionFeedback(move, {
    errorDisplay: "inline",
    successToast: (row) => `Moved to ${formatIST(row.requested_at)}`,
  });
  // The answer comes when the dialog has gone, wherever the person has scrolled to.
  const changeFeedback = useActionFeedback(change, { errorDisplay: "inline", successToast: changedWords });
  const write = useWriteAccess(session, "calls:place", "change these");
  const [stopping, setStopping] = useState<ScheduledCallback | null>(null);
  const [moving, setMoving] = useState<Moving | null>(null);
  const [stoppingMany, setStoppingMany] = useState<string[] | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulkResult, setBulkResult] = useState<CallbacksBulkResult | null>(null);
  const rows = callbacks.data;
  // Only rows still on screen count as ticked: a refetch can drop one that rang meanwhile.
  const ticked = rows ? rows.filter((row) => canChange(row) && selected.has(row.id)).map((row) => row.id) : [];

  /*
   * Declared to the assistant: the Upcoming/All switch is the one control, and the facts
   * are counts by status. No row is declared, because every row is a caller's number
   * (hard rule 6).
   */
  const byStatus = new Map<string, number>();
  if (rows) for (const row of rows) byStatus.set(row.status, (byStatus.get(row.status) ?? 0) + 1);
  useCopilotSurface({
    route: "/c/{slug}/callbacks",
    title: "Call-backs",
    realm: "client",
    saves: "view",
    fields: [
      {
        id: "callbacks-view",
        label: "Which call-backs to show",
        type: "select",
        value: view,
        options: VIEWS,
        help: "Upcoming shows only the ones still waiting to be placed.",
      },
    ],
    facts: [
      {
        key: "state",
        label: "What is on screen",
        value: rows
          ? "the call-backs below have loaded"
          : callbacks.error
            ? "the call-backs failed to load, so none is listed"
            : "still loading",
      },
      ...(rows
        ? [
            { key: "rows", label: "Call-backs listed", value: String(rows.length) },
            {
              key: "by_status",
              label: "How many are in each state",
              value:
                [...byStatus.entries()]
                  .map(([status, count]) => `${lookup(HEADINGS, status) ?? status}: ${count}`)
                  .join(", ") || "none",
            },
            { key: "ticked", label: "Call-backs ticked", value: String(ticked.length) },
          ]
        : []),
      {
        key: "can_cancel",
        label: "Can this person move or cancel one?",
        value: write.allowed ? "yes" : "no",
      },
    ],
    apply: (items) => {
      for (const item of items) {
        if (item.field_id !== "callbacks-view") continue;
        const wanted = asText(item.value);
        if (VIEWS.some((option) => option.value === wanted)) setView(wanted);
      }
    },
  });

  const finishBulk = (result: CallbacksBulkResult) => {
    // Only what was left as it was needs reading; the rest is said in the toast.
    setBulkResult(leftOutOf(result).length > 0 ? result : null);
    // The selection is spent; leaving it ticked invites a second run.
    setSelected(new Set());
  };

  // Beside five other columns a laptop has no room for the two buttons: there they stand under
  // the status, and the agent under the number.
  const underStatus = useMediaQuery("(min-width: 640px) and (max-width: 1279px)");
  const phone = useMediaQuery("(max-width: 639px)");
  const openPage = useOpenPage();
  const [phoneOrder, setPhoneOrder] = useState<(typeof PHONE_ORDERS)[number]["id"]>("");
  const [choosing, setChoosing] = useState(false);
  const agentOf = (row: ScheduledCallback) => {
    if (row.plays_message) return <span>Plays a message</span>;
    const agent = agents?.find((each) => each.id === row.agent_id);
    return agent ? (
      <span title={agent.name}>
        <AgentName id={agent.id} name={agent.name} className="sm:min-w-24 [&>span:last-child]:line-clamp-2" />
      </span>
    ) : null;
  };

  /** Rung by hand: one still waiting, or one that never got through. The rest were called, called off
      or may not be called. */
  const callable = (row: ScheduledCallback) =>
    write.allowed && row.lead_id !== null && ["scheduled", "missed", "failed"].includes(row.status);

  /** Ringing them now, who it is for, and the call it placed (its latest attempt), when there are. */
  const linksOf = (row: ScheduledCallback) => [
    ...(callable(row)
      ? [{ id: "call-now", label: "Call now", href: href(makeCallHref(session.orgSlug, { lead: row.lead_id ?? undefined, agent: row.agent_id })) }]
      : []),
    ...(row.lead_id ? [{ id: "lead", label: "Open their page", href: href(`/c/${session.orgSlug}/leads/${row.lead_id}`) }] : []),
    ...(row.last_call_id
      ? [{ id: "call", label: "Open the call", href: href(`/c/${session.orgSlug}/calls/${row.last_call_id}`) }]
      : []),
  ];

  const movable = (row: ScheduledCallback) => canChange(row) && write.allowed;

  // `dialing` is not stoppable: that phone may be ringing as this renders.
  const actionsFor = (row: ScheduledCallback) =>
    movable(row) ? (
        <div className="flex gap-2">
          <ActionButton
            variant="secondary-sm"
            // Not while this call-back is being cancelled: there may be nothing left to move.
            disabled={cancel.isPending && cancel.variables === row.id}
            onClick={() => {
              move.reset();
              setMoving({ ids: [row.id], one: row });
            }}
            aria-label={`Move the call-back to ${whoFor(row)}`}
            className="whitespace-nowrap"
          >
            <CalendarClock aria-hidden className="h-3.5 w-3.5" />
            Move
          </ActionButton>
          <ActionButton
            variant="secondary-sm"
            status={cancel.isPending && cancel.variables === row.id ? "pending" : "idle"}
            pendingLabel="Cancelling…"
            onClick={() => setStopping(row)}
            aria-label={`Cancel the call-back to ${whoFor(row)}`}
            className="whitespace-nowrap"
          >
            <PhoneOff aria-hidden className="h-3.5 w-3.5" />
            Cancel
          </ActionButton>
        </div>
      ) : row.status === "dialing" ? (
        <span className="text-meta text-ink-faint">Too late to stop</span>
      ) : null;

  /** What a phone's row does: ring them now, and move or cancel one still waiting; else the ways on from it. */
  const phoneActions = (row: ScheduledCallback) => {
    const links = linksOf(row);
    const go = (link: (typeof links)[number], icon: SwipeAction["icon"]): SwipeAction => ({
      id: link.id,
      label: link.label,
      icon,
      onSelect: () => openPage(link.href),
    });
    const ways = links.filter((link) => link.id !== "call-now");
    const now = links.find((link) => link.id === "call-now");
    return {
      primary: now && go(now, <PhoneOutgoing className="size-4.5" />),
      secondary: movable(row)
        ? ([
            {
              id: "move",
              label: "Move",
              icon: <CalendarClock className="size-4.5" />,
              disabled: cancel.isPending && cancel.variables === row.id,
              onSelect: () => {
                move.reset();
                setMoving({ ids: [row.id], one: row });
              },
            },
            {
              id: "cancel",
              label: "Cancel",
              tone: "danger",
              icon: <PhoneOff className="size-4.5" />,
              status: cancel.isPending && cancel.variables === row.id ? "pending" : "idle",
              onSelect: () => setStopping(row),
            },
          ] satisfies SwipeAction[])
        : ways.map((link) => go(link, <ExternalLink className="size-4.5" />)),
      links: ways,
    };
  };

  const phoneFacts = (row: ScheduledCallback): CallbackFact[] => {
    const agent = agentOf(row);
    return [
      {
        label: "Status",
        value: (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Status row={row} />
            <DueMark row={row} now={now} />
            {row.settled_at && row.status !== "scheduled" && row.status !== "dialing" ? formatIST(row.settled_at) : null}
            {row.status === "dialing" ? "Too late to stop" : null}
          </span>
        ),
      },
      ...(row.name?.trim()
        ? [{ label: "Number", value: <MonoValue className="tabular-nums">{formatPhone(row.phone_e164)}</MonoValue> }]
        : []),
      ...(agent ? [{ label: row.plays_message ? "On the call" : "Agent", value: agent }] : []),
      ...(row.explanation && !dueSoon(row, now)?.overdue ? [{ label: "What happens", value: row.explanation }] : []),
      ...(row.note ? [{ label: "Note", value: row.note }] : []),
      ...(row.follow_up
        ? [
            {
              label: "Follow-up",
              value: (
                <Link
                  href={href(`/c/${session.orgSlug}/follow-ups/${row.follow_up.id}`)}
                  className="rounded-sm font-semibold text-brand-strong underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  {row.follow_up.name}
                </Link>
              ),
            },
          ]
        : []),
    ];
  };

  const columns: DataColumn<ScheduledCallback>[] = [    {
      id: "who",
      header: "Who",
      cell: (row) => (
        <div className="min-w-40 min-[84rem]:min-w-52">
          <Person row={row} />
          {underStatus ? <p className="mt-1 text-meta">{agentOf(row)}</p> : null}
        </div>
      ),
    },
    {
      id: "when",
      header: "Asked for",
      sort: { value: (row) => row.requested_at, kind: "time" },
      cell: (row) => (
        <span className="flex flex-col items-start">
          <span className="whitespace-nowrap text-ink">{formatIST(row.requested_at)}</span>
          <DueMark row={row} now={now} />
        </span>
      ),
    },
    {
      id: "agent",
      header: "Agent",
      hideBelow: "xl",
      cell: (row) => agentOf(row),
    },
    {
      id: "status",
      header: "Status",
      width: "grow",
      flash: (row) => row.status,
      cell: (row) => (
        <div className="max-w-prose space-y-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <Status row={row} />
            {row.settled_at && row.status !== "scheduled" && row.status !== "dialing" ? (
              <span className="whitespace-nowrap text-meta text-ink-muted">{formatIST(row.settled_at)}</span>
            ) : null}
          </p>
          {/* The sentence promises the time, so a time that has passed drops it. */}
          {row.explanation && !dueSoon(row, now)?.overdue && <p className="text-meta text-ink-muted">{row.explanation}</p>}
          {/* Not "They said": the note is the agent's summary, a team member's note, or ours
              ("A new enquiry who did not answer the last try"), never the caller's words. */}
          {row.note && <p className="text-meta text-ink-muted">Note: {row.note}</p>}
          {row.follow_up && (
            <p className="text-meta text-ink-muted">
              Booked by the Follow-up{" "}
              <Link
                href={href(`/c/${session.orgSlug}/follow-ups/${row.follow_up.id}`)}
                className="rounded-sm font-semibold text-brand-strong underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {row.follow_up.name}
              </Link>
            </p>
          )}
          {underStatus ? <div className="pt-1 empty:hidden">{actionsFor(row)}</div> : null}
        </div>
      ),
    },
    {
      id: "action",
      pin: "right-0",
      header: "Action",
      align: "right",
      width: "fit",
      cell: (row) => (
        <div className="ml-auto flex w-max items-center gap-2">
          {underStatus ? null : actionsFor(row)}
          {linksOf(row).length > 0 ? <RowMenu label={`the call-back to ${whoFor(row)}`} items={linksOf(row)} /> : null}
        </div>
      ),
    },
  ];

  const waiting = (rows ?? []).filter(canChange);
  const phoneRows = phoneOrder
    ? [...(rows ?? [])].sort((a, b) => (Date.parse(a.requested_at) - Date.parse(b.requested_at)) * (phoneOrder === "asc" ? 1 : -1))
    : (rows ?? []);
  const overdue = waiting.filter((row) => dueSoon(row, now)?.overdue).length;
  // The read stops at its page size, so a full page is "at least this many".
  const atLeast = rows && rows.length >= CALLBACK_LIST_LIMIT ? "+" : "";

  return (
    <PageStack>
      {/* The checks every call-back passes qualify a compliance control, so they stay on the page: on a phone
          in one line at the list's foot, as under Leads. */}
      {phone ? null : (
        <ul aria-label="Checked before each call-back" className="flex min-h-7 flex-wrap items-center gap-1.5 text-meta text-ink-muted">
          <li className="inline-flex items-center gap-1">
            <ShieldCheck aria-hidden className="h-3.5 w-3.5 text-brand-strong" />
            Checked first:
          </li>
          {CHECKS.map((check) => (
            <li key={check} className="rounded-md border border-line bg-surface px-2 py-0.5 text-ink">
              {check}
            </li>
          ))}
        </ul>
      )}

      <div className="empty:hidden">
        <RestrictionNote reason={write.reason} />
      </div>
      {bulkResult && (
        <Panel>
          <BulkResult result={bulkResult} onDismiss={() => setBulkResult(null)} />
        </Panel>
      )}

      <Panel className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl label="Which call-backs" options={VIEWS} value={view} onValueChange={setView} />
          {phone && rows && rows.length > 1 ? (
            <span className="flex items-center gap-1">
              {write.allowed && waiting.length > 0 ? (
                <button
                  type="button"
                  className={`${TEXT_ACTION} px-2`}
                  onClick={() => {
                    if (choosing) setSelected(new Set());
                    setChoosing(!choosing);
                  }}
                >
                  {choosing ? "Done" : "Choose"}
                </button>
              ) : null}
              <Menu
                label="Order"
                items={PHONE_ORDERS.map((order) => ({
                  id: order.id || "listed",
                  label: order.label,
                  hint: order.id === phoneOrder ? "Now" : undefined,
                  onSelect: () => setPhoneOrder(order.id),
                }))}
                trigger={
                  <button
                    type="button"
                    aria-label={`Order: ${PHONE_ORDERS.find((order) => order.id === phoneOrder)?.label}`}
                    className={`${SECONDARY_BUTTON_SM} w-9 px-0! touch:w-11`}
                  >
                    <ArrowDownUp aria-hidden className="size-4" />
                  </button>
                }
              />
            </span>
          ) : null}
          {phone && choosing && waiting.length > 0 ? (
            <button type="button" className={TEXT_ACTION} onClick={() => setSelected(new Set(waiting.map((row) => row.id)))}>
              Choose every waiting call-back
            </button>
          ) : null}
          {rows && (
            <p className="text-meta text-ink-muted">
              <span className="font-semibold tabular-nums text-ink">
                {formatCount(openOnly ? waiting.length : rows.length)}
                {atLeast}
              </span>{" "}
              {openOnly ? "waiting" : rows.length === 1 ? "call-back" : "call-backs"}
              {!openOnly && waiting.length > 0 ? (
                <>
                  , <b className="font-semibold tabular-nums text-ink">{formatCount(waiting.length)}{atLeast}</b> waiting
                </>
              ) : null}
              {overdue > 0 ? `, ${overdue === waiting.length && overdue > 1 ? "all" : formatCount(overdue)} overdue` : ""}
              <span className="ml-1.5 inline-flex align-middle">
                <InfoTip label="call-backs" align="end">
                  <p>Calls your agents promised to make.</p>
                  <ul className="list-disc space-y-1 pl-4">
                    <li>It rings at the time the caller asked for.</li>
                    <li>Calls a Follow-up books show here too.</li>
                    <li>If a check stops it, the row says why.</li>
                    <li>Move it to any time, {windowWords()}.</li>
                    <li>Cancelling does not tell the caller.</li>
                    <li>If it matters, call them yourself.</li>
                  </ul>
                </InfoTip>
              </span>
            </p>
          )}
        </div>
        {callbacks.error && (
          <ProblemNotice what="Your call-backs did not load." error={callbacks.error} onRetry={() => callbacks.refetch()} />
        )}
        {callbacks.isLoading ? (
          <Skeleton rows={5} label="Loading your call-backs" />
        ) : !rows ? null : rows.length && phone ? (
          // From edge to edge of the panel, as the rows of Calls and Leads are.
          <div className="-mx-(--panel-x) -mb-(--panel-y) overflow-hidden rounded-b-[inherit]">
            <CallbacksPhoneList
              label={openOnly ? "Call-backs waiting" : "Every call-back"}
              rows={phoneRows}
              whoFor={whoFor}
              standing={(row) => {
                const due = dueSoon(row, now);
                return due ? { words: due.words, late: due.overdue } : { words: row.held ? "On hold" : wordsFor(HEADINGS, row.status), late: false };
              }}
              factsOf={phoneFacts}
              actionsOf={phoneActions}
              choosing={choosing && write.allowed}
              selected={selected}
              canSelect={canChange}
              onToggle={(row) => {
                const next = new Set(selected);
                if (!next.delete(row.id)) next.add(row.id);
                setSelected(next);
              }}
            />
            <p className="flex items-center gap-1.5 border-t border-line px-(--panel-x) py-3 text-meta text-ink-muted">
              <ShieldCheck aria-hidden className="size-3.5 shrink-0 text-brand-strong" />
              Checked first: do-not-call, calling hours, credit.
            </p>
          </div>
        ) : rows.length ? (
          <DataTable
            label={openOnly ? "Call-backs waiting" : "Every call-back"}
            rows={rows}
            columns={columns}
            getRowId={(row) => row.id}
            selection={
              write.allowed
                ? {
                    selected,
                    onChange: setSelected,
                    rowLabel: (row) => `Select the call-back to ${whoFor(row)}`,
                    allLabel: "Select every waiting call-back",
                    canSelect: canChange,
                  }
                : undefined
            }
          />
        ) : (
          <EmptyState
            illustration={<EmptySketch kind="callbacks" />}
            message={openOnly ? "Nobody is waiting for a call." : "No call-backs yet."}
            hint={openOnly ? undefined : "Agents book one when a caller asks."}
            action={
              openOnly ? (
                <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setView("all")}>
                  Show all
                </button>
              ) : (
                // Call-backs are switched on per agent, under its Remembering callers.
                <Link href={href(`/c/${session.orgSlug}/agents`)} className={SECONDARY_BUTTON_SM}>
                  Switch on in Agents
                </Link>
              )
            }
          />
        )}
      </Panel>

      <SelectionBar count={ticked.length} noun="call-back" onClear={() => setSelected(new Set())}>
        <button
          type="button"
          className={SECONDARY_BUTTON_SM}
          onClick={() => {
            change.reset();
            setMoving({ ids: ticked, one: null });
          }}
        >
          Move
        </button>
        <button
          type="button"
          className={SECONDARY_BUTTON_SM}
          onClick={() => {
            change.reset();
            setStoppingMany(ticked);
          }}
        >
          {ticked.length === 1 ? <>Cancel</> : <>Cancel them</>}
        </button>
      </SelectionBar>

      {stopping && (
        <CancelCallbackDialog
          status={cancelFeedback.status}
          error={cancel.error}
          onClose={() => {
            cancel.reset();
            setStopping(null);
          }}
          onConfirm={() => cancel.mutate(stopping.id, { onSuccess: () => setStopping(null) })}
        >
          <p>
            {stopping.name ? <strong className="font-semibold text-ink">{stopping.name} </strong> : null}
            <MonoValue className="whitespace-nowrap tabular-nums text-ink">{formatPhone(stopping.phone_e164)}</MonoValue>
            {" · due "}
            <strong className="font-semibold text-ink">{formatIST(stopping.requested_at)}</strong>
          </p>
          {stopping.follow_up && <p>If we have not rung them yet, their follow-up stops too.</p>}
        </CancelCallbackDialog>
      )}

      {stoppingMany && (
        <CancelCallbackDialog
          title={`Cancel ${plural(stoppingMany.length, "call-back", "call-backs")}?`}
          confirmLabel="Yes, cancel them"
          keepLabel="Keep them"
          status={changeFeedback.status}
          error={change.error}
          onClose={() => {
            change.reset();
            setStoppingMany(null);
          }}
          onConfirm={() =>
            change.mutate(
              { action: "cancel", callback_ids: stoppingMany },
              {
                onSuccess: (result) => {
                  finishBulk(result);
                  setStoppingMany(null);
                },
              },
            )
          }
        >
          <p>Ones already ringing or done stay as they are.</p>
        </CancelCallbackDialog>
      )}

      {moving && (
        <MoveCallbackDialog
          title={moving.one ? undefined : `Move ${plural(moving.ids.length, "call-back", "call-backs")}`}
          confirmLabel={moving.one ? undefined : "Move them"}
          from={moving.one?.requested_at}
          description={
            moving.one ? (
              <>
                <span className="mb-1 block">
                  <Person row={moving.one} />
                </span>
                Now due {formatIST(moving.one.requested_at)}. Pick a time, {windowWords()}.
              </>
            ) : (
              `Pick a time, ${windowWords()}. Ones already ringing stay.`
            )
          }
          status={moving.one ? moveFeedback.status : changeFeedback.status}
          error={moving.one ? move.error : change.error}
          onClose={() => {
            move.reset();
            change.reset();
            setMoving(null);
          }}
          onMove={(at) => {
            if (moving.one) {
              move.mutate({ callbackId: moving.one.id, at }, { onSuccess: () => setMoving(null) });
              return;
            }
            change.mutate(
              { action: "move", callback_ids: moving.ids, at },
              {
                onSuccess: (result) => {
                  finishBulk(result);
                  setMoving(null);
                },
              },
            );
          }}
        />
      )}
    </PageStack>
  );
}

/** The ticked rows a change left as they were, in the server's words for each. */
function BulkResult({ result, onDismiss }: { result: CallbacksBulkResult; onDismiss: () => void }) {
  const leftOut = leftOutOf(result);
  const box = useRef<HTMLDivElement>(null);
  // Brought to the person: the rows they ticked may be far down the list.
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: "center" });
    box.current?.focus({ preventScroll: true });
  }, [result]);
  const reasons = new Map<string, number>();
  for (const r of leftOut) {
    const reason = r.reason ?? "It could not be found any more.";
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  return (
    <div ref={box} tabIndex={-1} className="rounded-md outline-none">
      <NoticeBox
        tone="warn"
        role="status"
        title={changedWords(result) ? `${changedWords(result)}.` : "Nothing was changed."}
        action={
          <button type="button" className={TEXT_ACTION} onClick={onDismiss}>
            Dismiss
          </button>
        }
      >
        <ul className="space-y-0.5 text-meta text-ink-muted [overflow-wrap:anywhere]">
          {[...reasons.entries()].map(([reason, count]) => (
            <li key={reason}>
              {plural(count, "left as it was", "left as they were")}: {reason}
            </li>
          ))}
        </ul>
      </NoticeBox>
    </div>
  );
}
