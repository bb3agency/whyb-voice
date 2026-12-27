"use client";

import Link from "next/link";
import { memo } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";

import { SwipeActions } from "@/components/arc/swipe-actions";
import type { FeedbackStatus } from "@/components/arc/feedback";
import type { FollowUpActions, FollowUpTarget, RowActions } from "@/components/calls/followUpActions";
import { LiveDot } from "@/components/console/liveCalls";
import { NO_CONTROL, PERSON_NAME, PersonList, PersonRow } from "@/components/console/personRow";
import { formatDuration, istDateStamp } from "@/components/ui";
import { callTitle, callbackOverdue } from "@/lib/callReview";
import type { ReadAheadProps } from "@/lib/readAhead";
import { hourOf } from "@/lib/shortWhen";
import { say, sayWith } from "@/lib/words/say";

import { CallResult, LiveResult, TestCallTag, UnopenedFacts, callAt, isLive, wayWord } from "./callColumns";
import { type LogCall, LiveLength, LiveSheen } from "./liveRows";

/**
 * The call log on a phone, two short lines a call: who and when, then how it ended with what still waits on a
 * person. Which way the call went has no mark here (founder, 26 Dec 2026): it is on the call's own page, and
 * the number and the result need the room. A screen reader still hears it. What the call was about and the
 * agent are one press away too.
 *
 * Calling back is the button at the row's end and a pull to the right; mark, call back later and WhatsApp are
 * a pull to the left (`SwipeActions`), and all four stand on the call's page. The row fits the screen, so a
 * sideways pull only ever means the actions.
 *
 * A call still running (D-886) has no actions: there is nothing to follow up yet. It is not a link while its
 * own page would have nothing to show (`LogCall.opens`).
 */
export function CallsPhoneList({
  rows,
  callHref,
  readAhead,
  actions,
  targetOf,
}: {
  rows: LogCall[];
  callHref: (id: string) => string;
  /** Reads a call's page ahead from its row (`useReadAhead`). */
  readAhead?: (id: string) => ReadAheadProps;
  actions: FollowUpActions;
  targetOf: (call: LogCall) => FollowUpTarget;
}) {
  const today = istDateStamp();
  return (
    <PersonList label={say("Calls, newest first")} hint={say("Swipe a call right to call back, left for more.")}>
      {rows.map((call) => (
        <CallRow
          key={call.id}
          call={call}
          callHref={callHref}
          readAhead={readAhead}
          actions={actions.rows}
          marking={actions.marking(targetOf(call))}
          targetOf={targetOf}
          today={today}
          late={callbackOverdue(call.callback)}
        />
      ))}
    </PersonList>
  );
}

/** Drawn again only when something it was handed changes: a hundred stand under every filter and dialog of
 *  the page. `today` and `late` are what its words go by ("Yesterday", "Overdue"). */
const CallRow = memo(function CallRow({
  call,
  callHref,
  readAhead,
  actions,
  marking,
  targetOf,
}: {
  call: LogCall;
  callHref: (id: string) => string;
  readAhead?: (id: string) => ReadAheadProps;
  actions: RowActions;
  marking: FeedbackStatus | undefined;
  targetOf: (call: LogCall) => FollowUpTarget;
  today: string;
  late: boolean;
}) {
  const live = call.live ?? null;
  const running = live?.state === "live";
  const at = callAt(call);
  const title = callTitle(call);
  const waits = live ? null : <Waits call={call} />;
  // A call nobody answered has no length: its hour stands there, which its own page may not say.
  const side = running ? (
    <LiveLength startedAt={live.startedAt} />
  ) : live ? null : call.duration_s ? (
    waitsOn(call) ? null : formatDuration(call.duration_s)
  ) : (
    hourOf(at)
  );
  const row = (
    <PersonRow
      name={
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="sr-only">{wayWord(call)}:</span>
          {(call.opens ?? true) ? (
            <Link href={callHref(call.id)} {...readAhead?.(call.id)} title={title} className={PERSON_NAME}>
              {title}
            </Link>
          ) : (
            <span title={title} className="block min-w-0 truncate text-body font-semibold text-ink">
              {title}
            </span>
          )}
          {call.test_call && <TestCallTag />}
        </span>
      }
      when={running ? { words: say("Now") } : { at }}
      side={side}
    >
      {(live ? running : isLive(call)) && <LiveDot />}
      {live ? <LiveResult live={live} /> : <CallResult call={call} oneLine />}
      {waits}
      <UnopenedFacts call={call} />
    </PersonRow>
  );
  if (running)
    return (
      <li className="relative isolate flex items-center bg-brand-soft/40">
        <LiveSheen />
        <div className="min-w-0 flex-1">{row}</div>
        {NO_CONTROL}
      </li>
    );
  const target = targetOf(call);
  const { primary, secondary } = actions.actionsFor(target, marking);
  return (
    <li>
      <SwipeActions label={target.name} primary={primary} secondary={secondary} ends="primary">
        {row}
      </SwipeActions>
    </li>
  );
});

const waitsOn = (call: LogCall) =>
  callbackOverdue(call.callback) || Boolean(call.follow_up_state) || call.outcome_tag === "needs_you";

/**
 * What the call still asks of somebody, in the word a short line has room for. A person's own mark is later
 * than the server's "needs you"; a late call-back is said whatever the mark, because a mark rings nobody.
 */
function Waits({ call }: { call: LogCall }) {
  if (!callbackOverdue(call.callback) && call.follow_up_state === "resolved")
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-meta text-ink-muted">
        <CircleCheck aria-hidden className="size-3.5 text-brand-strong" />
        {sayWith("{marked}Done", { marked: <span className="sr-only">Marked </span> })}
      </span>
    );
  if (!waitsOn(call)) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-meta font-semibold text-warn">
      <CircleAlert aria-hidden className="size-3.5" />
      {callbackOverdue(call.callback) ? (
        <>
          {sayWith("{callback}Overdue", { callback: <span className="sr-only">Call-back </span> })}
        </>
      ) : (
        say("Needs you")
      )}
    </span>
  );
}
