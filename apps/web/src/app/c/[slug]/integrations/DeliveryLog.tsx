"use client";

import { useEffect, useState } from "react";
import { History } from "lucide-react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import {
  FIELD,
  FIELD_LABEL,
  NOTICE_BAR,
  NOTICE_BASE,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatIST,
} from "@/components/ui";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { Why } from "@/components/why";
import type { WriteAccess } from "@/lib/api/hooks";
import {
  DELIVERY_STATUSES,
  EVENT_LABELS,
  eventLabel,
  useDeliveries,
  useDeliveryPayload,
  useEndpoints,
  useResumeEndpoint,
  useSendTestDelivery,
  type DeliveryStatus,
  type Delivery,
  type OutboundEvent,
  type useResendDelivery,
} from "@/lib/api/integrations";
import { useClientSession } from "@/lib/api/session";
import { hasKey, lookup } from "@/lib/lookup";
import { StatusPill } from "@/components/console/statusPill";
import type { NoticeTone } from "@/components/ui";
import { plainWords, wordsFor } from "@/lib/plainWords";

import { RowBody, RowValue } from "@/components/console/rowValue";
import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";
import { DELIVERIES } from "./anchors";
import { destinationName } from "./destinationName";
import { PayloadDrawer } from "./PayloadDrawer";

/**
 * DELIVERIES ARE SHOWN, INCLUDING THE FAILURES. An integration that quietly stops is
 * worse than one that visibly breaks — the client needs to see the 500s their own
 * endpoint returned before they conclude we never sent anything.
 *
 * "What did you send?" is answerable, and answering it is a privileged act: the retained
 * body is the customer's own details unredacted, so the link appears only for a reader the
 * server says holds `calls:read_raw` and only where a copy still exists — opening it
 * writes an audit row, exactly like the raw transcript.
 */

/**
 * The delivery-status badges. `delivered` and `failed` keep their palette literals — a
 * badge brings its OWN ground, so it is the case `tests/contrast.test.ts` puts out of
 * scope by name ("Ink on a non-token background … the status badges") and the browser
 * axe run is what sees it. `skipped` is the neutral one, and it is written in tokens
 * because "neutral" IS the surface family: `bg-black/5 … text-ink-muted` is what the
 * do-not-call and team rows already use for a colourless pill, and a second spelling of
 * plain grey is where the two drift.
 */
const STATUS_TONE: Record<string, NoticeTone> = {
  delivered: "ok",
  failed: "stop",
  // Waiting for its next scheduled attempt (the webhook retry schedule, about a day).
  retrying: "warn",
  skipped: "neutral",
  // Kept while its destination is paused (D-1049); Resume sends it.
  held: "warn",
};

const ANY = "";

/** The Result filter's words: what the pill says, as a choice. */
const STATUS_WORDS: Record<DeliveryStatus, string> = {
  delivered: "Arrived",
  retrying: "Trying again",
  failed: "Did not arrive",
  skipped: "Not sent",
  held: "Kept while paused",
};

/**
 * Narrow the log, and act on a paused destination (D-1049). The filters go to the server
 * (`?endpoint_id=&status=&event=`), so a narrowed list is the last 50 of THAT kind, not the
 * matching few of the last 50. A webhook destination chosen here can be sent a test.
 */
function useLogControls(canResend: boolean) {
  const session = useClientSession();
  const endpoints = useEndpoints(session);
  const [endpointId, setEndpointId] = useState(ANY);
  const [status, setStatus] = useState<DeliveryStatus | typeof ANY>(ANY);
  const [event, setEvent] = useState<OutboundEvent | typeof ANY>(ANY);
  const filtered = Boolean(endpointId || status || event);
  const narrowed = useDeliveries(
    session,
    {
      endpointId: endpointId || undefined,
      status: status || undefined,
      event: event || undefined,
    },
    { enabled: filtered },
  );
  const test = useSendTestDelivery(session);
  const resume = useResumeEndpoint(session);
  // Both outcomes are said in place (the ProblemNotice and the status line below the
  // control), so the toast stack stays quiet.
  const testFeedback = useActionFeedback(test, { errorDisplay: "inline" });
  const resumeFeedback = useActionFeedback(resume, { errorDisplay: "inline" });
  // Undefined until the destinations arrive: a failed or parked read is never a list with
  // no destinations in it.
  const all = endpoints.data;
  const endpointsRead = endpoints.isLoading ? "loading" : endpoints.error || !all ? "failed" : "ready";
  return {
    endpointsRead,
    all,
    paused: canResend && all ? all.filter((e) => e.active && e.paused_at) : [],
    chosen: all?.find((e) => e.id === endpointId),
    endpointId,
    setEndpointId,
    status,
    setStatus,
    event,
    setEvent,
    filtered,
    narrowed,
    test,
    testFeedback,
    resume,
    resumeFeedback,
  };
}

