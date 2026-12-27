"use client";

import Link from "next/link";
import { PhoneIncoming, PhoneOutgoing } from "lucide-react";

import { HoverCard } from "@/components/arc/hover-card";
import { ResultChip } from "@/components/console/resultChip";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { MonoValue, ProblemNotice, Skeleton, formatINR, formatIST, formatPhone, istDateStamp } from "@/components/ui";
import { EmptyState } from "@/components/console/emptyState";
import { EmptySketch } from "@/components/console/emptySketch";
import { useEnterClass } from "@/components/live/arrivals";
import type { CallSummary } from "@/lib/api/client";
import { usePrefetchCall, type useCalls } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { callTitle, callbackOverdue } from "@/lib/callReview";
import { useReadAhead, type ReadAheadProps } from "@/lib/readAhead";
import { callResult } from "@/lib/resultTone";

import { HOME } from "./_ui/copy";
import { CallPreview, TestCallTag, callAt, isLive, wayWord } from "./calls/callColumns";
import { HOME_ROW, HOME_ROW_LINK, HomeRows } from "./homeRows";
import { serverNow } from "@/lib/serverClock";
import { say } from "@/lib/words/say";

/**
 * The six most recent calls, one line each: which way, who, how it ended, what it cost (for a role
 * the server sends the cost to) and when. The number is printed in full (D-436), because this is the
 * fastest route from "somebody rang" to ringing back. What was said, the agent and the length are on
 * Calls, which "See all" opens, and on the call's own page; a resting pointer sees the summary here.
 */
export function LatestCalls({
  recent,
  allHref,
  callHref,
}: {
  recent: ReturnType<typeof useCalls>;
  allHref: string;
  callHref: (id: string) => string;
}) {
  const { session } = useClientRealm();
  const readAhead = useReadAhead(usePrefetchCall(session));
  const priced = recent.data !== undefined && recent.data.some(hasCost);
  const enter = useEnterClass(recent.data ? recent.data.map((call) => call.id) : null);
  return (
    <Section
      panel
      title={say("Latest calls")}
      action={
        <Link href={allHref} className={TEXT_ACTION}>
          {say("See all")}
        </Link>
      }
    >
      {/* A poll that failed after the rows arrived: they stay (they were true when read)
          and this says they may be behind. */}
      {recent.error && recent.data ? (
        <div className="mb-4">
          <ProblemNotice what={say("The latest calls did not refresh.")} error={recent.error} onRetry={() => void recent.refetch()} />
        </div>
      ) : null}
      {recent.isLoading ? (
        <Skeleton rows={5} />
      ) : !recent.data ? (
        /* Both non-answers — a refusal and a paused (offline) query — are this arm, so
           "No calls yet" is only ever printed over a list the server sent (§52). */
        <ProblemNotice
          what={say("The latest calls did not load.")}
          error={recent.error ?? new Error(HOME.offline)}
          onRetry={() => void recent.refetch()}
        />
      ) : !recent.data.length ? (
        <EmptyState
          illustration={<EmptySketch kind="calls" />}
          message={say("No calls yet.")}
          hint={say("Calls show here a few minutes after they end.")}
        />
      ) : (
        <HomeRows as="ol" label={say("Latest calls")}>
          {recent.data.map((call) => (
            <CallRow
              key={call.id}
              call={call}
              href={callHref(call.id)}
              readAhead={readAhead}
              priced={priced}
              className={enter(call.id)}
            />
          ))}
        </HomeRows>
      )}
    </Section>
  );
}

function hasCost(call: CallSummary): boolean {
  return call.credits_used_inr !== null && call.credits_used_inr !== undefined;
}

/**
 * When the call was, short: the time today, then "Yesterday", then the day. The whole of it is the
 * element's title and what a screen reader hears.
 */
function shortWhen(at: string): string {
  const [day, time] = formatIST(at).split(", ");
  const on = istDateStamp(new Date(at));
  if (on === istDateStamp()) return time ?? day!;
  // India has no daylight saving, so a day back is always 24 hours.
  return on === istDateStamp(new Date(serverNow() - 86_400_000)) ? say("Yesterday") : day!;
}

