"use client";

/**
 * AN INBOUND LINE'S DAY (W4.1): what it did today in IST and who is still waiting for a call,
 * on the lines list and at the top of a line's page. Every number links to the calls behind
 * it: answered and missed open the call log on exactly those calls, and "want a call back"
 * opens the people still waiting, where the one button is.
 *
 * And the line's "Call back missed callers" switch (W4.2), which is the line's own
 * Follow-up: on, a caller the line missed is rung back once, inside calling hours, through
 * the same checks as every call (Do not call, hours, pacing). Its words are the state the
 * server read back, never what was last pressed.
 */

import Link from "next/link";
import { PhoneOutgoing } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { OpenUnder, RowInfo, SentenceRow } from "@/components/callSentence";
import { Metric } from "@/components/console/metric";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, ToggleSwitch, formatCount, formatDuration } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { useLineCalls, type LineCall } from "@/lib/api/inboundLines";
import {
  todayOf,
  useInboundToday,
  useLineCallBack,
  useSetLineCallBack,
  type LineCallBack,
  type LineToday,
} from "@/lib/api/inboundToday";
import { useClientRealm } from "@/lib/api/session";
import type { Place } from "@/lib/places";

import { NEEDS_1600_COPY, useAnswersOnly } from "../CallingOutNotice";

/** The people a line still owes a call; `show` opens it on one kind. */
export function callersPath(slug: string, lineId: string, show?: "missed" | "asked"): string {
  return `/c/${slug}/inbound/${encodeURIComponent(lineId)}/callers${show ? `?show=${show}` : ""}`;
}

/** The call log on one line's calls of one IST day, test calls left out. */
function logPath(slug: string, lineId: string, day: string, status: "completed" | "missed"): string {
  const query = new URLSearchParams({ inbound_line_id: lineId, day, status, test_calls: "false" });
  return `/c/${slug}/calls?${query.toString()}`;
}

const COUNT_LINK =
  "relative z-raised rounded-sm font-semibold underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:after:absolute touch:after:-inset-y-3 touch:after:inset-x-0 touch:after:content-['']";

/** On the list, in few words: "7 answered, 1 missed". Every count is a link; one of nothing is left out. */
export function TodayCounts({
  slug,
  lineId,
  line,
  day,
  today,
  failed = false,
}: {
  slug: string;
  lineId: string;
  /** As in `CallBackButton`. */
  line: string;
  day: string | undefined;
  today: LineToday | undefined;
  failed?: boolean;
}) {
  const { href } = useClientRealm();
  if (failed) return <span className="block text-meta text-ink-muted">Today&apos;s calls did not load.</span>;
  if (!today || !day) return <span className="block h-5 w-48 animate-pulse rounded bg-ink/[0.05]" aria-hidden />;
  if (today.answered + today.missed === 0) {
    return <span className="block text-meta text-ink-muted">No calls yet today</span>;
  }
  const parts = countsOf(slug, lineId, day, today).filter((part) => part.n > 0);
  return (
    <span className="flex flex-wrap items-baseline gap-x-1.5 text-meta text-ink-muted">
      {parts.map((part, i) => (
        <span key={part.key} className="inline-flex items-baseline">
          <Link
            href={href(part.to)}
            aria-label={`${formatCount(part.n)} ${part.words} today: ${line}`}
            className={`${COUNT_LINK} ${part.key === "answered" ? "" : part.ink} tabular-nums`}
          >
            {formatCount(part.n)} {part.words}
          </Link>
          {i < parts.length - 1 ? "," : null}
        </span>
      ))}
    </span>
  );
}

/** Today's three counts of a line, each with the calls or people behind it. */
function countsOf(slug: string, lineId: string, day: string, today: LineToday) {
  return [
    { key: "answered", n: today.answered, words: "answered", ink: "text-ink", to: logPath(slug, lineId, day, "completed") },
    { key: "call_back", n: today.call_back, words: today.call_back === 1 ? "wants a call-back" : "want a call-back", ink: "text-warn", to: callersPath(slug, lineId, "asked") },
    { key: "missed", n: today.missed, words: "missed", ink: "text-danger", to: logPath(slug, lineId, day, "missed") },
  ] as const;
}

const TILE: Record<ReturnType<typeof countsOf>[number]["key"], { label: string; place: Place }> = {
  answered: { label: "Answered today", place: "sea" },
  call_back: { label: "Want a call-back", place: "festival" },
  missed: { label: "Missed", place: "sunrise" },
};

const IST_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });

/**
 * How long today's answered calls ran, from the line's own list, or null when it does not hold them
 * all: the list stops at the latest calls, and an average of some of them is not today's.
 */
export function averageToday(calls: readonly LineCall[], day: string, answered: number): number | null {
  const ran = calls.flatMap((call) =>
    call.started_at && call.status === "completed" && call.duration_s && IST_DAY.format(new Date(call.started_at)) === day
      ? [call.duration_s]
      : [],
  );
  if (ran.length === 0 || ran.length !== answered) return null;
  return Math.round(ran.reduce((sum, seconds) => sum + seconds, 0) / ran.length);
}

