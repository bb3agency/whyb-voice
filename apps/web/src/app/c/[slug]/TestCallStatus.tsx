"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { StatusPill } from "@/components/console/statusPill";
import { TEXT_ACTION } from "@/components/console/section";
import {
  FIELD_LABEL,
  ProblemNotice,
  Skeleton,
  formatDuration,
  formatIST,
  formatPhone,
  type NoticeTone,
} from "@/components/ui";
import { callOutcome, outcomeWords } from "@/lib/callReview";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import {
  testCallIsLive,
  useTestCall,
  type RingsFrom,
  type TestCall,
} from "@/lib/api/trialCalls";
import { lookup } from "@/lib/lookup";
import { plainWords } from "@/lib/plainWords";
import { say, sayWith } from "@/lib/words/say";

/**
 * Where a test call rings from, said before the call (D-1020): the account's own number once
 * it has paid and holds one, else our test number, or why it cannot ring right now. Nothing
 * until the server has said.
 */
export function RingsFromNote({ from }: { from: RingsFrom | undefined }) {
  if (from === undefined) return null;
  if (from.unavailable) {
    return (
      <p role="status" className="mt-1 text-meta text-warn">
        {from.unavailable}
      </p>
    );
  }
  return (
    <p className="mt-1 text-meta text-ink-muted">
      {from.own_number ? (
        <>
          {sayWith("It rings from your number {part}.", { part: <span className="whitespace-nowrap">
            {formatPhone(from.own_number)}
          </span> })}
        </>
      ) : (
        say("It rings from our test number.")
      )}
    </p>
  );
}

/**
 * WHERE A TEST CALL IS, ON THE CARD IT WAS PLACED FROM (D-885; founder, 25 Oct 2026: "I
 * don't see anything about it here — from where I actually called and what is the status").
 *
 * One call, followed by our id: calling, ringing, connected with a running clock, then how it
 * ended in words with what to do next. The full transcript is on the call's own page, which
 * the card links to rather than repeating.
 */

type State = { label: string; tone: NoticeTone; sentence: string };

/** Every status a call can have, in an owner's words, with the next step where there is one. */
const STATES: Record<TestCall["status"], State> = {
  queued: {
    get label() { return say("Calling"); },
    tone: "neutral",
    get sentence() { return say("Placing the call. Your phone rings in a moment."); },
  },
  ringing: {
    get label() { return say("Ringing"); },
    tone: "neutral",
    get sentence() { return say("Your phone is ringing. Pick up to talk."); },
  },
  in_progress: {
    get label() { return say("Connected"); },
    tone: "ok",
    get sentence() { return say("You're talking to your agent."); },
  },
  completed: {
    get label() { return say("Ended"); },
    tone: "ok",
    get sentence() { return say("The call has ended."); },
  },
  no_answer: {
    get label() { return say("Not answered"); },
    tone: "warn",
    get sentence() { return say("Nobody picked up. Check the number, then call again."); },
  },
  busy: {
    get label() { return say("Line busy"); },
    tone: "warn",
    get sentence() { return say("Busy or declined. Try again in a minute."); },
  },
  voicemail: {
    get label() { return say("Went to voicemail"); },
    tone: "warn",
    get sentence() { return say("It went to voicemail. Call again and pick up."); },
  },
  failed: {
    get label() { return say("Did not go through"); },
    tone: "stop",
    get sentence() { return say("It didn't connect. Check the number and try again."); },
  },
};

/** An unknown status is shown as it came rather than hidden behind a guess. */
export function testCallState(status: string): State {
  const known = lookup(STATES, status);
  if (known) return known;
  return {
    label: plainWords(status),
    tone: "neutral",
    sentence: "",
  };
}

/** Seconds since `since`, ticking once a second while mounted. */
function useElapsed(since: string | null | undefined): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [since]);
  if (!since) return null;
  const start = Date.parse(since);
  return Number.isFinite(start)
    ? Math.max(0, Math.floor((now - start) / 1_000))
    : null;
}

function LiveClock({ since }: { since: string }) {
  const elapsed = useElapsed(since);
  // `role="timer"` is not announced on every tick; the state line above it is.
  return (
    <span role="timer" className="tabular-nums">
      {formatDuration(elapsed)}
    </span>
  );
}

/**
 * Where the call rings from, said once it is known, on its own line under the state so each
 * stays one short line; the number never breaks across lines.
 */
function FromLine({
  number,
  paid,
  live,
}: {
  number: string | null | undefined;
  paid: boolean;
  live: boolean;
}) {
  if (number) {
    return (
      <span className="block text-meta text-ink-muted">
        {live
          ? sayWith("It rings from {number}.", { number: <span className="whitespace-nowrap">{formatPhone(number)}</span> })
          : sayWith("It rang from {number}.", { number: <span className="whitespace-nowrap">{formatPhone(number)}</span> })}
      </span>
    );
  }
  return paid ? (
    <span className="block text-meta text-ink-muted">{live ? say("It rings from your agent's own number.") : say("It rang from your agent's own number.")}</span>
  ) : null;
}

