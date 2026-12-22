"use client";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { StatusPill } from "@/components/console/statusPill";
import { ProblemNotice } from "@/components/ui";
import { useCallServiceTest, type CallServiceTest as Found } from "@/lib/api/callService";

import { Answer } from "./Answer";

const VERDICT = {
  ready: { tone: "ok", label: "Ready for a call" },
  starting: { tone: "warn", label: "Still starting" },
  problem: { tone: "stop", label: "Would not take a call" },
} as const;

const OUR_SERVICE = {
  ok: "Let it in",
  refused: "Refused it",
  unreachable: "Did not answer it",
  unknown: "Did not say",
} as const;

/**
 * TEST THE CALL SERVICE. Primary job: *would it take a call now, and how long would the caller have
 * waited.* Starts it the way the phone company does, with no call on it.
 */
export function CallServiceTest() {
  const test = useCallServiceTest();
  const feedback = useActionFeedback(test, { errorDisplay: "inline" });
  return (
    <div className="space-y-3">
      <ActionButton
        variant="secondary-sm"
        // A tick only for a service that is ready; the words below say the rest.
        status={feedback.status === "success" && test.data?.verdict !== "ready" ? "idle" : feedback.status}
        pendingLabel="Starting it"
        successLabel="Ready"
        onClick={() => feedback.run()}
      >
        Test the call service
      </ActionButton>
      <p className="text-meta text-ink-muted">Places no call. It can take up to a minute.</p>
      {test.error != null && <ProblemNotice error={test.error} />}
      {test.data && !test.isPending && (
        <Answer at={test.submittedAt}>
          <Result found={test.data} />
        </Answer>
      )}
    </div>
  );
}

function Result({ found }: { found: Found }) {
  const verdict = VERDICT[found.verdict];
  return (
    <div className="space-y-2">
      <StatusPill tone={verdict.tone}>{verdict.label}</StatusPill>
      <p className="text-body text-ink">{found.said}</p>
      {found.awake_in_s !== null && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-meta">
          <dt className="text-ink-muted">Awake in</dt>
          <dd>
            {found.awake_in_s} {found.awake_in_s === 1 ? "second" : "seconds"}
            {found.was_resting === null ? "" : found.was_resting ? ", from rest" : ", already running"}
          </dd>
          <dt className="text-ink-muted">Our service</dt>
          <dd>{found.our_api ? OUR_SERVICE[found.our_api] : "Not asked"}</dd>
        </dl>
      )}
    </div>
  );
}