/**
 * How it ended, in one chip. A call that waits on a person says so instead, in amber: that is what
 * the reader has to act on, and the ending is on the call's page. A person's own mark outranks the
 * server's "needs you", but not a call-back that is late, because the mark rings nobody.
 */
function CallChip({ call }: { call: CallSummary }) {
  if (isLive(call)) {
    return (
      <StatusPill wrap tone="ok">
        {callResult(call).words}
      </StatusPill>
    );
  }
  const waits = callbackOverdue(call.callback)
    ? say("Call-back overdue")
    : call.follow_up_state === "needs_you" || (call.outcome_tag === "needs_you" && !call.follow_up_state)
      ? say("Needs you")
      : null;
  if (waits) {
    return (
      <ResultChip family="callback" className="whitespace-normal!">
        {waits}
      </ResultChip>
    );
  }
  const { words, family } = callResult(call);
  const done = call.follow_up_state === "resolved";
  return (
    <ResultChip family={family} mark={done ? "done" : undefined} className="whitespace-normal!">
      {words}
      {done ? <span className="sr-only">{`, ${say("marked done")}`}</span> : null}
    </ResultChip>
  );
}

function CallRow({
  call,
  href,
  readAhead,
  priced,
  className,
}: {
  call: CallSummary;
  href: string;
  readAhead: (id: string) => ReadAheadProps;
  /** Some call on the list has a cost, so every line keeps its column. */
  priced: boolean;
  className: string;
}) {
  const live = isLive(call);
  const named = Boolean(call.lead_name?.trim());
  const outgoing = call.direction === "outbound";
  const Way = outgoing ? PhoneOutgoing : PhoneIncoming;
  const at = callAt(call);
  const link = (
    // The id in the address is the call's, never the number (hard rule 6).
    <Link
      href={href}
      {...readAhead(call.id)}
      className={`min-w-0 text-body font-emphasis text-ink [overflow-wrap:anywhere] ${HOME_ROW_LINK}`}
    >
      {callTitle(call)}
    </Link>
  );
  return (
    // The chips, costs and times stand in columns of their own once the panel has the room. Narrower,
    // the time goes, which the call's page has; the cost stays, because no other page has it.
    <li
      className={`grid ${
        priced
          ? "grid-cols-[minmax(0,1fr)_auto_minmax(1.75rem,auto)] @xl:grid-cols-[minmax(0,1fr)_minmax(0,10rem)_4.5rem_5rem]"
          : "grid-cols-[minmax(0,1fr)_auto] @xl:grid-cols-[minmax(0,1fr)_minmax(0,11rem)_5.5rem]"
      } ${HOME_ROW} ${className}`}
    >
      <div className="flex min-w-0 items-center gap-x-3">
        <span data-place={outgoing ? "festival" : "sea"} className="shrink-0 text-(--place)">
          <Way role="img" aria-label={wayWord(call)} className="size-4" />
        </span>
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2.5">
          {live ? (
            link
          ) : (
            <HoverCard trigger={link} label={say("Preview of the call with {call}", { call: callTitle(call) })}>
              <CallPreview call={call} />
            </HoverCard>
          )}
          {named && call.caller_e164 ? (
            <MonoValue className="whitespace-nowrap text-meta tabular-nums text-ink-faint @max-xl:sr-only">
              {formatPhone(call.caller_e164)}
            </MonoValue>
          ) : null}
          {call.test_call ? <TestCallTag /> : null}
        </span>
      </div>
      <span className="max-w-44 justify-self-end @max-[20rem]:max-w-26 text-right @xl:max-w-none @xl:justify-self-start @xl:text-left">
        <CallChip call={call} />
      </span>
      {priced ? (
        <span className="whitespace-nowrap text-right text-meta tabular-nums text-ink-muted">
          {hasCost(call) ? (
            <>
              <span className="sr-only">{say("Cost")}{" "}</span>
              <span>{formatINR(call.credits_used_inr!)}</span>
            </>
          ) : null}
        </span>
      ) : null}
      <span className="whitespace-nowrap text-right text-meta tabular-nums text-ink-muted @max-xl:sr-only">
        {live ? (
          say("Now")
        ) : at ? (
          <time dateTime={at} title={formatIST(at)}>
            {shortWhen(at)}
          </time>
        ) : (
          "—"
        )}
      </span>
    </li>
  );
}
