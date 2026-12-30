"use client";

import { useRef, useState, type ReactNode } from "react";
import { Clock } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { Section } from "@/components/console/section";
import {
  Disclosure,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatCountOf,
  formatIST,
} from "@/components/ui";
import { Drawer } from "@/components/console/drawer";
import { useAdminAccess } from "@/app/admin/access";
import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { useLanded } from "@/app/admin/useLanded";
import { useToast } from "@/components/arc/toast";
import { adminSession } from "@/lib/api/admin";
import {
  trialStatusLabel,
  useEndTrial,
  useStartTrial,
  useTenantTrial,
  type TrialStatus,
} from "@/lib/api/trials";

import { usePaidStatus } from "@/lib/api/paidStatus";
import { formatISTDayShort } from "@/lib/istTime";

import { ClientRow, RowParts } from "../clientRows";
import { CostBreakdownList, costSoFar, unpricedLine } from "../CostBreakdownList";
import { ROW } from "../tenantSections";

import { EndTrialForm } from "./EndTrialForm";
import { StartTrialForm } from "./StartTrialForm";
import { TrialTestCall } from "./TrialTestCall";

/**
 * TRIAL PERIODS, on the screen an operator is already on when the question comes up.
 *
 * Since D-551 an empty wallet stops a client's agents ANSWERING as well as dialling, so "this
 * new client has no credit and their phone has gone quiet" is a wallet question whose two
 * answers are "record their payment" and "put them on a trial" (D-577).
 *
 * The state is foreground (on us until when, and what it has cost us — there is no spend
 * ceiling, so that figure is the visibility that makes the choice survivable); the forms open
 * in a drawer, where each keeps its blast radius above its button. A trial is a BILLING state
 * and nothing else: the start form says what it does NOT suspend.
 *
 * Every new account starts with the platform's new-account trial (D-853); starting one
 * here while a trial runs REPLACES it with the terms typed, counted from that moment.
 *
 * Three exclusive branches: loading is a `Skeleton`; a failed read is a `ProblemNotice` and
 * offers no control (a failed read is not "they never had one", and the difference decides
 * whether an operator opens a second trial over a live one); "never given a trial" is stated
 * only because the server answered `null`.
 */
export function TrialRow({
  tenantId,
  clientName,
}: {
  tenantId: string;
  clientName: string;
}) {
  const trial = useTenantTrial(adminSession(), tenantId);
  const start = useStartTrial(adminSession(), tenantId);
  const end = useEndTrial(adminSession(), tenantId);
  const paid = usePaidStatus(adminSession(), tenantId).data?.paid ?? null;
  // Each form's `WriteFailure` owns the refusal; the button carries the rest.
  const startFeedback = useActionFeedback(start, { errorDisplay: "inline" });
  const endFeedback = useActionFeedback(end, { errorDisplay: "inline" });
  // `admin:tenants`, with its own sentence: a restriction note names the control it is under.
  const write = useAdminAccess("admin:tenants", "put this client on a trial");
  // Fixed when the drawer opens, so a trial that starts inside it keeps showing its own
  // receipt rather than swapping to the end form the moment the re-read lands.
  const [mode, setShown] = useState<"start" | "replace" | "end" | null>(null);
  /** What the last write answered belongs to it, and would stand in an empty form's place. */
  const setMode = (next: "start" | "replace" | "end" | null) => {
    resetIfSettled(start);
    resetIfSettled(end);
    startedWhenOpened.current = trial.data?.started_at ?? null;
    setShown(next);
  };

  // A start or an end whose answer was lost: the trial read since says it was done.
  const { toast } = useToast();
  const startedWhenOpened = useRef<string | null>(null);
  const now = trial.data ?? null;
  useLanded(start.error, (mode === "start" || mode === "replace") && now?.active === true && now.started_at !== startedWhenOpened.current, () => {
    toast({ kind: "success", title: `${clientName} is on a trial until ${now ? formatIST(now.ends_at, { year: true }) : ""}` });
    setMode(null);
  });
  useLanded(end.error, mode === "end" && now !== null && !now.active, () => {
    toast({ kind: "success", title: `${clientName}'s trial has ended` });
    setMode(null);
  });

  // An open form stays, with its receipt, whatever a later read says.
  const failed = trial.isError && mode === null;
  const state = trial.data ?? null;
  const active = state?.active === true;
  const startButton = (label: string, name?: string) => (
    <button
      type="button"
      aria-label={name}
      className={SECONDARY_BUTTON_SM}
      disabled={write.reason !== null}
      onClick={() => setMode("start")}
    >
      {label}
    </button>
  );

  return (
    <>
    <ClientRow
      id={ROW.trial}
      title="Free trial"
      tone="settings"
      icon={Clock}
      failed={failed}
      value={
        failed || trial.isLoading
          ? null
          : state === null
            ? "Never had one"
            : active
              ? `${formatCountOf(state.days_remaining ?? 0, "day")} left`
              : `Ended ${state.ended_at ? formatISTDayShort(state.ended_at) : ""}`
      }
      chip={active ? "Running" : undefined}
      chipTone="ok"
      action={
        failed || trial.isLoading || active || write.reason !== null
          ? undefined
          : state === null ? startButton("Start trial", `Start trial for ${clientName}`) : startButton("Start again", `Start again: ${clientName}'s trial`)
      }
      hint="Free days and test-call minutes, paid by us."
      info={
        <p>
          A client that has not paid places test calls from the shared trial number and
          nothing else until its first top-up, which ends the trial. For a client that has
          paid, a trial only means that nothing is taken from its wallet.
        </p>
      }
    >
    {failed ? (
      <>
        <ProblemNotice what="The trial did not load." error={trial.error} onRetry={() => trial.refetch()} />
        <NoticeBox
          className="mt-4"
          tone="warn"
          title="This client's trial did not load, so none can be started here"
        >
          <p>Whether they had one is unknown. Try again, and the button comes back.</p>
        </NoticeBox>
      </>
    ) : trial.isLoading ? (
      <Skeleton rows={2} />
    ) : (
    <RowParts>
    <div>
      {state === null ? (
        <p className="text-body text-ink-muted">{clientName} has never been given a trial.</p>
      ) : (
        <TrialFacts state={state} />
      )}

      {active && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            disabled={write.reason !== null}
            onClick={() => setMode("replace")}
          >
            Set new terms
          </button>
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            disabled={write.reason !== null}
            onClick={() => setMode("end")}
          >
            End trial
          </button>
        </div>
      )}
      {!active && <div className={write.reason === null ? "mt-4 sm:hidden" : "mt-4"}>{startButton("Start trial")}</div>}
      {write.reason && (
        <div className="mt-3">
          <RestrictionNote reason={write.reason} />
        </div>
      )}

    </div>
    <TrialCallPanel tenantId={tenantId} clientName={clientName} />
    </RowParts>
    )}
    </ClientRow>

      <Drawer
        open={mode !== null}
        onClose={() => setMode(null)}
        title={mode === "end" ? "End this trial" : mode === "replace" ? "Set new trial terms" : "Start a trial"}
        description={clientName}
        width="lg"
      >
        {mode === "end" ? (
          <EndTrialForm
            clientName={clientName}
            end={end}
            status={endFeedback.status}
            write={write}
            onClose={() => setMode(null)}
          />
        ) : (
          <StartTrialForm
            clientName={clientName}
            start={start}
            status={startFeedback.status}
            write={write}
            paid={paid}
            replacing={mode === "replace"}
            onClose={() => setMode(null)}
          />
        )}
      </Drawer>
    </>
  );
}