/** Rows shown before "Show all": enough to see whether the last ones arrived. */
const FIRST = 3;

/** How long "Resumed" stays: long enough to read, and gone before it is old news. */
const RESUMED_MS = 10_000;

export function DeliveryLog({
  deliveries,
  payloadAccess,
  mayReadPayload,
  openPayload,
  onTogglePayload,
  payload,
  payloadStatus,
  canResend,
  resend,
  resendStatus,
}: {
  deliveries: ReturnType<typeof useDeliveries>;
  payloadAccess: WriteAccess;
  mayReadPayload: boolean;
  openPayload: string | null;
  onTogglePayload: (deliveryId: string) => void;
  payload: ReturnType<typeof useDeliveryPayload>;
  /** The open request's state, shown on the row's View button. */
  payloadStatus: FeedbackStatus;
  /** May this reader send a failed delivery again (`org:manage`). */
  canResend: boolean;
  resend: ReturnType<typeof useResendDelivery>;
  resendStatus: FeedbackStatus;
}) {
  const controls = useLogControls(canResend);
  const shown = controls.filtered ? controls.narrowed : deliveries;
  const [all, setAll] = useState(false);
  const newest = deliveries.data?.[0];
  const { reset: forgetResume, submittedAt: resumedAt, isSuccess: resumed } = controls.resume;
  useEffect(() => {
    if (!resumed) return undefined;
    const timer = window.setTimeout(forgetResume, RESUMED_MS);
    return () => window.clearTimeout(timer);
  }, [resumed, resumedAt, forgetResume]);
  const endpointById = new Map(controls.all?.map((endpoint) => [endpoint.id, endpoint]));
  const columns: DataColumn<Delivery>[] = [
    {
      id: "event",
      header: "What happened",
      cell: (delivery) => {
        const endpoint = delivery.endpoint_id ? endpointById.get(delivery.endpoint_id) : undefined;
        return (
          <>
            <span className="text-ink">
              {delivery.event_type
                ? (eventLabel(delivery.event_type) ?? plainWords(delivery.event_type.replace(/\./g, " ")))
                : "—"}
            </span>
            {delivery.is_test && <span className="ml-2 text-meta text-ink-muted">Test</span>}
            {endpoint ? (
              <span className="block text-meta font-normal text-ink-muted [overflow-wrap:anywhere]">
                To {destinationName(endpoint)}
              </span>
            ) : null}
          </>
        );
      },
    },
    {
      id: "result",
      header: "Result",
      card: "block",
      cell: (delivery) => (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusPill tone={lookup(STATUS_TONE, delivery.status) ?? "neutral"}>
              {delivery.status ? wordsFor(STATUS_WORDS, delivery.status) : "—"}
            </StatusPill>
            {delivery.next_attempt_at && (
              <span className="whitespace-nowrap text-meta text-ink-muted">next try {formatIST(delivery.next_attempt_at)}</span>
            )}
            {resend.isSuccess && resend.variables === delivery.id ? (
              <span role="status" className="text-meta text-ink-muted">Sent again</span>
            ) : delivery.resendable && canResend ? (
              <ActionButton
                variant="secondary-sm"
                status={resend.variables === delivery.id ? resendStatus : "idle"}
                pendingLabel="Sending…"
                onClick={() => resend.mutate(delivery.id)}
                // One resend at a time; the row being sent spins, the others hold.
                disabled={resend.isPending && resend.variables !== delivery.id}
                aria-label={`Send again: ${eventLabel(delivery.event_type ?? "") ?? "this delivery"}`}
              >
                Send again
              </ActionButton>
            ) : null}
          </div>
          {/* The reason a row did not arrive, worded by the server for its kind. */}
          {delivery.why ? <Why about={eventLabel(delivery.event_type ?? "") ?? "delivery"} className="mt-1">{delivery.why}</Why> : null}
        </>
      ),
    },
    {
      id: "tries",
      header: "Tries",
      width: "fit",
      cell: (delivery) => <span className="tabular-nums text-ink-muted">{delivery.attempts}</span>,
    },
    {
      id: "when",
      header: "When",
      align: "right",
      width: "fit",
      cell: (delivery) => <span className="text-meta text-ink-muted">{formatIST(delivery.last_at)}</span>,
    },
    // Only for a reader who could use it: a permanently empty column is a promise the screen
    // cannot keep.
    ...(mayReadPayload
      ? [
          {
            id: "sent",
            header: "Sent",
            align: "right" as const,
            width: "fit" as const,
            cell: (delivery: Delivery) =>
              delivery.payload_stored ? (
                <ActionButton
                  variant="secondary-sm"
                  status={openPayload === delivery.id && payloadStatus === "pending" ? "pending" : "idle"}
                  onClick={() => onTogglePayload(delivery.id)}
                  pendingLabel="Opening…"
                >
                  Open
                </ActionButton>
              ) : (
                <span className="inline-flex items-center gap-1 text-meta text-ink-muted">
                  No copy
                  <InfoTip label="No copy kept">It was too old, erased, or had no customer in it.</InfoTip>
                </span>
              ),
          },
        ]
      : []),
  ];
  return (
    <FoldSection
      id={DELIVERIES}
      title="Deliveries"
      tone="settings"
      icon={History}
      hint="What we sent to your destinations, and whether it arrived."
      value={
        <RowValue
          chip={controls.paused.length > 0 ? "Paused" : newest && TROUBLE.has(newest.status ?? "") ? wordsFor(STATUS_WORDS, newest.status ?? "") : null}
          tone={controls.paused.length === 0 && newest?.status === "failed" ? "stop" : "warn"}
        >
          {deliveries.data ? inOneLine(deliveries.data) : deliveries.isLoading ? null : NOT_LOADED}
        </RowValue>
      }
      done={controls.paused.length === 0 && newest?.status === "delivered"}
    >
      {controls.paused.map((endpoint) => (
        <div
          key={endpoint.id}
          role="status"
          className={`mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 space-y-0! ${NOTICE_BASE} ${NOTICE_BAR.warn}`}
        >
          <span className="min-w-0 flex-1 basis-60 text-ink">
            {endpoint.pause_reason === "key_maker_left" ? (
              <>
                Paused: the person whose program set up {destinationName(endpoint)} left your team.
                <span className="block text-meta text-ink-muted">
                  Resume only if you still use it. What waits is then sent.
                </span>
              </>
            ) : (
              <>
                Paused: {destinationName(endpoint)} failed for three days.
                <span className="block text-meta text-ink-muted">Nothing is lost. Fix it, then resume.</span>
              </>
            )}
          </span>
          <ActionButton
            variant="secondary-sm"
            status={controls.resume.variables === endpoint.id ? controls.resumeFeedback.status : "idle"}
            retryable={controls.resumeFeedback.retryable}
            pendingLabel="Resuming…"
            disabled={controls.resume.isPending && controls.resume.variables !== endpoint.id}
            onClick={() => {
              controls.test.reset();
              controls.resumeFeedback.run(endpoint.id);
            }}
          >
            Resume
          </ActionButton>
        </div>
      ))}
      {controls.resume.error && (
        <div className="mb-4">
          <ProblemNotice error={controls.resume.error} />
        </div>
      )}
      {controls.resume.data?.resumed && (
        <div className="mb-4">
          <NoticeBox tone="ok" title="Resumed" role="status">
            Sending {formatCount(controls.resume.data.replayed)} kept{" "}
            {controls.resume.data.replayed === 1 ? "delivery" : "deliveries"}, oldest first.
          </NoticeBox>
        </div>
      )}

      {/* With no destination there is nothing to narrow and nothing to test: the empty
          log below says what will appear, without three dead filters above it. */}
      {controls.endpointsRead === "ready" && controls.all?.length === 0 && !controls.filtered ? null : (
        <div className="mb-4 flex flex-wrap items-end gap-3">
          {/* The destinations card above refuses a failed read with its retry; here the
              filter only steps aside, so the refusal is said once. */}
          {controls.endpointsRead === "ready" ? (
            <label className="min-w-40 flex-1 max-sm:min-w-0 max-sm:basis-full">
              <span className={FIELD_LABEL}>Destination</span>
              <select
                className={FIELD}
                value={controls.endpointId}
                onChange={(e) => controls.setEndpointId(e.target.value)}
              >
                <option value={ANY}>All</option>
                {controls.all?.map((endpoint) => (
                  <option key={endpoint.id} value={endpoint.id}>
                    {destinationName(endpoint)}
                    {endpoint.active ? "" : " (off)"}
                  </option>
                ))}
              </select>
            </label>
          ) : controls.endpointsRead === "loading" ? (
            <div className="min-w-40 flex-1 max-sm:basis-full">
              <Skeleton rows={1} label="Loading your destinations…" />
            </div>
          ) : (
            <p className="min-w-40 flex-1 text-meta text-ink-muted">Your destinations did not load.</p>
          )}
          <label className="min-w-32 flex-1 max-sm:min-w-0 max-sm:basis-full">
            <span className={FIELD_LABEL}>Result</span>
            <select
              className={FIELD}
              value={controls.status}
              onChange={(e) => {
                const next = DELIVERY_STATUSES.find((s) => s === e.target.value);
                controls.setStatus(next ?? ANY);
              }}
            >
              <option value={ANY}>Any</option>
              {DELIVERY_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_WORDS[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-40 flex-1 max-sm:min-w-0 max-sm:basis-full">
            <span className={FIELD_LABEL}>What happened</span>
            <select
              className={FIELD}
              value={controls.event}
              onChange={(e) => {
                const next = e.target.value;
                controls.setEvent(hasKey(EVENT_LABELS, next) ? next : ANY);
              }}
            >
              <option value={ANY}>Any</option>
              {Object.entries(EVENT_LABELS).map(([name, label]) => (
                <option key={name} value={name}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {canResend && controls.chosen?.kind === "webhook" && controls.chosen.active && (
            <ActionButton
              variant="secondary-sm"
              status={controls.testFeedback.status}
              retryable={controls.testFeedback.retryable}
              pendingLabel="Sending…"
              onClick={() => {
                controls.resume.reset();
                if (controls.chosen) controls.testFeedback.run(controls.chosen.id);
              }}
            >
              Send a test
            </ActionButton>
          )}
          {canResend && controls.chosen?.kind === "webhook" && controls.chosen.active && (
            <p className="basis-full text-meta text-ink-muted">A test is one signed delivery with made-up data.</p>
          )}
        </div>
      )}
      {controls.test.error && (
        <div className="mb-4">
          <ProblemNotice error={controls.test.error} />
        </div>
      )}
      {/* Gone once its row is in the list below. */}
      {controls.test.data && !shown.data?.some((d) => d.id === controls.test.data?.delivery_id) && (
        <div className="mb-4">
          <NoticeBox tone="ok" title="Test sent" role="status">
            It shows below in a few seconds.
          </NoticeBox>
        </div>
      )}

      {/* Why the payload column is not here — said ONLY when the answer is ours rather
          than the server's. A staff reader who genuinely lacks `calls:read_raw` gets no
          column and no sentence, which is the deliberate design ("a permanently empty
          column is a promise the screen cannot keep"), and an impersonating operator
          already has the shell's read-only banner. `unknown` is the case that had no
          voice at all: a dead `/v1/me` withdrew the column exactly like a refusal. */}
      <RestrictionNote reason={payloadAccess.unknown ? payloadAccess.reason : null} />
      {resend.error && (
        <div className="mb-4">
          <ProblemNotice error={resend.error} />
        </div>
      )}

      {/* A failed read AND a paused one (offline: not loading, `error === null`,
          `data === undefined`) both refuse here, so the card never falls through to
          "Nothing sent yet" — the exact wrong answer to "did my CRM get it?" — on
          either non-answer. §52, the same shape as the endpoints card above. */}
      {shown.isLoading ? (
        <Skeleton rows={3} />
      ) : shown.error || !shown.data ? (
        <ProblemNotice
          what="Your recent deliveries did not load."
          error={shown.error ?? new Error("Your recent deliveries did not load.")}
          onRetry={() => shown.refetch()}
        />
      ) : shown.data.length ? (
        <>
          <RowBody>
            <DataTable
              label="Delivery log"
              rows={all ? shown.data : shown.data.slice(0, FIRST)}
              columns={columns}
              getRowId={(delivery) => delivery.id}
            />
          </RowBody>
          {!all && shown.data.length > FIRST ? (
            <button type="button" className={`mt-3 ${SECONDARY_BUTTON_SM}`} onClick={() => setAll(true)}>
              Show all {formatCount(shown.data.length)}
            </button>
          ) : null}
        </>
      ) : controls.filtered ? (
        // Said of the filters, or a client reads that nothing was ever sent.
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <p className="text-body text-ink-muted">No delivery matches these filters.</p>
          <button
            type="button"
            className={TEXT_ACTION}
            onClick={() => {
              controls.setEndpointId(ANY);
              controls.setStatus(ANY);
              controls.setEvent(ANY);
            }}
          >
            Clear filters
          </button>
        </div>
      ) : (
        <EmptyState
          illustration={<EmptySketch kind="deliveries" />}
          message="Nothing sent yet."
          hint="Every delivery shows here, even refused ones."
        />
      )}
      {openPayload ? <PayloadDrawer payload={payload} onClose={() => onTogglePayload(openPayload)} /> : null}
    </FoldSection>
  );
}

/** Not arrived, or not yet. */
const TROUBLE = new Set(["failed", "retrying"]);

/** How the last ones went, from the same read as the list: "All arrived, last 14 Dec, 11:00 am". */
function inOneLine(deliveries: readonly Delivery[]): string {
  const [last] = deliveries;
  if (!last) return "Nothing sent yet";
  const failed = deliveries.filter((delivery) => delivery.status === "failed").length;
  if (failed > 0) return `${formatCount(failed)} of the last ${formatCount(deliveries.length)} did not arrive`;
  const when = formatIST(last.last_at);
  return deliveries.every((delivery) => delivery.status === "delivered") ? `All arrived, last ${when}` : `Last one ${when}`;
}