/** The line's day at the top of its page: four figures, each count opening the calls behind it. */
export function LineTiles({ slug, lineId }: { slug: string; lineId: string }) {
  const { session, href } = useClientRealm();
  const read = useInboundToday(session);
  const calls = useLineCalls(session, lineId);
  const today = todayOf(read.data, lineId);
  if (read.isError && !read.data) {
    return <ProblemNotice what="Today's calls did not load." error={read.error} onRetry={() => void read.refetch()} />;
  }
  if (!today || !read.data) return read.isPending ? <Skeleton rows={2} label="Loading today's calls" /> : null;
  const average = calls.data ? averageToday(calls.data, read.data.day, today.answered) : null;
  return (
    <section aria-label="Today" className="grid grid-cols-2 gap-2.5 page-lg:grid-cols-4">
      {countsOf(slug, lineId, read.data.day, today).map((count) => {
        const { label, place } = TILE[count.key];
        const tile = <Metric label={label} place={place} value={formatCount(count.n)} className="h-full" />;
        return count.n > 0 ? (
          <Link
            key={count.key}
            href={href(count.to)}
            className="rounded-xl transition-opacity duration-(--duration-fast) hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            {tile}
          </Link>
        ) : (
          <div key={count.key}>{tile}</div>
        );
      })}
      <Metric label="Average" place="evening" value={average === null ? "—" : formatDuration(average)} />
    </section>
  );
}

/** The one button a line gets when someone is waiting, and nothing when nobody is. */
export function CallBackButton({ slug, lineId, line, waiting }: { slug: string; lineId: string; /** The line, named to a screen reader where a list has one of these on each. */ line?: string; waiting: number }) {
  const { href } = useClientRealm();
  if (waiting === 0) return null;
  return (
    <Link href={href(callersPath(slug, lineId))} aria-label={line ? `Call back ${formatCount(waiting)}: ${line}` : undefined} className={`${SECONDARY_BUTTON_SM} relative z-raised`}>
      <PhoneOutgoing aria-hidden className="h-3.5 w-3.5 text-warn" />
      Call back <span className="tabular-nums text-warn">{formatCount(waiting)}</span>
    </Link>
  );
}

/** What stands under the switch's sentence: why it is held, or the one thing it never does. */
function switchWords(data: LineCallBack, answersOnly: boolean): string {
  switch (data.state) {
    case "covered":
      return "On for every line, from your Follow-ups.";
    case "cannot":
      return answersOnly ? `${NEEDS_1600_COPY.title}.` : "None of your agents can place calls yet.";
    default:
      return "Never a number on your do-not-call list.";
  }
}

/** The row, inside a `SentenceList`. */
export function MissedCallBackRow({ slug, lineId }: { slug: string; lineId: string }) {
  const { session, href } = useClientRealm();
  const read = useLineCallBack(session, lineId);
  const save = useSetLineCallBack(session, lineId);
  const write = useWriteAccess(session, "leads:dispatch", "change call-backs");
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const needs1600 = useAnswersOnly();
  const data = read.data;
  if (!data) {
    return (
      <SentenceRow icon={PhoneOutgoing} place="green" plain>
        {read.isLoading ? (
          <Skeleton rows={1} label="Reading whether missed callers are called back" />
        ) : (
          <ProblemNotice what="The call-back setting did not load." error={read.error} onRetry={() => read.refetch()} />
        )}
      </SentenceRow>
    );
  }
  const answersOnly = needs1600 === true;
  const fixed = data.state === "covered" || data.state === "cannot";
  return (
    <SentenceRow
      icon={PhoneOutgoing}
      place="green"
      plain
      end={
        <ToggleSwitch
          label={<span className="sr-only">Call back missed callers</span>}
          checked={data.state === "on" || data.state === "covered"}
          disabled={!write.allowed || fixed}
          status={feedback.status}
          onChange={(on) => save.mutate(on)}
        />
      }
    >
      Rings missed callers back once, in calling hours
      <RowInfo about="calling back missed callers">
        <p>Your agent makes the call, checked like any other.</p>
      </RowInfo>
      <span className="mt-0.5 block text-meta text-ink-muted">{switchWords(data, answersOnly)}</span>
      {data.state === "covered" && data.covered_by ? (
        <Link href={href(`/c/${slug}/follow-ups/${data.covered_by}`)} className={`${TEXT_ACTION_SM} -ml-2`}>
          Open {data.covered_by_name || "the follow-up"}
        </Link>
      ) : null}
      {data.state === "cannot" && !answersOnly ? (
        <Link href={href(`/c/${slug}/agents`)} className={`${TEXT_ACTION_SM} -ml-2`}>
          Open Agents
        </Link>
      ) : null}
      {!write.allowed && write.reason ? <span className="block text-meta text-ink-muted">{write.reason}</span> : null}
      <OpenUnder open={save.error != null}>
        <ProblemNotice error={save.error} />
      </OpenUnder>
    </SentenceRow>
  );
}
