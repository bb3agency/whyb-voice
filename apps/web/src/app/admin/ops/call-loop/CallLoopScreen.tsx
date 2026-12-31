"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AudioLines, Check, CheckCircle2, TriangleAlert } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { ReadFailure, Refused } from "@/components/admin/readFailure";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { PageColumns, PageStack, Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import {
  Disclosure,
  NoticeBox,
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatIST,
} from "@/components/ui";
import { CALL_LOOP, useCheckSetup, useEngineSetup, type EngineSetup } from "@/lib/api/engineSetup";

import { SetupStep } from "./SetupStep";

/** The step that says where calls run and moves them. */
const WHERE = "stream_address";

/**
 * Our call loop: whether it answers, and a numbered list of what it runs on, each step holding the
 * very controls that finish it. Beside it, asking each account whether it answers.
 *
 * The steps, what each is made of and whether it is done are the server's
 * (`ops/engine_setup.readiness`).
 */
export function CallLoopScreen() {
  const query = useEngineSetup();
  const access = useAdminAccess("platform:config", "change the call loop");
  // A read that fails keeps the page: a key half typed into a step would go with it.
  const loop = query.data;
  if (access.refused) {
    return (
      <PageStack>
        <CampaignTop list />
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      </PageStack>
    );
  }
  return (
    <PageStack>
      <CampaignTop list />
      {query.error !== null && (
        <Panel>
          <ReadFailure error={query.error} what="The call loop did not load." onRetry={() => void query.refetch()} />
        </Panel>
      )}
      {query.isLoading ? (
        <Panel>
          <Skeleton rows={5} label="Loading the call loop" />
        </Panel>
      ) : (
        loop !== undefined && <Loop loop={loop} current={query.error === null} />
      )}
    </PageStack>
  );
}

function Loop({
  loop,
  current,
}: {
  loop: EngineSetup;
  /** The last read worked. An older one does not say that it answers now. */
  current: boolean;
}) {
  const settings = useAdminAccess("platform:config", "change platform configuration");
  const secrets = useAdminAccess("platform:secrets", "install or rotate credentials");
  // Decided once: finishing a step must not fold it away under the hand that finished it.
  const asked = useSearchParams().get("step");
  const [firstOpen] = useState(() => asked ?? loop.checks.find((check) => !check.ok && !check.optional)?.code);
  useEffect(() => {
    if (asked !== null) goTo(asked);
  }, [asked]);
  const next = loop.checks.find((check) => !check.ok && !check.optional);
  return (
    <>
      <Panel>
        <Standing loop={loop} current={current} next={next} />
      </Panel>
      <PageColumns
        side={
          <Panel>
            <CheckNow />
          </Panel>
        }
      >
        <Panel>
          <ol aria-label="What the call loop runs on" className="divide-y divide-line">
            {loop.checks.map((check, index) => (
              <li
                key={check.code}
                id={stepId(check.code)}
                className="relative scroll-mt-4 first:-mt-3.5 last:-mb-3.5"
              >
                <StepMark number={index + 1} done={check.ok} />
                <Disclosure
                  variant="row"
                  title={check.label}
                  subtitle={check.ok ? undefined : check.missing}
                  status={
                    <span className="flex items-center gap-x-3">
                      {/* One width each, so the marks and the buttons stand in two columns. */}
                      <span className="flex sm:w-20">
                        <StatusPill tone={check.ok ? "ok" : check.optional ? "neutral" : "warn"}>
                          {check.ok ? "Done" : check.optional ? "Optional" : "To do"}
                        </StatusPill>
                      </span>
                      <span
                        aria-hidden
                        className={`${SECONDARY_BUTTON_SM} pointer-events-none w-[4.75rem] justify-center max-sm:hidden`}
                      >
                        <span className="group-open:hidden">{check.ok ? "Open" : "Set up"}</span>
                        <span className="hidden group-open:inline">Close</span>
                      </span>
                    </span>
                  }
                  className={STEP_ROW}
                  defaultOpen={check.code === firstOpen}
                >
                  <div className="space-y-5">
                    <SetupStep engine={CALL_LOOP} check={check} settings={settings} secrets={secrets} />
                    {check.ok && next && (
                      <button type="button" className={SECONDARY_BUTTON} onClick={() => goTo(next.code)}>
                        Next: {next.label}
                      </button>
                    )}
                  </div>
                </Disclosure>
              </li>
            ))}
          </ol>
        </Panel>
      </PageColumns>
    </>
  );
}

