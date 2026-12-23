"use client";

import { useEffect, useRef, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { RadioGroup } from "@/components/arc/radio-group";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Section } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { FormFoot } from "@/components/formFoot";
import { DatePicker } from "@/components/arc/calendar";
import { useFormValidation } from "@/components/formValidation";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatISTDate,
  istDateStamp,
  istDateToInstant,
  type NoticeTone,
} from "@/components/ui";
import {
  useCloseRightsRequest,
  useLogRightsRequest,
  useRightsDesk,
  type RightsRequest,
  type RightsRequestCloseIn,
  type RightsRequestIn,
} from "@/lib/api/compliancePack";
import { leavesDoubt } from "@/lib/api/afterWrite";
import { type Session } from "@/lib/api/client";
import { useDeletionRequests } from "@/lib/api/dataRights";
import { Term } from "@/lib/glossary";
import { lookup } from "@/lib/lookup";

import { DATA_RIGHTS_COPY } from "./copy";
import { DESK_COPY as COPY, daysLeftLine } from "./deskCopy";
import { wordsFor } from "@/lib/plainWords";

type Kind = RightsRequest["kind"];
type Channel = RightsRequest["channel"];
type Outcome = RightsRequestCloseIn["outcome"];

const KINDS: Record<Kind, string> = {
  access: "See their data",
  correction: "Correct their data",
  erasure: "Erase their data",
  nomination: "Name someone for them",
  grievance: "A complaint",
};

const CHANNELS: Record<Channel, string> = {
  phone: "Phone",
  email: "Email",
  whatsapp: "WhatsApp",
  letter: "Letter",
  in_person: "In person",
  other: "Other",
};

/** How a closed request ended, as its row and the notice say it. */
const OUTCOMES: Record<Outcome, string> = {
  exported: "Sent them their data",
  erased: "Erased their data",
  corrected: "Corrected it",
  nominated: "Recorded who acts for them",
  explained: "Replied to them",
  identity_not_confirmed: "Can't confirm who they are",
  not_held: "We hold nothing for them",
};

/** What "answered" means for each kind: the first is the usual answer. */
const ANSWERS: Record<Kind, Outcome[]> = {
  access: ["exported", "not_held"],
  correction: ["corrected", "not_held"],
  erasure: ["not_held"],
  nomination: ["nominated"],
  grievance: ["explained"],
};

/**
 * The rights desk (D-943): requests a client's customers make about their own data, each
 * with the 90-day clock the DPDP Rules 2025 set. Primary job: see which request is due
 * next and answer it. Export and erasure are the page's own drawers; this list only says
 * which to open. An erasure row is answered by the server when an erasure of that person
 * completes, never when one is filed.
 *
 * §52: loading, failed and empty are three branches; "no requests" is shown only when the
 * server said so.
 */
export function RightsDesk({
  session,
  canWrite,
  writeReason,
  onExport,
  onErase,
}: {
  session: Session;
  canWrite: boolean;
  writeReason: string | null;
  /** Opens the export drawer for the request with this code. */
  onExport: (code: string) => void;
  /** Opens the erasure drawer for the request with this code. */
  onErase: (code: string) => void;
}) {
  // The erasure register, served from the cache `Register` fills. An open erasure row whose
  // person has an erasure running is waiting on that erasure, not on the owner: the server
  // answers the row when the erasure completes, so the desk is re-read until it does.
  const register = useDeletionRequests(session);
  // Until the register is read, no row is said to be waiting: the answer buttons stay, and the
  // server refuses an "erased" answer whose erasure has not finished (`rights_erasure_not_finished`).
  const erasing = register.data
    ? new Set(register.data.filter((entry) => entry.status === "pending").map((entry) => entry.subject_ref))
    : null;
  const waitsOn = (request: RightsRequest) =>
    erasing !== null && request.kind === "erasure" && request.status === "open" && erasing.has(request.subject_ref);
  const desk = useRightsDesk(session, { waitsOn });

  return (
    <Section
      panel
      title={COPY.heading}
      info={
        <>
          <p>
            {DATA_RIGHTS_COPY.roleWhy} You are the <Term id="dataFiduciary" />.
          </p>
          <p>{COPY.why}</p>
          <p>{COPY.codeWhy}</p>
        </>
      }
    >
      {/* A later read that fails keeps the rows, and the dialog open on one of them. */}
      {desk.error ? (
        <div className="mb-3 last:mb-0">
          <ProblemNotice error={desk.error} what="Your customers' requests did not load." onRetry={() => void desk.refetch()} />
        </div>
      ) : null}
      {!desk.data ? (
        desk.error ? null : <Skeleton rows={3} label={COPY.loading} />
      ) : desk.data.items.length === 0 ? (
        // "None" is said only by a read that came back.
        desk.error ? null :
        <p className="text-body text-ink-muted">{COPY.empty}</p>
      ) : (
        <ul className="divide-y divide-line">
          {desk.data.items.map((request) => (
            <DeskRow
              key={request.id}
              session={session}
              request={request}
              canWrite={canWrite}
              writeReason={writeReason}
              onExport={onExport}
              erasing={waitsOn(request)}
              onErase={onErase}
            />
          ))}
        </ul>
      )}
    </Section>
  );
}

