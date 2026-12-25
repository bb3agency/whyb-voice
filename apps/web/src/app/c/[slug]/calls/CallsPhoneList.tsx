"use client";

import Link from "next/link";
import { useRef, type ReactNode } from "react";

import { SwipeActions } from "@/components/arc/swipe-actions";
import { LiveDot } from "@/components/console/liveCalls";
import type { FollowUpActions, FollowUpTarget } from "@/components/calls/followUpActions";
import { callTitle } from "@/lib/callReview";
import type { ReadAheadProps } from "@/lib/readAhead";
import { formatIST } from "@/components/ui";

import {
  CallResult,
  FollowUpMark,
  LiveResult,
  NeedsYouMark,
  TestCallTag,
  UnopenedFacts,
  WayMark,
  callAt,
  isLive,
} from "./callColumns";
import { type LogCall, LiveSheen } from "./liveRows";

/** Further than a tap wanders: the row was pulled. */
const SWIPED_PX = 40;

const ROW = "relative isolate block min-w-0 px-(--panel-x,1rem) py-3.5";

/**
 * The call log on a phone, a line a call: which way, who, and how it ended. What waits on a person stands
 * under the name, and so does the time of a call nobody answered, which has no start for its own page to
 * say. The rest (the number, what it was about, the agent, the length) is one press away on that page.
 *
 * The follow-up actions are a swipe away (right: call back; left: mark, call back later, WhatsApp). The row
 * fits the screen, so a sideways swipe only ever means the actions; the same actions are in each row's ⋯
 * menu where there is a mouse.
 *
 * A call still running (D-886) has no swipe: there is nothing to follow up yet. It is not a
 * link while its own page would have nothing to show (`LogCall.opens`).
 */
export function CallsPhoneList({
  rows,
  callHref,
  readAhead,
  actions,
  targetOf,
  onSwiped,
}: {
  rows: LogCall[];
  callHref: (id: string) => string;
  /** Reads a call's page ahead from its row (`useReadAhead`). */
  readAhead?: (id: string) => ReadAheadProps;
  actions: FollowUpActions;
  targetOf: (call: LogCall) => FollowUpTarget;
  /** A row was pulled sideways, so the person knows it can be. */
  onSwiped?: () => void;
}) {
  const from = useRef<number | null>(null);
  return (
    <ul
      aria-label="Calls, newest first"
      onTouchStart={(event) => {
        from.current = event.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(event) => {
        const to = event.changedTouches[0]?.clientX;
        if (from.current !== null && to !== undefined && Math.abs(to - from.current) > SWIPED_PX) onSwiped?.();
      }}
      className="divide-y divide-line border-t border-line">
      {rows.map((call) => {
        const live = call.live ?? null;
        const running = live?.state === "live";
        const at = callAt(call);
        const when = at ? formatIST(at) : null;
        const body = (
          <>
            {running && <LiveSheen />}
            <span className="flex min-w-0 items-start gap-3 text-body">
              <WayMark call={call} />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                  <span className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">{callTitle(call)}</span>
                  {call.test_call && <TestCallTag />}
                  <UnopenedFacts call={call} />
                </span>
                <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 empty:hidden">
                  {live ? null : (
                    <>
                      <NeedsYouMark call={call} />
                      <FollowUpMark state={call.follow_up_state} />
                      {when && !call.started_at ? <span className="text-meta tabular-nums text-ink-muted">{when}</span> : null}
                    </>
                  )}
                </span>
                {when && (live || call.started_at) ? <span className="sr-only">{when}</span> : null}
              </span>
              {/* Beside the name, and never wider than half the row: a business words its own outcomes. */}
              <span className="flex min-h-lh max-w-[52%] shrink-0 items-center gap-2">
                {(live ? running : isLive(call)) && <LiveDot />}
                {live ? <LiveResult live={live} /> : <CallResult call={call} />}
              </span>
            </span>
          </>
        );
        const opens = call.opens ?? true;
        const row: ReactNode = opens ? (
          <Link
            href={callHref(call.id)}
            {...readAhead?.(call.id)}
            className={`${ROW} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand`}
          >
            {body}
          </Link>
        ) : (
          <div className={ROW}>{body}</div>
        );
        if (running) {
          return <li key={call.id} className="bg-brand-soft/40">{row}</li>;
        }
        const target = targetOf(call);
        const { primary, secondary } = actions.actionsFor(target);
        return (
          <li key={call.id}>
            <SwipeActions label={target.name} primary={primary} secondary={secondary}>
              {row}
            </SwipeActions>
          </li>
        );
      })}
    </ul>
  );
}
