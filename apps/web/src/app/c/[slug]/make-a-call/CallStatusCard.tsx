"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Check, PhoneForwarded } from "lucide-react";

import { LiveDot } from "@/components/console/liveCalls";
import { Panel } from "@/components/console/panel";
import { ResultChip } from "@/components/console/resultChip";
import { SECONDARY_BUTTON, formatPhone } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import { useLiveCalls } from "@/lib/api/liveCalls";
import { useClientRealm } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";
import { wordsFor } from "@/lib/plainWords";
import type { ResultFamily } from "@/lib/resultTone";

/** The statuses a call is still under way in (`whyb_shared.events.CallStatus`). */
const UNDER_WAY = new Set(["queued", "ringing", "in_progress"]);

/** Where the call stands, in an owner's words. An unknown status is printed, never hidden. */
const WORDS: Record<string, string> = {
  queued: "Dialling",
  ringing: "Ringing",
  in_progress: "On the line",
  completed: "Call ended",
  no_answer: "No answer",
  busy: "Busy",
  voicemail: "Went to voicemail",
  failed: "Did not connect",
  unreported: "No ending heard yet",
};

/** What an ended call came to, before anyone has read it: only "nobody was reached" has a colour. */
const ENDED: Record<string, ResultFamily> = {
  no_answer: "lost",
  busy: "lost",
  voicemail: "lost",
  failed: "lost",
};

const STEPS = [
  { key: "dialling", label: "Dialling" },
  { key: "ringing", label: "Ringing" },
  { key: "talking", label: "Talking" },
  { key: "ended", label: "Ended" },
] as const;

function stepOf(status: string, ended: boolean): number {
  if (ended) return 3;
  return status === "in_progress" ? 2 : status === "ringing" ? 1 : 0;
}

/** Who a call is to, as the result says it back. */
export type Person = { name: string | null; phone: string | null };

/** "Anjali Reddy, +91 90000 00010", or either half alone. */
export function personWords({ name, phone }: Person): string {
  return [name, phone ? formatPhone(phone) : null].filter(Boolean).join(", ");
}

/** One thing the form asked, as the result says it back. */
export type Asked = { term: string; value: string };

export function AskedRows({ asked, className = "" }: { asked: Asked[]; className?: string }) {
  if (asked.length === 0) return null;
  return (
    <dl className={`divide-y divide-line border-y border-line ${className}`}>
      {asked.map(({ term, value }) => (
        <div key={term} className="grid grid-cols-1 gap-x-4 py-2.5 sm:grid-cols-[10rem_minmax(0,1fr)]">
          <dt className="text-meta text-ink-muted">{term}</dt>
          <dd className="text-body text-ink [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The result takes the form's place, often far above the button just pressed: bring it into
 *  view and put the keyboard on it. */
export function useArrival<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "nearest" });
    ref.current?.focus({ preventScroll: true });
  }, []);
  return ref;
}

/**
 * THE CALL JUST PLACED, LIVE: ringing, talking, ended, from `GET /v1/calls/live` (the call
 * log's own read, D-886), and a link to the call. The read stops once the call has ended,
 * and the server stops calling a call live past the longest one can run, so it always ends.
 */
export function CallStatusCard({
  callId,
  person,
  asked,
  followUpNumber,
  plays = false,
  onAnother,
}: {
  callId: string;
  /** Who it is to, to check a number just typed against. */
  person: Person;
  /** What was asked for, so the wait shows what the agent will say. */
  asked: Asked[];
  /** Set when the call follows up an earlier one: which follow-up it is. */
  followUpNumber?: number | null;
  /** It plays a campaign's message, so nobody talks. */
  plays?: boolean;
  onAnother: () => void;
}) {
  const { session, href } = useClientRealm();
  // The last answer is kept: once the read stops, its cache entry is gone, and the card
  // must go on saying how the call ended rather than fall back to "Dialling".
  const [seen, setSeen] = useState<{ status: string; ended: boolean }>({ status: "queued", ended: false });
  const done = seen.ended;
  const live = useLiveCalls(session, done ? [] : [callId]);
  const row = live.data?.find((r) => r.id === callId);
  useEffect(() => {
    if (!row) return;
    // `unreported`: past the longest a call can run with no ending heard. The poll stops
    // and the card says so rather than claiming it is still ringing.
    const unreported = row.live_state === "unreported";
    const ended = unreported || (!UNDER_WAY.has(row.status) && row.live_state == null);
    const status = unreported ? "unreported" : row.status;
    setSeen((prev) => (prev.status === status && prev.ended === ended ? prev : { status, ended }));
  }, [row]);
  const status = seen.status;
  const step = stepOf(status, done);
  const words = wordsFor(WORDS, status);
  const family = lookup(ENDED, status) ?? "other";

  const heading = useArrival<HTMLHeadingElement>();
  const who = personWords(person);

  return (
    <section aria-labelledby="call-status-heading">
      <Panel className="min-h-(--held)">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2
              ref={heading}
              id="call-status-heading"
              tabIndex={-1}
              className="scroll-mt-4 rounded-sm text-heading text-ink outline-none [overflow-wrap:anywhere]"
            >
              {who ? `${done ? "Called" : "Calling"} ${who}` : "This call"}
            </h2>
            {followUpNumber ? <p className="text-meta text-ink-muted">Call-back #{followUpNumber}</p> : null}
          </div>
          <p aria-live="polite" className="flex items-center gap-2 text-heading font-semibold text-ink">
            {done ? (
              <ResultChip family={family}>{words}</ResultChip>
            ) : (
              <>
                {status === "in_progress" ? <LiveDot /> : null}
                {words}
              </>
            )}
          </p>
        </div>
        <ol className="mt-4 grid grid-cols-4 gap-2" aria-label="Call progress">
          {STEPS.map((s, i) => {
            // Nobody picked up, so they never talked.
            const skipped = done && family === "lost" && s.key === "talking";
            const reached = i <= step && !skipped;
            const current = i === step;
            return (
              <li key={s.key} aria-current={current ? "step" : undefined} className="min-w-0">
                <span
                  aria-hidden
                  className={`block h-1.5 rounded-full ${!reached ? "bg-ink/[0.08]" : done && current && family === "lost" ? "bg-chart-danger" : "bg-brand"} ${
                  current && !done ? "motion-safe:animate-pulse" : ""
                    }`}
                />
                <span
                  className={`mt-1.5 flex items-center gap-1 text-meta ${reached ? "font-semibold text-ink" : "text-ink-faint"}`}
                >
                  {i < step && !skipped ? <Check aria-hidden className="h-3.5 w-3.5 shrink-0" /> : null}
                  {plays && s.key === "talking" ? "Playing" : s.label}
                </span>
              </li>
            );
          })}
        </ol>
        {live.error != null && !done ? (
          <p className="mt-3 text-meta text-warn">
            {live.error instanceof ApiProblem && !live.error.retryable
              ? "Could not check on this call. Open the call to see how it went."
              : "Could not check on the call just now. Trying again."}
          </p>
        ) : null}
        <AskedRows asked={asked} className="mt-5" />
        <div className={`flex flex-wrap gap-2 ${asked.length ? "mt-4" : "mt-5 border-t border-line pt-4"}`}>
          <Link href={href(`/c/${session.orgSlug}/calls/${callId}`)} className={SECONDARY_BUTTON}>
            Open the call
          </Link>
          <button type="button" onClick={onAnother} className={SECONDARY_BUTTON}>
            <PhoneForwarded aria-hidden className="h-4 w-4" />
            Make another call
          </button>
        </div>
      </Panel>
    </section>
  );
}
