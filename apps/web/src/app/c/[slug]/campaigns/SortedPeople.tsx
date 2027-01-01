"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ArrowRight, Ban, Bot, CalendarClock, Check, ChevronLeft, ChevronRight, Download, MessageCircleQuestion, Minus, Play, PhoneCall, PhoneMissed, Plus, Quote, Trophy, Undo2, Users, type LucideIcon } from "lucide-react";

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
  unclear: {
    label: "Not clear",
    hint: "Yours to place",
    place: "evening",
    title: (n) => `${n} calls were not clear`,
    line: "A cut call, a wrong person or words we could not make out. Listen and place them.",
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
      {sorted.groups.unclear.count ? (
        <p className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink-muted">
          {formatCount(sorted.groups.unclear.count)} calls were not clear, so we did not guess.
          <button type="button" className={TEXT_ACTION_SM} onClick={() => onChoose("unclear")}>
            Listen and place them
          </button>
        </p>
      ) : null}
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

type Sheet = { kind: "agent" | "team" | "mine"; count: number } | { kind: "result" | "person"; person: SortedPerson } | null;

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
        {undecided && !alone ? <WithTeam sorted={sorted.data} /> : null}
        {undecided ? (
          <ByReason
            reasons={here.reasons}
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
        {undecided && sorted.data.second ? <SinceThen second={sorted.data.second} /> : null}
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
              onPerson={(person) => setSheet({ kind: "person", person })}
              onResult={(person) => setSheet({ kind: "result", person })}
            />
          </>
        ) : null}
      </Panel>
      {undecided && !alone ? <WithTeam sorted={sorted.data} /> : null}
      {undecided && sorted.data.second ? <SinceThen second={sorted.data.second} /> : null}
      {children}
      <Sheets sheet={sheet} sorted={sorted.data} group={group} callHref={callHref} onSheet={setSheet} onClose={() => setSheet(null)} />
    </div>
  );
}

/**
 * What calling the undecided again came to, by who called. Nobody has measured which works better, so it
 * is counted here on the business's own people, and says nothing about the two until enough were called.
 */
function SinceThen({ second }: { second: NonNullable<Sorted["second"]> }) {
  const sides = [second.agent, second.people].filter((side) => side.called > 0);
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <p className="text-body font-semibold text-ink">Called again so far</p>
      <div className="mt-3 grid grid-cols-2 gap-3">
        {sides.map((side) => (
          <div key={side.name} className="rounded-xl bg-surface-muted px-3.5 py-3">
            <p className="truncate text-meta text-ink-muted">{side.name}</p>
            <p className="mt-0.5 text-body text-ink">
              <b className="text-heading font-semibold tabular-nums">{formatCount(side.yes)}</b> of {formatCount(side.called)} said yes
            </p>
          </div>
        ))}
      </div>
      <p className="mt-3 text-meta text-ink-muted">{second.says}</p>
    </div>
  );
}

