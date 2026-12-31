"use client";

/** The four moments a booking reaches somebody at, and what is set once for all of them. */

import { Bell, CalendarCheck, Clock, Heart, Phone, SlidersHorizontal, Sparkle } from "lucide-react";
import Link from "next/link";
import { useId, type ReactNode } from "react";

import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import type { BookingMessageKind, ReachBy } from "@/lib/api/appointments";
import { useClientRealm } from "@/lib/api/session";
import { clockAsInstant } from "@/lib/clock";
import { openAssistant } from "@/lib/copilot/launcher";
import { say } from "@/lib/words/say";

import { TickMark } from "../../agents/[agentId]/transfer/parts";
import { calendarProblem, minutesWords } from "../appointmentWords";
import { NOT_REACHED, STANDING, WORDS } from "./messageWords";
import { AddAddress, Aside, ChatPreview, FigureField, LABEL, MomentCard, PAIR, PlainCard, ReachChoice, SelectField, Spoken, Trouble } from "./parts";
import { messageOf, waitsThatFit, whatsAppIsDown, withWait, type Draft } from "./settingsDraft";

/** "19:00" of "19:00:00". */
const hourMinute = (value: string) => value.slice(0, 5);

/** The times of day the server offers, sent back as it wrote them. */
function timeField(value: string, values: readonly string[], words: (time: string) => string) {
  return {
    value: hourMinute(value),
    options: values.map(hourMinute).map((each) => ({ value: each, label: words(clockAsInstant(each)) })),
    picked: (next: string) => values.find((each) => hourMinute(each) === next),
  };
}

const usesCall = (by: ReachBy) => by !== "whatsapp";
const usesWhatsApp = (by: ReachBy) => by !== "call";

/** A choice of WhatsApp that is on and reaches nobody, with the press that puts it right. */
function NotReached({ draft: { now }, on, by, kind }: { draft: Draft; on: boolean; by: ReachBy; kind: BookingMessageKind }) {
  const { state } = now.whatsapp;
  if (!on || !usesWhatsApp(by) || state === "ready" || !whatsAppIsDown(state)) return null;
  return (
    <Trouble tone="warn" fix={STANDING[state].fix}>
      {NOT_REACHED[by === "both" ? "both" : kind]}
    </Trouble>
  );
}

function Preview({ draft: { now }, kind, tapped = false }: { draft: Draft; kind: BookingMessageKind; tapped?: boolean }) {
  const message = messageOf(now, kind);
  return message ? <ChatPreview message={message} tapped={tapped ? message.buttons[0] : undefined} /> : null;
}

export function WhenTheyBook({ draft, addressSaved }: { draft: Draft; addressSaved: boolean }) {
  const { now, set, locked } = draft;
  const id = useId();
  const noAddress = now.address === null;
  return (
    <MomentCard
      icon={CalendarCheck}
      place="green"
      title={WORDS.booked}
      line={WORDS.bookedLine}
      on={now.booked_message_on}
      locked={locked}
      onSwitch={(on) => set({ booked_message_on: on })}
      side={
        <>
          <Preview draft={draft} kind="booked" />
          {/* The server words it, so it still shows the message as it was saved. */}
          {!noAddress && now.booked_message_address !== addressSaved ? (
            <p role="status" className="text-meta text-ink-muted">
              {WORDS.changesOnceSaved}
            </p>
          ) : null}
        </>
      }
    >
      <div>
        <p id={`${id}-include`} className={LABEL}>
          {WORDS.include}
        </p>
        <div role="group" aria-labelledby={`${id}-include`} className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line px-3.5 py-2.5">
          <label className="flex min-h-11 min-w-0 flex-1 basis-48 cursor-pointer items-center gap-3 has-disabled:cursor-default">
            <input
              type="checkbox"
              className="peer sr-only"
              checked={now.booked_message_address && !noAddress}
              disabled={locked || noAddress}
              aria-describedby={`${id}-address`}
              onChange={(event) => set({ booked_message_address: event.target.checked })}
            />
            <TickMark className="size-6.5" />
            <span className="min-w-0">
              <span className="block text-body font-semibold text-ink">{WORDS.address}</span>
              <span id={`${id}-address`} className="block text-meta leading-5 text-ink-muted [overflow-wrap:anywhere]">
                {now.address ?? WORDS.noAddress}
              </span>
            </span>
          </label>
          {noAddress ? <AddAddress /> : null}
        </div>
      </div>
      <NotReached draft={draft} on={now.booked_message_on} by="whatsapp" kind="booked" />
    </MomentCard>
  );
}

