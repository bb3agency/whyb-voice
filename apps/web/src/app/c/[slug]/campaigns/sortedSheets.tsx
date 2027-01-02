"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Bot, ChevronLeft, ChevronRight, PhoneCall, Quote, Users } from "lucide-react";

import { DatePicker } from "@/components/arc/calendar";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { addDays, todayIST } from "@/components/arc/ist-dates";
import { AgentMark } from "@/components/console/agentMark";
import { Drawer } from "@/components/console/drawer";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { FIELD, ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCount, formatCountOf, formatPhone } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";
import {
  useCallAgainSorted,
  useMovePerson,
  useReassign,
  useSharePeople,
  useSuggestedAim,
  useUndoMark,
  useWriteResult,
  type Chosen,
  type OwnResult,
  type PeopleGroup,
  type SortedPeople,
  type SortedPerson,
} from "@/lib/api/sortedPeople";
import { formatDayShort, formatISTDayShort } from "@/lib/istTime";
import { lightGround } from "@/lib/light/palettes";
import type { Place } from "@/lib/places";

import { AgainOn, HearAt, ResultTiles, SECTION, WideAction, calledName, firstName, useHearing } from "./personParts";

/** Tells once that the action went through. The panel closes by it: one that only drew nothing stayed
 *  in its place, and the next press opened nothing. */
function useDone(succeeded: boolean, onDone: () => void) {
  const tell = useRef(onDone);
  tell.current = onDone;
  useEffect(() => {
    if (succeeded) tell.current();
  }, [succeeded]);
}

/** Whom a press takes, and how many they are. */
export type Taken = { chosen: Chosen; count: number };

/** One person of the undecided after another: what they said, and how the agent would begin. */
function NextCall({ sorted, examples }: { sorted: SortedPeople; examples: { contact_id: string; name: string | null; said: string; said_on: string | null; opens: string }[] }) {
  const [at, setAt] = useState(0);
  const person = examples[at % examples.length];
  if (!person) return null;
  const step = (by: number) => setAt((now) => (now + by + examples.length) % examples.length);
  return (
    <div style={lightGround("festival")} className="rounded-[1.375rem] p-2.5">
      <div className="space-y-3 rounded-[0.9375rem] bg-surface p-4">
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 truncate text-body font-semibold text-ink">{person.name ?? "One of them"}</p>
          {examples.length > 1 ? (
            <div className="flex items-center gap-1 text-meta text-ink-muted">
              <button type="button" aria-label="The person before" className="press grid size-8 place-items-center rounded-lg hover:bg-surface-muted" onClick={() => step(-1)}>
                <ChevronLeft aria-hidden className="size-4" />
              </button>
              Example {at + 1} of {examples.length}
              <button type="button" aria-label="The next person" className="press grid size-8 place-items-center rounded-lg hover:bg-surface-muted" onClick={() => step(1)}>
                <ChevronRight aria-hidden className="size-4" />
              </button>
            </div>
          ) : null}
        </div>
        <div className="max-w-[88%]">
          <p className="mb-1 text-meta text-ink-muted">{person.said_on ? `Said on ${formatISTDayShort(person.said_on)}` : "Said last time"}</p>
          <p className="rounded-2xl rounded-tl-[4px] bg-surface-muted px-3.5 py-2.5 text-body text-ink">{person.said}</p>
        </div>
        <div className="ml-auto max-w-[88%]">
          <p className="mb-1 flex items-center justify-end gap-1.5 text-meta text-ink-muted">
            {sorted.agent.name}, this time
            <AgentMark id={sorted.agent.id} name={sorted.agent.name} size="sm" />
          </p>
          <p className="rounded-2xl rounded-tr-[4px] bg-brand-strong px-3.5 py-2.5 text-body text-white">{person.opens}</p>
        </div>
      </div>
    </div>
  );
}

