"use client";

import { CircleCheck, CircleAlert, CircleX } from "lucide-react";

import { ActionButton } from "@/components/arc/actionButton";
import { PlainSection } from "@/components/console/plainSection";
import { StatusPill } from "@/components/console/statusPill";
import type { NoticeTone } from "@/components/notice";
import { formatIST } from "@/lib/istTime";
import {
  COMPONENT_STATE_WORDS,
  usePublicStatus,
  type StatusComponent,
  type StatusIncident,
} from "@/lib/api/statusPage";
import { hasKey } from "@/lib/lookup";

const STATE_ICON = {
  operational: CircleCheck,
  degraded: CircleAlert,
  outage: CircleX,
} as const;

const STATE_TONE: Record<StatusComponent["state"], NoticeTone> = {
  operational: "ok",
  degraded: "warn",
  outage: "stop",
};

/** The square before the summary: the answer in one colour, beside the words that say it. */
const SUMMARY_MARK = {
  checking: "bg-chart-neutral",
  ok: "bg-brand",
  warn: "bg-chart-warn",
  stop: "bg-chart-danger",
} as const;

/** One read of the status, in the terms both parts of the page are drawn from. */
function useStatusReading() {
  const status = usePublicStatus();
  const data = status.data;
  return {
    status,
    data,
    // The first failed try is already an answer. The shared reader goes on trying behind it.
    checking: status.isLoading && status.failureCount === 0,
    failed: status.isError || (data === undefined && status.failureCount > 0),
    // A failed background re-read keeps the last answer in `data`. On a status page that
    // answer must not go on reading as "right now": the read most likely failed because
    // something is down.
    stale: data !== undefined && status.isError,
  };
}

/** The answer in one sentence, under the page's title. */
export function StatusSummary() {
  const { data, checking, stale } = useStatusReading();
  // An empty list says nothing about anything, so it is not "everything".
  const allWell = !!data?.components.length && data.components.every((c) => c.state === "operational");
  const mark: keyof typeof SUMMARY_MARK = checking
    ? "checking"
    : !data
      ? "stop"
      : stale || !allWell
        ? "warn"
        : "ok";
  return (
    <span>
      <span aria-hidden className={`mr-3 inline-block size-3 translate-y-px rounded-[3px] ${SUMMARY_MARK[mark]}`} />
      <span aria-live="polite">
        {checking
          ? "Checking…"
          : !data
            ? "We could not load the current status."
            : stale
              ? `We could not check again just now. Last answer, from ${formatIST(data.updated_at)}:`
              : data.components.length === 0
                ? "We do not have the current status."
                : allWell
                  ? "Everything is working normally."
                  : "Some parts of the service have problems. Details below."}
      </span>
    </span>
  );
}

/**
 * Each part of the service with its state in words (colour is the second channel, never
 * the only one), then what has been posted. A read that fails says so rather than
 * painting everything green.
 */
export function StatusScreen() {
  const { status, data, failed, stale } = useStatusReading();
  return (
    <>
      {/* Always offered, whatever the server says about `retryable`: this is a public read
          with nothing to repeat by accident, and the page also re-reads every minute. */}
      {failed && (
        <div className="flex justify-center">
          <ActionButton
            variant="secondary"
            status={status.isFetching ? "pending" : "idle"}
            pendingLabel="Checking…"
            onClick={() => void status.refetch()}
          >
            Try again
          </ActionButton>
        </div>
      )}

      {data && (
        <div className={`grid grid-cols-1 gap-(--panel-gap,2rem) lg:grid-cols-2 lg:items-start ${failed ? "mt-8" : ""}`}>
          <PlainSection panel title={stale ? "At the last check" : "Right now"}>
            <ul className="divide-y divide-line">
              {data.components.map((component) => {
                // A state this page has no words for yet is a doubt, never a page that stops.
                const state = hasKey(STATE_ICON, component.state) ? component.state : null;
                const Icon = state ? STATE_ICON[state] : CircleAlert;
                return (
                  <li
                    key={component.key}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0"
                  >
                    <span className="min-w-0 break-words text-body font-semibold text-ink">{component.name}</span>
                    <StatusPill tone={state ? STATE_TONE[state] : "warn"}>
                      <Icon aria-hidden className="h-3.5 w-3.5" />
                      {state ? COMPONENT_STATE_WORDS[state] : "Not known"}
                    </StatusPill>
                  </li>
                );
              })}
            </ul>
            <p className="mt-1 text-meta text-ink-faint">Updated {formatIST(data.updated_at)}</p>
          </PlainSection>

          <PlainSection panel title="Recent problems">
            {data.incidents.length === 0 ? (
              <p className="text-body text-ink-muted">Nothing in the last 90 days.</p>
            ) : (
              <ul className="divide-y divide-line">
                {data.incidents.map((incident) => (
                  <IncidentRow key={incident.id} incident={incident} />
                ))}
              </ul>
            )}
          </PlainSection>
        </div>
      )}
    </>
  );
}

function IncidentRow({ incident }: { incident: StatusIncident }) {
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 break-words text-body font-semibold text-ink">{incident.title}</p>
        <StatusPill tone={incident.state === "ongoing" ? "warn" : "neutral"}>
          {incident.state === "ongoing" ? "Ongoing" : "Resolved"}
        </StatusPill>
      </div>
      <p className="mt-1 text-meta text-ink-faint">
        <span className="whitespace-nowrap">Started {formatIST(incident.started_at)}</span>
        {incident.resolved_at && (
          <>
            {" · "}
            <span className="whitespace-nowrap">resolved {formatIST(incident.resolved_at)}</span>
          </>
        )}
      </p>
    </li>
  );
}
