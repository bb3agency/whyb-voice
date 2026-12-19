"use client";

import { AgentMark } from "@/components/console/agentMark";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { StatusPill } from "@/components/console/statusPill";
import { ProblemNotice, Skeleton, formatISTDate, type NoticeTone } from "@/components/ui";
import {
  FLEET_FIXES_LIMIT,
  replayLine,
  speechHealState,
  speechHealStory,
  useFleetSpeechHeals,
  type FleetSpeechHeal,
} from "@/lib/api/callMistakes";

import { FixLogFold } from "./FixLogFold";

const TONES: Record<FleetSpeechHeal["state"], NoticeTone> = {
  watching: "neutral",
  fixed: "ok",
  rolled_back: "warn",
  unproven: "neutral",
  retired: "neutral",
};

/**
 * Every rule the healer tried against an agent's mistakes (D-1156, playbook `speech_habit_fix`):
 * the ones a replay proved and their calls since, and the ones it refused, which no caller heard.
 * A rule that names the agent's own words is not shown; those stay on its account. Being watched
 * first, then newest.
 */
export function SpeechFixes() {
  const heals = useFleetSpeechHeals();
  const columns: DataColumn<FleetSpeechHeal>[] = [
    {
      id: "agent",
      header: "Agent",
      card: "block",
      cell: (row) => (
        <span className="flex min-w-0 items-start gap-2">
          <AgentMark id={row.agent_id} name={row.agent_name || "An agent"} className="mt-0.5" />
          <span className="min-w-0 break-words sm:min-w-24">
            <span className="font-semibold text-ink">{row.agent_name || "An agent"}</span>
            <span className="block text-meta text-ink-muted">{row.client_slug}</span>
          </span>
        </span>
      ),
    },
    {
      id: "kinds",
      header: "Rule tried",
      card: "block",
      width: "grow",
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
      cell: (row) => (
        <span>
          <StatusPill tone={TONES[row.state]}>{speechHealState(row)}</StatusPill>
          <span className="block text-meta text-ink-muted sm:w-64">
            {speechHealStory(row)} {replayLine(row) ? `${replayLine(row)}.` : null}
          </span>
        </span>
      ),
    },
    {
      id: "applied",
      header: "Tried (IST)",
      width: "fit",
      cell: (row) => formatISTDate(row.applied_at),
      sort: { value: (row) => row.applied_at, kind: "time", first: "desc" },
    },
  ];
  return (
    <FixLogFold
      title="Rules tried"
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
        <ProblemNotice error={heals.error} onRetry={() => void heals.refetch()} />
      ) : !heals.data ? (
        <Skeleton rows={3} label="Loading the rules tried" />
      ) : (
        <>
          <DataTable
            rows={heals.data.items}
            columns={columns}
            getRowId={(row) => row.id}
            label="Rules tried by agent"
            className={heals.data.more ? "" : "-mb-2"}
            empty="No rules tried yet."
          />
          {heals.data.more && (
            <p className="mt-2 text-meta text-ink-muted">
              Showing {FLEET_FIXES_LIMIT} of the rules from the last {heals.data.window_days} days, the
              ones being watched first; there are more.
            </p>
          )}
        </>
      )}
    </FixLogFold>
  );
}
