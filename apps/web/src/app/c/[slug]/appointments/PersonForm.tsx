"use client";

import { MessageCircle, PhoneCall, PhoneOff } from "lucide-react";
import { useId, useRef, useState } from "react";

import { ActionButton, retryCanCure, useActionFeedback } from "@/components/arc/feedback";
import { Field, FIELD_FLUSH } from "@/components/arc/field";
import type { ISODate } from "@/components/arc/ist-dates";
import { FormFoot } from "@/components/formFoot";
import { ProblemNotice, formatPhone } from "@/components/ui";
import {
  useAddAppointment,
  useAppointmentPeople,
  useChangeAppointment,
  useNextCall,
  type Appointment,
  type AppointmentPatch,
  type NextCall,
} from "@/lib/api/appointments";
import type { OwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { formatISTInput } from "@/lib/istTime";
import { normalizePhone } from "@/lib/phoneNumber";
import { say } from "@/lib/words/say";

import { TickMark } from "../agents/[agentId]/transfer/parts";
import { dayInside, dayOf, noCallWords, timeOf, whoOf } from "./appointmentWords";
import { WhenFields, instantOf, type When } from "./whenFields";

/** What is typed for one person, held by the drawer so that a look at the other tab loses none of it. */
export interface Typed {
  name: string;
  phone: string;
  when: When;
  withWhom: string;
  /** They were given this time just now, so nobody reminds them soon after. */
  justBooked: boolean;
}

export const emptyTyped = (day: ISODate): Typed => ({ name: "", phone: "", when: { day, time: "" }, withWhom: "", justBooked: true });

/** `moving`: it is about to be given a time, and one that has passed is none, so its day starts at
 *  today. Any other change leaves it on its own day, passed or not. */
export function typedOf(item: Appointment, today: ISODate, moving = true): Typed {
  const [day = today, time = ""] = formatISTInput(item.starts_at).split("T");
  return {
    name: item.name ?? "",
    phone: item.phone_e164 ? formatPhone(item.phone_e164) : "",
    when: moving && day < today ? { day: today, time: "" } : { day, time },
    withWhom: item.with_whom ?? "",
    justBooked: true,
  };
}

/** One person: added, or changed. `only="time"` asks the day and time alone. */
export function PersonForm({
  today,
  words,
  change,
  only,
  typed,
  onTyped,
  onDone,
}: {
  today: ISODate;
  words: OwnWords;
  /** The one being changed; left out, a new one is added. */
  change?: Appointment;
  only?: "time";
  typed?: Typed;
  onTyped?: (typed: Typed) => void;
  onDone: (saved: Appointment) => void;
}) {
  const { session } = useClientRealm();
  const formId = useId();
  const [own, setOwn] = useState<Typed>(() => typed ?? (change ? typedOf(change, today, only === "time") : emptyTyped(today)));
  const now = typed ?? own;
  const set = (patch: Partial<Typed>) => (onTyped ?? setOwn)({ ...now, ...patch });
  const [asked, setAsked] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  const add = useAddAppointment(session);
  const adding = useActionFeedback(add, {
    errorDisplay: "inline",
    successToast: (saved) => say("{who} is down for {day} at {time}", placed(saved)),
  });
  const save = useChangeAppointment(session);
  const saving = useActionFeedback(save, {
    errorDisplay: "inline",
    successToast: (saved) => (only ? say("Moved to {day} at {time}", placed(saved)) : say("Saved")),
  });
  const placed = (saved: Appointment) => ({
    who: whoOf(saved),
    day: dayInside(dayOf(saved.starts_at), today),
    time: timeOf(saved.starts_at),
  });
  const status = change ? saving.status : adding.status;
  const error = change ? save.error : add.error;
  const pending = status === "pending";

  const startsAt = instantOf(now.when);
  const phone = normalizePhone(now.phone);
  // A calendar event may come without a number, and may stay so while something else is put right.
  const phoneNeeded = !only && !(change && change.phone_e164 === null && now.phone.trim() === "");
  const problems = {
    phone: phoneNeeded && phone === null ? (now.phone.trim() ? say("Check the number. A mobile has 10 digits.") : say("Give the number to call.")) : null,
    time: startsAt === null ? say("Give the time, like 4:30 pm.") : null,
  };

  // Left at its time and number, nobody is asked again, whatever that time alone would plan.
  const asksAgain =
    !change || startsAt === null || Date.parse(startsAt) !== Date.parse(change.starts_at) || (!only && phone !== null && phone !== change.phone_e164);

  const submit = () => {
    setAsked(true);
    if (problems.phone || problems.time || startsAt === null) {
      // The words are drawn first, so the box is focused with its reason beside it.
      window.setTimeout(() => form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(), 0);
      return;
    }
    const name = now.name.trim() || null;
    const withWhom = now.withWhom.trim() || null;
    if (!change) {
      if (phone) add.mutate({ name, phone, starts_at: startsAt, with_whom: withWhom, just_booked: now.justBooked }, { onSuccess: onDone });
      return;
    }
    const patch: AppointmentPatch = { expected_updated_at: change.updated_at };
    // Asked for the time alone, the one it had is an answer too: its event may have lost it.
    if (only || Date.parse(startsAt) !== Date.parse(change.starts_at)) patch.starts_at = startsAt;
    if (!only) {
      if (name !== change.name) patch.name = name ?? "";
      if (phone && phone !== change.phone_e164) patch.phone = phone;
      if (withWhom !== change.with_whom) patch.with_whom = withWhom ?? "";
    }
    save.mutate({ id: change.id, change: patch }, { onSuccess: onDone });
  };

  return (
    <form
      ref={form}
      id={formId}
      noValidate
      className="space-y-3.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending) submit();
      }}
    >
      {only ? null : (
        <>
          <Field label={say("Name")}>
            {(control) => (
              <input
                {...control}
                value={now.name}
                onChange={(event) => set({ name: event.target.value })}
                autoComplete="off"
                autoCapitalize="words"
                enterKeyHint="next"
                className={`${FIELD_FLUSH} mt-1`}
              />
            )}
          </Field>
          <Field label={say("Phone number")} error={asked ? problems.phone : null}>
            {(control) => (
              <input
                {...control}
                type="tel"
                inputMode="tel"
                required
                autoComplete="off"
                enterKeyHint="next"
                value={now.phone}
                onChange={(event) => set({ phone: event.target.value })}
                className={`${FIELD_FLUSH} mt-1 tabular-nums`}
              />
            )}
          </Field>
        </>
      )}
      <WhenFields value={now.when} today={today} timeError={asked ? problems.time : null} onChange={(when) => set({ when })} />
      {only ? null : <WithField value={now.withWhom} onChange={(withWhom) => set({ withWhom })} />}
      {change ? null : <JustBooked checked={now.justBooked} disabled={pending} onChange={(justBooked) => set({ justBooked })} />}
      {asksAgain && (only || phone !== null) ? <CallAhead startsAt={startsAt} justBooked={!change && now.justBooked} today={today} /> : null}
      <FormFoot problem={error ? <ProblemNotice error={error} /> : null} busy={pending}>
        <ActionButton
          type="submit"
          form={formId}
          className="max-sm:basis-full"
          status={status}
          retryable={retryCanCure(error)}
          pendingLabel={change ? say("Saving…") : say("Adding…")}
          successLabel={change ? say("Saved") : say("Added")}
        >
          {only ? say("Move it") : change ? say("Save") : say("Add {booking}", { booking: words.booking })}
        </ActionButton>
      </FormFoot>
    </form>
  );
}

