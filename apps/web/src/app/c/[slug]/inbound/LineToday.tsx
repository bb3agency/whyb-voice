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
import { PhoneForwarded } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, ToggleSwitch, formatCount } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import {
  useLineCallBack,
  useSetLineCallBack,
  type LineCallBack,
  type LineToday,
} from "@/lib/api/inboundToday";
import { useClientRealm } from "@/lib/api/session";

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
  "relative z-raised rounded-sm font-semibold underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand";

/** In spans, because it is also the sentence at the top of the line's page. "Today: 4 answered, 2 want a call back, 1 missed", each part a link. */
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
  line?: string;
  day: string | undefined;
  today: LineToday | undefined;
  failed?: boolean;
}) {
  const { href } = useClientRealm();
  if (failed) return <span className="block text-meta text-ink-muted">Today&apos;s calls did not load.</span>;
  if (!today || !day) return <span className="block h-5 w-48 animate-pulse rounded bg-ink/[0.05]" aria-hidden />;
  if (today.answered + today.missed === 0) {
    return <span className="block text-meta text-ink-muted">No calls yet today.</span>;
  }
  const parts = [
    { key: "answered", n: today.answered, words: "answered", ink: "text-ink", to: logPath(slug, lineId, day, "completed") },
    { key: "call_back", n: today.call_back, words: today.call_back === 1 ? "wants a call-back" : "want a call-back", ink: "text-warn", to: callersPath(slug, lineId, "asked") },
    { key: "missed", n: today.missed, words: "missed", ink: "text-danger", to: logPath(slug, lineId, day, "missed") },
  ];
  return (
    <span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 text-meta text-ink-muted">
      <span>Today:</span>
      {parts.map((part, i) => (
        <span key={part.key} className="inline-flex items-baseline">
          {part.n > 0 ? (
            <Link href={href(part.to)} aria-label={line ? `${formatCount(part.n)} ${part.words}: ${line}` : undefined} className={`${COUNT_LINK} ${part.ink} tabular-nums`}>
              {formatCount(part.n)} {part.words}
            </Link>
          ) : (
            <span className="tabular-nums">
              {formatCount(part.n)} {part.words}
            </span>
          )}
          {i < parts.length - 1 ? "," : null}
        </span>
      ))}
    </span>
  );
}

/** The one button a line gets when someone is waiting, and nothing when nobody is. */
export function CallBackButton({ slug, lineId, line, waiting }: { slug: string; lineId: string; /** The line, named to a screen reader where a list has one of these on each. */ line?: string; waiting: number }) {
  const { href } = useClientRealm();
  if (waiting === 0) return null;
  return (
    <Link href={href(callersPath(slug, lineId))} aria-label={line ? `Call back ${formatCount(waiting)}: ${line}` : undefined} className={`${SECONDARY_BUTTON_SM} relative z-raised`}>
      <PhoneForwarded aria-hidden className="h-3.5 w-3.5 text-warn" />
      Call back <span className="tabular-nums text-warn">{formatCount(waiting)}</span>
    </Link>
  );
}

function switchWords(data: LineCallBack, answersOnly: boolean): string {
  switch (data.state) {
    case "on":
      return "On. Your agent rings them back once, in calling hours.";
    case "covered":
      return "On for every line, from your Follow-ups.";
    case "cannot":
      return answersOnly ? `${NEEDS_1600_COPY.title}.` : "None of your agents can place calls yet.";
    default:
      return "Off. Missed callers are not rung back.";
  }
}

export function MissedCallBackSwitch({ slug, lineId }: { slug: string; lineId: string }) {
  const { session, href } = useClientRealm();
  const read = useLineCallBack(session, lineId);
  const save = useSetLineCallBack(session, lineId);
  const write = useWriteAccess(session, "leads:dispatch", "change call-backs");
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const needs1600 = useAnswersOnly();
  if (read.isLoading) return <Skeleton rows={1} label="Reading whether missed callers are called back" />;
  if (!read.data) return <ProblemNotice what="The call-back setting did not load." error={read.error} onRetry={() => read.refetch()} />;
  const data = read.data;
  const answersOnly = needs1600 === true;
  const fixed = data.state === "covered" || data.state === "cannot";
  return (
    <div className="space-y-2">
      <ToggleSwitch
        label="Call back missed callers"
        hint={switchWords(data, answersOnly)}
        checked={data.state === "on" || data.state === "covered"}
        disabled={!write.allowed || fixed}
        status={feedback.status}
        onChange={(on) => save.mutate(on)}
      />
      <p className="text-meta text-ink-muted">It never calls a number on your do-not-call list.</p>
      {data.state === "covered" && data.covered_by && (
        <Link href={href(`/c/${slug}/follow-ups/${data.covered_by}`)} className={`${TEXT_ACTION_SM} -ml-2`}>
          Open {data.covered_by_name || "the follow-up"}
        </Link>
      )}
      {data.state === "cannot" && !answersOnly && (
        <Link href={href(`/c/${slug}/agents`)} className={`${TEXT_ACTION_SM} -ml-2`}>
          Open Agents
        </Link>
      )}
      {!write.allowed && write.reason && <p className="text-meta text-ink-muted">{write.reason}</p>}
      {save.error != null && <ProblemNotice error={save.error} />}
    </div>
  );
}

