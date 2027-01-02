"use client";

import Link from "next/link";
import { CalendarCheck, Check, PhoneCall } from "lucide-react";
import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import type { ISODate } from "@/components/arc/ist-dates";
import { ConfirmDialog } from "@/components/confirmDialog";
import { TEXT_ACTION } from "@/components/console/section";
import { FootedDrawer } from "@/components/formFoot";
import { ProblemNotice, Skeleton, formatPhone } from "@/components/ui";
import {
  useAppointment,
  useCallNow,
  useCancelAppointment,
  useKeepAppointment,
  useTakeWantedTime,
  type Appointment,
  type AppointmentStep,
} from "@/lib/api/appointments";
import type { OwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { say, sayWith } from "@/lib/words/say";

import { bookedLine, closedThatDay, dayFirst, dayInside, dayOf, nextTitle, noCallWords, noReminder, stepLines, timeOf, whoOf, type StepLine } from "./appointmentWords";
import { PersonForm, typedOf } from "./PersonForm";

type Editing = "time" | "all" | "again" | null;

/** One person's booking: what they asked for, what has happened, and everything that can be done. */
export function PersonDrawer({
  item,
  today,
  words,
  refusal,
  mayWrite,
  mayMark,
  toMove = false,
  onArrived,
  onMoved,
  onClose,
}: {
  item: Appointment;
  today: ISODate;
  words: OwnWords;
  mayWrite: boolean;
  /** Whether they may mark who came and put somebody down again, as staff do. */
  mayMark: boolean;
  /** Why they may not change it, or null while that is not known. */
  refusal: string | null;
  onArrived: (item: Appointment, arrived: boolean) => void;
  /** Opened to be given another time. */
  toMove?: boolean;
  /** It now stands on this day. */
  onMoved: (day: ISODate) => void;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState<Editing>(toMove ? "time" : null);
  const [again, setAgain] = useState(() => typedOf(item, today));
  const title = editing === "time" ? say("Choose a time") : editing === "again" ? say("Book it again") : editing === "all" ? say("Change {booking}", { booking: words.booking }) : whoOf(item);
  return (
    <FootedDrawer open onClose={editing ? () => setEditing(null) : onClose} title={title} fit>
      {editing ? (
        <PersonForm
          key={editing}
          today={today}
          words={words}
          // A cancelled one stays so, and the same person is put down anew.
          {...(editing === "again" ? { typed: again, onTyped: setAgain } : { change: item, only: editing === "time" ? "time" : undefined })}
          onDone={(saved) => {
            setEditing(null);
            onMoved(dayOf(saved.starts_at));
          }}
        />
      ) : (
        <Person {...{ item, today, words, refusal, mayWrite, mayMark, onArrived, onMoved, onClose }} onEdit={setEditing} />
      )}
    </FootedDrawer>
  );
}

function Person({
  item: listed,
  today,
  words,
  refusal,
  mayWrite,
  mayMark,
  onArrived,
  onMoved,
  onClose,
  onEdit,
}: Parameters<typeof PersonDrawer>[0] & { onEdit: (what: NonNullable<Editing>) => void }) {
  const { session, href } = useClientRealm();
  const read = useAppointment(session, listed.id);
  const item: Appointment = read.data ?? listed;
  const arrived = item.state === "arrived";
  const cancelled = item.state === "cancelled";
  const day = dayOf(item.starts_at);
  const due = day <= today;
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span aria-hidden data-place="sea" className="grid size-9.5 shrink-0 place-items-center rounded-[0.6875rem] bg-(--place-tint) text-(--place)">
          <CalendarCheck className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-heading text-ink tabular-nums">{say("{day}, {time}", { day: dayFirst(day, today), time: timeOf(item.starts_at) })}</p>
          <p className="text-body text-ink-muted [overflow-wrap:anywhere]">
            {[item.with_whom, bookedLine(item, read.data?.steps)].filter(Boolean).join(". ")}
          </p>
          <p className="text-body text-ink-muted">
            {item.phone_e164 === null ? (
              say("No phone number, so it cannot be called")
            ) : item.lead_id ? (
              <Link
                href={href(`/c/${session.orgSlug}/leads/${item.lead_id}`)}
                className="rounded-sm font-semibold whitespace-nowrap text-brand-strong tabular-nums underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {formatPhone(item.phone_e164)}
              </Link>
            ) : (
              <span className="whitespace-nowrap tabular-nums">{formatPhone(item.phone_e164)}</span>
            )}
          </p>
        </div>
        {mayWrite && !arrived && !cancelled ? (
          <button type="button" onClick={() => onEdit("all")} className={`${TEXT_ACTION} -my-1 mr-0 shrink-0`}>
            {item.phone_e164 === null ? say("Add a number") : say("Change")}
          </button>
        ) : null}
      </div>

      {item.state === "wants_time" ? <WantedTime item={item} today={today} mayWrite={mayWrite} onEdit={onEdit} onMoved={onMoved} /> : null}
      {item.no_call_reason === "closed_day" ? <ClosedDay item={item} mayWrite={mayWrite} onEdit={onEdit} /> : null}
      {item.calendar === "problem" ? (
        <p className="text-body text-warn">
          {sayWith("Google Calendar does not have this. {link}", {
            link: (
              <Link href={href(`/c/${session.orgSlug}/integrations`)} className="font-semibold underline underline-offset-2">
                {say("See why")}
              </Link>
            ),
          })}
        </p>
      ) : null}

      <Steps item={item} steps={read.data?.steps} today={today} error={read.data ? null : read.error} onRetry={() => void read.refetch()} />

      {mayWrite || mayMark ? (
        <Buttons
          item={item}
          mayWrite={mayWrite}
          words={words}
          due={due}
          today={today}
          onArrived={(next) => {
            onArrived(item, next);
            onClose();
          }}
          onEdit={onEdit}
        />
      ) : null}
      {!mayWrite && refusal ? <p className="text-meta text-ink-muted">{refusal}</p> : null}
    </div>
  );
}

/** What they asked for on the call, and the one press that gives it to them. */
function WantedTime({
  item,
  today,
  mayWrite,
  onEdit,
  onMoved,
}: {
  item: Appointment;
  today: ISODate;
  mayWrite: boolean;
  onEdit: (what: "time") => void;
  onMoved: (day: ISODate) => void;
}) {
  const { session } = useClientRealm();
  const take = useTakeWantedTime(session);
  const taking = useActionFeedback(take, {
    errorDisplay: "inline",
    successToast: (saved) => say("Moved to {day} at {time}", { day: dayInside(dayOf(saved.starts_at), today), time: timeOf(saved.starts_at) }),
  });
  return (
    <div data-place="festival" className="rounded-[0.875rem] bg-(--place-tint) p-3.5">
      <p className="text-heading text-(--place) [overflow-wrap:anywhere]">
        {item.wanted_at
          ? say("Wants {day} at {time}", { day: dayInside(dayOf(item.wanted_at), today), time: timeOf(item.wanted_at) })
          : say("Wants another time")}
      </p>
      {item.wanted_words ? <p className="text-body text-ink [overflow-wrap:anywhere]">{say("They said: “{words}”", { words: item.wanted_words })}</p> : null}
      {mayWrite ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {item.wanted_at ? (
            <ActionButton
              variant="primary-sm"
              className="flex-auto"
              status={taking.status}
              retryable={taking.retryable}
              pendingLabel={say("Moving…")}
              // Not `mutate`'s own callback: once moved they want nothing, and this box is gone by then.
              onClick={() => void take.mutateAsync(item.id).then((saved) => onMoved(dayOf(saved.starts_at)), () => undefined)}
            >
              {say("Move it to then")}
            </ActionButton>
          ) : null}
          <ActionButton variant={item.wanted_at ? "secondary-sm" : "primary-sm"} disabled={take.isPending} onClick={() => onEdit("time")}>
            {item.wanted_at ? say("Another time") : say("Choose a time")}
          </ActionButton>
        </div>
      ) : null}
      {take.error ? (
        <div className="mt-3">
          <ProblemNotice error={take.error} />
        </div>
      ) : null}
    </div>
  );
}

