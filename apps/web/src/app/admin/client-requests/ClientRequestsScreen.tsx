"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { useAdminAccess } from "@/app/admin/access";
import { NAME_LINK, QueueList, QueueRow } from "@/app/admin/QueueRow";
import { StatusPill } from "@/components/admin/kit";
import { Refused } from "@/components/admin/readFailure";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { EmptyState } from "@/components/console/emptyState";
import { PageStack, Panel } from "@/components/console/panel";
import { ModalDialog } from "@/components/modalDialog";
import { FIELD, PRIMARY_BUTTON_SM, ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatIST } from "@/components/ui";
import { callLinesPagePath, useOpenCallLineRequests, type OpenCallLineRequest } from "@/lib/api/callLines";
import {
  REQUEST_TEXT_MAX,
  useApproveClientRequest,
  useDeclineClientRequest,
  useOpenClientRequests,
  type OpenClientRequest,
} from "@/lib/api/clientRequests";
import { waitBand, waitedFor } from "@/lib/api/holds";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

type Answering = { request: OpenClientRequest; yes: boolean };

/**
 * WHAT CLIENTS ASKED US FOR (D-1225): every "Ask us" pressed in the client console, oldest first, each
 * answered here with a yes or a no. A yes to most of them is the whole of the work; for the rest the
 * row opens the client's page where it is done, and Done tells the client. More calls at once keeps
 * its own control on the client's Numbers page, and its requests stand in the same list.
 */
export function ClientRequestsScreen() {
  const access = useAdminAccess("admin:tenants", "answer what clients ask for");
  const asked = useOpenClientRequests(access.allowed);
  const lines = useOpenCallLineRequests();
  const [answering, setAnswering] = useState<Answering | null>(null);
  const now = Date.now();
  const waiting = (asked.data?.length ?? 0) + (lines.data?.length ?? 0);

  // How many and since when, never who or what they wrote.
  useCopilotSurface({
    route: "/admin/client-requests",
    title: "Client requests",
    realm: "admin",
    fields: [],
    facts: asked.data
      ? [{ key: "waiting", label: "Requests waiting on us", value: String(waiting) }]
      : [{ key: "waiting", label: "Requests waiting on us", value: asked.error ? "could not be read" : "still loading" }],
    apply: noFill,
  });

  if (access.refused) {
    return (
      <PageStack>
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      </PageStack>
    );
  }

  // Each list draws what it has; the notices say which one is missing.
  const requests = asked.data ? asked.data.map((request) => ({ at: request.created_at, request, more: null })) : [];
  const moreCalls = lines.data ? lines.data.map((more) => ({ at: more.created_at, request: null, more })) : [];
  const rows = [...requests, ...moreCalls].sort((a, b) => a.at.localeCompare(b.at));

  return (
    <PageStack>
      {lines.error ? (
        <ProblemNotice what="Requests for more calls at once did not load." error={lines.error} onRetry={() => void lines.refetch()} />
      ) : null}
      {asked.error && asked.data ? (
        <ProblemNotice what="The newest requests did not load." error={asked.error} onRetry={() => void asked.refetch()} />
      ) : null}
      {asked.data && rows.length > 0 ? (
        <QueueList label="What clients asked us for">
          {rows.map(({ request, more }) =>
            request ? (
              <RequestRow key={request.id} request={request} now={now} onAnswer={(yes) => setAnswering({ request, yes })} />
            ) : (
              <MoreCallsRow key={`calls-${more.tenant_id}`} request={more} now={now} />
            ),
          )}
        </QueueList>
      ) : (
        <Panel>
          {asked.isPending ? (
            <Skeleton rows={4} label="Loading what clients asked for" />
          ) : asked.data ? (
            // Not while the other half is unread: "nobody" is a claim about both.
            lines.data ? <EmptyState message="Nobody is waiting for an answer." /> : <p className="text-body text-ink-muted">No other request is waiting.</p>
          ) : (
            <ProblemNotice what="What clients asked for did not load." error={asked.error} onRetry={() => void asked.refetch()} />
          )}
        </Panel>
      )}
      {answering ? <AnswerBox key={`${answering.request.id}-${answering.yes}`} {...answering} onClose={() => setAnswering(null)} /> : null}
    </PageStack>
  );
}

function Waited({ since, now }: { since: string; now: number }) {
  return (
    <span title={`Asked ${formatIST(since)}`}>
      <span className="sr-only">Waiting </span>
      <StatusPill tone={waitBand(since, now)}>{waitedFor(since, now)}</StatusPill>
    </span>
  );
}

/** What is asked and about which thing: a client may wait on two services, and each row's buttons say which. */
const asks = (request: OpenClientRequest) => (request.subject ? `${request.title}: ${request.subject}` : request.title);

