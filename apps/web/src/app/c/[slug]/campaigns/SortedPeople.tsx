"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ArrowRight, Ban, Bot, CalendarClock, Check, ChevronLeft, ChevronRight, Download, MessageCircleQuestion, Play, PhoneCall, PhoneMissed, Quote, Trophy, Users, type LucideIcon } from "lucide-react";

import { DatePicker } from "@/components/arc/calendar";
import { ChipGroup } from "@/components/arc/chip-group";
import { addDays, todayIST } from "@/components/arc/ist-dates";
import { AgentMark } from "@/components/console/agentMark";
import { useToast } from "@/components/arc/toastStore";
import { CopyButton } from "@/components/interior/copy-button";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { SwipeActions } from "@/components/arc/swipe-actions";
import { PERSON_NAME, PersonRow } from "@/components/console/personRow";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { Drawer } from "@/components/console/drawer";
import { Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { FIELD, PRIMARY_BUTTON, SECONDARY_BUTTON, SECONDARY_BUTTON_SM, Skeleton, formatCount, formatPhone } from "@/components/ui";
import {
  PEOPLE_GROUPS,
  useSortedGroup,
  useSortedPeople,
  type PeopleGroup,
  type SortedPeople as Sorted,
  type SortedPerson,
} from "@/lib/api/sortedPeople";
import { useClientRealm } from "@/lib/api/session";
import { formatDayShort } from "@/lib/istTime";
import { lightGround } from "@/lib/light/palettes";

import type { Place } from "@/lib/places";


const GROUP: Record<PeopleGroup, { label: string; hint: string; place: string; title: (n: string) => string; line: string }> = {
  interested: {
    label: "Interested",
    hint: "Call them soon",
    place: "green",
    title: (n) => `${n} people are interested`,
    line: "They said yes, or asked for the next step.",
  },
  undecided: {
    label: "Undecided",
    hint: "Your choice",
    place: "festival",
    title: (n) => `${n} people are undecided`,
    line: "They did not say yes, and did not say no.",
  },
  not_interested: {
    label: "Not interested",
    hint: "Left alone",
    place: "rose",
    title: (n) => `${n} people are not interested`,
    line: "Nobody calls them again for this campaign.",
  },
  not_reached: {
    label: "Not reached",
    hint: "Every try was made",
    place: "sea",
    title: (n) => `${n} people were not reached`,
    line: "Calling them many more times can bring spam complaints.",
  },
};

/** The four groups with how many are in each; on the progress page each one opens its list. */
export function GroupTiles({ sorted, chosen, onChoose }: { sorted: Sorted; chosen?: PeopleGroup; onChoose: (group: PeopleGroup) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {PEOPLE_GROUPS.map((group) => (
        <button
          key={group}
          type="button"
          data-place={GROUP[group].place}
          aria-pressed={chosen === undefined ? undefined : chosen === group}
          onClick={() => onChoose(group)}
          className={`press min-w-0 rounded-xl bg-(--place-tint) px-3.5 py-3 text-left outline-offset-2 ${chosen === group ? "ring-2 ring-(--place)" : ""}`}
        >
          <span className="block text-meta text-ink-muted">{GROUP[group].label}</span>
          <span className="mt-1 block text-title tabular-nums text-(--place) sm:text-figure">{formatCount(sorted.groups[group].count)}</span>
          <span className="block text-meta text-ink-muted">{GROUP[group].hint}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * On the progress page once everybody has been called: where the list stands, and the way to act on it.
 * The two groups nobody has to act on open right here; the other two are tabs of their own.
 */
export function AfterTheCalls({ slug, campaignId, onOpen }: { slug: string; campaignId: string; onOpen: (group: PeopleGroup) => void }) {
  const { session, href } = useClientRealm();
  const sorted = useSortedPeople(session, campaignId);
  const [chosen, setChosen] = useState<PeopleGroup | undefined>();
  const [reason, setReason] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const people = useSortedGroup(session, campaignId, chosen ?? "not_reached", reason, chosen !== undefined);
  if (!sorted.data) return null;
  const here = chosen ? sorted.data.groups[chosen] : undefined;
  return (
    <Panel className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-heading text-ink">Your {formatCount(sorted.data.called)} people are sorted</h2>
          <p className="text-body text-ink-muted">Start with the interested ones.</p>
        </div>
        <button type="button" className={PRIMARY_BUTTON} onClick={() => onOpen("interested")}>
          See the interested
        </button>
      </div>
      <GroupTiles
        sorted={sorted.data}
        chosen={chosen}
        onChoose={(group) => {
          if (group === "interested" || group === "undecided") return onOpen(group);
          setReason(null);
          setChosen(chosen === group ? undefined : group);
        }}
      />
      {chosen && here ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body text-ink-muted">{GROUP[chosen].line}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={SECONDARY_BUTTON_SM}>
                <Download aria-hidden className="h-3.5 w-3.5" /> CSV
              </button>
              {here.can_try ? (
                <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setSheet({ kind: "agent", count: here.can_try! })}>
                  <PhoneCall aria-hidden className="h-3.5 w-3.5" /> Try {formatCount(here.can_try)} once more
                </button>
              ) : null}
            </div>
          </div>
          <ChipGroup mode="single" label="Why" value={reason} onChange={(next) => setReason(next ?? null)} allLabel="Everyone" chips={here.reasons.map((each) => ({ value: each.key, label: `${each.label} ${formatCount(each.count)}` }))} />
          <PeopleRows people={people.data?.items} total={people.data?.total ?? 0} onPerson={(person) => setSheet({ kind: "person", person })} />
        </div>
      ) : null}
      {chosen ? <Sheets sheet={sheet} sorted={sorted.data} group={chosen} callHref={(id) => href(`/c/${slug}/calls/${id}`)} onSheet={setSheet} onClose={() => setSheet(null)} /> : null}
    </Panel>
  );
}

type Sheet = { kind: "agent" | "team" | "mine"; count: number } | { kind: "result" | "person"; person: SortedPerson } | null;

/** The last reason under Undecided: the calls nobody could be sorted from. */
const UNCLEAR = "unclear";
const PLACE_THEM = "We could not tell from these calls. Hear one and place it, if you have a minute.";

const PHONE = "(max-width: 639px)";

/** The panels one of the groups can open. */
function Sheets({ sheet, sorted, group, callHref, onSheet, onClose }: { sheet: Sheet; sorted: Sorted; group: PeopleGroup; callHref: (id: string) => string; onSheet: (sheet: Sheet) => void; onClose: () => void }) {
  return (
    <>
      <AgentAgain key={`agent-${sheet?.kind}`} sheet={sheet} sorted={sorted} onClose={onClose} />
      <GiveToTeam key={`team-${sheet?.kind}`} sheet={sheet} sorted={sorted} onClose={onClose} />
      <MyCallList sheet={sheet} sorted={sorted} onClose={onClose} />
      <HowItWent sheet={sheet} sorted={sorted} onClose={onClose} />
      <TheirWords sheet={sheet} sorted={sorted} group={group} callHref={callHref} onSheet={onSheet} onClose={onClose} />
    </>
  );
}

/** One group somebody acts on: what can be done with all of it, then the people. */
export function PeopleOfGroup({ slug, campaignId, group, children }: { slug: string; campaignId: string; group: "interested" | "undecided"; children?: ReactNode }) {
  const { session, href } = useClientRealm();
  const phone = useMediaQuery(PHONE);
  const sorted = useSortedPeople(session, campaignId);
  const [reason, setReason] = useState<string | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [sheet, setSheet] = useState<Sheet>(null);
  const people = useSortedGroup(session, campaignId, group, reason, group === "undecided");
  if (!sorted.data) return <Skeleton rows={6} label="Loading your people" />;
  const here = sorted.data.groups[group];
  // Those we could not read are only looked at when asked for, and no bulk call takes them.
  const unclear = group === "undecided" ? sorted.data.unclear : 0;
  const placing = reason === UNCLEAR;
  const narrowed = here.reasons.find((each) => each.key === reason);
  const count = picked.size || (narrowed?.count ?? here.count - (here.left_out?.count ?? 0));
  const line = here.left_out ? `${formatCount(here.left_out.count)} are ${here.left_out.label} already, so ${formatCount(here.count - here.left_out.count)} are left to call.` : GROUP[group].line;
  const whom = picked.size || narrowed || here.left_out ? `these ${formatCount(count)}` : `all ${formatCount(count)}`;
  const agent = () => setSheet({ kind: "agent", count });
  // Nobody to share with: the people become the owner's own list to call.
  const alone = sorted.data.team.length < 2;
  const team = () => setSheet({ kind: alone ? "mine" : "team", count });
  const callHref = (id: string) => href(`/c/${slug}/calls/${id}`);
  const undecided = group === "undecided";

  if (phone)
    return (
      <div className="flex flex-col gap-4">
        <div style={lightGround(undecided ? "festival" : "green")} className="rounded-[1.375rem] p-2.5">
          <div className="rounded-[0.9375rem] bg-surface p-4">
            <p className="flex items-baseline gap-2">
              <span className="text-[2.25rem] leading-none font-semibold tracking-tight tabular-nums text-ink">{formatCount(here.count)}</span>
              <span className="text-body text-ink-muted">{undecided ? "said neither yes nor no" : "said yes, or want the next step"}</span>
            </p>
            {here.left_out ? <p className="mt-2 text-body text-ink-muted">{line}</p> : null}
            <div className="mt-4 grid grid-cols-2 gap-2">
              <PhoneAction icon={Bot} label="Agent calls" main={undecided} onPress={agent} />
              <PhoneAction icon={alone ? PhoneCall : Users} label={alone ? "I call them" : "My team calls"} main={!undecided} onPress={team} />
            </div>
          </div>
        </div>
        {undecided ? (
          <ByReason
            reasons={here.reasons}
            unclear={unclear}
            people={people.data?.items}
            open={reason}
            onOpen={setReason}
            onPerson={(person) => setSheet({ kind: "person", person })}
            onAgent={() => setSheet({ kind: "agent", count: 1 })}
            alone={alone}
            onTeam={() => setSheet({ kind: alone ? "mine" : "team", count: 1 })}
            onResult={(person) => setSheet({ kind: "result", person })}
          />
        ) : null}
        {children}
        <Sheets sheet={sheet} sorted={sorted.data} group={group} callHref={callHref} onSheet={setSheet} onClose={() => setSheet(null)} />
      </div>
    );

  return (
    <div className="flex flex-col gap-(--panel-gap)">
      <Panel className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-heading text-ink">{GROUP[group].title(formatCount(here.count))}</h2>
            <p className="text-body text-ink-muted">{line}</p>
          </div>
          <div className={`flex flex-wrap gap-2 ${placing ? "invisible" : ""}`}>
            <button type="button" className={undecided ? PRIMARY_BUTTON : SECONDARY_BUTTON} onClick={agent}>
              <Bot aria-hidden className="h-4 w-4" /> Agent calls {whom}
            </button>
            <button type="button" className={`${undecided ? SECONDARY_BUTTON : PRIMARY_BUTTON} ${undecided ? "-order-1" : ""}`} onClick={team}>
              {alone ? <PhoneCall aria-hidden className="h-4 w-4" /> : <Users aria-hidden className="h-4 w-4" />} {alone ? "I call" : "My team calls"} {whom}
            </button>
          </div>
        </div>
        {undecided ? (
          <>
            <ChipGroup
              mode="single"
              label="Why"
              value={reason}
              onChange={(next) => {
                setReason(next ?? null);
                setPicked(new Set());
              }}
              allLabel="Everyone"
              chips={[...here.reasons, ...(unclear ? [{ key: UNCLEAR, label: "Not clear", count: unclear }] : [])].map((each) => ({ value: each.key, label: `${each.label} ${formatCount(each.count)}` }))}
            />
            {placing ? <p className="text-body text-ink-muted">{PLACE_THEM}</p> : null}
            <PeopleRows
              days={!placing}
              people={people.data?.items}
              total={people.data?.total ?? 0}
              picked={placing ? undefined : picked}
              onPick={setPicked}
              onPerson={(person) => setSheet({ kind: "person", person })}
              onResult={(person) => setSheet({ kind: "result", person })}
            />
          </>
        ) : null}
      </Panel>
      {children}
      <Sheets sheet={sheet} sorted={sorted.data} group={group} callHref={callHref} onSheet={setSheet} onClose={() => setSheet(null)} />
    </div>
  );
}

/**
 * Why somebody is in this group: their own words, each a press away from being heard. Whoever reads it
 * can put them in another group, and that choice stands over ours.
 */
function TheirWords({ sheet, sorted, group, callHref, onSheet, onClose }: { sheet: Sheet; sorted: Sorted; group: PeopleGroup; callHref: (id: string) => string; onSheet: (sheet: Sheet) => void; onClose: () => void }) {
  const { toast } = useToast();
  if (sheet?.kind !== "person") return null;
  const person = sheet.person;
  const alone = sorted.team.length < 2;
  const places = (["interested", "undecided", "not_interested"] as const).filter((each) => each !== group);
  const move = (to: PeopleGroup) => {
    onClose();
    toast({ kind: "success", title: `${person.name} moved to ${GROUP[to].label}`, action: { label: "Undo", onClick: () => undefined } });
  };
  return (
    <Drawer
      open
      fit
      onClose={onClose}
      dirty={false}
      initialFocus="container"
      title={person.name}
      description={formatPhone(person.phone_e164)}
      footer={
        person.with_name && !person.result ? (
        <div className="flex grow items-center justify-between gap-3">
          <p className="text-meta text-ink-muted">With {person.with_name}</p>
          <button type="button" className={PRIMARY_BUTTON} onClick={() => onSheet({ kind: "result", person })}>
            Add result
          </button>
        </div>
        ) : (
        <div className="grid grow grid-cols-2 gap-2">
          <PhoneAction icon={Bot} label="Agent calls" main={group === "undecided"} onPress={() => onSheet({ kind: "agent", count: 1 })} />
          <PhoneAction icon={alone ? PhoneCall : Users} label={alone ? "I call" : "My team calls"} main={group !== "undecided"} onPress={() => onSheet({ kind: alone ? "mine" : "team", count: 1 })} />
        </div>
        )
      }
    >
      <div className="space-y-6">
        <section data-place={GROUP[group].place} className="space-y-3">
          <h3 className={SECTION}>
            {GROUP[group].label}: {person.why.charAt(0).toLowerCase() + person.why.slice(1)}
          </h3>
          <div style={lightGround(group === "undecided" ? "festival" : "evening")} className="rounded-[1.375rem] p-2.5">
            <div className="rounded-[0.9375rem] bg-surface p-4">
              <p className="flex items-center gap-1.5 text-meta text-ink-muted">
                <Quote aria-hidden className="size-3.5" /> In their own words
              </p>
              <ul className="mt-2.5 space-y-2">
                {person.said.map((line) => (
                  <li key={line.at} className="flex items-center gap-2.5">
                    <button type="button" aria-label={`Hear it at ${line.at}`} className="press flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-(--place-tint) px-3 text-meta font-semibold tabular-nums text-(--place)">
                      <Play aria-hidden className="size-4" /> {line.at}
                    </button>
                    <span className="min-w-0 rounded-2xl rounded-tl-[4px] bg-surface-muted px-3.5 py-2.5 text-body text-ink [text-wrap:pretty]">{line.words}</span>
                  </li>
                ))}
              </ul>
              <Link href={callHref(person.call_id)} className={`${TEXT_ACTION_SM} mt-3`}>
                Open the whole call <ArrowRight aria-hidden className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </section>
        {person.with_name && !alone ? <Reassign person={person} sorted={sorted} /> : null}
        <section>
          <h3 className={SECTION}>Wrong place? Move {person.name.split(" ")[0]} to</h3>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {places.map((to) => (
              <button key={to} type="button" data-place={GROUP[to].place} onClick={() => move(to)} className="press min-h-11 rounded-xl bg-(--place-tint) px-4 text-body font-semibold text-(--place)">
                {GROUP[to].label}
              </button>
            ))}
          </div>
        </section>
      </div>
    </Drawer>
  );
}

function PhoneAction({ icon: Icon, label, main, onPress }: { icon: LucideIcon; label: string; main: boolean; onPress: () => void }) {
  return (
    <button
      type="button"
      onClick={onPress}
      className={`press flex min-h-12 items-center justify-center gap-2 rounded-xl px-3 text-body font-semibold ${main ? "bg-brand-strong text-white" : "bg-brand-soft text-brand-strong"}`}
    >
      <Icon aria-hidden className="size-4.5 shrink-0" /> {label}
    </button>
  );
}

/** How many of a reason stand under its name before the rest are asked for. */
const FIRST = 2;
const REASON_PLACES: readonly Place[] = ["festival", "sea", "rose", "evening", "garden", "sunrise"];

/** On a phone: the reasons as the headings, a few people under each, in the rows of every other list. */
function ByReason({
  reasons,
  unclear,
  people,
  open,
  onOpen,
  onPerson,
  onAgent,
  onTeam,
  alone,
  onResult,
}: {
  reasons: Sorted["groups"]["undecided"]["reasons"];
  unclear: number;
  people: SortedPerson[] | undefined;
  open: string | null;
  onOpen: (reason: string | null) => void;
  onPerson: (person: SortedPerson) => void;
  onAgent: () => void;
  onTeam: () => void;
  alone: boolean;
  onResult: (person: SortedPerson) => void;
}) {
  if (!people) return <Skeleton rows={6} />;
  return (
    <div className="flex flex-col gap-3">
      {[...reasons, ...(unclear ? [{ key: UNCLEAR, label: "Not clear", count: unclear }] : [])].map((reason, at) => {
        if (open && open !== reason.key) return null;
        const of = people.filter((person) => person.reason === reason.key || open === UNCLEAR);
        // Only its name and its count until it is opened.
        const shown = open ? of : of.slice(0, reason.key === UNCLEAR ? 0 : FIRST);
        return (
          <section key={reason.key} data-place={reason.key === UNCLEAR ? undefined : REASON_PLACES[at % REASON_PLACES.length]} className="overflow-hidden rounded-card border border-line bg-surface [--panel-x:0.875rem]">
            <button
              type="button"
              aria-expanded={open === reason.key}
              onClick={() => onOpen(open ? null : reason.key)}
              className={`press flex w-full items-center gap-2 px-3.5 py-2.5 text-left ${reason.key === UNCLEAR ? "bg-surface [--place:var(--color-ink-muted)]" : "bg-(--place-tint)"}`}
            >
              <span className="min-w-0 flex-1 truncate text-body font-semibold text-ink">{reason.label}</span>
              <span className="text-body font-semibold tabular-nums text-(--place)">{formatCount(reason.count)}</span>
              <ChevronRight aria-hidden className={`size-4 text-(--place) transition-transform ${open ? "rotate-90" : ""}`} />
            </button>
            <ul aria-label={reason.label} className="divide-y divide-line">
              {shown.map((person) => (
                <li key={person.id}>
                  <SwipeActions
                    label={person.name}
                    ends="none"
                    primary={{ id: "agent", label: "Agent calls", icon: <Bot className="size-5" />, onSelect: onAgent }}
                    secondary={[
                      person.with_name
                        ? { id: "result", label: "Add result", icon: <Check className="size-5" />, onSelect: () => onResult(person) }
                        : { id: "team", label: alone ? "I call" : "My team", icon: alone ? <PhoneCall className="size-5" /> : <Users className="size-5" />, onSelect: onTeam },
                    ]}
                  >
                    <div className="pr-1.5">
                      <PersonRow
                        name={
                          <button type="button" className={`${PERSON_NAME} text-left`} onClick={() => onPerson(person)}>
                            {person.name}
                          </button>
                        }
                        when={{ words: person.call_on ? `Call ${formatDayShort(person.call_on)}` : "" }}
                      >
                        <span className="truncate text-body text-ink-muted">{person.why}</span>
                        {person.with_name ? (
                          <span className="shrink-0 rounded-md bg-surface-muted px-1.5 py-0.5 text-meta font-semibold text-ink-muted">{person.result ?? person.with_name.split(" ")[0]}</span>
                        ) : null}
                      </PersonRow>
                    </div>
                  </SwipeActions>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <p className="text-center text-meta text-ink-muted">{open ? "Press the heading for every reason." : "Press a person to hear why, or swipe to act."}</p>
    </div>
  );
}

function PeopleRows({
  people,
  total,
  days = false,
  picked,
  onPick,
  onPerson,
  onResult,
}: {
  people: SortedPerson[] | undefined;
  total: number;
  /** Whether the day each asked to be called on is part of this list. */
  days?: boolean;
  /** The ticked people, where something can be done with them. */
  picked?: ReadonlySet<string>;
  onPick?: (next: ReadonlySet<string>) => void;
  onPerson: (person: SortedPerson) => void;
  onResult?: (person: SortedPerson) => void;
}) {
  if (!people) return <Skeleton rows={5} />;
  return (
    <div>
      <ul className="divide-y divide-line border-t border-line">
        {people.map((person) => (
          <li key={person.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
              {picked && onPick ? (
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0 accent-brand-strong touch:h-5 touch:w-5"
                  checked={picked.has(person.id)}
                  aria-label={`Pick ${person.name}`}
                  onChange={(event) => {
                    const next = new Set(picked);
                    if (event.target.checked) next.add(person.id);
                    else next.delete(person.id);
                    onPick(next);
                  }}
                />
              ) : null}
              <span className="min-w-0">
                <button type="button" className="block text-left text-body font-emphasis text-ink underline-offset-2 hover:underline" onClick={() => onPerson(person)}>
                  {person.name}
                </button>
                <span className="block text-meta tabular-nums text-ink-muted">{formatPhone(person.phone_e164)}</span>
              </span>
            </div>
            <p className="min-w-0 flex-[2] basis-72 text-body text-ink max-sm:basis-full [text-wrap:pretty]">{person.why}</p>
            <p className="basis-32 text-meta text-ink-muted max-sm:basis-auto">
              {!days ? null : person.call_on ? (
                <>
                  Call on <b className="font-semibold text-ink">{formatDayShort(person.call_on)}</b>
                </>
              ) : (
                "No day given"
              )}
            </p>
            <div className="flex basis-52 items-center justify-end gap-3 max-sm:ml-auto max-sm:basis-auto">
              {person.with_name ? (
                <>
                  <span className="text-meta text-ink-muted">With {person.with_name}</span>
                  {person.result ? (
                    <StatusPill tone="ok">{person.result}</StatusPill>
                  ) : (
                    <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => onResult?.(person)}>
                      Add result
                    </button>
                  )}
                </>
              ) : (
                <button type="button" aria-label={`Hear why ${person.name} is here`} className={TEXT_ACTION_SM} onClick={() => onPerson(person)}>
                  <Play aria-hidden className="h-3.5 w-3.5" /> Hear why
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {total > people.length ? <p className="border-t border-line pt-3 text-meta text-ink-muted">1 to {formatCount(people.length)} of {formatCount(total)}</p> : null}
    </div>
  );
}

/** One of a few things to choose, in the colour of what it is. */
function Pick({ place, icon: Icon, label, hint, on, onPick }: { place: Place; icon: LucideIcon; label: string; hint?: string; on: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      data-place={place}
      onClick={onPick}
      className={`press relative flex min-w-0 flex-col items-start gap-2.5 rounded-2xl p-3 text-left transition-colors ${
        on ? "bg-(--place-tint) ring-2 ring-(--place)" : "bg-surface ring-1 ring-line"
      }`}
    >
      <span aria-hidden className={`grid size-8.5 place-items-center rounded-[0.625rem] text-(--place) ${on ? "bg-surface" : "bg-(--place-tint)"}`}>
        <Icon className="size-4.5" />
      </span>
      <span className="min-w-0">
        <span className="block text-body font-semibold text-ink [text-wrap:balance]">{label}</span>
        {hint ? <span className="block text-meta text-ink-muted">{hint}</span> : null}
      </span>
      {on ? (
        <span aria-hidden className="absolute top-3 right-3 grid size-5 place-items-center rounded-full bg-(--place) text-surface">
          <Check className="size-3.5" />
        </span>
      ) : null}
    </button>
  );
}

const SECTION = "text-body font-semibold text-ink";

/** What somebody said last time and what the agent opens with this time, one person after another. */
function NextCall({ sorted }: { sorted: Sorted }) {
  const [at, setAt] = useState(0);
  const people = sorted.examples;
  const person = people[at % people.length];
  const step = (by: number) => setAt((now) => (now + by + people.length) % people.length);
  return (
    <div style={lightGround("festival")} className="rounded-[1.375rem] p-2.5">
      <div className="space-y-3 rounded-[0.9375rem] bg-surface p-4">
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 truncate text-body font-semibold text-ink">{person.name}</p>
          <div className="flex items-center gap-1 text-meta text-ink-muted">
            <button type="button" aria-label="The person before" className="press grid size-8 place-items-center rounded-lg hover:bg-surface-muted" onClick={() => step(-1)}>
              <ChevronLeft aria-hidden className="size-4" />
            </button>
            Example {at + 1} of {people.length}
            <button type="button" aria-label="The next person" className="press grid size-8 place-items-center rounded-lg hover:bg-surface-muted" onClick={() => step(1)}>
              <ChevronRight aria-hidden className="size-4" />
            </button>
          </div>
        </div>
        <div className="max-w-[88%]">
          <p className="mb-1 text-meta text-ink-muted">Said on {formatDayShort(person.said_on)}</p>
          <p className="rounded-2xl rounded-tl-[4px] bg-surface-muted px-3.5 py-2.5 text-body text-ink">{person.said}</p>
        </div>
        <div className="ml-auto max-w-[88%]">
          <p className="mb-1 flex items-center justify-end gap-1.5 text-meta text-ink-muted">
            {sorted.agent.name} on {formatDayShort(person.call_on)}
            <AgentMark id={sorted.agent.id} name={sorted.agent.name} size="sm" />
          </p>
          <p className="rounded-2xl rounded-tr-[4px] bg-brand-strong px-3.5 py-2.5 text-body text-white">{person.opens}</p>
        </div>
      </div>
    </div>
  );
}

/** A second call by the agent, which knows what was said on the first. */
function AgentAgain({ sheet, sorted, onClose }: { sheet: Sheet; sorted: Sorted; onClose: () => void }) {
  const [aim, setAim] = useState(sorted.suggested);
  const [when, setWhen] = useState("asked");
  if (sheet?.kind !== "agent") return null;
  const { first, last } = sorted.days;
  const name = sorted.agent.name;
  return (
    <Drawer
      open
      onClose={onClose}
      dirty={aim !== sorted.suggested}
      initialFocus="container"
      title={sheet.count === 1 ? `${name} calls again` : `${name} calls ${formatCount(sheet.count)} people again`}
      description="And remembers what each one said."
      footer={
        <div className="flex grow flex-wrap items-center justify-between gap-3">
          <p className="text-meta text-ink-muted">One try each, in your calling hours</p>
          <button type="button" className={PRIMARY_BUTTON} disabled={!aim.trim()} onClick={onClose}>
            <PhoneCall aria-hidden className="h-4 w-4" /> {sheet.count === 1 ? "Call" : `Call ${formatCount(sheet.count)} people`}
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        <NextCall sorted={sorted} />
        <label className="block">
          <span className={SECTION}>What should {name} do?</span>
          <span className="block text-meta text-ink-muted">Pip wrote this from what these people said. Change it if you like.</span>
          <textarea rows={3} className={`${FIELD} mt-2.5`} value={aim} onChange={(event) => setAim(event.target.value)} />
        </label>
        <section>
          <h3 className={SECTION}>When?</h3>
          <div className="mt-2.5">
            <SegmentedControl
              label="When"
              value={when}
              onValueChange={setWhen}
              options={[
                { value: "asked", label: "The day they asked" },
                { value: "day", label: "One day" },
              ]}
            />
          </div>
          <p className="mt-2.5 text-body text-ink-muted">
            {when === "asked" ? `${formatCount(sorted.named_a_day)} gave a day, up to ${formatDayShort(last)}. The rest are called on ${formatDayShort(first)}.` : `Everyone on ${formatDayShort(first)}.`}
          </p>
        </section>
      </div>
    </Drawer>
  );
}

/** A colour each, by their place in the list. */
const MEMBER_PLACES: readonly Place[] = ["rose", "sea", "evening", "festival", "garden", "sunrise"];

function Initials({ name }: { name: string }) {
  return (
    <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-(--place-tint) text-body font-semibold text-(--place)">
      {name
        .split(" ")
        .map((word) => word[0])
        .join("")}
    </span>
  );
}

/** The group shared out evenly among the team, each of whom is told. */
function GiveToTeam({ sheet, sorted, onClose }: { sheet: Sheet; sorted: Sorted; onClose: () => void }) {
  const [on, setOn] = useState<ReadonlySet<string>>(() => new Set(sorted.team.filter((member) => !member.you).map((member) => member.id)));
  if (sheet?.kind !== "team") return null;
  const total = sheet.count;
  const chosen = sorted.team.filter((member) => on.has(member.id));
  const share = (id: string) => {
    const at = chosen.findIndex((member) => member.id === id);
    return Math.floor(total / chosen.length) + (at < total % chosen.length ? 1 : 0);
  };
  return (
    <Drawer
      open
      fit
      onClose={onClose}
      dirty={false}
      initialFocus="container"
      title={total === 1 ? "Who calls them?" : `Who calls these ${formatCount(total)} people?`}
      description="Shared evenly. They call from their own phones."
      footer={
        <div className="flex grow flex-wrap items-center justify-between gap-3">
          <p className="text-meta text-ink-muted">Each is told now, by notification and email</p>
          <button type="button" className={PRIMARY_BUTTON} disabled={!chosen.length} onClick={onClose}>
            <Users aria-hidden className="h-4 w-4" /> Share {formatCount(total)} people
          </button>
        </div>
      }
    >
      <div className="space-y-5">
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
                  <Initials name={member.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body font-semibold text-ink">{member.you ? "You" : member.name}</span>
                    <span className="block text-meta text-ink-muted">{member.doing ? `${formatCount(member.doing)} still to call` : "Free now"}</span>
                  </span>
                  {ticked ? <span className="pr-2 text-body tabular-nums text-ink">{formatCount(share(member.id))} people</span> : null}
                </label>
              </li>
            );
          })}
        </ul>
        <p className="text-body text-ink-muted">They see what each person said and can hear the call. {sorted.agent.name} does not call them meanwhile.</p>
      </div>
    </Drawer>
  );
}

/** Who has this one person, and a way to hand them to somebody else. */
function Reassign({ person, sorted }: { person: SortedPerson; sorted: Sorted }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const first = person.name.split(" ")[0]!;
  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <h3 className={SECTION}>With {person.with_name}</h3>
        <button type="button" aria-expanded={open} className={SECONDARY_BUTTON_SM} onClick={() => setOpen(!open)}>
          <Users aria-hidden className="h-3.5 w-3.5" /> Reassign
        </button>
      </div>
      {open ? (
        <div role="group" aria-label={`Who calls ${first}?`} className="mt-2.5 flex flex-wrap gap-2">
          {sorted.team
            .filter((member) => member.name.split(" ")[0] !== person.with_name)
            .map((member) => (
              <button
                key={member.id}
                type="button"
                className="press min-h-11 rounded-xl bg-brand-soft px-4 text-body font-semibold text-brand-strong"
                onClick={() => {
                  setOpen(false);
                  toast({ kind: "success", title: `${first} is with ${member.you ? "you" : member.name} now`, action: { label: "Undo", onClick: () => undefined } });
                }}
              >
                {member.you ? "Me" : member.name}
              </button>
            ))}
        </div>
      ) : null}
    </section>
  );
}

/** What a result does to the person, which is all we know of it: how many there are and what each is
 *  called is the business's own list. */
const DOES: Record<"done" | "again" | "no_reply" | "stop", { place: Place; icon: LucideIcon; words: string }> = {
  done: { place: "green", icon: Trophy, words: "Done" },
  again: { place: "festival", icon: MessageCircleQuestion, words: "Call again" },
  no_reply: { place: "sea", icon: PhoneMissed, words: "Stays on the list" },
  stop: { place: "rose", icon: Ban, words: "No more calls" },
};

function ResultTiles({ results, chosen, onChoose }: { results: Sorted["results"]; chosen: string | null; onChoose: (key: string) => void }) {
  return (
    <div role="radiogroup" aria-label="How did it go?" className="grid grid-cols-2 gap-2">
      {results.map((each) => (
        <Pick key={each.key} place={DOES[each.does].place} icon={DOES[each.does].icon} label={each.label} hint={DOES[each.does].words} on={chosen === each.key} onPick={() => onChoose(each.key)} />
      ))}
    </div>
  );
}

/** Days to call somebody again on: the day they named, the near ones, and any other from the calendar. */
function AgainOn({ after, named, on, onDay }: { after?: string; named: string | null; on: string | null; onDay: (day: string | null) => void }) {
  const today = todayIST();
  const near = [...new Set([...(named ? [named] : []), addDays(today, 1), addDays(today, 3)])];
  return (
    <section>
      <h3 className={SECTION}>{after ? `${after}. Call again on` : "Call again on"}</h3>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <ChipGroup
          mode="single"
          label="Call again on"
          value={on && near.includes(on) ? on : null}
          onChange={(next) => onDay(next)}
          chips={near.map((each) => ({ value: each, label: each === addDays(today, 1) ? "Tomorrow" : formatDayShort(each) }))}
        />
        <DatePicker label="Another day" hideLabel value={on && near.includes(on) ? null : on} onChange={(next) => onDay(next)} min={today} placeholder="Another day" className="w-44" />
      </div>
    </section>
  );
}

/**
 * The reader's own calls, one person at a time: who and why now, what was said, the call from their own
 * phone, what came of it, and the next. A result is one press, and can be taken back. It keeps its place.
 */
function MyCallList({ sheet, sorted, onClose }: { sheet: Sheet; sorted: Sorted; onClose: () => void }) {
  const { toast } = useToast();
  const phone = useMediaQuery(PHONE);
  const [at, setAt] = useState(sorted.mine.done);
  const [rang, setRang] = useState(false);
  const [asking, setAsking] = useState<"later" | string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  if (sheet?.kind !== "mine") return null;
  const queue = sorted.mine.people;
  const index = (at - sorted.mine.done) % queue.length;
  const person = queue[index]!;
  const first = person.name.split(" ")[0]!;
  const coming = queue.slice(index + 1);
  const total = sheet.count;
  const next = (words: string) => {
    setAt((now) => now + 1);
    setRang(false);
    setAsking(null);
    setDay(null);
    toast({ kind: "success", title: `${person.name}: ${words}`, action: { label: "Undo", onClick: () => setAt((now) => now - 1) } });
  };
  const choose = (key: string) => {
    const result = sorted.results.find((each) => each.key === key)!;
    if (result.does === "again") setAsking(key);
    else next(result.label);
  };
  return (
    <Drawer
      open
      onClose={onClose}
      dirty={false}
      initialFocus="container"
      title="My calls"
      description={`${formatCount(at)} of ${formatCount(total)} done. Stop whenever you like, it keeps your place.`}
      footer={
        asking ? (
          <div className="flex grow items-center justify-between gap-3">
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setAsking(null)}>
              Back
            </button>
            <button
              type="button"
              className={PRIMARY_BUTTON}
              disabled={!day}
              onClick={() => next(`${asking === "later" ? "Call" : `${sorted.results.find((each) => each.key === asking)?.label}, call`} on ${formatDayShort(day!)}`)}
            >
              Save, next person
            </button>
          </div>
        ) : (
          <div className="flex grow items-center justify-between gap-3">
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setAsking("later")}>
              <CalendarClock aria-hidden className="h-4 w-4" /> Call another day
            </button>
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setAt((now) => now + 1)}>
              Next person <ChevronRight aria-hidden className="h-4 w-4" />
            </button>
          </div>
        )
      }
    >
      <div className="space-y-6">
        <div role="progressbar" aria-label="Your calls done" aria-valuemin={0} aria-valuemax={total} aria-valuenow={at} className="h-1.5 overflow-hidden rounded-full bg-ink/[0.07]">
          <div className="h-full origin-left rounded-full bg-brand transition-transform duration-(--duration-slow) ease-(--ease-out-strong) motion-reduce:transition-none" style={{ transform: `scaleX(${at / total})` }} />
        </div>
        <div style={lightGround("green")} className="rounded-[1.375rem] p-2.5">
          <div className="space-y-4 rounded-[0.9375rem] bg-surface p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p data-place={person.soon ? "festival" : "green"} className="mb-2 inline-flex items-center gap-1.5 rounded-lg bg-(--place-tint) px-2 py-1 text-meta font-semibold text-(--place)">
                  <CalendarClock aria-hidden className="size-3.5" /> {person.due}
                </p>
                <p className="text-heading text-ink">{person.name}</p>
                <p className="flex items-center gap-1 text-body tabular-nums text-ink-muted">
                  {formatPhone(person.phone_e164)}
                  {phone ? null : <CopyButton value={person.phone_e164} label={`Copy ${first}'s number`} />}
                </p>
                <p className="mt-1 text-meta text-ink-muted">{person.last}</p>
              </div>
            </div>
            {person.doubt ? (
              <p data-place="festival" className="rounded-xl bg-(--place-tint) px-3.5 py-2.5 text-body text-ink">
                <b className="font-semibold">Answer first:</b> {person.doubt}
              </p>
            ) : null}
            <ul className="space-y-1.5">
              {person.points.map((point) => (
                <li key={point} className="flex gap-2.5 text-body text-ink">
                  <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand" />
                  <span className="[text-wrap:pretty]">{point}</span>
                </li>
              ))}
            </ul>
            <div className={`grid gap-2 ${phone ? "grid-cols-[1fr_auto]" : ""}`}>
              {phone ? (
                <a
                  href={`tel:${person.phone_e164}`}
                  onClick={(event) => {
                    event.preventDefault();
                    setRang(true);
                  }}
                  className="press flex min-h-13 items-center justify-center gap-2 rounded-xl bg-brand-strong px-4 text-body font-semibold text-white"
                >
                  <PhoneCall aria-hidden className="size-4.5" /> Call {first}
                </a>
              ) : null}
              <button type="button" className="press flex min-h-13 items-center justify-center gap-2 rounded-xl bg-brand-soft px-4 text-body font-semibold text-brand-strong">
                <Play aria-hidden className="size-4.5" /> Hear the last call
              </button>
            </div>
          </div>
        </div>
        {asking ? (
          <AgainOn after={sorted.results.find((each) => each.key === asking)?.label} named={null} on={day} onDay={setDay} />
        ) : rang || !phone ? (
          <section className="space-y-2.5">
            <h3 className={SECTION}>How did it go with {first}?</h3>
            <ResultTiles results={sorted.results} chosen={null} onChoose={choose} />
          </section>
        ) : null}
        {!asking && !rang && coming.length ? (
          <section>
            <h3 className={SECTION}>After {first}</h3>
            <ol className="mt-1 divide-y divide-line">
              {coming.slice(0, 3).map((each) => (
                <li key={each.name} className="flex items-baseline justify-between gap-3 py-2.5">
                  <span className="min-w-0 truncate text-body text-ink">{each.name}</span>
                  <span className="shrink-0 text-meta text-ink-muted">{each.due}</span>
                </li>
              ))}
            </ol>
          </section>
        ) : null}
      </div>
    </Drawer>
  );
}

/** What came of a call somebody of the team made on their own phone. */
function HowItWent({ sheet, sorted, onClose }: { sheet: Sheet; sorted: Sorted; onClose: () => void }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  if (sheet?.kind !== "result") return null;
  const person = sheet.person;
  const result = sorted.results.find((each) => each.key === chosen);
  const again = result?.does === "again" || result?.does === "no_reply";
  const on = day ?? person.call_on ?? addDays(todayIST(), 1);
  return (
    <Drawer
      open
      fit
      onClose={onClose}
      dirty={false}
      initialFocus="container"
      title={`How did it go with ${person.name}?`}
      footer={
        <div className="flex grow flex-wrap items-center justify-between gap-3">
          <p className="text-meta text-ink-muted">{!result ? "Choose what came of it" : again ? `You are reminded on ${formatDayShort(on)}` : result.does === "done" ? "Counted as a result of this campaign" : "Taken off the list"}</p>
          <button type="button" className={PRIMARY_BUTTON} disabled={!result} onClick={onClose}>
            Save
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        <div style={lightGround("evening")} className="rounded-[1.375rem] p-2.5">
          <div className="rounded-[0.9375rem] bg-surface p-4">
            <p className="text-meta text-ink-muted">On the agent&apos;s call</p>
            <p className="mt-1 text-body text-ink">{person.why}</p>
          </div>
        </div>
        <ResultTiles results={sorted.results} chosen={chosen} onChoose={setChosen} />
        {again ? (
          <AgainOn named={person.call_on} on={on} onDay={setDay} />
        ) : null}
        <label className="block">
          <span className={SECTION}>Note</span>
          <textarea rows={2} className={`${FIELD} mt-2`} />
        </label>
      </div>
    </Drawer>
  );
}