export function BeforeTheTime({ draft, onChangeWords }: { draft: Draft; onChangeWords: () => void }) {
  const { now, set, locked } = draft;
  const { choices } = now;
  const by = now.reminder_by;
  const evening = timeField(now.evening_at, choices.evening_at, WORDS.eveningBefore);
  return (
    <MomentCard
      icon={Bell}
      place="sea"
      title={WORDS.before}
      line={WORDS.beforeLine}
      on={now.reminder_on}
      locked={locked}
      onSwitch={(on) => set({ reminder_on: on })}
      side={
        <>
          {usesWhatsApp(by) ? <Preview draft={draft} kind="reminder" tapped /> : null}
          {usesCall(by) ? <Spoken words={now.says.reminder} after={by === "both"} onChange={onChangeWords} /> : null}
        </>
      }
    >
      <div>
        <ReachChoice
          label={WORDS.remindBy}
          value={by}
          values={["call", "whatsapp", "both"]}
          whatsapp={now.whatsapp.state}
          disabled={locked}
          onChange={(next) => set(withWait(now, { reminder_by: next }))}
        />
        {by === "both" ? <p className="mt-1.5 text-meta leading-5 text-ink-muted">{WORDS.bothLine}</p> : null}
      </div>
      <NotReached draft={draft} on={now.reminder_on} by={by} kind="reminder" />
      <div className={by === "both" ? PAIR : ""}>
        <FigureField
          label={by === "call" ? WORDS.callBefore : WORDS.sendBefore}
          value={now.reminder_minutes}
          values={choices.reminder_minutes}
          words={minutesWords}
          disabled={locked}
          onChange={(value) => set(withWait(now, { reminder_minutes: value }))}
        />
        {by === "both" ? (
          <FigureField
            label={WORDS.thenCallAfter}
            value={now.reply_wait_minutes}
            values={waitsThatFit(now)}
            words={minutesWords}
            disabled={locked}
            onChange={(value) => set({ reply_wait_minutes: value })}
          />
        ) : null}
      </div>
      <SelectField
        label={WORDS.tooEarly}
        value={evening.value}
        options={evening.options}
        disabled={locked}
        onChange={(value) => set({ evening_at: evening.picked(value) })}
      />
      {usesCall(by) ? (
        <div className={now.tries > 0 ? PAIR : ""}>
          <FigureField
            label={WORDS.noAnswer}
            value={now.tries}
            values={choices.tries}
            words={WORDS.callAgain}
            disabled={locked}
            onChange={(value) => set({ tries: value })}
          />
          {now.tries > 0 ? (
            <FigureField
              label={WORDS.callAgainAfter}
              value={now.retry_minutes}
              values={choices.retry_minutes}
              words={minutesWords}
              disabled={locked}
              onChange={(value) => set({ retry_minutes: value })}
            />
          ) : null}
        </div>
      ) : null}
      {now.after_talk_minutes > 0 ? (
        <Aside icon={Sparkle} place="sea">
          <b className="font-semibold">{WORDS.justBooked}</b> {WORDS.justBookedLine(now.after_talk_minutes)}
        </Aside>
      ) : null}
    </MomentCard>
  );
}

export function IfTheyDoNotCome({ draft, onChangeWords }: { draft: Draft; onChangeWords: () => void }) {
  const { now, set, locked } = draft;
  const by = now.late_by;
  return (
    <MomentCard
      icon={Clock}
      place="festival"
      title={WORDS.late}
      line={WORDS.lateLine}
      on={now.late_on}
      locked={locked}
      onSwitch={(on) => set({ late_on: on })}
      side={by === "whatsapp" ? <Preview draft={draft} kind="late" /> : <Spoken words={now.says.late} onChange={onChangeWords} />}
    >
      <ReachChoice label={WORDS.reachBy} value={by} values={["call", "whatsapp"]} whatsapp={now.whatsapp.state} disabled={locked} onChange={(next) => set({ late_by: next })} />
      <NotReached draft={draft} on={now.late_on} by={by} kind="late" />
      <FigureField
        label={by === "call" ? WORDS.callAfter : WORDS.sendAfter}
        value={now.late_minutes}
        values={now.choices.late_minutes}
        words={minutesWords}
        disabled={locked}
        onChange={(value) => set({ late_minutes: value })}
      />
      {by === "whatsapp" ? <Aside icon={Phone}>{now.calendar.credential_id ? WORDS.anotherTime : WORDS.anotherTimeAsked}</Aside> : null}
    </MomentCard>
  );
}