/** A second call by the agent, which is told what was said on the first and what to do now. */
export function AgentCallsAgain({ campaignId, sorted, group, taken, onClose, onDone }: { campaignId: string; sorted: SortedPeople; group: PeopleGroup; taken: Taken; onClose: () => void; onDone: () => void }) {
  const { session } = useClientRealm();
  // Nobody has spoken with those not reached: the campaign's own goal is the whole of it.
  const spoken = group !== "not_reached";
  const aims = group === "interested" || group === "undecided";
  const suggested = useSuggestedAim(session, campaignId, group, aims);
  const [own, setOwn] = useState<string | null>(null);
  const aim = own ?? suggested.data?.aim ?? "";
  const today = todayIST();
  const [when, setWhen] = useState<"asked" | "day">(spoken ? "asked" : "day");
  const [day, setDay] = useState(addDays(today, 1));
  const book = useCallAgainSorted(session, campaignId);
  useDone(book.isSuccess, onDone);
  const { count } = taken;
  const booking = useActionFeedback(book, {
    errorTitle: "Could not book these calls",
    errorDisplay: "inline",
    successToast: (data) =>
      `${formatCountOf(data.people, "person", "people")} will be called${data.first_day === data.last_day ? ` on ${formatDayShort(data.first_day)}` : `, ${formatDayShort(data.first_day)} to ${formatDayShort(data.last_day)}`}`,
    // Out of those the button named: the server's own count is out of everybody in the group.
    successDescription: (data) => {
      const out = count - data.people;
      return out > 0 ? `${formatCount(out)} ${out === 1 ? "was" : "were"} left out: on your do-not-call list, or already to be called.` : undefined;
    },
  });
  const name = sorted.agent.name;
  // The days are those of everybody in the group.
  const days = "group" in taken.chosen && !taken.chosen.reason ? sorted.groups[group]?.days : undefined;
  const making = aims && own === null && (suggested.isPending || suggested.data?.state === "making");
  if (book.isSuccess) return null;
  return (
    <Drawer
      open
      onClose={onClose}
      dirty={own !== null}
      busy={book.isPending}
      initialFocus="container"
      title={`${name} calls ${count === 1 ? "them" : formatCountOf(count, "person", "people")} again`}
      description={spoken ? "And remembers what each one said." : "With the campaign's own script."}
      footer={
        <div className="flex grow flex-wrap items-center justify-between gap-3">
          <p className="text-meta text-ink-muted">One try each, in your calling hours</p>
          <ActionButton
            type="button"
            status={booking.status}
            retryable={booking.retryable}
            disabled={spoken && !aim.trim()}
            onClick={() => booking.run({ ...taken.chosen, aim: spoken ? aim.trim() : null, when, day: when === "day" ? day : null })}
          >
            <PhoneCall aria-hidden className="h-4 w-4" /> {count === 1 ? "Call them" : `Call ${formatCount(count)} people`}
          </ActionButton>
        </div>
      }
    >
      <div className="space-y-6">
        {booking.error ? <ProblemNotice what="These calls were not booked." error={booking.error} /> : null}
        {suggested.data?.examples.length ? <NextCall sorted={sorted} examples={suggested.data.examples} /> : null}
        {spoken ? (
          <label className="block">
            <span className={SECTION}>What should {name} do?</span>
            <span className="block text-meta text-ink-muted">
              {making ? "Pip is writing a suggestion from what these people said…" : suggested.data?.aim ? "Pip wrote this from what these people said. Change it if you like." : "In a line or two, in your own words."}
            </span>
            {making ? <Skeleton rows={2} label="Writing a suggestion" /> : <textarea rows={3} maxLength={400} className={`${FIELD} mt-2.5`} value={aim} onChange={(event) => setOwn(event.target.value)} />}
          </label>
        ) : null}
        <section>
          <h3 className={SECTION}>When?</h3>
          {spoken && count > 1 ? (
            <div className="mt-2.5">
              <SegmentedControl
                label="When"
                value={when}
                onValueChange={(next) => setWhen(next as "asked" | "day")}
                options={[
                  { value: "asked", label: "The day they asked" },
                  { value: "day", label: "One day" },
                ]}
              />
            </div>
          ) : null}
          {when === "asked" ? (
            <p className="mt-2.5 text-body text-ink-muted">
              {days?.named && days.last && count > 1
                ? `${formatCount(days.named)} gave a day, up to ${formatDayShort(days.last)}. The rest are called${days.first ? ` from ${formatDayShort(days.first)}` : " first"}.`
                : "On the day they gave, or as soon as your calling hours allow."}
            </p>
          ) : (
            <div className="mt-2.5">
              <DatePicker label="Day" hideLabel value={day} onChange={(next) => next && setDay(next)} min={today} className="w-44" />
            </div>
          )}
        </section>
      </div>
    </Drawer>
  );
}

/** A colour each, by their place in the list. */
const MEMBER_PLACES: readonly Place[] = ["rose", "sea", "evening", "festival", "garden", "sunrise"];

