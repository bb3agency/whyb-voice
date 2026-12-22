"use client";

import Link from "next/link";
import { useRef, type ReactNode } from "react";

import { SwipeActions } from "@/components/arc/swipe-actions";
import { AgentName } from "@/components/console/agentMark";
import { LiveDot } from "@/components/console/liveCalls";
import type { FollowUpActions, FollowUpTarget } from "@/components/calls/followUpActions";
import { MonoValue, formatDuration, formatIST, formatPhone } from "@/components/ui";
import { callRowLine, callTitle } from "@/lib/callReview";
import type { ReadAheadProps } from "@/lib/readAhead";

import {
  CallResult,
  FollowUpMark,
  LiveResult,
  NeedsYouMark,
  TestCallTag,
  callAt,
  isLive,
  wayWord,
} from "./callColumns";
import { CallSourceLabel, callSource } from "./callSource";
import { type LogCall, LiveLength, LiveMark, LiveSheen, liveLine } from "./liveRows";

/** Further than a tap wanders: the row was pulled. */
const SWIPED_PX = 40;

const ROW = "relative isolate block min-w-0 px-(--panel-x,1rem) py-3";

/**
 * The call log on a phone, laid out like the leads list (founder, 24 Oct 2026): who and what
 * on the left (the number or name, then what the call was about), how it ended and when on
 * the right (with "Needs you" under the outcome, never instead of it), and the follow-up actions a swipe away (right: call back; left: mark, call back
 * later, WhatsApp). The row fits the screen, so a sideways swipe only ever means the actions;
 * the same actions are in each row's ⋯ menu where there is a mouse. A length or a time the
 * call does not have is left out rather than shown as a dash.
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
      className="-mx-(--panel-x,1rem) divide-y divide-line">
      {rows.map((call) => {
        const live = call.live ?? null;
        const running = live?.state === "live";
        const line = live ? { text: liveLine(live), pending: live.state === "unreported" } : callRowLine(call);
        // Muted, not faint, under the live sheen: faint ink drops below 4.5:1 as the band passes.
        const quiet = running ? "text-ink-muted" : "text-ink-faint";
        const at = callAt(call);
        const source = callSource(call);
        const when = at ? formatIST(at) : null;
        const length = live?.state === "live" ? (
          live.startedAt ? <LiveLength startedAt={live.startedAt} /> : null
        ) : call.duration_s ? (
          formatDuration(call.duration_s)
        ) : null;
        const body = (
          <>
            {running && <LiveSheen />}
            {/* Its own line, so a long name uses the row's width. */}
            <span className="flex min-w-0 items-center gap-2">
              {(live ? running : isLive(call)) && <LiveDot />}
              <span className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">{callTitle(call)}</span>
              {running && <LiveMark />}
              {call.test_call && <TestCallTag />}
            </span>
            <span className="mt-0.5 flex min-w-0 items-start justify-between gap-3 max-[22.4375rem]:flex-col max-[22.4375rem]:gap-1">
              <span className="min-w-0 flex-1">
                {line.text ? (
                  <span className={`line-clamp-2 text-meta ${line.pending ? "italic text-ink-faint" : "text-ink-muted"}`}>
                    {line.text}
                  </span>
                ) : null}
                <span className={`mt-1 block text-meta ${quiet}`}>
                  {call.lead_name?.trim() && call.caller_e164 ? (
                    <>
                      <MonoValue className="whitespace-nowrap tabular-nums">{formatPhone(call.caller_e164)}</MonoValue> ·{" "}
                    </>
                  ) : null}
                  {wayWord(call)}
                </span>
                {call.agent_name || source ? (
                  <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-ink-muted">
                    {call.agent_name ? <AgentName id={call.agent_id} name={call.agent_name} /> : null}
                    {/* Text, not a link: the whole row is the call's link and links cannot nest. */}
                    {source ? <CallSourceLabel source={source} /> : null}
                  </span>
                ) : null}
                {!live && call.follow_up_state ? (
                  <span className="mt-1 block">
                    <FollowUpMark state={call.follow_up_state} />
                  </span>
                ) : null}
              </span>
              <span className="flex max-w-[52%] shrink-0 flex-col items-end gap-0.5 text-right max-[22.4375rem]:max-w-full max-[22.4375rem]:flex-row max-[22.4375rem]:flex-wrap max-[22.4375rem]:items-center max-[22.4375rem]:gap-x-2 max-[22.4375rem]:text-left">
                <span className="flex max-w-full justify-end">
                  {live ? <LiveResult live={live} /> : <CallResult call={call} />}
                </span>
                {!live && <NeedsYouMark call={call} />}
                {when ? <span className={`whitespace-nowrap text-meta tabular-nums ${quiet}`}>{when}</span> : null}
                {length ? <span className={`text-meta tabular-nums ${quiet}`}>{length}</span> : null}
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