/** Whether it takes calls now, and what is left to do. */
function Standing({
  loop,
  current,
  next,
}: {
  loop: EngineSetup;
  current: boolean;
  next: EngineSetup["checks"][number] | undefined;
}) {
  return (
    <section aria-labelledby="call-loop" className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-3">
        <span
          aria-hidden
          data-place="green"
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-(--place-tint) text-(--place)"
        >
          <AudioLines className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1 basis-52">
          <h2 id="call-loop" className="text-heading text-ink">
            {loop.label}
          </h2>
          <p className="text-body text-ink-muted">
            {!loop.selected
              ? "This server runs the practice engine, so nothing here changes a call."
              : loop.held
                ? "Holds every call."
                : next
                  ? `${loop.checks.filter((check) => check.ok).length} of ${loop.checks.length} done. Next: ${next.label}.`
                  : "Takes every call. A change here reaches the next one."}
          </p>
        </div>
        {current && loop.selected && (
          <StatusPill tone={loop.held ? "stop" : "ok"}>{loop.held ? "Not answering" : "Answering"}</StatusPill>
        )}
        {next && (
          <button type="button" className={PRIMARY_BUTTON_SM} onClick={() => goTo(next.code)}>
            Go to the next step
          </button>
        )}
      </div>
      {current && loop.held && (
        <NoticeBox
          tone="stop"
          title={`${loop.label} is not answering${loop.held_since ? ` since ${formatIST(loop.held_since)}` : ""}`}
          action={
            <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => goTo(WHERE)}>
              See where calls run
            </button>
          }
        >
          <p className="mt-1">Outgoing calls wait and start again by themselves.</p>
        </NoticeBox>
      )}
    </section>
  );
}

/**
 * A step's row. Its number stands at the left edge. From `sm` the button at the end says what a
 * press does, so the kit's arrow is drawn on a phone only, which has no room for a button. An open
 * step's content starts 12px under its row and ends 20px above the next, whatever the first and
 * last thing in it are.
 */
const STEP_ROW =
  "[&>summary]:-mx-2 [&>summary]:pr-2! [&>summary]:pl-10! sm:[&>summary]:pl-11! sm:[&>summary>svg]:hidden [&>div]:px-0! [&>div]:pt-3! [&>div]:pb-5! sm:[&>div]:pl-9!";

/** The step's number, or a tick once it is done, level with its title. The word beside it says the same. */
function StepMark({ number, done }: { number: number; done: boolean }) {
  return (
    <span
      aria-hidden
      className={`pointer-events-none absolute left-0 top-3 sm:top-[19px] sm:touch:top-6 grid size-6 place-items-center rounded-full text-meta font-semibold tabular-nums ${
        done ? "bg-brand-strong text-white" : "border-[1.5px] border-ink/25 text-ink"
      }`}
    >
      {done ? <Check className="size-3.5" strokeWidth={3} /> : number}
    </span>
  );
}

/** Opens a step, even one the reader has folded away, and puts them on it. */
function goTo(code: string): void {
  const details = document.getElementById(stepId(code))?.querySelector("details");
  if (!details) return;
  details.open = true;
  details.scrollIntoView?.({ block: "start" });
  details.querySelector("summary")?.focus({ preventScroll: true });
}

function stepId(code: string): string {
  return `step-${code}`;
}

/** Saved is not the same as working: this asks each account, now. */
function CheckNow() {
  const check = useCheckSetup(CALL_LOOP);
  const feedback = useActionFeedback(check, { errorDisplay: "inline" });
  // The answers come over the button, and are brought into view: on a phone this card is the last
  // on the page and what it said would stand under the window's edge.
  const said = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (check.data !== undefined || check.error !== null) said.current?.scrollIntoView?.({ block: "nearest" });
  }, [check.data, check.error]);
  return (
    <section className="space-y-3" aria-labelledby="engine-check">
      <div>
        <h2 id="engine-check" className="text-heading text-ink">
          Does it answer?
        </h2>
        <p className="mt-0.5 text-body text-ink-muted">Asks each account now. No call is placed.</p>
      </div>
      <div ref={said} className="scroll-m-20 empty:hidden">
        {check.error !== null && (
          <ProblemNotice error={check.error} what="The accounts were not asked" />
        )}
        {check.data && (
          <ul role="status" className="divide-y divide-line">
            {check.data.results.map((result) => (
              <li key={result.label} className="flex items-start gap-2.5 py-3 text-body first:pt-0">
                {result.ok ? (
                  <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-brand-strong" />
                ) : (
                  <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
                )}
                <span className="min-w-0 text-ink-muted [overflow-wrap:anywhere]">
                  <span className="font-semibold text-ink">{result.label}.</span> {result.said}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ActionButton
        variant="secondary"
        status={feedback.status}
        pendingLabel="Asking…"
        successLabel="Asked"
        onClick={() => feedback.run()}
      >
        {check.data ? "Check again" : "Check now"}
      </ActionButton>
    </section>
  );
}
