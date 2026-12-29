"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, PhoneIncoming, PhoneOutgoing } from "lucide-react";

import { HoverCard } from "@/components/arc/hover-card";

import { MonoValue, formatDuration, formatIST, formatPhone } from "@/components/ui";
import { AgentName } from "@/components/console/agentMark";
import type { DataColumn } from "@/components/console/dataTable";
import { LIVE_STATUS, LiveDot } from "@/components/console/liveCalls";
import { ResultChip } from "@/components/console/resultChip";
import { NOTICE_DOT } from "@/components/console/statusPill";
import type { CallSummary } from "@/lib/api/client";
import type { ReadAheadProps } from "@/lib/readAhead";
import { type OutcomeKind, callOutcome, callRowLine, callTitle, callbackOverdue } from "@/lib/callReview";
import { callResult } from "@/lib/resultTone";
import { shortWhen } from "@/lib/shortWhen";
import { say } from "@/lib/words/say";

import { CallSourceLabel, callSource } from "./callSource";
import { type LiveView, type LogCall, LiveLength, LiveMark, LiveSheen, liveLine, liveWords } from "./liveRows";

export function isLive(call: Pick<CallSummary, "status">): boolean {
  return call.status === LIVE_STATUS;
}

/** The live reading the call log laid over this row (`liveRows.withLive`); none elsewhere. */
export function liveOf(call: CallSummary): LiveView | null {
  return isLogCall(call) ? (call.live ?? null) : null;
}

/** Whether the row opens the call's own page; false while that page has nothing to show. */
export function opensOf(call: CallSummary): boolean {
  return isLogCall(call) ? (call.opens ?? true) : true;
}

function isLogCall(call: CallSummary): call is LogCall {
  return "live" in call || "opens" in call;
}

/** When the call happened: when it connected, else when it was placed or arrived. */
export function callAt(call: Pick<CallSummary, "started_at" | "created_at">): string | null {
  return call.started_at ?? call.created_at ?? null;
}

export function wayWord(call: Pick<CallSummary, "direction">): string {
  return call.direction === "outbound" ? say("Outgoing") : say("Incoming");
}

/** Which way the call went: an arrow in its own colour, and the word for a screen reader. */
export function WayMark({ call }: { call: Pick<CallSummary, "direction"> }) {
  const out = call.direction === "outbound";
  const Icon = out ? PhoneOutgoing : PhoneIncoming;
  return (
    <span data-place={out ? "festival" : "sea"} title={wayWord(call)} className="flex h-lh shrink-0 items-center text-(--place)">
      <Icon aria-hidden className="size-4" />
      <span className="sr-only">{wayWord(call)}:</span>
    </span>
  );
}

/**
 * When the call was, short. A call nobody answered has no start, which is the time its own page says, so
 * its row says the whole of when it was placed.
 */
export function CallWhen({ call }: { call: Pick<CallSummary, "started_at" | "created_at"> }) {
  const at = callAt(call);
  if (!at) return <>—</>;
  return (
    <time dateTime={at} title={formatIST(at)}>
      {call.started_at ? shortWhen(at) : formatIST(at)}
    </time>
  );
}

/** The number and the source on a row whose call has no page yet: nowhere else says them. */
export function UnopenedFacts({ call }: { call: CallSummary }) {
  if (opensOf(call)) return null;
  const source = callSource(call);
  return (
    <>
      {call.lead_name?.trim() && call.caller_e164 ? (
        <MonoValue className="whitespace-nowrap text-meta tabular-nums text-ink-muted">{formatPhone(call.caller_e164)}</MonoValue>
      ) : null}
      {source ? <CallSourceLabel source={source} oneLine /> : null}
    </>
  );
}

/** A live row's outcome: what is happening on the line, in words. It is no result yet, so no chip. */
export function LiveResult({ live }: { live: LiveView }) {
  return (
    <span className={`whitespace-nowrap text-meta ${live.state === "live" ? "font-semibold text-brand-strong" : "text-ink-muted"}`}>
      {liveWords(live)}
    </span>
  );
}

/**
 * The mark for each kind of ending: one colour per kind, none shared, so the colour alone
 * tells two outcomes apart. Green is a lead ready to act, as the founder asked; the other
 * kinds take the charts' categorical series, which is validated as one set (at least 3:1 on
 * the surface, adjacent slots apart for colour-blind readers, `globals.css`), and red is
 * the console's own "stopped". Grey is the faint ink rather than the chart's pale slate,
 * which is 1.5:1 on white and vanishes at 6px.
 *
 * Every dot clears WCAG 1.4.11's 3:1 on both surfaces in both palettes
 * (`tests/outcomeColours.test.ts`). The words beside it carry the meaning; the colour is for
 * the scan down the list.
 */
