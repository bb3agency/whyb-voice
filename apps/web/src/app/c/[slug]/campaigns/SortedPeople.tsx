"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Ban, Bot, Check, ChevronLeft, ChevronRight, Download, MessageCircleQuestion, Minus, Play, PhoneCall, PhoneMissed, Plus, Trophy, Users, type LucideIcon } from "lucide-react";

import { DatePicker } from "@/components/arc/calendar";
import { ChipGroup } from "@/components/arc/chip-group";
import { addDays, todayIST } from "@/components/arc/ist-dates";
import { AgentMark } from "@/components/console/agentMark";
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

import { FoldSection } from "./FoldSection";
import { groupSection } from "./campaignSections";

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

/** On the progress page once everybody has been called: where the list stands, and the way to act on it. */
export function AfterTheCalls({ campaignId, onOpen }: { campaignId: string; onOpen: (group: PeopleGroup) => void }) {
  const { session } = useClientRealm();
  const sorted = useSortedPeople(session, campaignId);
  if (!sorted.data) return null;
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
      <GroupTiles sorted={sorted.data} onChoose={onOpen} />
    </Panel>
  );
}

type Sheet = { kind: "agent" | "team" | "mine"; count: number } | { kind: "result"; person: SortedPerson } | null;

const PHONE = "(max-width: 639px)";

/** The panels one of the groups can open. */
function Sheets({ sheet, sorted, onClose }: { sheet: Sheet; sorted: Sorted; onClose: () => void }) {
  return (
    <>
      <AgentAgain key={`agent-${sheet?.kind}`} sheet={sheet} sorted={sorted} onClose={onClose} />
      <GiveToTeam key={`team-${sheet?.kind}`} sheet={sheet} sorted={sorted} onClose={onClose} />
      <MyCallList sheet={sheet} sorted={sorted} onClose={onClose} />
      <HowItWent sheet={sheet} sorted={sorted} onClose={onClose} />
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
  const narrowed = here.reasons.find((each) => each.key === reason);
  const count = picked.size || (narrowed?.count ?? here.count);
  const whom = picked.size || narrowed ? `these ${formatCount(count)}` : `all ${formatCount(count)}`;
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
            <div className="mt-4 grid grid-cols-2 gap-2">
              <PhoneAction icon={Bot} label="Agent calls" main={undecided} onPress={agent} />
              <PhoneAction icon={alone ? PhoneCall : Users} label={alone ? "I call them" : "My team calls"} main={!undecided} onPress={team} />
            </div>
          </div>
        </div>
        {undecided && sorted.data.second ? <SinceThen second={sorted.data.second} /> : null}
        {undecided ? (
          <ByReason
            reasons={here.reasons}
            people={people.data?.items}
            open={reason}
            onOpen={setReason}
            callHref={callHref}
            onAgent={() => setSheet({ kind: "agent", count: 1 })}
            alone={alone}
            onTeam={() => setSheet({ kind: alone ? "mine" : "team", count: 1 })}
            onResult={(person) => setSheet({ kind: "result", person })}
          />
        ) : null}
        {children}
        <Sheets sheet={sheet} sorted={sorted.data} onClose={() => setSheet(null)} />
      </div>
    );

  return (
    <div className="flex flex-col gap-(--panel-gap)">
      <Panel className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-heading text-ink">{GROUP[group].title(formatCount(here.count))}</h2>
            <p className="text-body text-ink-muted">{GROUP[group].line}</p>
          </div>
          <div className="flex flex-wrap gap-2">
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
              chips={here.reasons.map((each) => ({ value: each.key, label: `${each.label} ${formatCount(each.count)}` }))}
            />
            <PeopleRows
              people={people.data?.items}
              total={people.data?.total ?? 0}
              picked={picked}
              onPick={setPicked}
              callHref={callHref}
              onResult={(person) => setSheet({ kind: "result", person })}
            />
          </>
        ) : null}
      </Panel>
      {undecided && sorted.data.second ? <SinceThen second={sorted.data.second} /> : null}
      {children}
      <Sheets sheet={sheet} sorted={sorted.data} onClose={() => setSheet(null)} />
    </div>
  );
}