/** Booked on a day the business has since closed (D-1370): nobody reminds them until this is answered. */
function ClosedDay({ item, mayWrite, onEdit }: { item: Appointment; mayWrite: boolean; onEdit: (what: "time") => void }) {
  const { session } = useClientRealm();
  const keep = useKeepAppointment(session);
  const keeping = useActionFeedback(keep, { errorDisplay: "inline", successToast: say("Saved") });
  return (
    <div data-place="festival" className="rounded-[0.875rem] bg-(--place-tint) p-3.5">
      <p className="text-heading text-(--place)">{closedThatDay()}</p>
      <p className="text-body text-ink">{say("No reminder goes out until it is kept, moved or cancelled.")}</p>
      {mayWrite ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <ActionButton
            variant="primary-sm"
            className="flex-auto"
            status={keeping.status}
            retryable={keeping.retryable}
            pendingLabel={say("Saving…")}
            onClick={() => keeping.run(item.id)}
          >
            {say("Keep it")}
          </ActionButton>
          <ActionButton variant="secondary-sm" disabled={keep.isPending} onClick={() => onEdit("time")}>
            {say("Another time")}
          </ActionButton>
        </div>
      ) : null}
      {keep.error ? (
        <div className="mt-3">
          <ProblemNotice error={keep.error} />
        </div>
      ) : null}
    </div>
  );
}

const DOT: Record<StepLine["tone"], string> = {
  ok: "bg-brand",
  warn: "bg-chart-warn",
  stop: "bg-chart-danger",
  neutral: "bg-chart-neutral",
};