export const OUTCOME_DOT: Record<OutcomeKind, string> = {
  hot: NOTICE_DOT.ok,
  interested: "bg-series-2",
  call_back: "bg-series-4",
  transferred: "bg-series-5",
  neutral: "bg-ink-faint",
  hung_up_early: "bg-series-6",
  said_no: "bg-series-3",
  not_connected: NOTICE_DOT.stop,
};

type OutcomeCall = Pick<
  CallSummary,
  "played" | "status" | "outcome_tag" | "summary_state" | "business_outcome" | "business_outcome_label" | "business_outcome_lead_status"
>;

/** The kind-of-ending dot alone, for a line that already says the outcome in words. */
export function OutcomeDot({ kind }: { kind: OutcomeKind }) {
  return <span aria-hidden data-kind={kind} className={`size-1.5 shrink-0 rounded-full ${OUTCOME_DOT[kind]}`} />;
}

/**
 * How a call ended: its words on the soft ground of their result (`lib/resultTone`). Urgency is
 * said once, by `NeedsYouMark`, never by the outcome.
 */
export function CallResult({ call, oneLine = false }: { call: OutcomeCall; /** Cut where a row has no more room. */ oneLine?: boolean }) {
  const { words, family } = callResult(call);
  if (oneLine)
    return (
      <ResultChip family={family} className="min-w-0">
        <span className="truncate">{words}</span>
      </ResultChip>
    );
  return (
    <ResultChip family={family} className="whitespace-normal!">
      {words}
    </ResultChip>
  );
}

/**
 * The request for a person, said beside the outcome rather than in its place: the server's
 * "needs you", or a booked call back that is now late. A person's own mark on the call
 * (`FollowUpMark`) is the later word, so once someone has marked it the server's "needs
 * you" is not repeated; a late call back is still said, because the mark does not ring
 * anyone.
 */
export function NeedsYouMark({
  call,
}: {
  call: Pick<CallSummary, "outcome_tag" | "callback" | "follow_up_state">;
}) {
  const overdue = callbackOverdue(call.callback);
  const asked = call.outcome_tag === "needs_you" && !call.follow_up_state;
  if (!overdue && !asked) return null;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-meta font-emphasis text-warn">
      <CircleAlert aria-hidden className="h-3.5 w-3.5 shrink-0" />
      {overdue ? say("Call-back overdue") : say("Needs you")}
    </span>
  );
}

/**
 * A PERSON'S MARK on the call (D-869), said apart from how the call ended: the outcome is
 * what happened on the line, the mark is what the team decided about it afterwards.
 */
export function FollowUpMark({ state }: { state: string | null | undefined }) {
  if (state === "resolved") {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap text-meta text-ink-muted">
        <CircleCheck aria-hidden className="h-3.5 w-3.5 shrink-0 text-brand-strong" />
        {say("Marked done")}
      </span>
    );
  }
  if (state === "needs_you") {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap text-meta font-emphasis text-warn">
        <CircleAlert aria-hidden className="h-3.5 w-3.5 shrink-0" />
        {say("Marked: needs you")}
      </span>
    );
  }
  return null;
}

/**
 * What a resting pointer sees of a call before opening it: what the one-line row has no room for. Read-only,
 * and every fact here is also on the call's own screen, where a finger goes instead.
 */
