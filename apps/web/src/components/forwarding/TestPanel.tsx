"use client";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { StatusPill } from "@/components/console/statusPill";
import { Disclosure, NoticeBox, ProblemNotice, formatIST } from "@/components/ui";
import { Why } from "@/components/why";
import type { Session } from "@/lib/api/client";
import { testRunning, useForwarding, useLineTests, useRunTest, type ForwardedLine } from "@/lib/api/forwarding";

import { CALLER_ID_COPY, CONCURRENCY_COPY, FINDING_WHY, OUTCOME_COPY, selfChecks } from "./copy";

/**
 * THE VERIFICATION CALL for one number: run it, watch it, read what it found.
 *
 * We ring the business's own number from our side; through its forward it should reach the
 * business's WHYB Voice number. It records whether it arrived, whose number the network
 * showed, and (when two can be placed) whether two calls at once both got through. The
 * call is ours to pay for. The button is full width on a phone.
 */
export function TestPanel({
  session,
  line,
  allowed,
  available,
  primary = false,
  factsAbove = false,
}: {
  session: Session;
  line: ForwardedLine;
  allowed: boolean;
  available: boolean;
  /** The screen's one primary action (the guide's last step), or a secondary one. */
  primary?: boolean;
  /** The line's state and its findings already stand above this, so only the last test's own
   *  sentence and time are said here. */
  factsAbove?: boolean;
}) {
  const tests = useLineTests(session, line.id);
  // The server refuses a test nobody would answer. Unread, nothing is claimed.
  const numbers = useForwarding(session).data?.whyb_numbers;
  const nobodyAnswers = numbers?.some((number) => number.id === line.whyb_number_id && !number.answering) ?? false;
  const run = useRunTest(session, line.id);
  // A refusal is said above the button; the result is the panel's own status line.
  const runFeedback = useActionFeedback(run, { errorDisplay: "inline" });
  const latest = tests.data?.[0];
  const running = testRunning(latest) || run.isPending;
  // The last settled result stays, faded, while the next test runs, so the button does not move
  // under the finger. A line changed since is "Not tested": its old result says nothing.
  const settled = factsAbove && line.status === "untested" ? undefined : tests.data?.find((test) => test.outcome);
  const outcome = settled?.outcome ? OUTCOME_COPY[settled.outcome] : null;
  const checks = selfChecks(line.line_kind, line.mode);

  return (
    <div className="space-y-3">
      {available ? (
        <p className="text-body text-ink-muted">We ring your number. Don&apos;t answer it.</p>
      ) : (
        <NoticeBox tone="neutral" title="Test calls are not available yet." role="status">
          Set up call forwarding now. You can test it later.
        </NoticeBox>
      )}
      {tests.error != null && (
        <ProblemNotice what="Your last test did not load." error={tests.error} onRetry={() => void tests.refetch()} />
      )}
      {running && (
        <p role="status" className="text-body text-ink">
          Testing. This takes about two minutes.
        </p>
      )}
      {settled && outcome && (
        <div role={running ? undefined : "status"} className={`space-y-1 ${running ? "opacity-60" : ""}`}>
          <div className="flex flex-wrap items-center gap-2">
            {factsAbove ? (
              <p className="text-body text-ink">{outcome.text}</p>
            ) : (
              <StatusPill tone={outcome.tone}>{settled.outcome === "arrived" ? "Working" : "Not working"}</StatusPill>
            )}
            <span className="text-meta text-ink-muted">{formatIST(settled.settled_at ?? settled.created_at)}</span>
          </div>
          {!factsAbove && (
            <>
              <p className="text-body text-ink">{outcome.text}</p>
              {settled.caller_id_finding && (
                <Finding text={CALLER_ID_COPY[settled.caller_id_finding]} why={FINDING_WHY[settled.caller_id_finding]} />
              )}
              {settled.concurrency_finding && settled.outcome === "arrived" && (
                <Finding text={CONCURRENCY_COPY[settled.concurrency_finding]} why={FINDING_WHY[settled.concurrency_finding]} />
              )}
            </>
          )}
        </div>
      )}
      {available && checks.length > 0 && (
        <Disclosure title="Things to try with the test" variant="inline" headingLevel={3}>
          <ul className="list-disc space-y-1 pl-5 text-body text-ink-muted">
            {checks.map((check) => (
              <li key={check}>{check}</li>
            ))}
          </ul>
        </Disclosure>
      )}
      {run.error != null && !testRunning(latest) && <ProblemNotice error={run.error} />}
      {/* Busy for the whole test, not only the request that starts it: the call takes
          about two minutes and a second press would ring the number twice. */}
      {available && (
        <ActionButton
          variant={primary ? "primary" : "secondary"}
          className="w-full sm:w-auto"
          status={running ? "pending" : runFeedback.status}
          pendingLabel="Testing…"
          successLabel="Started"
          disabled={!allowed}
          waitingFor={allowed && !running && nobodyAnswers ? "Switch your agent on first." : null}
          onClick={() => runFeedback.run()}
        >
          {latest ? "Test again" : "Test it now"}
        </ActionButton>
      )}
    </div>
  );
}

/** One finding of the test: a short line, and its reason behind a tap when it has one. */
export function Finding({ text, why }: { text: string; why: string | undefined }) {
  return (
    <span className="block text-body text-ink-muted">
      {text}
      {why ? (
        <>
          {" "}
          <Why inline>{why}</Why>
        </>
      ) : null}
    </span>
  );
}