export function AfterTheVisit({ draft }: { draft: Draft }) {
  const { now, set, locked } = draft;
  const by = now.after_by;
  const at = timeField(now.after_at, now.choices.after_at, (time) => time);
  return (
    <MomentCard
      icon={Heart}
      place="sunrise"
      title={WORDS.after}
      line={WORDS.afterLine}
      on={now.after_on}
      locked={locked}
      onSwitch={(on) => set({ after_on: on })}
      side={by === "whatsapp" ? <Preview draft={draft} kind="after" /> : <Aside icon={Phone}>{WORDS.asksHowItWent}</Aside>}
    >
      <ReachChoice label={WORDS.reachBy} value={by} values={["call", "whatsapp"]} whatsapp={now.whatsapp.state} disabled={locked} onChange={(next) => set({ after_by: next })} />
      <NotReached draft={draft} on={now.after_on} by={by} kind="after" />
      <div>
        <div className={PAIR}>
          <FigureField
            label={by === "call" ? WORDS.callThem : WORDS.sendIt}
            value={now.after_days}
            values={now.choices.after_days}
            words={WORDS.daysLater}
            disabled={locked}
            onChange={(value) => set({ after_days: value })}
          />
          <SelectField label={WORDS.at} value={at.value} options={at.options} disabled={locked} onChange={(value) => set({ after_at: at.picked(value) })} />
        </div>
        {now.after_days === 0 ? <p className="mt-1.5 text-meta leading-5 text-ink-muted">{WORDS.sameDay}</p> : null}
      </div>
      {by === "whatsapp" ? <Aside icon={Phone}>{WORDS.callMe}</Aside> : null}
    </MomentCard>
  );
}

const CALENDAR_STATE = {
  in_step: { tone: "ok", says: () => say("In step") },
  checking: { tone: "neutral", says: () => say("Checking") },
  problem: { tone: "stop", says: () => say("Needs fixing") },
} as const;

/** The agent that calls, the calendar these are kept in, and how long each takes in it. */
export function CallsAndCalendar({ draft: { now, set, locked } }: { draft: Draft }) {
  const { session, href } = useClientRealm();
  const { state, problem, credential_id: credential, calendar_id: calendar } = now.calendar;
  const link = (to: "agents" | "integrations", label: string) => (
    <Link href={href(`/c/${session.orgSlug}/${to}`)} className={`${TEXT_ACTION} mx-0`}>
      {label}
    </Link>
  );
  const standing = state === null ? null : CALENDAR_STATE[state];
  const keyOf = (one: { credential_id: string; calendar_id: string }) => `${one.credential_id} ${one.calendar_id}`;
  return (
    <PlainCard icon={SlidersHorizontal} place="evening" title={WORDS.rest} line={WORDS.restLine}>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-3.5 @2xl:grid-cols-3 @2xl:gap-4">
        {now.agents.length === 0 ? (
          <Named label={say("Who calls")}>{link("agents", say("Set up an agent"))}</Named>
        ) : (
          <SelectField
            label={say("Who calls")}
            value={now.agent_id ?? ""}
            disabled={locked}
            options={[
              ...(now.agent_id === null ? [{ value: "", label: say("Choose an agent") }] : []),
              ...now.agents.map((agent) => ({ value: agent.id, label: agent.name })),
            ]}
            onChange={(id) => set({ agent_id: id || null })}
          />
        )}
        <div className="min-w-0">
          {now.calendars.length === 0 ? (
            <Named label={say("Google Calendar")}>{link("integrations", say("Connect it"))}</Named>
          ) : (
            <SelectField
              label={say("Google Calendar")}
              value={credential && calendar ? keyOf({ credential_id: credential, calendar_id: calendar }) : ""}
              disabled={locked}
              options={[
                // One the agents book in is in use without being chosen here, and cannot be put to none.
                ...(credential === null || now.own.includes("credential_id") ? [{ value: "", label: say("None") }] : []),
                ...now.calendars.map((each) => ({ value: keyOf(each), label: each.label })),
              ]}
              onChange={(value) => {
                const picked = now.calendars.find((each) => keyOf(each) === value);
                set({ calendar: picked ? { credential_id: picked.credential_id, calendar_id: picked.calendar_id } : null });
              }}
            />
          )}
          {standing ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              <StatusPill tone={standing.tone}>{standing.says()}</StatusPill>
              {problem ? <span className="min-w-0 text-meta text-danger">{calendarProblem(problem)}</span> : null}
              {state === "problem" && now.calendars.length > 0 ? link("integrations", say("Fix it")) : null}
            </div>
          ) : null}
        </div>
        <FigureField
          label={say("How long one takes")}
          value={now.duration_minutes}
          values={now.choices.duration_minutes}
          words={minutesWords}
          disabled={locked}
          onChange={(value) => set({ duration_minutes: value })}
        />
      </div>
    </PlainCard>
  );
}

/** A setting with a way to somewhere else in place of its box. */
function Named({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className={LABEL}>{label}</p>
      <div className="flex min-h-9 items-center">{children}</div>
    </div>
  );
}

/** Opens Pip with the request begun, for the person to end. */
export const askPip = {
  reminder: (booking: string) => openAssistant({ prompt: say("Change what the agent says when it calls to remind people of their {booking}: ", { booking }) }),
  late: () => openAssistant({ prompt: WORDS.changeLate }),
};
