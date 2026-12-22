"use client";

import { useState } from "react";

import { useMutation, useQuery, useQueryClient, type Query } from "@tanstack/react-query";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { Section, TEXT_ACTION_SM } from "@/components/console/section";
import { ProblemNotice, Skeleton, formatDuration } from "@/components/ui";
import { apiRequest, type Session } from "@/lib/api/client";
import { untilRefused } from "@/lib/api/queryRetry";
import type { components } from "@/lib/api/schema";
import { useLook } from "@/lib/look";
import { formatINRExact } from "@/lib/numberDisplay";

/**
 * This call's recording heard once more, beside its transcript: how an operator judges the speech
 * service on a real caller. The API answers it to nobody else, and names who heard each side.
 */

export const HEARING_TITLE = "Second hearing";
const EVERY_MS = 5_000;

type Hearing = components["schemas"]["CallHearingOut"];
type Words = components["schemas"]["CallHearingWordsOut"];
type Side = components["schemas"]["HeardSideOut"];
type Part = components["schemas"]["HeardPartOut"];

const WHY_NOT: Record<NonNullable<Hearing["why_not"]>, string> = {
  account_not_saved: "Save the speech account's keys in Ops first.",
  account_not_allowed: "Add this account to the hearing test list in Ops first.",
  no_price: "Enter what a minute of this hearing costs in Ops first.",
  no_recording: "This call has no recording to hear.",
  other_engine: "Only calls on our own call service can be heard again.",
};

const FAILED: Record<NonNullable<Hearing["failure"]>, string> = {
  busy: "The speech service was full.",
  no_credit: "The speech account is out of credit.",
  account_refused: "The speech service refused our account. Check its keys in Ops.",
  request_refused: "The speech service refused this recording.",
  provider_failed: "The speech service had a fault.",
  not_reached: "The speech service could not be reached.",
  no_answer: "The speech service never answered. It may still have charged for it.",
  not_sent: "Our queue did not send it in time.",
  unreadable: "The answer could not be read.",
  recording_gone: "The recording is no longer kept.",
  no_public_address: "The speech service cannot reach our recording store.",
  switched_off: "It was switched off for this account before it was sent.",
};

/** Two columns once there is room for them; on a phone one hearing is under the other. */
const COLUMNS = "grid gap-x-6 gap-y-1 @md:grid-cols-2";

function Heard({ label, parts }: { label: string; parts: Part[] }) {
  return (
    <div className="min-w-0">
      <p className="text-meta text-ink-muted @md:sr-only">{label}</p>
      <p className="text-body text-ink [overflow-wrap:anywhere]">
        {parts.length === 0 && <span className="text-ink-muted">Nothing</span>}
        {parts.map((part, index) => (
          <span key={index}>
            {index > 0 && " "}
            {part.same ? (
              part.text
            ) : (
              <mark className="rounded-sm bg-warn-soft text-ink underline decoration-warn decoration-2 underline-offset-4">
                {part.text}
              </mark>
            )}
          </span>
        ))}
      </p>
    </div>
  );
}

