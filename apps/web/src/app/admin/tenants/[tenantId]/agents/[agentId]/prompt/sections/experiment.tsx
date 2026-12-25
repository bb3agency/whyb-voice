"use client";

import { useState } from "react";

import { SavedNote, StatusPill } from "@/components/admin/kit";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { InfoTip } from "@/components/console/infoTip";
import { Panel } from "@/components/console/panel";
import { NoticeBox, ProblemNotice, Skeleton, formatCount, formatIST } from "@/components/ui";
import { resetIfSettled } from "@/app/admin/resetIfSettled";
import type { useAdminAccess } from "@/app/admin/access";
import {
  useConcludeExperiment,
  useTenantExperiment,
  type Experiment,
  type ExperimentVariant,
} from "@/lib/api/publishing";

import { concludeMessage, inboundNote, pointsReading, rateReading } from "../experimentCopy";

/**
 * A/B script testing with conversion attribution (ROADMAP M3).
 *
 * THE ONE THING THIS PANEL MUST NOT DO is print a number that reads as a verdict. The
 * server answers three different things and they are rendered three different ways:
 *
 * - `basis: "insufficient_data"` — the counts are shown and NO comparison is drawn.
 *   No difference interval, no winner badge, and the version that is ahead is labelled
 *   "ahead so far", which is an ordering, not a claim. §52's rule applied to a
 *   statistic: a comparison the server refused to make must not be inferable from two
 *   percentages sitting next to each other, so the reason is printed in the same block.
 * - `verdict: "inconclusive"` — enough calls, and the plausible range for the gap still
 *   contains zero. This is the commonest correct answer and it is stated plainly.
 * - `verdict: "winner"` — the only state that gets a winner badge.
 *
 * `headline` and `caveat` are the SERVER's sentences, printed verbatim. A UI that
 * paraphrased them would be a second statistical opinion, and the second one is where
 * the drift starts (`publishing.ts`'s lane table makes the same argument).
 *
 * §52 for the failure paths: loading is a skeleton, a failed read is a refusal, and
 * neither is an empty state. An experiment whose results endpoint 503s must NOT render
 * as "no conversions yet" or as "no test running" — both are claims about the world,
 * and a dead endpoint is a fact about our ignorance. The Start form is withheld under a
 * failure for the same reason it is withheld under a load: it needs `rules` from the
 * same read, and a form defaulted from nothing would submit a split nobody chose.
 */
export function ExperimentPanel({
  tenantId,
  agentId,
  slug,
  agentTakesCalls,
  write,
}: {
  tenantId: string;
  agentId: string;
  slug: string;
  agentTakesCalls: boolean;
  write: ReturnType<typeof useAdminAccess>;
}) {
  const target = { tenantId, agentId, slug };
  const state = useTenantExperiment(slug, agentId);
  const conclude = useConcludeExperiment(target);
  const concludeFeedback = useActionFeedback(conclude, { errorDisplay: "inline" });
  // The ending being asked about: a version to put live, or null for stopping the test.
  const [asking, setAsking] = useState<{ experimentId: string; variant: ExperimentVariant | null } | null>(null);
  const ask = (experimentId: string, variant: ExperimentVariant | null) => {
    resetIfSettled(conclude);
    setAsking({ experimentId, variant });
  };

  const experiment = state.data?.experiment ?? null;
  const running = experiment?.status === "running";

  return (
    // The settings layout's own heading names this part.
    <Panel className="space-y-4">
      <p className="text-body text-ink-muted">
        Two scripts, tried on similar outgoing calls.
        <InfoTip label="Script test" afterWords>
          Each call records which script it used, so results stay right if the split changes.
        </InfoTip>
      </p>
      {state.error != null && (
        <ProblemNotice what="The script test did not load." error={state.error} onRetry={() => state.refetch()} />
      )}

      {state.isLoading && !state.data ? (
        <Skeleton rows={3} />
      ) : !state.data ? (
        /* No results and no problem to show: say we cannot tell, and offer nothing
           else. A Start form here would be a control built on rules we never read. */
        state.error == null && (
          <p className="text-meta text-ink-muted">
            This agent&apos;s script test did not load.
          </p>
        )
      ) : (
        <>
          {experiment && <ExperimentResults experiment={experiment} />}
          {running ? (
            <div className="flex flex-wrap items-center gap-2">
              {/* Every ending names the test ON SCREEN, never "whatever is running".
                  This panel's read is cached and refetched on focus, so the id under
                  the button can be a test a colleague has already ended — and if they
                  started the next one, an unnamed conclude would promote an arm of a
                  test this operator has not read a single number of. */}
              {experiment.variants.map((variant) => (
                <ActionButton
                  key={variant.label}
                  variant="secondary-sm"
                  disabled={!write.allowed}
                  onClick={() => ask(experiment.experiment_id, variant)}
                >
                  Use version {variant.label} (v{variant.prompt_version})
                </ActionButton>
              ))}
              <ActionButton
                variant="secondary-sm"
                disabled={!write.allowed}
                onClick={() => ask(experiment.experiment_id, null)}
              >
                Stop the test
              </ActionButton>
            </div>
          ) : (
            // D-1019: an agent has no script of its own, so a new script test runs on a
            // campaign's opening test; one already running here can still be ended above.
            <p className="text-meta text-ink-muted">
              New script tests run on a campaign: use its opening test.
            </p>
          )}
          {conclude.data && <SavedNote>{concludeMessage(conclude.data, agentTakesCalls)}</SavedNote>}
        </>
      )}
      {asking && (
        <ConfirmDialog
          title={
            asking.variant
              ? `Use version ${asking.variant.label} (v${asking.variant.prompt_version}) from now on?`
              : "Stop the test?"
          }
          confirmLabel={asking.variant ? `Use version ${asking.variant.label}` : "Stop the test"}
          pendingLabel={asking.variant ? "Switching…" : "Stopping…"}
          tone="primary"
          status={concludeFeedback.status}
          error={conclude.error}
          onCancel={() => setAsking(null)}
          onConfirm={() =>
            conclude.mutate(
              { experiment_id: asking.experimentId, promote: asking.variant?.label ?? null },
              { onSuccess: () => setAsking(null) },
            )
          }
        >
          {/* The server's own reading of the numbers, so nobody ends an undecided test unaware. */}
          {asking.variant && experiment && <p>{experiment.headline}</p>}
          <p className={asking.variant ? "mt-2" : undefined}>
            {asking.variant
              ? "The test ends, and this script is saved as a new version and applied."
              : "The test ends. Callers keep hearing the script they heard before it."}
          </p>
        </ConfirmDialog>
      )}
    </Panel>
  );
}