/** Whom the team has now and how far each has got; what nobody rang yet can come back. */
function WithTeam({ sorted }: { sorted: Sorted }) {
  const { toast } = useToast();
  const [back, setBack] = useState<ReadonlySet<string>>(new Set());
  const on = sorted.team.filter((member) => member.has > 0 && !back.has(member.id));
  if (!on.length) return null;
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <p className="text-body font-semibold text-ink">With your team now</p>
      <ul className="mt-2 divide-y divide-line">
        {on.map((member) => {
          const left = member.has - member.rang;
          return (
            <li key={member.id} className="grid grid-cols-[1fr_auto] items-center gap-x-3 py-2.5 last:pb-0 sm:flex">
              <span className="truncate text-body text-ink sm:w-28 sm:shrink-0">{member.you ? "You" : member.name}</span>
              <span aria-hidden className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-ink/[0.07] max-sm:hidden">
                <span className="block h-full origin-left rounded-full bg-brand" style={{ transform: `scaleX(${member.rang / member.has})` }} />
              </span>
              <span className="shrink-0 text-meta tabular-nums text-ink-muted max-sm:row-start-2">
                {formatCount(member.rang)} of {formatCount(member.has)} called
              </span>
              <span className="flex shrink-0 justify-end max-sm:col-start-2 max-sm:row-span-2 max-sm:row-start-1 sm:w-36">
                {left ? (
                  <button
                    type="button"
                    aria-label={`Take back ${left} from ${member.name}`}
                    className={SECONDARY_BUTTON_SM}
                    onClick={() => {
                      setBack((was) => new Set(was).add(member.id));
                      toast({ kind: "success", title: `${left} people are back with you` });
                    }}
                  >
                    <Undo2 aria-hidden className="h-3.5 w-3.5" /> Take back {formatCount(left)}
                  </button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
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

/** Those nobody has to act on, as rows under the campaign's people. */
export function LeftGroups({ slug, campaignId }: { slug: string; campaignId: string }) {
  const { session } = useClientRealm();
  const sorted = useSortedPeople(session, campaignId);
  if (!sorted.data) return null;
  return (
    <>
      {sorted.data.groups.unclear.count ? <LeftGroup slug={slug} campaignId={campaignId} group="unclear" sorted={sorted.data} /> : null}
      <LeftGroup slug={slug} campaignId={campaignId} group="not_reached" sorted={sorted.data} />
      <LeftGroup slug={slug} campaignId={campaignId} group="not_interested" sorted={sorted.data} />
    </>
  );
}

function LeftGroup({ slug, campaignId, group, sorted }: { slug: string; campaignId: string; group: "not_reached" | "not_interested" | "unclear"; sorted: Sorted }) {
  const { session, href } = useClientRealm();
  const [reason, setReason] = useState<string | null>(null);
  const [listed, setListed] = useState(group === "unclear");
  const [sheet, setSheet] = useState<Sheet>(null);
  const people = useSortedGroup(session, campaignId, group, reason, listed);
  const here = sorted.groups[group];
  return (
    <FoldSection
      id={groupSection(group)}
      title={GROUP[group].label}
      tone={group === "not_interested" ? "people" : "test"}
      icon={group === "not_reached" ? PhoneMissed : group === "unclear" ? MessageCircleQuestion : Ban}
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
            <PeopleRows days={false} people={people.data?.items} total={people.data?.total ?? 0} picked={new Set()} onPick={() => undefined} onPerson={(person) => setSheet({ kind: "person", person })} onResult={() => undefined} />
          </>
        ) : (
          <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setListed(true)}>
            Show the people
          </button>
        )}
      </div>
      <Sheets sheet={sheet} sorted={sorted} group={group} callHref={(id) => href(`/c/${slug}/calls/${id}`)} onSheet={setSheet} onClose={() => setSheet(null)} />
    </FoldSection>
  );
}

function PeopleRows({
  people,
  total,
  days = true,
  picked,
  onPick,
  onPerson,
  onResult,
}: {
  people: SortedPerson[] | undefined;
  total: number;
  /** Whether the day each asked to be called on is part of this list. */
  days?: boolean;
  picked: ReadonlySet<string>;
  onPick: (next: ReadonlySet<string>) => void;
  onPerson: (person: SortedPerson) => void;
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
                    <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => onResult(person)}>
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
        <p className="text-body text-ink-muted">With each person they see what was said, can hear the call, and mark how theirs went. {sorted.agent.name} does not call them meanwhile.</p>
      </div>
    </Drawer>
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
              {phone ? null : (
                <figure className="w-28 shrink-0 text-center">
                  <svg viewBox="-1 -1 31 31" role="img" aria-label={`Scan to open ${first} on your phone`} className="w-full rounded-lg bg-white ring-1 ring-line" shapeRendering="crispEdges">
                    <path d={sorted.mine.qr} fill="#062b1d" />
                  </svg>
                  <figcaption className="mt-1.5 text-meta leading-tight text-ink-muted">Scan to call from your phone</figcaption>
                </figure>
              )}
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
