"use client";

import Link from "next/link";
import { useRef } from "react";
import { ArrowRight, PencilLine, PhoneCall } from "lucide-react";

import type { CallAudioPlayerHandle } from "@/components/callAudioPlayer";
import { useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { Disclosure, PRIMARY_BUTTON, ProblemNotice, Skeleton, formatDuration } from "@/components/ui";
import type { Agent } from "@/lib/api/agents";
import type { CallDetail, CallSummary } from "@/lib/api/client";
import { useCall } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { workHref, type FirstWork } from "@/lib/firstAgent";
import { lookup } from "@/lib/lookup";

import { RecordingCard } from "../../calls/[callId]/RecordingCard";
import { useRecordingLink } from "../../calls/[callId]/transcriptAccess";
import { TestCallTranscript } from "../../TestCallTranscript";
import { CaughtCard } from "./CaughtCard";
import { CallStage } from "./LiveStage";
import { MeetSheet } from "./MeetSheet";
import { HowTheCallGoes } from "./SaysAndTry";
import { FIRST } from "../../_ui/copy";

export { TeamStep, goLiveSteps } from "./TeamStep";

/** A call that did not connect has nothing to show; it is called again instead. */
const NOT_CONNECTED: Record<string, string> = {
  no_answer: "You didn't pick up, so it couldn't talk to you.",
  busy: "Your line was busy.",
  failed: "The call didn't connect.",
  voicemail: "It reached your voicemail.",
};

/**
 * AFTER THE CALL (D-855): the reward, then the next step.
 *
 * The call reads down the white half: what happened, how it began in its own words, the recording,
 * the whole conversation behind a fold, then a quiet way to change it. The lead it left stands on the
 * tinted half, and on a phone it comes first, in the one column. (An earlier two-column version was
 * "so messy", founder, 25 Oct 2026: both columns were prose and controls. Here one side is one card.)
 * The step's one action is "Next: go live", with "Call me again" beside it.
 */
export function ResultStep({
  agent,
  work,
  call,
  onCallAgain,
  onNext,
}: {
  agent: Agent;
  work: FirstWork;
  call: CallSummary;
  onCallAgain: () => void;
  onNext: () => void;
}) {
  const { session, href } = useClientRealm();
  const detail = useCall(session, call.id);
  const scriptHref = href(workHref(session.orgSlug, work));
  const missed = lookup(NOT_CONNECTED, call.status);

  if (missed) {
    return (
      <MeetSheet
        title="The call didn't reach you"
        onBack={onCallAgain}
        sideLabel="Your test call"
        side={
          <CallStage
            phase="missed"
            agentId={agent.id}
            name={agent.name}
            title={missed}
            detail="Check your phone is on and has signal."
            actions={
              <button type="button" className={PRIMARY_BUTTON} onClick={onCallAgain}>
                <PhoneCall aria-hidden className="h-4 w-4" />
                Call me again
              </button>
            }
          />
        }
      >
        <HowTheCallGoes work={work} lang={agent.language_primary} />
      </MeetSheet>
    );
  }

  const transcript = <TestCallTranscript callId={call.id} />;

  return (
    <MeetSheet
      title={`That was ${agent.name}'s first call`}
      hint={FIRST.resultHint(call.duration_s === null ? null : formatDuration(call.duration_s))}
      onBack={onCallAgain}
      primary={
        <>
          Next: go live
          <ArrowRight aria-hidden className="h-4 w-4" />
        </>
      }
      onSubmit={onNext}
      aside={
        <button type="button" className={TEXT_ACTION} onClick={onCallAgain}>
          <PhoneCall aria-hidden className="h-4 w-4" />
          Call me again
        </button>
      }
      sideLabel="What the call left"
      side={detail.isError && !detail.data ? null : <CaughtCard detail={detail.data} />}
    >
      {detail.isPending ? (
        <Skeleton rows={4} label="Reading your call" />
      ) : detail.isError ? (
        <ProblemNotice what="Your call did not load." error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <>
          {detail.data.summary ? (
            <section aria-labelledby="first-call-summary">
              <h3 id="first-call-summary" className="sr-only">
                In short
              </h3>
              <p className="max-w-prose text-pretty text-[1.125rem] leading-relaxed text-ink">{detail.data.summary}</p>
            </section>
          ) : detail.data.summary_state === "pending" ? (
            <p role="status" className="text-meta text-ink-muted">
              <span className="text-shimmer">Reading your call…</span> The summary and what it caught appear here in a
              moment.
            </p>
          ) : null}
          <HowItBegan turns={detail.data.transcript ?? []} />
          {detail.data.has_recording ? (
            <Recording callId={call.id} durationS={detail.data.duration_s ?? null} moments={detail.data.moments} />
          ) : null}
          {(detail.data.transcript ?? []).length > 0 ? (
            // The summary and the details above are what an owner needs now; the word-for-word
            // read is there for whoever wants it.
            <Disclosure
              variant="inline"
              headingLevel={3}
              title="Read the whole conversation"
              subtitle="Word for word, with personal details hidden."
              className="border-t border-t-line"
            >
              {transcript}
            </Disclosure>
          ) : (
            transcript
          )}
          <ChangeIt
            scriptHref={scriptHref}
            speakHref={href(`/c/${session.orgSlug}/knowledge?tab=training`)}
            callHref={href(`/c/${session.orgSlug}/calls/${call.id}`)}
          />
        </>
      )}
    </MeetSheet>
  );
}

/** How many lines of the call are shown before the fold: the opening, the ask and the answer. */
const BEGAN_TURNS = 3;

/** The call's first lines as they were said, from the same read as the whole conversation, which
 *  hides personal details. */
function HowItBegan({ turns }: { turns: NonNullable<CallDetail["transcript"]> }) {
  const shown = turns.slice(0, BEGAN_TURNS);
  if (shown.length === 0) return null;
  return (
    <section aria-labelledby="first-call-began">
      <h3 id="first-call-began" className="text-heading text-ink">
        How it began
      </h3>
      <ol className="mt-3 space-y-2.5">
        {shown.map((turn) => {
          const agent = turn.speaker === "agent";
          return (
            <li
              key={turn.idx}
              lang={turn.lang ?? undefined}
              className={`w-fit max-w-[88%] rounded-xl px-4 py-2.5 text-body leading-relaxed text-ink [overflow-wrap:anywhere] ${
                agent ? "rounded-tl-sm bg-brand-soft" : "ml-auto rounded-br-sm bg-surface-muted"
              }`}
            >
              <span lang="en" className="sr-only">
                {agent ? "Agent: " : "You: "}
              </span>
              {turn.text}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Recording({
  callId,
  durationS,
  moments,
}: {
  callId: string;
  durationS: number | null;
  moments: NonNullable<ReturnType<typeof useCall>["data"]>["moments"];
}) {
  const { session } = useClientRealm();
  const recording = useRecordingLink(session, callId);
  // The card shows its own pending face and the refusal under its button.
  useActionFeedback(recording, { errorDisplay: "inline-only" });
  const player = useRef<CallAudioPlayerHandle>(null);
  return (
    <RecordingCard
      recording={recording}
      playerRef={player}
      onTimeUpdate={() => undefined}
      durationS={durationS}
      moments={moments}
    />
  );
}

/**
 * The quiet ways to change it, after the reward and before the next step (Phase 3b): what this
 * work says, on the line's or the campaign's own page; and folded, because few need them now,
 * how every agent speaks and this call kept as a practice test.
 */
function ChangeIt({ scriptHref, speakHref, callHref }: { scriptHref: string; speakHref: string; callHref: string }) {
  return (
    <section aria-labelledby="first-call-change" className="space-y-3 pt-2">
      <div>
        <h3 id="first-call-change" className="text-heading text-ink">
          Want it to say something different?
        </h3>
        <p className="mt-1 text-meta text-ink-muted">What it says is written for this job.</p>
      </div>
      <Link href={scriptHref} className={TEXT_ACTION}>
        <PencilLine aria-hidden className="h-4 w-4" />
        Change what it says
      </Link>
      <Disclosure variant="inline" headingLevel={4} title="More ways to change it">
        <ul className="space-y-3">
          <li>
            <Link href={speakHref} className={TEXT_ACTION}>
              Company training
            </Link>
            <p className="text-meta text-ink-muted">How all your agents speak.</p>
          </li>
          <li>
            <Link href={callHref} className={TEXT_ACTION}>
              Open this call
            </Link>
            <p className="text-meta text-ink-muted">Everything we kept from it.</p>
          </li>
        </ul>
      </Disclosure>
    </section>
  );
}