/** A cell's second fact, on its own line under the first. */
const UNDER = "block text-meta font-normal text-ink-muted";

/** Two facts to a column: six columns ran off the edge of the card beside the page's own menu. */
const COLUMNS: DataColumn<ExperimentVariant & { ahead: boolean }>[] = [
  {
    id: "version",
    header: "Version",
    cell: (variant) => (
      <div className="font-semibold text-ink">
        {variant.label} · v{variant.prompt_version}
        {/* AHEAD, not better: on an unearned basis this is the only comparative statement
            allowed on screen. */}
        <span className={UNDER}>
          {variant.weight_bp / 100}% of calls{variant.ahead && <>, <span>ahead so far</span></>}
        </span>
      </div>
    ),
  },
  // Outgoing, said in the name: a version can also be credited with an incoming call its own
  // line answered (D-60), so Completed can exceed it (the note under the table).
  {
    id: "calls",
    header: "Calls",
    cell: (variant) => (
      <div>
        {formatCount(variant.outbound_dialled)} outgoing
        <span className={UNDER}>{formatCount(variant.completed)} completed</span>
      </div>
    ),
  },
  {
    id: "converted",
    header: "Reached the goal",
    cell: (variant) => (
      <div>
        {formatCount(variant.conversions)}
        <span className={UNDER}>{rateReading(variant)}</span>
      </div>
    ),
  },
];

/**
 * The counts, the intervals, and exactly as much of a conclusion as the server allowed.
 *
 * Every percentage is accompanied by its plausible range, because a bare "17%" over 46
 * calls is the number this whole feature exists to stop somebody quoting.
 */
function ExperimentResults({ experiment }: { experiment: Experiment }) {
  const measured = experiment.basis === "measured";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-body font-semibold text-ink">{experiment.name}</h3>
        <span className="text-meta text-ink-muted">
          {experiment.status === "running" ? "Running" : "Ended"} · counting{" "}
          {experiment.conversion_metric_label} · started {formatIST(experiment.started_at)}
        </span>
        {experiment.winner_label && (
          <StatusPill tone="ok">Winner: version {experiment.winner_label}</StatusPill>
        )}
      </div>

      <NoticeBox
        // `ok` ONLY for a winner. An inconclusive or under-powered result gets the
        // neutral tone rather than a green one — a colour is read before a sentence is,
        // and a green box over "not enough data" would say the opposite of the words in
        // it.
        tone={experiment.verdict === "winner" ? "ok" : "neutral"}
        title={experiment.headline}
      >
        {/* The server's own caveat, verbatim. It is about repeated reading, which is
            exactly what a screen invites. */}
        <p className="mt-0.5">{experiment.caveat}</p>
        {experiment.coverage_note && (
          <p className="mt-0.5">{experiment.coverage_note}</p>
        )}
      </NoticeBox>

      <DataTable
        label="The two versions"
        rows={experiment.variants.map((variant) => ({
          ...variant,
          ahead: experiment.leader_label === variant.label,
        }))}
        columns={COLUMNS}
        getRowId={(variant) => variant.label}
      />
      {experiment.variants.map(
        (variant) =>
          variant.inbound_completed > 0 && (
            <p key={variant.label} className="text-meta text-ink-muted">
              {inboundNote(variant)}
            </p>
          ),
      )}

      {measured && experiment.difference_low !== null && experiment.difference_high !== null ? (
        <p className="text-meta text-ink-muted">
          A&apos;s rate is likely {pointsReading(experiment.difference_low)} to{" "}
          {pointsReading(experiment.difference_high)} against B&apos;s (95% sure).
        </p>
      ) : (
        /* Deliberately not a dash, not a zero and not an empty cell: the reason the
           comparison is absent is more useful than the space it would occupy. */
        <p className="text-meta text-ink-muted">
          The two are compared once each has {experiment.minimum_calls_per_variant} completed calls.
        </p>
      )}
    </div>
  );
}