/**
 * What calling the undecided again came to, by who called. Nobody has measured which works better, so it
 * is counted here on the business's own people, and says nothing about the two until enough were called.
 */
function SinceThen({ second }: { second: NonNullable<Sorted["second"]> }) {
  const sides = [second.agent, second.people].filter((side) => side.called > 0);
  const best = Math.max(...sides.map((side) => side.yes / side.called));
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <p className="text-body font-semibold text-ink">Called again so far</p>
      <ul className="mt-3 space-y-3">
        {sides.map((side) => (
          <li key={side.name}>
            <div className="flex items-baseline justify-between gap-3 text-body">
              <span className="min-w-0 truncate text-ink">{side.name}</span>
              <span className="shrink-0 tabular-nums text-ink-muted">
                <b className="font-semibold text-ink">{formatCount(side.yes)}</b> of {formatCount(side.called)} said yes
              </span>
            </div>
            <div aria-hidden className="mt-1.5 h-2 overflow-hidden rounded-full bg-ink/[0.07]">
              <div className="h-full origin-left rounded-full bg-brand" style={{ transform: `scaleX(${side.yes / side.called / Math.max(best, 0.01)})` }} />
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-meta text-ink-muted">{second.says}</p>
    </div>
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
  people,
  open,
  onOpen,
  callHref,
  onAgent,
  onTeam,
  alone,
  onResult,
}: {
  reasons: Sorted["groups"]["undecided"]["reasons"];
  people: SortedPerson[] | undefined;
  open: string | null;
  onOpen: (reason: string | null) => void;
  callHref: (id: string) => string;
  onAgent: () => void;
  onTeam: () => void;
  alone: boolean;
  onResult: (person: SortedPerson) => void;
}) {
  if (!people) return <Skeleton rows={6} />;
  return (
    <div className="flex flex-col gap-3">
      {reasons.map((reason, at) => {
        if (open && open !== reason.key) return null;
        const of = people.filter((person) => person.reason === reason.key);
        const shown = open ? of : of.slice(0, FIRST);
        return (
          <section key={reason.key} data-place={REASON_PLACES[at % REASON_PLACES.length]} className="overflow-hidden rounded-card border border-line bg-surface [--panel-x:0.875rem]">
            <button
              type="button"
              aria-expanded={open === reason.key}
              onClick={() => onOpen(open ? null : reason.key)}
              className="press flex w-full items-center gap-2 bg-(--place-tint) px-3.5 py-2.5 text-left"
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
                          <Link href={callHref(person.call_id)} className={PERSON_NAME}>
                            {person.name}
                          </Link>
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
      <p className="text-center text-meta text-ink-muted">{open ? "Press the heading for every reason." : "Press a reason to see everyone in it. Swipe a person to act."}</p>
    </div>
  );
}

/** Those nobody has to act on, as rows under the campaign's people. */
export function LeftGroups({ slug, campaignId }: { slug: string; campaignId: string }) {
  const { session } = useClientRealm();
  const sorted = useSortedPeople(session, campaignId);
  if (!sorted.data) return null;
  return (
    <>
      <LeftGroup slug={slug} campaignId={campaignId} group="not_reached" sorted={sorted.data} />
      <LeftGroup slug={slug} campaignId={campaignId} group="not_interested" sorted={sorted.data} />
    </>
  );
}

function LeftGroup({ slug, campaignId, group, sorted }: { slug: string; campaignId: string; group: "not_reached" | "not_interested"; sorted: Sorted }) {
  const { session, href } = useClientRealm();
  const [reason, setReason] = useState<string | null>(null);
  const [listed, setListed] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const people = useSortedGroup(session, campaignId, group, reason, listed);
  const here = sorted.groups[group];
  return (
    <FoldSection
      id={groupSection(group)}
      title={GROUP[group].label}
      tone={group === "not_reached" ? "test" : "people"}
      icon={group === "not_reached" ? PhoneMissed : Ban}
      value={`${formatCount(here.count)}: ${here.reasons.map((each) => `${each.label.charAt(0).toLowerCase()}${each.label.slice(1)} ${formatCount(each.count)}`).join(", ")}`}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-body text-ink-muted">{GROUP[group].line}</p>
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
        {listed ? (
          <>
            <ChipGroup mode="single" label="Why" value={reason} onChange={(next) => setReason(next ?? null)} allLabel="Everyone" chips={here.reasons.map((each) => ({ value: each.key, label: `${each.label} ${formatCount(each.count)}` }))} />
            <PeopleRows people={people.data?.items} total={people.data?.total ?? 0} picked={new Set()} onPick={() => undefined} callHref={(id) => href(`/c/${slug}/calls/${id}`)} onResult={() => undefined} />
          </>
        ) : (
          <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setListed(true)}>
            Show the people
          </button>
        )}
      </div>
      <Sheets sheet={sheet} sorted={sorted} onClose={() => setSheet(null)} />
    </FoldSection>
  );
}

function PeopleRows({
  people,
  total,
  picked,
  onPick,
  callHref,
  onResult,
}: {
  people: SortedPerson[] | undefined;
  total: number;
  picked: ReadonlySet<string>;
  onPick: (next: ReadonlySet<string>) => void;
  callHref: (id: string) => string;
  onResult: (person: SortedPerson) => void;
}) {
  if (!people) return <Skeleton rows={5} />;
  return (
    <div>
      <ul className="divide-y divide-line border-t border-line">
        {people.map((person) => (
          <li key={person.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <label className="flex min-w-0 flex-1 basis-56 cursor-pointer items-center gap-3">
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
              <span className="min-w-0">
                <span className="block text-body font-emphasis text-ink">{person.name}</span>
                <span className="block text-meta tabular-nums text-ink-muted">{formatPhone(person.phone_e164)}</span>
              </span>
            </label>
            <p className="min-w-0 flex-[2] basis-72 text-body text-ink max-sm:basis-full [text-wrap:pretty]">{person.why}</p>
            <p className="basis-32 text-meta text-ink-muted max-sm:basis-auto">
              {person.call_on ? (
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
                    <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => onResult(person)}>
                      Add result
                    </button>
                  )}
                </>
              ) : (
                <Link href={callHref(person.call_id)} className={TEXT_ACTION_SM}>
                  <PhoneCall aria-hidden className="h-3.5 w-3.5" /> Open the call
                </Link>
              )}
            </div>
          </li>
        ))}
      </ul>
      {total > people.length ? <p className="border-t border-line pt-3 text-meta text-ink-muted">1 to {formatCount(people.length)} of {formatCount(total)}</p> : null}
    </div>
  );
}

/** One of a few things to choose, a line each: what it says differs with every campaign. */
function Line({ label, end, on, onPick }: { label: string; end?: string; on: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      data-place="green"
      onClick={onPick}
      className={`press flex w-full items-center gap-3 rounded-2xl px-3.5 py-3 text-left transition-colors ${on ? "bg-(--place-tint) ring-2 ring-(--place)" : "bg-surface ring-1 ring-line"}`}
    >
      <span aria-hidden className={`grid size-5 shrink-0 place-items-center rounded-full ${on ? "bg-(--place) text-surface" : "ring-1 ring-line"}`}>
        {on ? <Check className="size-3.5" /> : null}
      </span>
      <span className="min-w-0 flex-1 text-body font-emphasis text-ink [text-wrap:pretty]">{label}</span>
      {end ? <span className="shrink-0 text-meta tabular-nums text-ink-muted">{end}</span> : null}
    </button>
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
function NextCall({ sorted, aim }: { sorted: Sorted; aim: string }) {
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
          <p className="rounded-2xl rounded-tr-[4px] bg-brand-strong px-3.5 py-2.5 text-body text-white">{person.opens[aim]}</p>
        </div>
      </div>
    </div>
  );
}

/** The owner's own words, beside what Pip suggests for this campaign. */
const OWN = "own";

/** A second call by the agent, which knows what was said on the first. */
function AgentAgain({ sheet, sorted, onClose }: { sheet: Sheet; sorted: Sorted; onClose: () => void }) {
  const [aim, setAim] = useState(sorted.aims[0].key);
  const [when, setWhen] = useState("asked");
  if (sheet?.kind !== "agent") return null;
  const count = Math.min(sheet.count, sorted.aims.find((each) => each.key === aim)?.fits ?? sheet.count);
  const days = when === "asked" ? sorted.days : [{ day: sorted.days[0].day, count: sheet.count }, ...sorted.days.slice(1).map((each) => ({ ...each, count: 0 }))];
  const most = Math.max(...days.map((each) => each.count));
  const going = days.filter((each) => each.count > 0);
  return (
    <Drawer
      open
      onClose={onClose}
      dirty={false}
      initialFocus="container"
      title={`${sorted.agent.name} calls ${formatCount(sheet.count)} people again`}
      description="And remembers what each one said."
      footer={
        <div className="flex grow flex-wrap items-center justify-between gap-3">
          <p className="text-meta text-ink-muted">
            {going.length === 1 ? formatDayShort(going[0].day) : `${formatDayShort(going[0].day)} to ${formatDayShort(going[going.length - 1].day)}`}, one try each
          </p>
          <button type="button" className={PRIMARY_BUTTON} onClick={onClose}>
            <PhoneCall aria-hidden className="h-4 w-4" /> Call {formatCount(count)} people
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        <NextCall sorted={sorted} aim={aim} />
        <section>
          <h3 className={SECTION}>What should {sorted.agent.name} do?</h3>
          <p className="text-meta text-ink-muted">Suggested by Pip from this campaign&apos;s goal and what these people said.</p>
          <div role="radiogroup" aria-label={`What should ${sorted.agent.name} do?`} className="mt-2.5 space-y-2">
            {sorted.aims.map((each) => (
              <Line key={each.key} label={each.label} end={`Fits ${formatCount(each.fits)}`} on={aim === each.key} onPick={() => setAim(each.key)} />
            ))}
            <Line label="Say it in my own words" on={aim === OWN} onPick={() => setAim(OWN)} />
          </div>
          {aim === OWN ? (
            <textarea aria-label={`What ${sorted.agent.name} should do`} rows={2} className={`${FIELD} mt-2`} defaultValue={sorted.own_example} />
          ) : null}
        </section>
        <section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className={SECTION}>When?</h3>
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
          <ol aria-label="Calls each day" className="mt-4 flex items-end gap-1.5">
            {days.map((each) => (
              <li key={each.day} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
                <span className="text-meta font-semibold tabular-nums text-ink">{each.count || ""}</span>
                <span
                  className={`w-full origin-bottom rounded-md transition-[height] duration-(--duration-slow) ease-(--ease-out-strong) motion-reduce:transition-none ${each.count ? "bg-brand" : "bg-surface-muted"}`}
                  style={{ height: `${each.count ? 10 + (each.count / most) * 62 : 4}px` }}
                />
                <span className="text-center text-meta leading-tight text-ink-muted">{formatDayShort(each.day)}</span>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-meta text-ink-muted">
            {when === "asked" ? `${formatCount(sorted.named_a_day)} gave a day. The rest are called first.` : "Everyone on the same day, in your calling hours."}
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

/** The group shared out among the team, each of whom is told. */
function GiveToTeam({ sheet, sorted, onClose }: { sheet: Sheet; sorted: Sorted; onClose: () => void }) {
  const team = sorted.team.map((member, at) => ({ ...member, short: member.you ? "You" : member.name.split(" ")[0]!, place: MEMBER_PLACES[at % MEMBER_PLACES.length]! }));
  const total = sheet?.kind === "team" ? sheet.count : 0;
  const even = (ids: readonly string[]) =>
    Object.fromEntries(ids.map((id, at) => [id, Math.floor(total / ids.length) + (at < total % ids.length ? 1 : 0)]));
  const [asked, setAsked] = useState<Record<string, number> | null>(null);
  if (sheet?.kind !== "team") return null;
  const shares = asked ?? even(team.filter((member) => !member.you).map((member) => member.id));
  const on = team.filter((member) => shares[member.id] !== undefined);
  const toggle = (id: string) => {
    const next = shares[id] === undefined ? [...Object.keys(shares), id] : Object.keys(shares).filter((each) => each !== id);
    if (next.length) setAsked(even(next));
  };
  const move = (id: string, by: number) => {
    const other = on.find((member) => member.id !== id && (shares[member.id] ?? 0) - by >= 0);
    if (other && shares[id] + by >= 0) setAsked({ ...shares, [id]: shares[id] + by, [other.id]: shares[other.id] - by });
  };
  return (
    <Drawer
      open
      onClose={onClose}
      dirty={false}
      initialFocus="container"
      title={`Share ${formatCount(total)} people with your team`}
      description="They call from their own phones."
      footer={
        <div className="flex grow flex-wrap items-center justify-between gap-3">
          <p className="text-meta text-ink-muted">Each is told now, by notification and email</p>
          <button type="button" className={PRIMARY_BUTTON} onClick={onClose}>
            <Users aria-hidden className="h-4 w-4" /> Share {formatCount(total)} people
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        <div style={lightGround("sea")} className="rounded-[1.375rem] p-2.5">
          <div className="flex gap-1.5 rounded-[0.9375rem] bg-surface p-2.5">
            {on.map((member) => (
              <div
                key={member.id}
                data-place={member.place}
                className="min-w-16 rounded-xl bg-(--place-tint) px-3 py-2.5 transition-[flex-grow] duration-(--duration-slow) ease-(--ease-out-strong) motion-reduce:transition-none"
                style={{ flexGrow: Math.max(1, shares[member.id]), flexBasis: 0 }}
              >
                <p className="text-title font-semibold tabular-nums text-(--place) sm:text-figure">{formatCount(shares[member.id])}</p>
                <p className="truncate text-meta text-ink-muted">{member.short}</p>
              </div>
            ))}
          </div>
        </div>
        <ul className="space-y-2">
          {team.map((member) => {
            const chosen = shares[member.id] !== undefined;
            return (
              <li key={member.id} data-place={member.place} className={`flex items-center gap-3 rounded-2xl p-2.5 ${chosen ? "ring-2 ring-(--place)" : "ring-1 ring-line"}`}>
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                  <input type="checkbox" className="sr-only" checked={chosen} onChange={() => toggle(member.id)} />
                  <Initials name={member.name} />
                  <span className="min-w-0">
                    <span className="block truncate text-body font-semibold text-ink">{member.name}</span>
                    <span className="block text-meta text-ink-muted">{member.doing ? `${member.doing} still to call` : "Free now"}</span>
                  </span>
                </label>
                {chosen ? (
                  <div className="flex items-center gap-1">
                    <button type="button" aria-label={`Fewer for ${member.short}`} className="press grid size-9 place-items-center rounded-lg bg-(--place-tint) text-(--place)" onClick={() => move(member.id, -5)}>
                      <Minus aria-hidden className="size-4" />
                    </button>
                    <span className="w-10 text-center text-body font-semibold tabular-nums text-ink">{formatCount(shares[member.id])}</span>
                    <button type="button" aria-label={`More for ${member.short}`} className="press grid size-9 place-items-center rounded-lg bg-(--place-tint) text-(--place)" onClick={() => move(member.id, 5)}>
                      <Plus aria-hidden className="size-4" />
                    </button>
                  </div>
                ) : (
                  <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => toggle(member.id)}>
                    Add
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <p className="text-body text-ink-muted">With each person they see what was said, can hear the call, and mark how theirs went.</p>
      </div>
    </Drawer>
  );
}

/** What a result does to the person, which is all we know of it: how many there are and what each is
 *  called is the business's own list. */
const DOES: Record<"done" | "again" | "no_reply" | "stop", { place: Place; icon: LucideIcon; words: string }> = {
  done: { place: "green", icon: Trophy, words: "Done" },
  again: { place: "festival", icon: MessageCircleQuestion, words: "Call again" },
  no_reply: { place: "sea", icon: PhoneMissed, words: "Call again" },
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

/**
 * The owner's own calls, one person at a time: what was said, the call from their own phone, what came
 * of it, and the next. It keeps its place, so it is done in the gaps of a day.
 */
function MyCallList({ sheet, sorted, onClose }: { sheet: Sheet; sorted: Sorted; onClose: () => void }) {
  const [at, setAt] = useState(sorted.mine.done);
  const [rang, setRang] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  if (sheet?.kind !== "mine") return null;
  const person = sorted.mine.people[(at - sorted.mine.done) % sorted.mine.people.length]!;
  const total = sheet.count;
  const next = () => {
    setAt((now) => now + 1);
    setRang(false);
    setChosen(null);
  };
  const result = sorted.results.find((each) => each.key === chosen);
  return (
    <Drawer
      open
      onClose={onClose}
      dirty={false}
      initialFocus="container"
      title="My calls"
      description={`${formatCount(at)} of ${formatCount(total)} done. Stop whenever you like, it keeps your place.`}
      footer={
        <div className="flex grow items-center justify-between gap-3">
          <button type="button" className={SECONDARY_BUTTON} onClick={next}>
            Skip
          </button>
          <button type="button" className={PRIMARY_BUTTON} disabled={!result} onClick={next}>
            Save, next person
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        <div
          role="progressbar"
          aria-label="Your calls done"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={at}
          className="h-1.5 overflow-hidden rounded-full bg-ink/[0.07]"
        >
          <div className="h-full origin-left rounded-full bg-brand transition-transform duration-(--duration-slow) ease-(--ease-out-strong) motion-reduce:transition-none" style={{ transform: `scaleX(${at / total})` }} />
        </div>
        <div style={lightGround("green")} className="rounded-[1.375rem] p-2.5">
          <div className="space-y-4 rounded-[0.9375rem] bg-surface p-4">
            <div>
              <p className="text-heading text-ink">{person.name}</p>
              <p className="text-body tabular-nums text-ink-muted">{formatPhone(person.phone_e164)}</p>
            </div>
            <ul className="space-y-1.5">
              {person.points.map((point) => (
                <li key={point} className="flex gap-2.5 text-body text-ink">
                  <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand" />
                  <span className="[text-wrap:pretty]">{point}</span>
                </li>
              ))}
            </ul>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <a
                href={`tel:${person.phone_e164}`}
                onClick={(event) => {
                  // Where there is no phone to ring from, the number above is the way.
                  if (!window.matchMedia("(pointer: coarse)").matches) event.preventDefault();
                  setRang(true);
                }}
                className="press flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-strong px-4 text-body font-semibold text-white"
              >
                <PhoneCall aria-hidden className="size-4.5" /> Call {person.name.split(" ")[0]}
              </a>
              <button type="button" className="press flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-soft px-4 text-body font-semibold text-brand-strong">
                <Play aria-hidden className="size-4.5" /> Hear the last call
              </button>
            </div>
          </div>
        </div>
        {rang ? (
          <section className="space-y-2.5">
            <h3 className={SECTION}>How did it go?</h3>
            <ResultTiles results={sorted.results} chosen={chosen} onChoose={setChosen} />
          </section>
        ) : (
          <p className="text-meta text-ink-muted">After your call, mark how it went here.</p>
        )}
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
  const today = todayIST();
  // The day they named first, then the two nearest: any other is in the calendar.
  const near = [...new Set([...(person.call_on ? [person.call_on] : []), addDays(today, 1), addDays(today, 3)])];
  const on = day ?? near[0]!;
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
          <section>
            <h3 className={SECTION}>Call again on</h3>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <ChipGroup
                mode="single"
                label="Call again on"
                value={near.includes(on) ? on : null}
                onChange={(next) => setDay(next)}
                chips={near.map((each) => ({ value: each, label: each === addDays(today, 1) ? "Tomorrow" : formatDayShort(each) }))}
              />
              <DatePicker label="Another day" hideLabel value={near.includes(on) ? null : on} onChange={(next) => setDay(next)} min={today} placeholder="Another day" className="w-44" />
            </div>
          </section>
        ) : null}
        <label className="block">
          <span className={SECTION}>Note</span>
          <textarea rows={2} className={`${FIELD} mt-2`} />
        </label>
      </div>
    </Drawer>
  );
}