/**
 * A test call on the trial's free minutes. `admin:tenants`, the route's own permission: hidden, not
 * disabled, from anyone else, and only while the trial runs.
 */
export function TrialCallPanel({ tenantId, clientName }: { tenantId: string; clientName: string }) {
  const trial = useTenantTrial(adminSession(), tenantId);
  const write = useAdminAccess("admin:tenants", "put this client on a trial");
  if (trial.data?.active !== true || !write.allowed) return null;
  return (
    <Section headingLevel={3} title="Make a test call">
      <p className="-mt-2 mb-3 text-meta text-ink-muted">
        Ring your own phone from one of {clientName}&apos;s agents, the way the client&apos;s own test call
        does.
      </p>
      <TrialTestCall tenantId={tenantId} clientName={clientName} />
    </Section>
  );
}

/** The trial as the SERVER reports it — `active` is its verdict, never `status ===
 * "active"`: the sweep that expires a row runs daily, so a row can read `active` for up
 * to a day past its end date and `TrialState.is_active` reads the clock as well. */
function TrialFacts({ state }: { state: TrialStatus }) {
  return (
    <div className="space-y-3">
      <NoticeBox
        tone={state.active ? "ok" : "neutral"}
        title={
          state.active
            ? `On us for ${formatCountOf(state.days_remaining ?? 0, "more day", "more days")}, until ${formatIST(state.ends_at, { year: true })}`
            : `Their trial ended ${state.ended_at ? formatIST(state.ended_at, { year: true }) : ""}${state.status === "ended" ? "" : ` (${trialStatusLabel(state.status)})`}`
        }
      >
        {state.ended_reason ? `“${state.ended_reason}”` : null}
      </NoticeBox>
      <dl className="space-y-1.5 text-body">
        <TrialFact label="Length">
          {formatCountOf(state.days, "day")} from {formatIST(state.started_at, { year: true })}
        </TrialFact>
        <TrialFact label="Test calls">
          {state.free_minutes === null
            ? `${formatCountOf(state.minutes_used, "minute")} used, no limit`
            : `${formatCount(state.minutes_used)} of ${formatCountOf(state.free_minutes, "free minute")} used`}
        </TrialFact>
        {/* OUR SUPPLIER COST: there is no spend ceiling on a trial by explicit choice, so this
            figure is the visibility that makes that choice survivable. Operator-only: no
            client surface has ever shown `unit_cost_paid`. */}
        <TrialFact label="Cost to WHYB Voice so far">
          <span className="font-semibold tabular-nums">{costSoFar(state.cost_to_us_inr, state.unpriced_rows)}</span>
        </TrialFact>
      </dl>
      <p className="text-meta text-ink-muted">
        The cost is at our supplier rates and is never shown to the client.
      </p>
      {state.unpriced_rows > 0 && <NoticeBox tone="warn">{unpricedLine(state.unpriced_rows)}</NoticeBox>}
      {state.cost_breakdown && (
        <Disclosure variant="inline" headingLevel={4} title="What it was spent on" className="-mb-2">
          <CostBreakdownList breakdown={state.cost_breakdown} unpricedRows={state.unpriced_rows} />
        </Disclosure>
      )}
      {state.erase_after && !state.active && (
        <p className="text-meta text-ink-muted">
          They did not convert, so their leads, calls and transcripts become erasable on{" "}
          {formatIST(state.erase_after, { year: true })}.
        </p>
      )}
    </div>
  );
}

function TrialFact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="text-ink">{children}</dd>
    </div>
  );
}