export function CallPreview({ call }: { call: CallSummary }) {
  const live = liveOf(call);
  const line = live ? { text: liveLine(live), pending: live.state === "unreported" } : callRowLine(call);
  const chips = call.captured_preview ?? [];
  const source = callSource(call);
  return (
    <div className="space-y-2">
      <p className="font-semibold text-ink">{callTitle(call)}</p>
      <p className="flex flex-wrap items-center gap-x-3 text-meta text-ink-muted">
        {call.lead_name?.trim() && call.caller_e164 ? (
          <MonoValue className="whitespace-nowrap tabular-nums">{formatPhone(call.caller_e164)}</MonoValue>
        ) : null}
        <span className="whitespace-nowrap">{formatIST(callAt(call))}</span>
        {source ? <CallSourceLabel source={source} oneLine /> : null}
      </p>
      {line.text ? <p className={line.pending ? "italic text-ink-faint" : "text-ink"}>{line.text}</p> : null}
      {chips.length > 0 ? (
        <dl className="space-y-0.5">
          {chips.map((chip) => (
            <div key={chip.label} className="flex gap-1.5">
              <dt className="shrink-0 text-ink-muted">{chip.label}:</dt>
              <dd className="min-w-0 break-words">{chip.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

/** A free-trial test call, said once beside the caller so it is never mistaken for a lead. */
export function TestCallTag() {
  return (
    <span className="shrink-0 whitespace-nowrap text-meta text-ink-muted">
      {say("Test call")}
    </span>
  );
}

const WORDS = "text-body tabular-nums text-ink-muted whitespace-nowrap";

/**
 * The columns of the call log: ONE LINE PER CALL (founder, 26 Dec 2026). Which way, WHO (the lead's name, or
 * the number when there is none), how it ENDED with what still waits on a person beside it, which AGENT, how
 * LONG and WHEN.
 *
 * The number, the sentence about the call and the campaign or line it belongs to are on the call's own page
 * and in the row's preview. The number is never in an `href`; the row's one link carries the call id. With
 * less room the agent goes first and then the length, so a row never scrolls sideways.
 */
export function callColumns({
  callHref,
  readAhead,
  menu,
}: {
  callHref: (id: string) => string;
  /** Reads a call's page ahead from its row (`useReadAhead`). */
  readAhead?: (id: string) => ReadAheadProps;
  /** The row's ⋯ menu (the call log's follow-up actions), as a last column. */
  menu?: (call: CallSummary) => ReactNode;
}): DataColumn<CallSummary>[] {
  // `renderHeader` on every column: the names are for a screen reader, the rows say the rest.
  const unseen = { renderHeader: () => null };
  const caller: DataColumn<CallSummary> = {
    id: "caller",
    header: say("Caller"),
    ...unseen,
    className: "sm:min-w-52",
    cell: (call) => {
      const live = liveOf(call);
      const running = live?.state === "live";
      const rowLink = !opensOf(call) ? (
        <span className="min-w-16 max-w-full font-semibold text-ink [overflow-wrap:anywhere]">{callTitle(call)}</span>
      ) : (
        <Link
          href={callHref(call.id)}
          {...readAhead?.(call.id)}
          className="min-w-16 max-w-full rounded-sm font-semibold text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand"
        >
          {callTitle(call)}
        </Link>
      );
      return (
        <div className="flex min-w-0 items-start gap-3 text-body">
          {running && <LiveSheen />}
          <WayMark call={call} />
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <HoverCard trigger={rowLink} label={say("Preview of the call with {call}", { call: callTitle(call) })}>
              <CallPreview call={call} />
            </HoverCard>
            {running && <LiveMark />}
            {call.test_call && <TestCallTag />}
            <UnopenedFacts call={call} />
          </span>
        </div>
      );
    },
  };
  const result: DataColumn<CallSummary> = {
    id: "status",
    header: say("Outcome"),
    ...unseen,
    className: "w-full",
    flash: (call) => {
      const live = liveOf(call);
      return `${live ? `${live.state}:${live.status}` : call.status}|${call.outcome_tag ?? ""}|${call.business_outcome_label ?? ""}|${call.business_outcome_lead_status ?? ""}|${call.callback?.status ?? ""}|${call.follow_up_state ?? ""}`;
    },
    sort: {
      value: (call) => {
        const live = liveOf(call);
        return live ? liveWords(live) : callOutcome(call).words;
      },
    },
    cell: (call) => {
      const live = liveOf(call);
      if (live || isLive(call))
        return (
          <span className="inline-flex items-center gap-2">
            {(live ? live.state === "live" : true) && <LiveDot />}
            {live ? <LiveResult live={live} /> : <CallResult call={call} />}
          </span>
        );
      return (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <CallResult call={call} />
          <NeedsYouMark call={call} />
          <FollowUpMark state={call.follow_up_state} />
        </span>
      );
    },
  };
  const agent: DataColumn<CallSummary> = {
    id: "agent",
    header: say("Agent"),
    ...unseen,
    hideBelow: "lg",
    cell: (call) =>
      call.agent_name ? (
        <span title={call.agent_name} className="block min-w-24 max-w-44 text-body text-ink-muted [&>span>span:last-child]:line-clamp-1">
          <AgentName id={call.agent_id} name={call.agent_name} />
        </span>
      ) : null,
  };
  const duration: DataColumn<CallSummary> = {
    id: "duration",
    header: say("Length"),
    ...unseen,
    align: "right",
    hideBelow: "md",
    flash: (call) => (call.duration_s === null ? null : String(call.duration_s)),
    sort: { value: (call) => call.duration_s, kind: "number", first: "desc" },
    cell: (call) => {
      const live = liveOf(call);
      return (
        <span className={WORDS}>
          {live?.state === "live" ? <LiveLength startedAt={live.startedAt} /> : call.duration_s ? formatDuration(call.duration_s) : null}
        </span>
      );
    },
  };
  const started: DataColumn<CallSummary> = {
    id: "started",
    header: say("When"),
    ...unseen,
    align: "right",
    sort: { value: (call) => callAt(call), kind: "time", first: "desc" },
    cell: (call) => <span className={WORDS}>{liveOf(call)?.state === "live" ? say("Now") : <CallWhen call={call} />}</span>,
  };
  const more: DataColumn<CallSummary>[] = menu
    ? [
        {
          id: "more",
          header: say("More actions"),
          ...unseen,
          className: "relative z-raised w-10 sm:pl-0 text-right",
          // Nothing to follow up while the call is still on the line.
          cell: (call) => (liveOf(call)?.state === "live" ? null : menu(call)),
        },
      ]
    : [];
  return [caller, result, agent, duration, started, ...more];
}