/** Whom they come to see: typed, with the names used before offered as it is. */
function WithField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { session } = useClientRealm();
  const names = useAppointmentPeople(session).data?.with_whom ?? [];
  const listId = useId();
  return (
    <Field
      label={
        <>
          {say("With")} <span className="text-ink-faint">{say("(optional)")}</span>
        </>
      }
    >
      {(control) => (
        <>
          <input
            {...control}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            list={names.length > 0 ? listId : undefined}
            autoComplete="off"
            autoCapitalize="words"
            enterKeyHint="done"
            className={`${FIELD_FLUSH} mt-1`}
          />
          {names.length > 0 ? (
            <datalist id={listId}>
              {names.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          ) : null}
        </>
      )}
    </Field>
  );
}

/** The words with no approved Telugu yet. */
const JUST_BOOKED = "They booked just now";
const JUST_BOOKED_HINT = "Then nobody calls to remind them soon after";

function JustBooked({ checked, disabled, onChange }: { checked: boolean; disabled: boolean; onChange: (checked: boolean) => void }) {
  const hint = useId();
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 has-disabled:cursor-default">
      <input type="checkbox" className="peer sr-only" checked={checked} disabled={disabled} aria-describedby={hint} onChange={(event) => onChange(event.target.checked)} />
      <TickMark className="size-6.5" />
      <span className="min-w-0">
        <span className="block text-body font-semibold text-ink">{JUST_BOOKED}</span>
        <span id={hint} className="block text-meta leading-5 text-ink-muted">
          {JUST_BOOKED_HINT}
        </span>
      </span>
    </label>
  );
}

/** When they will be called or messaged for the time given, before anything is saved. */
function CallAhead({ startsAt, justBooked, today }: { startsAt: string | null; justBooked: boolean; today: ISODate }) {
  const { session } = useClientRealm();
  const next = useNextCall(session, startsAt, justBooked).data;
  const said = !startsAt || !next ? null : next.at === null ? noCallWords(next.reason) : aheadWords(next, next.at, dayOf(startsAt), today);
  const Icon = !next?.at ? PhoneOff : next.by === "whatsapp" ? MessageCircle : PhoneCall;
  return (
    <div role="status">
      {said ? (
        <p
          data-place={next?.at ? "sea" : undefined}
          className={`flex items-center gap-2.5 rounded-card px-3 py-2.5 text-body font-semibold ${next?.at ? "bg-(--place-tint) text-(--place)" : "bg-surface-muted text-ink-muted"}`}
        >
          <Icon aria-hidden className="size-4.5 shrink-0" />
          <span className="min-w-0 tabular-nums [overflow-wrap:anywhere]">{said}</span>
        </p>
      ) : null}
    </div>
  );
}

function aheadWords(next: NextCall, at: string, booked: ISODate, today: ISODate): string {
  const day = dayOf(at);
  const time = timeOf(at);
  if (next.by === "whatsapp") {
    // Whether they have is known only once the message is due.
    const agreed = "if they agreed to WhatsApp";
    if (next.kind === "late") return `WhatsApp at ${time} if they are not here, ${agreed}`;
    return `WhatsApp ${day === booked ? "" : `${dayInside(day, today)} `}at ${time}, ${agreed}`;
  }
  const who = next.agent_name ?? say("Your agent");
  if (next.kind === "late") return say("{who} will call at {time} if they are not here", { who, time });
  return day === booked
    ? say("{who} will remind them at {time}", { who, time })
    : say("{who} will remind them {day} at {time}", { who, day: dayInside(day, today), time });
}