/** People shared out evenly among the team, each of whom is told. */
export function ShareOut({ campaignId, sorted, taken, onClose, onDone }: { campaignId: string; sorted: SortedPeople; taken: Taken; onClose: () => void; onDone: () => void }) {
  const { session } = useClientRealm();
  const [on, setOn] = useState<ReadonlySet<string>>(() => new Set(sorted.team.filter((member) => !member.you).map((member) => member.id)));
  const share = useSharePeople(session, campaignId);
  useDone(share.isSuccess, onDone);
  const chosen = sorted.team.filter((member) => on.has(member.id));
  // Nobody is told of what they gave themselves.
  const toTell = chosen.filter((member) => !member.you).length;
  const sharing = useActionFeedback(share, {
    errorTitle: "Could not share them",
    errorDisplay: "inline",
    successToast: (data) => `${formatCountOf(data.people, "person", "people")} ${toTell ? "shared. Each was told." : data.people === 1 ? "is yours to call" : "are yours to call"}`,
  });
  const { count } = taken;
  const each = (id: string) => {
    const at = chosen.findIndex((member) => member.id === id);
    return Math.floor(count / chosen.length) + (at < count % chosen.length ? 1 : 0);
  };
  if (share.isSuccess) return null;
  return (
    <Drawer
      open
      fit
      onClose={onClose}
      dirty={false}
      busy={share.isPending}
      initialFocus="container"
      title={count === 1 ? "Who calls them?" : `Who calls these ${formatCount(count)} people?`}
      description={count === 1 ? "They call from their own phone." : "Shared evenly. They call from their own phones."}
      footer={
        <div className="flex grow flex-wrap items-center justify-between gap-3">
          <p className="text-meta text-ink-muted">{chosen.length && !toTell ? "They go on your own list" : "Each is told now, by notification and email"}</p>
          <ActionButton type="button" status={sharing.status} retryable={sharing.retryable} disabled={!chosen.length} onClick={() => sharing.run({ ...taken.chosen, user_ids: chosen.map((member) => member.id) })}>
            <Users aria-hidden className="h-4 w-4" /> Share {formatCountOf(count, "person", "people")}
          </ActionButton>
        </div>
      }
    >
      <div className="space-y-5">
        {sharing.error ? <ProblemNotice what="They were not shared." error={sharing.error} /> : null}
        <ul className="space-y-2">
          {sorted.team.map((member, at) => {
            const ticked = on.has(member.id);
            return (
              <li key={member.id} data-place={MEMBER_PLACES[at % MEMBER_PLACES.length]}>
                <label className={`flex cursor-pointer items-center gap-3 rounded-2xl p-2.5 ${ticked ? "ring-2 ring-(--place)" : "ring-1 ring-line"}`}>
                  <input
                    type="checkbox"
                    className="ml-1 h-5 w-5 shrink-0 accent-brand-strong"
                    checked={ticked}
                    onChange={() => {
                      const next = new Set(on);
                      if (!next.delete(member.id)) next.add(member.id);
                      setOn(next);
                    }}
                  />
                  <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-(--place-tint) text-body font-semibold text-(--place)">
                    {member.name
                      .split(" ")
                      .slice(0, 2)
                      .map((word) => word[0])
                      .join("")}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body font-semibold text-ink">{member.you ? "You" : member.name}</span>
                    <span className="block text-meta text-ink-muted">{member.doing ? `${formatCount(member.doing)} still to call` : "Free now"}</span>
                  </span>
                  {ticked ? <span className="pr-2 text-body tabular-nums text-ink">{formatCountOf(each(member.id), "person", "people")}</span> : null}
                </label>
              </li>
            );
          })}
        </ul>
        <p className="text-body text-ink-muted">They see what was said and can hear the call. {sorted.agent.name} does not call them meanwhile.</p>
      </div>
    </Drawer>
  );
}

