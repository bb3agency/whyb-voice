"use client";

import { useCallback, useEffect, useState } from "react";
import { History, Send, TriangleAlert } from "lucide-react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import {
  OpenUnder,
  PickChip,
  RowCards,
  RowEnds,
  SentenceList,
  SentenceRow,
  ThingRow,
} from "@/components/callSentence";
import { Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import {
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
  formatCount,
  formatIST,
} from "@/components/ui";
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
import type { NoticeTone } from "@/components/ui";
import { plainWords, wordsFor } from "@/lib/plainWords";

import { RowValue } from "@/components/console/rowValue";
import { FoldSection, NOT_LOADED, openFold } from "../campaigns/FoldSection";
import { DELIVERIES, MISSED_ANCHOR } from "./anchors";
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

/** The dot of a delivery and the ink of its result; the result is always said in words beside it. */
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
 * (`?endpoint_id=&status=&event=`), so a narrowed list is the last ones of THAT kind, not the
 * matching few of the last 50. A webhook destination chosen here can be sent a test.
 */
function useLogControls(canResend: boolean, onMissed: () => void) {
  const session = useClientSession();
  const endpoints = useEndpoints(session);
  const [endpointId, setEndpointId] = useState(ANY);
  const [status, setStatus] = useState<DeliveryStatus | typeof ANY>(ANY);
  const [event, setEvent] = useState<OutboundEvent | typeof ANY>(ANY);
  /** A link to what did not reach one place, followed here or from another page, opens the list on it.
   *  The name leaves the address once it is open, or a reload would undo a filter chosen since. */
  useEffect(() => {
    const openMissed = (hash: string) => {
      if (!hash.startsWith(`#${MISSED_ANCHOR}`)) return;
      setEndpointId(hash.slice(MISSED_ANCHOR.length + 1));
      setStatus("failed");
      setEvent(ANY);
      onMissed();
      openFold(DELIVERIES);
      requestAnimationFrame(() => {
        if (window.location.hash === hash) window.history.replaceState(window.history.state, "", `#${DELIVERIES}`);
        document.getElementById(DELIVERIES)?.scrollIntoView?.({ block: "start" });
      });
    };
    const pressed = (press: MouseEvent) => {
      const link = press.target instanceof Element ? press.target.closest("a") : null;
      if (link && link.pathname === window.location.pathname) openMissed(link.hash);
    };
    const moved = () => openMissed(window.location.hash);
    moved();
    document.addEventListener("click", pressed);
    window.addEventListener("hashchange", moved);
    return () => {
      document.removeEventListener("click", pressed);
      window.removeEventListener("hashchange", moved);
    };
  }, [onMissed]);
  const filtered = Boolean(endpointId || status || event);
  const narrowed = useDeliveries(
    session,
    {
      endpointId: endpointId || undefined,
      // A place that was down for a day missed more than the last 50.
      limit: endpointId ? 200 : undefined,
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
  const [all, setAll] = useState(false);
  const showAll = useCallback(() => setAll(true), []);
  const controls = useLogControls(canResend, showAll);
  const shown = controls.filtered ? controls.narrowed : deliveries;
  const newest = deliveries.data?.[0];
  const { reset: forgetResume, submittedAt: resumedAt, isSuccess: resumed } = controls.resume;
  useEffect(() => {
    if (!resumed) return undefined;
    const timer = window.setTimeout(forgetResume, RESUMED_MS);
    return () => window.clearTimeout(timer);
  }, [resumed, resumedAt, forgetResume]);
  const endpointById = new Map(controls.all?.map((endpoint) => [endpoint.id, endpoint]));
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
          {deliveries.data ? inOneLine(deliveries.data) : deliveries.isLoading ? null : NOT_LOADED()}
        </RowValue>
      }
      done={controls.paused.length === 0 && newest?.status === "delivered"}
    >
      <RowCards>
        {controls.paused.length > 0 || controls.resume.error || controls.resume.data?.resumed ? (
          <Panel className="py-1!">
            <ul className="divide-y divide-line">
              {controls.paused.map((endpoint) => (
                <SentenceRow
                  key={endpoint.id}
                  icon={TriangleAlert}
                  place="festival"
                  plain
                  endBelow
                  end={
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
                  }
                >
                  <span role="status">
                    {endpoint.pause_reason === "key_maker_left" ? (
                      <>
                        Paused: the person whose program set up {destinationName(endpoint)} left your team.
                        <span className="mt-0.5 block text-meta text-ink-muted">
                          Resume only if you still use it. What waits is then sent.
                        </span>
                      </>
                    ) : (
                      <>
                        Paused: {destinationName(endpoint)} failed for three days.
                        <span className="mt-0.5 block text-meta text-ink-muted">Nothing is lost. Fix it, then resume.</span>
                      </>
                    )}
                  </span>
                </SentenceRow>
              ))}
              {controls.resume.error ? (
                <li className="py-3">
                  <ProblemNotice error={controls.resume.error} />
                </li>
              ) : null}
              {controls.resume.data?.resumed ? (
                <li className="py-3">
                  <NoticeBox tone="ok" title="Resumed" role="status">
                    Sending {formatCount(controls.resume.data.replayed)} kept{" "}
                    {controls.resume.data.replayed === 1 ? "delivery" : "deliveries"}, oldest first.
                  </NoticeBox>
                </li>
              ) : null}
            </ul>
          </Panel>
        ) : null}

        {/* With no destination there is nothing to narrow and nothing to test: the empty
            log below says what will appear, without three dead filters above it. */}
        {controls.endpointsRead === "ready" && controls.all?.length === 0 && !controls.filtered ? null : (
          <SentenceList label="Which deliveries are shown">
            <SentenceRow
              icon={Send}
              place="green"
              endBelow
              end={
                canResend && controls.chosen?.kind === "webhook" && controls.chosen.active ? (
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
                ) : null
              }
            >
              Show{" "}
              <PickChip
                label="What happened"
                value={controls.event}
                options={[
                  { value: ANY, label: "everything" },
                  ...Object.entries(EVENT_LABELS).map(([value, label]) => ({ value, label })),
                ]}
                onChange={(next) => controls.setEvent(hasKey(EVENT_LABELS, next) ? next : ANY)}
              />{" "}
              sent to{" "}
              {/* The destinations above refuse a failed read with its retry; here the filter
                  only steps aside, so the refusal is said once. */}
              {controls.endpointsRead === "ready" ? (
                <PickChip
                  label="Destination"
                  value={controls.endpointId}
                  options={[
                    { value: ANY, label: "everywhere" },
                    ...(controls.all ?? []).map((endpoint) => ({
                      value: endpoint.id,
                      label: `${destinationName(endpoint)}${endpoint.active ? "" : " (off)"}`,
                    })),
                  ]}
                  onChange={controls.setEndpointId}
                />
              ) : (
                "everywhere"
              )}{" "}
              <PickChip
                label="Result"
                value={controls.status}
                options={[
                  { value: ANY, label: "arrived or not" },
                  ...DELIVERY_STATUSES.map((value) => ({ value, label: STATUS_WORDS[value] })),
                ]}
                onChange={(next) => controls.setStatus(DELIVERY_STATUSES.find((s) => s === next) ?? ANY)}
              />
              {controls.endpointsRead === "failed" ? (
                <span className="block text-meta leading-snug text-ink-muted">Your destinations did not load.</span>
              ) : null}
              {canResend && controls.chosen?.kind === "webhook" && controls.chosen.active ? (
                <span className="block text-meta leading-snug text-ink-muted">A test is one signed delivery with made-up data.</span>
              ) : null}
              <OpenUnder open={controls.test.error != null}>
                <ProblemNotice error={controls.test.error} />
              </OpenUnder>
              {/* Gone once its row is in the list below. */}
              <OpenUnder open={Boolean(controls.test.data) && !shown.data?.some((d) => d.id === controls.test.data?.delivery_id)}>
                <p role="status" className="text-body text-ink">
                  Test sent. It shows below in a few seconds.
                </p>
              </OpenUnder>
            </SentenceRow>
          </SentenceList>
        )}

        {/* Why the payload column is not here — said ONLY when the answer is ours rather
            than the server's. A staff reader who genuinely lacks `calls:read_raw` gets no
            way in and no sentence, which is the deliberate design, and an impersonating operator
            already has the shell's read-only banner. `unknown` is the case that had no
            voice at all: a dead `/v1/me` withdrew it exactly like a refusal. */}
        <RestrictionNote reason={payloadAccess.unknown ? payloadAccess.reason : null} />
        {resend.error && <ProblemNotice error={resend.error} />}

        {/* A failed read AND a paused one (offline: not loading, `error === null`,
            `data === undefined`) both refuse here, so the card never falls through to
            "Nothing sent yet" — the exact wrong answer to "did my CRM get it?" — on
            either non-answer. §52, the same shape as the endpoints card above. */}
        <Panel className={shown.data?.length ? "py-1!" : ""}>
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
              <ul aria-label="Delivery log" className="divide-y divide-line">
                {(all ? shown.data : shown.data.slice(0, FIRST)).map((delivery) => (
                  <DeliveryRow
                    key={delivery.id}
                    delivery={delivery}
                    to={delivery.endpoint_id ? endpointById.get(delivery.endpoint_id) : undefined}
                    mayRead={mayReadPayload}
                    opening={openPayload === delivery.id && payloadStatus === "pending"}
                    onRead={() => onTogglePayload(delivery.id)}
                    canResend={canResend}
                    resend={resend}
                    resendStatus={resendStatus}
                  />
                ))}
              </ul>
              {!all && shown.data.length > FIRST ? (
                <div className="border-t border-line py-1.5">
                  <button type="button" className={TEXT_ACTION} onClick={() => setAll(true)}>
                    Show all {formatCount(shown.data.length)}
                  </button>
                </div>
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
        </Panel>
      </RowCards>
      {openPayload ? <PayloadDrawer payload={payload} onClose={() => onTogglePayload(openPayload)} /> : null}
    </FoldSection>
  );
}

const DOT: Record<NoticeTone, string> = {
  ok: "bg-brand",
  warn: "bg-warn",
  stop: "bg-danger",
  neutral: "bg-ink-faint",
  info: "bg-ink-faint",
};

/** One delivery as a sentence: what happened, where it went, and how it went where that is not "Arrived". */
function DeliveryRow({
  delivery,
  to,
  mayRead,
  opening,
  onRead,
  canResend,
  resend,
  resendStatus,
}: {
  delivery: Delivery;
  to: Parameters<typeof destinationName>[0] | undefined;
  /** May this reader open what was sent. */
  mayRead: boolean;
  opening: boolean;
  onRead: () => void;
  canResend: boolean;
  resend: ReturnType<typeof useResendDelivery>;
  resendStatus: FeedbackStatus;
}) {
  const what = delivery.event_type
    ? (eventLabel(delivery.event_type) ?? plainWords(delivery.event_type.replace(/\./g, " ")))
    : "—";
  const about = eventLabel(delivery.event_type ?? "") ?? "this delivery";
  const result = delivery.status ? wordsFor(STATUS_WORDS, delivery.status) : "—";
  const tone = lookup(STATUS_TONE, delivery.status) ?? "neutral";
  const sentAgain = resend.isSuccess && resend.variables === delivery.id;
  const mayResend = !sentAgain && delivery.resendable && canResend;
  return (
    <ThingRow
      mark={<span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${DOT[tone]}`} />}
      endBelow={mayResend}
      endInset="max-sm:pl-5"
      end={
        mayResend || (mayRead && delivery.payload_stored) ? (
          <RowEnds>
            {mayResend ? (
              <ActionButton
                variant="text"
                status={resend.variables === delivery.id ? resendStatus : "idle"}
                pendingLabel="Sending…"
                onClick={() => resend.mutate(delivery.id)}
                // One resend at a time; the row being sent spins, the others hold.
                disabled={resend.isPending && resend.variables !== delivery.id}
                aria-label={`Send again: ${about}`}
              >
                Send again
              </ActionButton>
            ) : null}
            {/* Only for a reader who could use it, and only where a copy still exists. */}
            {mayRead && delivery.payload_stored ? (
              <ActionButton variant="text" status={opening ? "pending" : "idle"} pendingLabel="Opening…" aria-label={`See it: ${about}`} onClick={onRead}>
                See it
              </ActionButton>
            ) : null}
          </RowEnds>
        ) : null
      }
    >
      <b className="font-semibold text-ink">{what}</b>
      {to ? ` to ${destinationName(to)}` : ""}
      {delivery.is_test ? <span className="text-ink-muted"> (test)</span> : null}
      {tone === "ok" ? (
        <span className="sr-only">. {result}</span>
      ) : (
        <>
          . <span className={tone === "stop" ? "text-danger" : tone === "warn" ? "text-warn" : "text-ink-muted"}>{result}</span>
          {delivery.next_attempt_at ? `, next try ${formatIST(delivery.next_attempt_at)}` : ""}
        </>
      )}
      <span className="mt-0.5 block text-meta text-ink-muted">
        {formatIST(delivery.last_at)}
        {delivery.attempts > 1 ? `, ${formatCount(delivery.attempts)} tries` : ""}.
        {sentAgain ? <span role="status"> Sent again.</span> : null}
        {/* The reason a row did not arrive, worded by the server for its kind. */}
        {delivery.why ? <> <Why inline about={about}>{delivery.why}</Why></> : null}
        {mayRead && !delivery.payload_stored ? (
          <>
            {" "}
            <span className="whitespace-nowrap">
              No copy
              <InfoTip label="No copy kept" afterWords>It was too old, erased, or had no customer in it.</InfoTip>
            </span>
          </>
        ) : null}
      </span>
    </ThingRow>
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