function clockTone(request: RightsRequest): NoticeTone {
  if (request.status !== "open") return request.status === "refused" ? "neutral" : "ok";
  if (request.overdue) return "stop";
  return request.due_soon ? "warn" : "neutral";
}

function DeskRow({
  session,
  request,
  canWrite,
  writeReason,
  onExport,
  erasing,
  onErase,
}: {
  session: Session;
  request: RightsRequest;
  canWrite: boolean;
  writeReason: string | null;
  onExport: (code: string) => void;
  /** An erasure for this person is running; the row is answered when it finishes. */
  erasing: boolean;
  onErase: (code: string) => void;
}) {
  const close = useCloseRightsRequest(session);
  const closeFeedback = useActionFeedback(close, {
    errorDisplay: "inline",
    successToast: (_, sent) => COPY.closedAs(wordsFor(OUTCOMES, sent.body.outcome)),
  });
  const [closing, setClosing] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const outcomes: Outcome[] = [...(lookup(ANSWERS, request.kind) ?? []), "identity_not_confirmed"];
  const isOpen = request.status === "open";
  const code = request.subject_ref.slice(0, 8);

  return (
    <li className="space-y-2.5 py-4 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-x-3">
        <div className="min-w-0">
          <span className="block text-body font-semibold text-ink">{wordsFor(KINDS, request.kind)}</span>
          <p className="flex flex-wrap gap-x-3 text-meta text-ink-muted">
            <span>
              {COPY.asked(wordsFor(CHANNELS, request.channel), formatISTDate(request.received_at) ?? "—")}
            </span>
            <span>{COPY.code(code)}</span>
            {!isOpen && request.outcome ? <span>{wordsFor(OUTCOMES, request.outcome)}</span> : null}
          </p>
        </div>
        <StatusPill tone={clockTone(request)}>
          {!isOpen
            ? COPY.closed(request.status)
            : request.days_left === null
              ? COPY.due(formatISTDate(request.due_at) ?? "—")
              : daysLeftLine(request.days_left)}
        </StatusPill>
      </div>
      {isOpen && erasing && <p className="text-meta text-ink-muted">{COPY.erasing}</p>}
      {isOpen && !erasing && (
        <div className="flex flex-wrap gap-2">
          {request.kind === "access" && (
            <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => onExport(code)} disabled={!canWrite} title={writeReason ?? undefined}>
              {COPY.export}
            </button>
          )}
          {request.kind === "erasure" && (
            <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => onErase(code)} disabled={!canWrite} title={writeReason ?? undefined}>
              {COPY.erase}
            </button>
          )}
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            disabled={!canWrite}
            title={writeReason ?? undefined}
            onClick={() => {
              close.reset();
              setOutcome(null);
              setClosing(true);
            }}
          >
            {COPY.closeRequest}
          </button>
        </div>
      )}
      {closing ? (
        <ConfirmDialog
          title={COPY.closeTitle}
          confirmLabel={COPY.closeRequest}
          pendingLabel={COPY.closing}
          tone="primary"
          status={closeFeedback.status}
          pending={close.isPending}
          confirmDisabled={outcome === null}
          error={close.error}
          onCancel={() => setClosing(false)}
          onConfirm={() => {
            if (outcome === null) return;
            close.mutate(
              {
                id: request.id,
                body: { status: outcome === "identity_not_confirmed" ? "refused" : "answered", outcome },
              },
              { onSuccess: () => setClosing(false) },
            );
          }}
        >
          <p>{COPY.closeBody}</p>
          <div className="mt-3">
            <RadioGroup
              label={COPY.closeQuestion}
              name={`close-${request.id}`}
              options={outcomes.map((value) => ({ value, label: OUTCOMES[value] }))}
              value={outcome ?? ""}
              onChange={(next) => setOutcome(outcomes.find((value) => value === next) ?? null)}
            />
            {outcome === null ? <p className="mt-3 text-meta text-ink-muted">Pick how it ended to close it.</p> : null}
          </div>
        </ConfirmDialog>
      ) : null}
    </li>
  );
}

