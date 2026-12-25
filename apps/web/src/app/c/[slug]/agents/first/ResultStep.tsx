"use client";

import Link from "next/link";
import { useRef } from "react";
import { PencilLine, Phone, PhoneCall } from "lucide-react";

import { PART } from "@/components/onboarding/stage";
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
import { AGENT_SAYS, CALLER_SAYS, CallCard, CardBox, CardFoot } from "@/components/onboarding/callCard";

import { RecordingCard } from "../../calls/[callId]/RecordingCard";
import { useRecordingLink } from "../../calls/[callId]/transcriptAccess";
import { TestCallTranscript } from "../../TestCallTranscript";
import { CaughtCard } from "./CaughtCard";
import { CallStage } from "./LiveStage";
import { MeetStep } from "./MeetStep";
import { HowTheCallGoes } from "./SaysAndTry";
import { VoiceBars } from "./VoiceBars";
import { FIRST } from "../../_ui/copy";

export { TeamStep, goLiveSteps } from "./TeamStep";

/** A call that did not connect has nothing to show; it is called again instead. */
const NOT_CONNECTED: Record<string, string> = {
  no_answer: "You didn't pick up, so it could not talk to you.",
  busy: "Your line was busy.",
  failed: "The call didn't connect.",
  voicemail: "It reached your voicemail.",
};

/**
 * AFTER THE CALL (D-855): the reward, then the next step.
 *
 * The call itself is on the light, as it ended: how it began, in its own words, and what came of it.
 * Beside it, what it caught comes first, then the recording and the whole conversation behind a fold,
 * then a quiet way to change it. One column (an earlier two-column version was "so messy", founder,
 * 25 Oct 2026: both columns were prose and controls).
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
      <MeetStep
        title="The call didn't reach you"
        onBack={onCallAgain}
        side={
          <CardBox>
            <div className="px-5 pb-5">
              <CallStage
                phase="missed"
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
            </div>
          </CardBox>
        }
      >
        <HowTheCallGoes work={work} lang={agent.language_primary} />
      </MeetStep>
    );
  }

  const transcript = <TestCallTranscript callId={call.id} />;
  const length = call.duration_s === null ? null : formatDuration(call.duration_s);
  const outcome = detail.data?.business_outcome_label ?? null;

  return (
    <MeetStep
      title={`That was ${agent.name}'s first call`}
      hint={FIRST.resultHint(length)}
      onBack={onCallAgain}
      primary="Next: go live"
      onSubmit={onNext}
      aside={
        <button type="button" className={TEXT_ACTION} onClick={onCallAgain}>
          Call me again
        </button>
      }
      side={
        <CallCard
          name={agent.name}
          status="Call ended"
          right={length}
          strip={<VoiceBars bars={60} className="h-10" />}
          foot={
            outcome ? (
              <CardFoot done title={outcome}>
                From your test call
              </CardFoot>
            ) : (
              <CardFoot icon={<Phone />} title="Your test call" />
            )
          }
        >
          {detail.data ? (
            <HowItBegan turns={detail.data.transcript ?? []} />
          ) : detail.isError ? null : (
            <Skeleton rows={3} label="Loading what was said" />
          )}
        </CallCard>
      }
    >
      {detail.isPending ? (
        <Skeleton rows={4} label="Loading your call" />
      ) : detail.isError ? (
        <ProblemNotice what="Your call did not load." error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <>
          {detail.data.summary ? (
            <section aria-labelledby="first-call-summary">
              <h3 id="first-call-summary" className="sr-only">
                In short
              </h3>
              <p className="text-pretty text-lg leading-7 text-ink">{detail.data.summary}</p>
            </section>
          ) : detail.data.summary_state === "pending" ? (
            <p role="status" className="text-meta text-ink-muted">
              <span className="text-shimmer">Loading your call…</span> The summary and what it caught appear here in a
              moment.
            </p>
          ) : null}
          <CaughtCard detail={detail.data} />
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
    </MeetStep>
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
      <h3 id="first-call-began" className="sr-only">
        How it began
      </h3>
      <ol className="flex flex-col gap-2">
        {shown.map((turn) => {
          const agent = turn.speaker === "agent";
          return (
            <li key={turn.idx} lang={turn.lang ?? undefined} className={agent ? AGENT_SAYS : CALLER_SAYS}>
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
    <section aria-labelledby="first-call-change" className="space-y-3">
      <div>
        <h3 id="first-call-change" className={PART}>
          Want it to say something different?
        </h3>
        <p className="text-base leading-6 text-ink-muted">What it says is written for this job.</p>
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
              Open the call
            </Link>
            <p className="text-meta text-ink-muted">Everything we kept from it.</p>
          </li>
        </ul>
      </Disclosure>
    </section>
  );
}
