"use client";

import { useQuery } from "@tanstack/react-query";
import { Activity } from "lucide-react";

import { StatusPill } from "@/components/console/statusPill";
import { NoticeBox, ProblemNotice, Skeleton, formatCount, formatCountOf, formatIST } from "@/components/ui";
import { adminSession } from "@/lib/api/admin";
import { apiRequest } from "@/lib/api/client";
import { untilRefused } from "@/lib/api/queryRetry";
import type { components } from "@/lib/api/schema";

import { ToolFold, Wrong } from "./ToolFold";

export type EngineHealth = components["schemas"]["EngineHealthOut"];

export const ENGINE_HEALTH_PATH = "/v1/ops/engine-health";

/** Every 15 seconds while held or failing, so recovery shows as it happens; a minute otherwise. */
export function useEngineHealth() {
  return useQuery({
    queryKey: ["admin", "ops", "engine-health"],
    queryFn: () => apiRequest<EngineHealth>(adminSession(), ENGINE_HEALTH_PATH),
    refetchInterval: untilRefused((query: { state: { data?: EngineHealth } }) => {
      const data = query.state.data;
      return data?.held || data?.run_is_outage ? 15_000 : 60_000;
    }),
  });
}

/** What this screen may know of it, for `DeadLetterState`'s reason: a read that failed is not "answering". */
export type EngineHealthState = { status: "loading" } | { status: "unreadable" } | { status: "read"; health: EngineHealth };

export function engineHealthState(query: { data: EngineHealth | undefined; error: unknown; isLoading: boolean }): EngineHealthState {
  if (query.error) return { status: "unreadable" };
  if (query.data) return { status: "read", health: query.data };
  return { status: query.isLoading ? "loading" : "unreadable" };
}

const KIND_WORDS: Record<string, string> = {
  unreachable: "no answer",
  server_error: "answered with a server error",
};

const ROW = { id: "engine-health", title: "Voice platform", tone: "progress", icon: Activity } as const;

/**
 * Whether the voice engine is answering. The dial hold is what clients see (their "calls are
 * paused" banner, Call me paused); the run of failures across every request says what failed
 * last and where, which is where an operator starts.
 */
export function EngineHealthPanel() {
  const health = useEngineHealth();
  if (health.isLoading || health.error || !health.data) {
    return (
      <ToolFold {...ROW} read={health.isLoading ? "reading" : "failed"}>
        {health.isLoading ? (
          <Skeleton rows={2} />
        ) : (
          <ProblemNotice error={health.error} what="Whether the voice platform answers did not load." onRetry={() => void health.refetch()} />
        )}
      </ToolFold>
    );
  }
  const data = health.data;
  const wrong = data.held || data.run_is_outage;
  return (
    <ToolFold
      {...ROW}
      value={
        data.held ? (
          <Wrong>Dials held since {formatIST(data.held_since)}</Wrong>
        ) : data.run_is_outage ? (
          <Wrong>Failing since {formatIST(data.run_since)}</Wrong>
        ) : (
          "Answering"
        )
      }
      chip={wrong ? "Look" : null}
      done={!wrong}
      alarm={wrong}
      info={
        <p>
          {data.hold_after_dial_failures} failed dials in a row pause all dialling (page{" "}
          <code>engine_dial_hold</code>) and clients see &ldquo;calls are paused&rdquo;. A check
          every 30 seconds lifts it. {data.outage_after_failures} failed requests in a row is an
          outage: saved changes wait instead of failing.
        </p>
      }
    >
      {data.held ? (
        <NoticeBox tone="stop" title={`Dials held since ${formatIST(data.held_since)}`}>
          Clients see the paused banner. It lifts by itself when the platform answers.
        </NoticeBox>
      ) : data.run_is_outage ? (
        <NoticeBox tone="warn" title={`Requests failing since ${formatIST(data.run_since)}`}>
          {formatCount(data.consecutive_failures)} in a row. Dials are not held yet.
        </NoticeBox>
      ) : (
        <p role="status">
          <StatusPill tone="ok">Answering</StatusPill>
        </p>
      )}
      <dl className="mt-3 grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-4 gap-y-2 text-body">
        <dt className="text-ink-muted">Failed in a row</dt>
        <dd className="text-ink tabular-nums">{formatCount(data.consecutive_failures)}</dd>
        <dt className="text-ink-muted">Last failure</dt>
        <dd className="text-ink">
          {data.last_failure_at ? (
            <>
              {formatIST(data.last_failure_at)}
              {data.last_kind ? `, ${KIND_WORDS[data.last_kind] ?? data.last_kind}` : ""}
              {data.last_error ? (
                <>
                  {" "}
                  (<code>{data.last_error}</code>
                  {data.last_route ? (
                    <>
                      {" "}
                      on <code>{data.last_route}</code>
                    </>
                  ) : null}
                  )
                </>
              ) : null}
            </>
          ) : (
            "None recorded"
          )}
        </dd>
        <dt className="text-ink-muted">Last {data.window_minutes} minutes</dt>
        <dd className="text-ink tabular-nums">
          {data.window_unreachable + data.window_server_errors === 0
            ? "No failures."
            : `${formatCountOf(data.window_unreachable, "request")} with no answer, ${formatCountOf(data.window_server_errors, "server error")}.`}{" "}
          We are paged at {formatCount(data.spike_threshold)}.
        </dd>
        <dt className="text-ink-muted">Page about paused calls</dt>
        <dd className="text-ink">
          {data.alarm_open_since ? `Open since ${formatIST(data.alarm_open_since)}` : "None open"}
        </dd>
        {data.recovered_at && (
          <>
            <dt className="text-ink-muted">Last outage ended</dt>
            <dd className="text-ink">{formatIST(data.recovered_at)}</dd>
          </>
        )}
      </dl>
    </ToolFold>
  );
}
