"use client";

import { useState } from "react";
import { FlaskConical } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { StatusPill } from "@/components/console/statusPill";
import { SECONDARY_BUTTON_SM, Skeleton, formatISTDate, type NoticeTone } from "@/components/ui";
import {
  FLEET_FIXES_LIMIT,
  replayLine,
  speechHealState,
  speechHealStory,
  useFleetSpeechHeals,
  useTakeBackAgentRule,
  type FleetSpeechHeal,
} from "@/lib/api/callMistakes";
import { useArrivalFocus } from "@/lib/useArrivalFocus";

import { ReadFailure } from "@/components/admin/readFailure";

import { AgentCell } from "./AgentCell";
import { RuleBox } from "./Fact";
import { FixLogFold } from "./FixLogFold";

/** Every cell starts on the row's first line: the story beside a date is several lines long. */
const TOP = "align-top!";

const TONES: Record<FleetSpeechHeal["state"], NoticeTone> = {
  watching: "neutral",
  fixed: "ok",
  rolled_back: "warn",
  unproven: "neutral",
  retired: "neutral",
};

/** Takes a rule out of the one agent that carries it. */
function TakeOut({ rule, onTaken }: { rule: FleetSpeechHeal; onTaken: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const takeBack = useTakeBackAgentRule();
  const feedback = useActionFeedback(takeBack, { errorDisplay: "inline", successToast: "The rule is coming out" });
  const agent = rule.agent_name || "this agent";
  const label = rule.labels.join("; ");
  return (
    <>
      <button
        type="button"
        className={`${SECONDARY_BUTTON_SM} mt-1.5`}
        aria-label={`Take it out of ${agent}: ${label}`}
        onClick={() => setConfirming(true)}
      >
        Take it out
      </button>
      {confirming ? (
        <ConfirmDialog
          title={`Take this rule out of ${agent}: ${label}`}
          confirmLabel="Take it out"
          pendingLabel="Taking it out…"
          pending={takeBack.isPending}
          status={feedback.status}
          error={takeBack.error}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            onTaken();
            takeBack.mutate(rule.id, { onSuccess: () => setConfirming(false) });
          }}
        >
          <div className="space-y-3">
            {rule.rule ? <RuleBox rule={rule.rule} /> : null}
            <p>The agent is published again now without it. This rule is not tried on it again.</p>
          </div>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/**
 * Every rule the healer tried against an agent's mistakes (D-1156, playbook `speech_habit_fix`):
 * the ones a replay proved and their calls since, and the ones it refused, which no caller heard.
 * A rule that names the agent's own words is not shown; those stay on its account. Being watched
 * first, then newest.
 */
export function SpeechFixes() {
  const heals = useFleetSpeechHeals();
  const { ref, arrive } = useArrivalFocus<HTMLDivElement>();
  const columns: DataColumn<FleetSpeechHeal>[] = [
    {
      id: "agent",
      header: "Agent",
      card: "block",
      className: TOP,
      cell: (row) => <AgentCell id={row.agent_id} name={row.agent_name} client={row.client_slug} />,
    },
    {
      id: "kinds",
      header: "Rule tried",
      card: "block",
      width: "grow",
      className: TOP,
      cell: (row) => (
        <span className="[overflow-wrap:anywhere]">
          {row.labels.join("; ")}
          {row.rule ? <span className="block text-meta text-ink-muted">{`“${row.rule}”`}</span> : null}
        </span>
      ),
    },
    {
      id: "state",
      header: "What happened",
      card: "block",
      className: TOP,
      cell: (row) => (
        <span>
          <StatusPill tone={TONES[row.state]}>{speechHealState(row)}</StatusPill>
          <span className="block text-meta text-ink-muted sm:w-64 xl:w-96">
            {speechHealStory(row)} {replayLine(row) ? `${replayLine(row)}.` : null}
          </span>
          <span className="block text-meta text-ink-muted max-sm:hidden xl:hidden">
            Tried on {formatISTDate(row.applied_at)}.
          </span>
          {row.source && (row.state === "watching" || row.state === "fixed") ? <TakeOut rule={row} onTaken={arrive} /> : null}
        </span>
      ),
    },
    {
      id: "applied",
      header: "Tried",
      width: "fit",
      // Below 1280 it is a line of the cell before it.
      hideBelow: "xl",
      className: TOP,
      cell: (row) => formatISTDate(row.applied_at),
      sort: { value: (row) => row.applied_at, kind: "time", first: "desc" },
    },
  ];
  return (
    <FixLogFold
      id="rules-tried"
      title="Rules tried"
      tone="materials"
      icon={FlaskConical}
      error={heals.error}
      data={heals.data}
      info={
        <p>
          Where no script line causes a mistake, the call it happened on is replayed with one more rule. A rule that
          clearly helps goes into the agent&apos;s own call rules, and comes out if calls show the mistake again.
        </p>
      }
    >
      {heals.error ? (
        <ReadFailure error={heals.error} what="The rules tried did not load." onRetry={() => void heals.refetch()} />
      ) : !heals.data ? (
        <Skeleton rows={3} label="Loading the rules tried" />
      ) : heals.data.items.length === 0 ? (
        <EmptyState align="start" message="No rules tried yet." />
      ) : (
        <div
          ref={ref}
          tabIndex={-1}
          className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-4"
        >
          <DataTable
            rows={heals.data.items}
            columns={columns}
            getRowId={(row) => row.id}
            label="Rules tried by agent"
            className={heals.data.more ? "" : "-mb-2"}
          />
          {heals.data.more && (
            <p className="mt-2 text-meta text-ink-muted">
              Showing {FLEET_FIXES_LIMIT} of the rules from the last {heals.data.window_days} days, the
              ones being watched first; there are more.
            </p>
          )}
        </div>
      )}
    </FixLogFold>
  );
}