/**
 * The followed call. `callerNumber` is the placement's own answer, used until the call's row
 * says the same; `paid` words a call from the account's own line.
 */
export function TestCallFollow({
  callId,
  callerNumber,
  paid,
  heading,
  link = true,
}: {
  callId: string;
  callerNumber?: string | null;
  paid: boolean;
  heading: string;
  /** False where the transcript below already links to the call. */
  link?: boolean;
}) {
  const session = useClientSession();
  const { href } = useClientRealm();
  const read = useTestCall(session, callId);

  if (read.isPending)
    return <Skeleton rows={2} label={say("Getting your test call")} />;
  if (!read.data)
    return (
      <ProblemNotice what={say("Your test call did not load.")} error={read.error} onRetry={() => void read.refetch()} />
    );

  const call = read.data;
  const state = testCallState(call.status);
  const live = testCallIsLive(call);
  const outcome = call.status === "completed" ? outcomeWords(call) : null;
  return (
    <section
      aria-label={heading}
      className="@container space-y-2 border-t border-line pt-4"
    >
      {/* Asked every few seconds while it rings: one that is lost keeps the call on screen. */}
      {read.isError ? (
        <ProblemNotice what={say("Where the call is did not refresh.")} error={read.error} onRetry={() => void read.refetch()} />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 className="text-body font-semibold text-ink">{heading}</h3>
        <StatusPill tone={state.tone}>{state.label}</StatusPill>
      </div>
      <p role="status" className="text-body text-ink">
        {state.sentence}
        <FromLine
          number={call.caller_number ?? callerNumber}
          paid={paid}
          live={live}
        />
      </p>
      {/* By its own width: beside the page it is as narrow as on a phone. */}
      <dl className="grid grid-cols-2 gap-3 text-sm @lg:grid-cols-4">
        <div className="min-w-0">
          <dt className={FIELD_LABEL}>{say("Agent")}</dt>
          <dd className="mt-1 break-words text-ink">
            {call.agent_name ?? say("Your agent")}
          </dd>
        </div>
        <div>
          <dt className={FIELD_LABEL}>{say("Placed")}</dt>
          <dd className="mt-1 text-ink">{formatIST(call.placed_at)}</dd>
        </div>
        {call.status === "in_progress" && call.started_at ? (
          <div>
            <dt className={FIELD_LABEL}>{say("Talking for")}</dt>
            <dd className="mt-1 text-ink">
              <LiveClock since={call.started_at} />
            </dd>
          </div>
        ) : !live ? (
          <div>
            <dt className={FIELD_LABEL}>{say("Length")}</dt>
            <dd className="mt-1 tabular-nums text-ink">
              {formatDuration(call.duration_s)}
            </dd>
          </div>
        ) : null}
        {outcome ? (
          <div className="min-w-0">
            <dt className={FIELD_LABEL}>{say("How it went")}</dt>
            <dd className="mt-1 text-ink">{outcome}</dd>
          </div>
        ) : null}
      </dl>
      {call.status === "completed" ? (
        <p className="text-meta text-ink-muted">
          {call.headline ??
            say("A short summary appears here once the call has been read.")}
        </p>
      ) : null}
      {live || !link ? null : (
        <Link
          href={href(`/c/${session.orgSlug}/calls/${call.id}`)}
          className={TEXT_ACTION}
        >
          {say("Open the call")}
        </Link>
      )}
    </section>
  );
}

/** The day's other test calls, one line each, so returning to the dashboard still shows them. */
export function EarlierTestCalls({ calls }: { calls: TestCall[] }) {
  const session = useClientSession();
  const { href } = useClientRealm();
  if (calls.length === 0) return null;
  return (
    <section aria-label={say("Earlier test calls today")} className="space-y-2">
      <h3 className={FIELD_LABEL}>{say("Earlier today")}</h3>
      <ul className="divide-y divide-line">
        {calls.map((call) => (
          <li key={call.id} className="flex items-center gap-x-4 py-2 text-sm last:pb-0">
            <div className="min-w-0 flex-1">
              <span className="block break-words text-ink">
                {call.agent_name ?? say("Your agent")}
              </span>
              <span className="block text-meta text-ink-muted">
                {formatIST(call.placed_at)}
              </span>
            </div>
            <span className="text-right text-ink">
              {testCallIsLive(call)
                ? testCallState(call.status).label
                : callOutcome(call).words}
            </span>
            <span className="tabular-nums text-ink-muted">
              {formatDuration(call.duration_s)}
            </span>
            <Link
              href={href(`/c/${session.orgSlug}/calls/${call.id}`)}
              className={TEXT_ACTION}
              aria-label={say("Open the test call placed {placedAt}", { placedAt: formatIST(call.placed_at) })}
            >
              {say("Open")}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