export function LogForm({
  log,
  rows,
  onDone,
  onLanded,
}: {
  log: ReturnType<typeof useLogRightsRequest>;
  /** The desk as last read; undefined until it has been. */
  rows: readonly RightsRequest[] | undefined;
  onDone: () => void;
  /** The reply was lost, and the desk read since holds the request. */
  onLanded: () => void;
}) {
  const [kind, setKind] = useState<Kind>("access");
  const [channel, setChannel] = useState<Channel>("phone");
  const [phone, setPhone] = useState("");
  const today = istDateStamp();
  const [asked, setAsked] = useState(today);
  const valid = useFormValidation();
  const phoneField = valid.field("phone", COPY.phoneMissing, "rights-phone-hint");

  // The server gives a second press a second row, with a 90-day clock of its own. So a request
  // whose reply was lost is looked for in the desk, which is read again after such a failure.
  const known = useRef<ReadonlySet<string> | null>(null);
  const sent = log.variables;
  const landed =
    known.current !== null &&
    leavesDoubt(log.error) &&
    rows?.some((row) => !known.current?.has(row.id) && row.kind === sent?.kind && row.channel === sent.channel) === true;
  useEffect(() => {
    if (landed) onLanded();
  }, [landed, onLanded]);

  const submit = () => {
    known.current = rows ? new Set(rows.map((row) => row.id)) : null;
    const body: RightsRequestIn = {
      kind,
      channel,
      phone: phone.trim(),
      // Today is "now" to the server, not the midnight before it.
      received_at: asked && asked !== today ? istDateToInstant(asked) : null,
    };
    log.mutate(body, {
      onSuccess: () => {
        setPhone("");
        onDone();
      },
    });
  };

  return (
    <form
      id="log-rights-request"
      noValidate
      onSubmit={valid.onSubmit(submit)}
    >
      {/* What is being logged stays as it was sent. */}
      <fieldset disabled={log.isPending} className="space-y-4">
      <label className="block">
        <span className={FIELD_LABEL}>{COPY.kindField}</span>
        <select className={FIELD} value={kind} onChange={(event) => setKind(event.target.value as Kind)}>
          {(Object.keys(KINDS) as Kind[]).map((value) => (
            <option key={value} value={value}>
              {KINDS[value]}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className={FIELD_LABEL}>{COPY.channelField}</span>
        <select className={FIELD} value={channel} onChange={(event) => setChannel(event.target.value as Channel)}>
          {(Object.keys(CHANNELS) as Channel[]).map((value) => (
            <option key={value} value={value}>
              {CHANNELS[value]}
            </option>
          ))}
        </select>
      </label>
      <div>
        <label htmlFor={phoneField.id} className={FIELD_LABEL}>
          {COPY.phoneField}
        </label>
        <input
          {...phoneField}
          required
          minLength={8}
          maxLength={20}
          className={FIELD}
          inputMode="tel"
          autoComplete="off"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
        />
        {valid.error("phone")}
        <span id="rights-phone-hint" className={FIELD_HINT}>
          {COPY.phoneHint}
        </span>
      </div>
      <DatePicker
        label={COPY.askedField}
        hint={COPY.askedHint}
        max={today}
        value={asked || null}
        onChange={(day) => setAsked(day ?? today)}
      />
      </fieldset>
      <FormFoot busy={log.isPending} problem={log.error && <ProblemNotice error={log.error} />}>
        <ActionButton
          type="submit"
          form="log-rights-request"
          status={log.isPending ? "pending" : "idle"}
          pendingLabel={COPY.logging}
          className="max-sm:w-full max-sm:justify-center"
        >
          {COPY.logSubmit}
        </ActionButton>
      </FormFoot>
    </form>
  );
}