function Steps({
  item,
  steps,
  today,
  error,
  onRetry,
}: {
  item: Appointment;
  steps: readonly AppointmentStep[] | undefined;
  today: ISODate;
  error: Error | null;
  onRetry: () => void;
}) {
  if (error) return <ProblemNotice what={say("What happened so far did not load.")} error={error} onRetry={onRetry} />;
  if (!steps) return <Skeleton rows={2} label={say("Loading what happened so far")} />;
  const next = item.next_call;
  // A closed day is said over this, with what to do about it.
  const none = next || item.phone_e164 === null || item.no_call_reason === "closed_day" ? null : noCallWords(item.no_call_reason);
  return (
    <ol aria-label={say("What happened so far")} className="space-y-3.5">
      {next ? (
        <Step
          dot="border-[1.5px] border-ink-faint"
          title={nextTitle(next)}
          line={say("{day} at {time}", { day: dayFirst(dayOf(next.at), today), time: timeOf(next.at) })}
        />
      ) : none ? (
        <Step dot="border-[1.5px] border-ink-faint" title={item.no_call_reason === "no_whatsapp" || item.no_call_reason === "not_agreed" ? noReminder() : say("No call planned")} line={none} />
      ) : null}
      {stepLines(steps, today, item.last_message).map((step) => (
        <Step key={step.key} dot={DOT[step.tone]} title={step.title} line={step.line} />
      ))}
    </ol>
  );
}

function Step({ dot, title, line }: { dot: string; title: string; line: string | null }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden className={`mt-1.5 size-2.5 shrink-0 rounded-full ${dot}`} />
      <div className="min-w-0">
        <p className="text-body font-semibold text-ink tabular-nums">{title}</p>
        {line ? <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{line}</p> : null}
      </div>
    </li>
  );
}

function Buttons({
  item,
  mayWrite,
  words,
  due,
  today,
  onArrived,
  onEdit,
}: {
  item: Appointment;
  mayWrite: boolean;
  words: OwnWords;
  /** Its day has come, so they can have arrived. */
  due: boolean;
  today: ISODate;
  onArrived: (arrived: boolean) => void;
  onEdit: (what: "again") => void;
}) {
  const { session } = useClientRealm();
  const [asking, setAsking] = useState(false);
  const who = whoOf(item);
  const call = useCallNow(session);
  const calling = useActionFeedback(call, {
    // Beside the buttons: a message over a phone's screen would lie on the question Cancel asks.
    errorDisplay: "inline",
    successToast: say("{who} will be called within a minute", { who }),
  });
  const cancel = useCancelAppointment(session);
  const cancelling = useActionFeedback(cancel, { errorDisplay: "inline", successToast: say("{booking} cancelled", { booking: words.Booking }) });
  if (item.state === "cancelled")
    return (
      <ActionButton variant="secondary-sm" onClick={() => onEdit("again")}>
        {say("Book it again")}
      </ActionButton>
    );
  if (item.state === "arrived")
    return (
      <ActionButton variant="secondary-sm" onClick={() => onArrived(false)}>
        {say("They have not arrived")}
      </ActionButton>
    );
  if (!mayWrite && !due) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {call.error ? (
        <div className="basis-full">
          <ProblemNotice what={say("The call did not go out")} error={call.error} />
        </div>
      ) : null}
      {mayWrite && item.phone_e164 ? (
        <ActionButton
          variant="secondary-sm"
          className="flex-auto"
          status={calling.status}
          retryable={calling.retryable}
          pendingLabel={say("Asking…")}
          successLabel={say("Asked")}
          onClick={() => calling.run(item.id)}
        >
          <PhoneCall aria-hidden className="size-3.5" />
          {say("Call now")}
        </ActionButton>
      ) : null}
      {due ? (
        <ActionButton variant="secondary-sm" className="flex-auto" onClick={() => onArrived(true)}>
          <Check aria-hidden className="size-4" />
          {say("Arrived")}
        </ActionButton>
      ) : null}
      {mayWrite ? (
        <ActionButton variant="secondary-sm" className="text-danger!" onClick={() => setAsking(true)}>
          {say("Cancel it")}
        </ActionButton>
      ) : null}
      {asking ? (
        <ConfirmDialog
          title={say("Cancel this {booking}?", { booking: words.booking })}
          confirmLabel={say("Yes, cancel it")}
          pendingLabel={say("Cancelling…")}
          cancelLabel={say("Keep it")}
          status={cancelling.status}
          error={cancel.error}
          onCancel={() => {
            cancel.reset();
            setAsking(false);
          }}
          onConfirm={() => cancel.mutate(item.id, { onSuccess: () => setAsking(false) })}
        >
          <p className="font-semibold text-ink [overflow-wrap:anywhere]">
            {say("{who}, {day} at {time}", { who, day: dayInside(dayOf(item.starts_at), today), time: timeOf(item.starts_at) })}
          </p>
          <p>{say("Our calls to them stop. Nobody tells them, so call them if it matters.")}</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