function RequestRow({ request, now, onAnswer }: { request: OpenClientRequest; now: number; onAnswer: (yes: boolean) => void }) {
  const work = request.how === "work";
  return (
    <QueueRow
      wide
      name={
        <Link href={`/admin/tenants/${request.tenant_id}`} className={NAME_LINK}>
          {request.name}
        </Link>
      }
      about={
        <>
          <span className="text-ink [overflow-wrap:anywhere]">
            {asks(request)}
          </span>
          {request.note ? <span className="block text-meta [overflow-wrap:anywhere]">“{request.note}”</span> : null}
          {request.asked_by ? <span className="block text-meta [overflow-wrap:anywhere]">{request.asked_by}</span> : null}
        </>
      }
      state={<Waited since={request.created_at} now={now} />}
      action={
        <span className="flex flex-wrap justify-end gap-2">
          {request.admin_href ? (
            <Link href={request.admin_href} className={SECONDARY_BUTTON_SM} aria-label={`Open ${request.name}: ${asks(request)}`}>
              Open
            </Link>
          ) : null}
          <button type="button" className={SECONDARY_BUTTON_SM} aria-label={`Decline ${request.name}: ${asks(request)}`} onClick={() => onAnswer(false)}>
            Decline
          </button>
          <button
            type="button"
            className={PRIMARY_BUTTON_SM}
            aria-label={`${work ? "Done" : "Approve"} ${request.name}: ${asks(request)}`}
            onClick={() => onAnswer(true)}
          >
            {work ? "Done" : "Approve"}
          </button>
        </span>
      }
    />
  );
}

function MoreCallsRow({ request, now }: { request: OpenCallLineRequest; now: number }) {
  return (
    <QueueRow
      wide
      name={
        <Link href={`/admin/tenants/${request.tenant_id}`} className={NAME_LINK}>
          {request.name}
        </Link>
      }
      about={
        <span className="text-ink">
          {request.wanted_lines ? `${request.wanted_lines} calls at once` : "More calls at once"} (has {request.lines_at_request})
        </span>
      }
      state={<Waited since={request.created_at} now={now} />}
      action={
        <Link href={callLinesPagePath(request.tenant_id)} className={PRIMARY_BUTTON_SM} aria-label={`Answer ${request.name}: more calls at once`}>
          Answer
        </Link>
      }
    />
  );
}

function AnswerBox({ request, yes, onClose }: Answering & { onClose: () => void }) {
  const work = request.how === "work";
  const approve = useApproveClientRequest();
  const decline = useDeclineClientRequest();
  const done = work ? "Marked done. They are told." : "Approved. They are told.";
  const approving = useActionFeedback(approve, { errorDisplay: "inline", successToast: done });
  const declining = useActionFeedback(decline, { errorDisplay: "inline", successToast: "Declined. They are told why." });
  const feedback = yes ? approving : declining;
  const error = yes ? approve.error : decline.error;
  const close = useRef(onClose);
  close.current = onClose;
  // From an effect, so the feedback hook has raised its toast before this closes.
  useEffect(() => {
    if (feedback.status === "success") close.current();
  }, [feedback.status]);
  const [words, setWords] = useState("");
  const [missing, setMissing] = useState(false);
  const pending = feedback.status === "pending";
  // What an approval needs written, what it may carry, and nothing where the yes says it all.
  const field = !yes
    ? { label: "Why not?", hint: "They read this.", required: true }
    : request.answer_required
      ? { label: "What did you check?", hint: "Kept for our records.", required: true }
      : work
        ? { label: "Anything to tell them?", hint: "Optional. They read this.", required: false }
        : null;
  const send = () => {
    if (pending) return;
    const written = words.trim();
    if (field?.required && written === "") return setMissing(true);
    if (yes) approving.run({ request, answer: written === "" ? null : written });
    else declining.run({ request, reason: written });
  };
  return (
    <ModalDialog
      title={`${yes ? (work ? "Mark as done for" : "Say yes to") : "Say no to"} ${request.name}?`}
      description={
        <>
          <p className="font-semibold text-ink [overflow-wrap:anywhere]">
            {asks(request)}
          </p>
          {yes ? <p>{request.then}</p> : null}
        </>
      }
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <ActionButton variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </ActionButton>
          <ActionButton
            variant={yes ? "primary" : "danger"}
            status={feedback.status}
            retryable={feedback.retryable}
            pendingLabel={yes ? "Saving…" : "Declining…"}
            successLabel={yes ? "Done" : "Declined"}
            onClick={send}
          >
            {yes ? (work ? "Mark as done" : "Approve") : "Decline"}
          </ActionButton>
        </>
      }
    >
      {field ? (
        <div className="mt-4">
          <Field label={field.label} hint={field.hint} error={missing && words.trim() === "" ? "Write one short sentence." : null}>
            {(control) => (
              <textarea
                {...control}
                required={field.required}
                className={FIELD}
                rows={2}
                maxLength={REQUEST_TEXT_MAX}
                value={words}
                disabled={pending}
                onChange={(event) => setWords(event.target.value)}
              />
            )}
          </Field>
        </div>
      ) : null}
      {error != null ? (
        <div className="mt-3">
          <ProblemNotice error={error} />
        </div>
      ) : null}
    </ModalDialog>
  );
}