function Rows({ side, label, names }: { side: Side; label: string; names: [string, string] }) {
  if (side.rows.length === 0) return <p className="text-body text-ink-muted">Nothing was said.</p>;
  return (
    <div className="@container">
      <div aria-hidden="true" className={`${COLUMNS} mb-1 hidden text-meta text-ink-muted @md:grid`}>
        <span>{names[0]}</span>
        <span>{names[1]}</span>
      </div>
      <ol aria-label={label} className="divide-y divide-line">
        {side.rows.map((row, index) => (
          <li key={index} className="py-2.5">
            {row.start_ms !== null && (
              <span className="text-meta tabular-nums text-ink-muted">
                {formatDuration(Math.floor(row.start_ms / 1000))}
              </span>
            )}
            <div className={COLUMNS}>
              <Heard label={names[0]} parts={row.transcript} />
              <Heard label={names[1]} parts={row.second} />
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Compared({ words, held }: { words: Words; held: Hearing }) {
  const [agent, setAgent] = useState(false);
  const { caller } = words;
  const live = held.transcript_by.join(", then ");
  const second = `${held.second_by}, from the recording`;
  return (
    <div className="space-y-3">
      <p className="text-body text-ink">
        {caller.words === 0
          ? "The transcript has no words from the caller."
          : `${caller.same} of the caller's ${caller.words} words are the same in both.`}
      </p>
      <p className="text-meta text-ink-muted">
        Differences are <mark className="bg-warn-soft text-ink underline decoration-warn decoration-2 underline-offset-4">underlined</mark>.
      </p>
      {held.transcript_by.length === 0 && (
        <p className="text-meta text-ink-muted">The call does not say who heard it.</p>
      )}
      {held.transcript_by.includes(held.second_by) && (
        <p className="text-meta text-ink-muted">
          {held.second_by} heard {held.transcript_by.length > 1 ? "part of the" : "the"} call too, so
          both sides can hold the same mistake.
        </p>
      )}
      <Rows
        side={caller}
        label="The caller, heard twice"
        names={[live ? `${live}, on the call` : "On the call", second]}
      />
      <button type="button" className={`${TEXT_ACTION_SM} -mx-2`} aria-expanded={agent} onClick={() => setAgent(!agent)}>
        {agent ? "Hide the agent's side" : "Show the agent's side"}
      </button>
      {agent && (
        <Rows side={words.agent} label="The agent" names={["What it was given to say", second]} />
      )}
    </div>
  );
}

export function CallHearingCard({ session, callId }: { session: Session; callId: string }) {
  const look = useLook();
  const queries = useQueryClient();
  const path = `/v1/calls/${callId}/hearing`;
  const hearing = useQuery({
    queryKey: ["call-hearing", session.orgSlug, callId],
    queryFn: () => apiRequest<Hearing>(session, path),
    refetchInterval: untilRefused((query: Query<Hearing>) =>
      query.state.data?.state === "waiting" ? EVERY_MS : false,
    ),
  });
  const ask = useMutation({
    mutationFn: () => apiRequest<Hearing>(session, path, { method: "POST" }),
    onSuccess: (now) => queries.setQueryData(["call-hearing", session.orgSlug, callId], now),
  });
  const asking = useActionFeedback(ask, { errorDisplay: "inline" });
  // A mutation, because every opening is written to the audit log and hiding must drop the words.
  const words = useMutation({ mutationFn: () => apiRequest<Words>(session, `${path}/words`) });
  const opening = useActionFeedback(words, { errorDisplay: "inline" });
  const held = hearing.data;

  return (
    <Section
      title={HEARING_TITLE}
      panel={Boolean(look)}
      info="The recording is heard once more, so you can compare it with the transcript. We pay for it; the client never sees it."
      action={
        held?.state === "heard" ? (
          <ActionButton
            variant="secondary-sm"
            status={opening.status}
            pendingLabel="Opening…"
            successLabel="Compare"
            aria-haspopup="dialog"
            onClick={() => opening.run()}
          >
            Compare
          </ActionButton>
        ) : undefined
      }
    >
      {hearing.error && !held ? (
        <ProblemNotice what="The second hearing did not load." error={hearing.error} onRetry={() => void hearing.refetch()} />
      ) : !held ? (
        <Skeleton rows={1} />
      ) : held.state === "waiting" ? (
        <p role="status" className="text-body text-ink-muted">
          Listening. A long call can take a few minutes.
        </p>
      ) : held.state === "heard" ? (
        words.error ? (
          <ProblemNotice what="The words did not open." error={words.error} onRetry={() => opening.run()} />
        ) : (
          <p className="text-body text-ink-muted">Heard. Shows the full words of the call.</p>
        )
      ) : (
        <div className="space-y-3">
          {held.failure && <p className="text-body text-danger">{FAILED[held.failure]}</p>}
          {held.why_not ? (
            <p className="text-body text-ink-muted">{WHY_NOT[held.why_not]}</p>
          ) : (
            <>
              <p className="text-body text-ink-muted">
                Costs us about {formatINRExact(held.cost_inr)}.
              </p>
              <ActionButton
                variant="secondary-sm"
                status={asking.status}
                pendingLabel="Sending…"
                successLabel="Sent"
                onClick={() => asking.run()}
              >
                Hear it again
              </ActionButton>
            </>
          )}
          {ask.error && <ProblemNotice error={ask.error} />}
        </div>
      )}
      {/* Beside the page, because the card's column is too narrow for two hearings. */}
      <Drawer open={Boolean(words.data)} onClose={() => words.reset()} title={HEARING_TITLE} width="lg">
        {words.data && held && <Compared words={words.data} held={held} />}
      </Drawer>
    </Section>
  );
}