/** Who has this one person, and a way to hand them to somebody else. */
function Reassign({ campaignId, person, sorted }: { campaignId: string; person: SortedPerson; sorted: SortedPeople }) {
  const { session } = useClientRealm();
  const [open, setOpen] = useState(false);
  const give = useReassign(session, campaignId);
  const who = firstName(person);
  const named = (id: string | null) => sorted.team.find((member) => member.id === id);
  const giving = useActionFeedback(give, {
    errorTitle: "Could not reassign them",
    successToast: (data) => {
      const to = named(data.with_id);
      return to ? `${who} is with ${to.you ? "you" : to.name} now` : `${who} is back with the business`;
    },
  });
  if (!person.lead_id) return null;
  const lead = person.lead_id;
  const holds = named(person.with_id);
  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <h3 className={SECTION}>{person.with_id ? `With ${holds?.you ? "you" : (person.with_name ?? "somebody who left")}` : "With nobody"}</h3>
        <button type="button" aria-expanded={open} className={SECONDARY_BUTTON_SM} onClick={() => setOpen(!open)}>
          <Users aria-hidden className="h-3.5 w-3.5" /> Reassign
        </button>
      </div>
      {open ? (
        <div role="group" aria-label={`Who calls ${who}?`} className="mt-2.5 flex flex-wrap gap-2">
          {[...sorted.team.filter((member) => member.id !== person.with_id).map((member) => ({ id: member.id as string | null, label: member.you ? "Me" : member.name })), { id: null, label: "Nobody" }].map((to) => (
            <button
              key={to.id ?? "nobody"}
              type="button"
              className="press min-h-11 rounded-xl bg-brand-soft px-4 text-body font-semibold text-brand-strong"
              onClick={() => {
                // The choices go with the press, so one person is handed over once.
                setOpen(false);
                giving.run({ lead, to: to.id });
              }}
            >
              {to.label}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

const MOVES: Record<"interested" | "undecided" | "not_interested", { label: string; place: Place }> = {
  interested: { label: "Interested", place: "green" },
  undecided: { label: "Undecided", place: "festival" },
  not_interested: { label: "Not interested", place: "rose" },
};

/**
 * Why somebody is in this group: their own words, each a press away from being heard. Whoever reads it
 * can put them in another group, and that choice stands over ours until a newer call.
 */
export function TheirWords({
  campaignId,
  sorted,
  group,
  label,
  place,
  person,
  callHref,
  mayDecide,
  onAgent,
  onTeam,
  onResult,
  onClose,
}: {
  campaignId: string;
  sorted: SortedPeople;
  group: PeopleGroup;
  /** The group's name, or "Not clear". */
  label: string;
  place: Place;
  person: SortedPerson;
  callHref: (id: string) => string;
  mayDecide: boolean;
  onAgent: () => void;
  onTeam: () => void;
  onResult: () => void;
  onClose: () => void;
}) {
  const { session } = useClientRealm();
  const hearing = useHearing(person.call_id);
  const undo = useUndoMark(session, campaignId);
  const undoing = useActionFeedback(undo, { errorTitle: "Could not put them back" });
  const move = useMovePerson(session, campaignId);
  const moving = useActionFeedback(move, {
    errorTitle: "Could not move them",
    successToast: (_data, { to }) => `${calledName(person)} moved to ${MOVES[to].label}`,
    undo: (data) => undoing.run(data.mark_id),
  });
  const alone = sorted.team.length < 2;
  const held = person.with_id !== null;
  const unclear = label !== MOVES[group as keyof typeof MOVES]?.label;
  const to = (Object.keys(MOVES) as (keyof typeof MOVES)[]).filter((each) => each !== group || unclear);
  return (
    <Drawer
      open
      fit
      onClose={onClose}
      dirty={false}
      initialFocus="container"
      title={calledName(person)}
      description={person.name ? formatPhone(person.phone_e164) : undefined}
      footer={
        held && !person.result ? (
          <div className="flex grow justify-end">
            <ActionButton type="button" onClick={onResult}>
              Add result
            </ActionButton>
          </div>
        ) : mayDecide && !held && person.to_call ? (
          <div className="grid grow grid-cols-2 gap-2">
            <WideAction icon={Bot} label="Agent calls" main={group !== "interested"} onPress={onAgent} />
            <WideAction icon={alone ? PhoneCall : Users} label={alone ? "I call" : "My team calls"} main={group === "interested"} onPress={onTeam} />
          </div>
        ) : undefined
      }
    >
      <div className="space-y-6">
        <section data-place={place} className="space-y-3">
          <h3 className={SECTION}>
            {label}: {person.why.charAt(0).toLowerCase() + person.why.slice(1)}
          </h3>
          {person.said.length || person.call_id ? (
            <div style={lightGround(place === "festival" ? "festival" : "evening")} className="rounded-[1.375rem] p-2.5">
              <div className="rounded-[0.9375rem] bg-surface p-4">
                {person.said.length ? (
                  <>
                    <p className="flex items-center gap-1.5 text-meta text-ink-muted">
                      <Quote aria-hidden className="size-3.5" /> In their own words
                    </p>
                    <ul className="mt-2.5 space-y-2">
                      {person.said.map((line, at) => (
                        <li key={at} className="flex items-center gap-2.5">
                          {hearing.may && line.at_ms !== null ? <HearAt ms={line.at_ms} hearing={hearing} /> : null}
                          <span className="min-w-0 rounded-2xl rounded-tl-[4px] bg-surface-muted px-3.5 py-2.5 text-body text-ink [text-wrap:pretty]">{line.words}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {person.call_id ? (
                  <Link href={callHref(person.call_id)} className={`${TEXT_ACTION_SM} ${person.said.length ? "mt-3" : ""}`}>
                    Open the whole call <ArrowRight aria-hidden className="h-3.5 w-3.5" />
                  </Link>
                ) : null}
                {hearing.player}
              </div>
            </div>
          ) : null}
        </section>
        {held && !alone ? <Reassign campaignId={campaignId} person={person} sorted={sorted} /> : null}
        {mayDecide && group !== "not_reached" ? (
          <section>
            <h3 className={SECTION}>{unclear ? `Where does ${firstName(person)} belong?` : `Wrong place? Move ${firstName(person)} to`}</h3>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {to.map((each) => (
                <button
                  key={each}
                  type="button"
                  data-place={MOVES[each].place}
                  onClick={() => {
                    moving.run({ person: person.id, to: each });
                    onClose();
                  }}
                  className="press min-h-11 rounded-xl bg-(--place-tint) px-4 text-body font-semibold text-(--place)"
                >
                  {MOVES[each].label}
                </button>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </Drawer>
  );
}

/** What came of a call somebody of the team made on their own phone. */
export function HowItWent({ campaignId, sorted, person, onClose, onDone }: { campaignId: string; sorted: SortedPeople; person: SortedPerson; onClose: () => void; onDone: () => void }) {
  const { session } = useClientRealm();
  const [chosen, setChosen] = useState<OwnResult | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const undo = useUndoMark(session, campaignId);
  const undoing = useActionFeedback(undo, { errorTitle: "Could not take it back" });
  const write = useWriteResult(session, campaignId);
  useDone(write.isSuccess, onDone);
  // Whoever has them is reminded, which may be somebody else than the owner who writes this.
  const holder = sorted.team.find((member) => member.id === person.with_id);
  const reminded = !holder || holder.you ? "You are" : `${holder.name.split(" ")[0]} is`;
  const writing = useActionFeedback(write, {
    errorTitle: "Could not save how it went",
    errorDisplay: "inline",
    successToast: () => `${calledName(person)}: ${chosen?.label ?? "Saved"}`,
    undo: (data) => undoing.run(data.mark_id),
  });
  const again = chosen?.does === "again";
  const today = todayIST();
  const on = day ?? (person.call_on && person.call_on > today ? person.call_on : addDays(today, 1));
  if (write.isSuccess) return null;
  return (
    <Drawer
      open
      fit
      onClose={onClose}
      dirty={chosen !== null || note !== ""}
      busy={write.isPending}
      initialFocus="container"
      title={`How did it go with ${calledName(person)}?`}
      footer={
        <div className="flex grow flex-wrap items-center justify-between gap-3">
          <p className="text-meta text-ink-muted">{!chosen ? "Choose what came of it" : again ? `${reminded} reminded on ${formatDayShort(on)}` : chosen.does === "done" ? "Counted as a result of this campaign" : chosen.does === "stop" ? "Taken off the list" : "Stays on the list"}</p>
          <ActionButton type="button" status={writing.status} retryable={writing.retryable} disabled={!chosen} onClick={() => chosen && writing.run({ person: person.id, key: chosen.key, call_on: again ? on : null, note: note.trim() || null })}>
            Save
          </ActionButton>
        </div>
      }
    >
      <div className="space-y-6">
        {writing.error ? <ProblemNotice what="It was not saved." error={writing.error} /> : null}
        <div style={lightGround("evening")} className="rounded-[1.375rem] p-2.5">
          <div className="rounded-[0.9375rem] bg-surface p-4">
            <p className="text-meta text-ink-muted">On the agent&apos;s call</p>
            <p className="mt-1 text-body text-ink">{person.why}</p>
          </div>
        </div>
        <ResultTiles results={sorted.results} chosen={chosen?.key ?? null} onChoose={setChosen} />
        {again ? <AgainOn named={person.call_on} on={on} onDay={setDay} /> : null}
        <label className="block">
          <span className={SECTION}>Note</span>
          <textarea rows={2} className={`${FIELD} mt-2`} value={note} onChange={(event) => setNote(event.target.value)} />
        </label>
      </div>
    </Drawer>
  );
}
