"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Check, CheckCircle2, TriangleAlert } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { ReadFailure } from "@/components/admin/readFailure";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { PageTop } from "@/components/console/pageTop";
import { PageColumns, PageStack, Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import {
  Disclosure,
  PRIMARY_BUTTON,
  ProblemNotice,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCountOf,
} from "@/components/ui";
import { useCheckSetup } from "@/lib/api/engineSetup";
import { useEngineSwitch, type EngineSwitch, type SwitchEngine } from "@/lib/api/engineSwitch";
import { engineInSentence } from "@/lib/engineLabel";
import { useArrivalFocus } from "@/lib/useArrivalFocus";

import { SwitchDrawer } from "../SwitchDrawer";
import { EngineGone } from "./EngineGone";
import { SetupStep } from "./SetupStep";
import { TryOneAgent } from "./TryOneAgent";

const BACK = { href: "/admin/ops/engine", label: "All engines" };

/**
 * Getting one engine ready: a numbered list, each step holding the very controls that finish
 * it. Beside it, asking whether it answers and trying it with one agent; then the switch.
 *
 * The steps, what each is made of and whether it is done are the server's
 * (`ops/engine_switch.readiness`), so nothing here knows one engine from another.
 */
export function EngineSetupScreen({ name }: { name: string }) {
  const query = useEngineSwitch();
  // A read that fails keeps the page: a key half typed into a step would go with it.
  const state = query.data;
  const current = query.error === null;
  const engine = state?.engines.find((found) => found.engine === name);
  return (
    <PageStack>
      {engine && state ? (
        <>
          {!current && (
            <Panel>
              <ReadFailure error={query.error} what="We could not load the set-up steps" onRetry={() => void query.refetch()} />
            </Panel>
          )}
          <Setup engine={engine} state={state} current={current} />
        </>
      ) : (
        <>
          <PageTop back={BACK} />
          <Panel>
          {query.error !== null ? (
            <ReadFailure error={query.error} what="We could not load the set-up steps" onRetry={() => void query.refetch()} />
          ) : query.isLoading ? (
            <Skeleton rows={5} label="Loading the set-up steps" />
          ) : (
            <p className="text-body text-ink">There is no engine by this name.</p>
          )}
          </Panel>
        </>
      )}
    </PageStack>
  );
}

function Setup({
  engine,
  state,
  current,
}: {
  engine: SwitchEngine;
  state: EngineSwitch;
  /** The last read worked. "Ready" from an older one is not what anybody should switch on. */
  current: boolean;
}) {
  const settings = useAdminAccess("platform:config", "change platform configuration");
  const secrets = useAdminAccess("platform:secrets", "install or rotate credentials");
  const [switching, setSwitching] = useState(false);
  const done = engine.checks.filter((check) => check.ok).length;
  // Decided once: finishing a step must not fold it away under the hand that finished it.
  const asked = useSearchParams().get("step");
  const [firstOpen] = useState(() => asked ?? engine.checks.find((check) => !check.ok && !check.optional)?.code);
  useEffect(() => {
    if (asked !== null) goTo(asked);
  }, [asked]);
  const next = engine.checks.find((check) => !check.ok && !check.optional);
  const moving = state.run?.status === "running" || state.run?.status === "paused";
  const inUse = state.engines.find((other) => other.selected);
  // The button that opened the switch goes with it; the page's own top then says "In use".
  const { ref: top, arrive } = useArrivalFocus<HTMLParagraphElement>();
  const beside = (
    <>
      <Panel>
        <CheckNow engine={engine} />
      </Panel>
      {!engine.selected && inUse && (
        <Panel>
          <TryOneAgent engine={engine} inUse={inUse} moving={moving} />
        </Panel>
      )}
      {!engine.selected && <EngineGone engine={engine} moving={moving} />}
    </>
  );
  return (
    <>
      {/* Where the keyboard stands after the switch. Out of the flow: the page's top is drawn in the frame's own header. */}
      <p ref={top} tabIndex={-1} className="sr-only">
        {engine.selected ? `${engine.label}, in use` : engine.label}
      </p>
      <PageTop
        back={BACK}
        title={engine.label}
        status={
          <>
            {engine.selected && <StatusPill tone="ok">In use</StatusPill>}
            {engine.ready && !engine.selected ? (
              <StatusPill tone="ok">Ready</StatusPill>
            ) : (
              next && (
                <StatusPill tone={engine.selected ? "warn" : "neutral"}>
                  {`${done} of ${engine.checks.length} done`}
                </StatusPill>
              )
            )}
          </>
        }
        summary={
          <>
            {next && (
              <>
                Next: <strong>{next.label}</strong>.{" "}
              </>
            )}
            {engine.selected
              ? "What this engine runs on. A change here reaches the next call."
              : engine.agents > 0
                ? `${formatCountOf(engine.agents, "agent")} on it. A change here reaches their next call.`
                : "Nothing here changes a call until you switch to it."}
          </>
        }
        actions={
          !engine.selected && current && engine.ready ? (
            <button type="button" className={PRIMARY_BUTTON} onClick={() => setSwitching(true)}>
              Switch to {engineInSentence(engine.label)}
            </button>
          ) : (
            next && (
              <button type="button" className={PRIMARY_BUTTON} onClick={() => goTo(next.code)}>
                Go to the next step
              </button>
            )
          )
        }
      />


      {engine.checks.length === 0 ? (
        // No steps to list: the cards beside them are the page.
        beside
      ) : (
        <PageColumns side={beside}>
          <Panel>
            <ol aria-label="Set-up steps" className="divide-y divide-line">
              {engine.checks.map((check, index) => (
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
                      <SetupStep engine={engine.engine} check={check} settings={settings} secrets={secrets} />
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
      )}

      {switching && (
        <SwitchDrawer engine={engine} selected={engine.selected} onClose={() => setSwitching(false)} onSwitched={arrive} />
      )}
    </>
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
function CheckNow({ engine }: { engine: SwitchEngine }) {
  const check = useCheckSetup(engine.engine);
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
