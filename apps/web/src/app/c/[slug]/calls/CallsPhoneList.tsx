"use client";

import Link from "next/link";
import { CircleAlert, CircleCheck, PhoneIncoming, PhoneOutgoing } from "lucide-react";

import { SwipeActions } from "@/components/arc/swipe-actions";
import type { FollowUpActions, FollowUpTarget } from "@/components/calls/followUpActions";
import { LiveDot } from "@/components/console/liveCalls";
import { NO_CONTROL, PERSON_NAME, PersonList, PersonRow, PersonTile } from "@/components/console/personRow";
import { formatDuration } from "@/components/ui";
import { callTitle, callbackOverdue } from "@/lib/callReview";
import type { ReadAheadProps } from "@/lib/readAhead";
import { callResult } from "@/lib/resultTone";
import { hourOf } from "@/lib/shortWhen";

import { CallResult, LiveResult, TestCallTag, UnopenedFacts, callAt, isLive, wayWord } from "./callColumns";
import { type LogCall, LiveLength, LiveSheen } from "./liveRows";

/**
 * The call log on a phone, two short lines a call: who and when, then how it ended with what still waits on a
 * person. The tile's arrow is which way the call went, its colour how it ended. The number, what it was about
 * and the agent are one press away on the call's own page.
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
  return (
    <PersonList label="Calls, newest first" hint="Swipe a call right to call back, left for more.">
      {rows.map((call) => {
        const live = call.live ?? null;
        const running = live?.state === "live";
        const at = callAt(call);
        const Way = call.direction === "outbound" ? PhoneOutgoing : PhoneIncoming;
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
            tile={
              <PersonTile family={callResult(call).family} live={live !== null || isLive(call)}>
                <Way aria-hidden className="size-4.5" />
                <span className="sr-only">{wayWord(call)}:</span>
              </PersonTile>
            }
            name={
              <span className="flex min-w-0 items-baseline gap-2">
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
            when={running ? { words: "Now" } : { at }}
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
            <li key={call.id} className="relative isolate flex items-center bg-brand-soft/40">
              <LiveSheen />
              <div className="min-w-0 flex-1">{row}</div>
              {NO_CONTROL}
            </li>
          );
        const target = targetOf(call);
        const { primary, secondary } = actions.actionsFor(target);
        return (
          <li key={call.id}>
            <SwipeActions label={target.name} primary={primary} secondary={secondary} ends="primary">
              {row}
            </SwipeActions>
          </li>
        );
      })}
    </PersonList>
  );
}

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
        <span className="sr-only">Marked </span>Done
      </span>
    );
  if (!waitsOn(call)) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-meta font-semibold text-warn">
      <CircleAlert aria-hidden className="size-3.5" />
      {callbackOverdue(call.callback) ? (
        <>
          <span className="sr-only">Call-back </span>Overdue
        </>
      ) : (
        "Needs you"
      )}
    </span>
  );
}
