"use client";

import { useState, type ReactNode } from "react";
import { Bot, Check, ChevronRight, PhoneCall, Play, Users } from "lucide-react";

import { ChipGroup } from "@/components/arc/chip-group";
import { useActionFeedback } from "@/components/arc/feedback";
import { SwipeActions } from "@/components/arc/swipe-actions";
import { Panel } from "@/components/console/panel";
import { PERSON_NAME, PersonRow } from "@/components/console/personRow";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { PRIMARY_BUTTON, ProblemNotice, SECONDARY_BUTTON, SECONDARY_BUTTON_SM, Skeleton, formatCount, formatCountOf, formatPhone } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import {
  NOT_CLEAR,
  PEOPLE_GROUPS,
  useSharePeople,
  useSortedGroup,
  useSortedPeople,
  type PeopleGroup,
  type SortedPeople as Sorted,
  type SortedPerson,
  type SortedReason,
} from "@/lib/api/sortedPeople";
import { formatDayShort } from "@/lib/istTime";
import { lightGround } from "@/lib/light/palettes";
import type { Place } from "@/lib/places";
import { useMediaQuery } from "@/lib/useMediaQuery";

import { MyCalls } from "./MyCalls";
import { WideAction, calledName } from "./personParts";
import { AgentCallsAgain, HowItWent, ShareOut, TheirWords, type Taken } from "./sortedSheets";

const GROUP: Record<PeopleGroup, { label: string; hint: string; place: Place; title: (n: number) => string; line: string }> = {
  interested: {
    label: "Interested",
    hint: "Call them soon",
    place: "green",
    title: (n) => (n === 1 ? "1 person is interested" : `${formatCount(n)} people are interested`),
    line: "They said yes, or asked for the next step.",
  },
  undecided: {
    label: "Undecided",
    hint: "Your choice",
    place: "festival",
    title: (n) => (n === 1 ? "1 person is undecided" : `${formatCount(n)} people are undecided`),
    line: "They did not say yes, and did not say no.",
  },
  not_interested: {
    label: "Not interested",
    hint: "Left alone",
    place: "rose",
    title: (n) => `${formatCountOf(n, "person", "people")} not interested`,
    line: "Nobody calls them again for this campaign.",
  },
  not_reached: {
    label: "Not reached",
    hint: "No answer yet",
    place: "sea",
    title: (n) => `${formatCountOf(n, "person", "people")} not reached`,
    line: "Calling them many more times can bring spam complaints.",
  },
};
const PHONE = "(max-width: 639px)";

/** The four groups with how many are in each. */
function GroupTiles({ sorted, chosen, onChoose }: { sorted: Sorted; chosen: PeopleGroup | null; onChoose: (group: PeopleGroup) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {PEOPLE_GROUPS.map((group) => (
        <button
          key={group}
          type="button"
          data-place={GROUP[group].place}
          // The first two are tabs of their own; the others open under the tiles.
          aria-expanded={group === "not_interested" || group === "not_reached" ? chosen === group : undefined}
          onClick={() => onChoose(group)}
          className={`press min-w-0 rounded-xl bg-(--place-tint) px-3.5 py-3 text-left outline-offset-2 ${chosen === group ? "ring-2 ring-(--place)" : ""}`}
        >
          <span className="block text-meta text-ink-muted">{GROUP[group].label}</span>
          <span className="mt-1 block text-title tabular-nums text-(--place) sm:text-figure">{formatCount(sorted.groups[group]?.count)}</span>
          <span className="block text-meta text-ink-muted">{GROUP[group].hint}</span>
        </button>
      ))}
    </div>
  );
}

/** What is open over the list. */
type Sheet =
  | { kind: "agent"; taken: Taken }
  | { kind: "team"; taken: Taken }
  | { kind: "mine" }
  | { kind: "person"; person: SortedPerson }
  | { kind: "result"; person: SortedPerson }
  | null;

const one = (person: SortedPerson): Taken => ({ chosen: { contact_ids: [person.id] }, count: 1 });

/** What the reader may do with these people, and the panels it is done in. `onDone`: an action went
 *  through, so whom it was about is no longer picked. */
function useGroupActions(slug: string, campaignId: string, sorted: Sorted | undefined, group: PeopleGroup, reason: string | null, onDone?: () => void) {
  const { session, href } = useClientRealm();
  const [sheet, setSheet] = useState<Sheet>(null);
  const mayDecide = useWriteAccess(session, "leads:dispatch", "call these people").allowed;
  const close = () => setSheet(null);
  const done = () => {
    close();
    onDone?.();
  };
  const alone = (sorted?.team.length ?? 0) < 2;
  const you = sorted?.team.find((member) => member.you);
  const take = useSharePeople(session, campaignId);
  const taking = useActionFeedback(take, { errorTitle: "Could not put them on your list" });
  const team = (taken: Taken) => {
    // Nobody to share with: the people become the owner's own list to call.
    if (!alone || !you) return setSheet({ kind: "team", taken });
    take.mutate({ ...taken.chosen, user_ids: [you.id] }, {
      onSuccess: () => {
        onDone?.();
        setSheet({ kind: "mine" });
      },
    });
  };
  const agent = (taken: Taken) => setSheet({ kind: "agent", taken });
  const unclear = reason === NOT_CLEAR;
  const panels =
    !sorted || !sheet ? null : sheet.kind === "agent" ? (
      <AgentCallsAgain campaignId={campaignId} sorted={sorted} group={group} taken={sheet.taken} onClose={close} onDone={done} />
    ) : sheet.kind === "team" ? (
      <ShareOut campaignId={campaignId} sorted={sorted} taken={sheet.taken} onClose={close} onDone={done} />
    ) : sheet.kind === "mine" ? (
      <MyCalls campaignId={campaignId} sorted={sorted} onClose={close} />
    ) : sheet.kind === "result" ? (
      <HowItWent campaignId={campaignId} sorted={sorted} person={sheet.person} onClose={close} onDone={done} />
    ) : (
      <TheirWords
        campaignId={campaignId}
        sorted={sorted}
        group={group}
        label={unclear || sheet.person.reason === NOT_CLEAR ? "Not clear" : GROUP[group].label}
        place={GROUP[group].place}
        person={sheet.person}
        callHref={(id) => href(`/c/${slug}/calls/${id}`)}
        mayDecide={mayDecide}
        onAgent={() => agent(one(sheet.person))}
        onTeam={() => team(one(sheet.person))}
        onResult={() => setSheet({ kind: "result", person: sheet.person })}
        onClose={close}
      />
    );
  return {
    mayDecide,
    alone,
    taking: taking.status === "pending",
    agent,
    team,
    mine: () => setSheet({ kind: "mine" }),
    open: (person: SortedPerson) => setSheet({ kind: "person", person }),
    result: (person: SortedPerson) => setSheet({ kind: "result", person }),
    panels,
  };
}

const chipsOf = (reasons: readonly SortedReason[]) => reasons.map((each) => ({ value: each.key, label: `${each.label} ${formatCount(each.count)}` }));

/**
 * On the progress page once people were called: where the list stands, and the way to act on it. The two
 * groups nobody has to act on open right here; the other two are tabs of their own.
 */
export function AfterTheCalls({ slug, campaignId, onOpen }: { slug: string; campaignId: string; onOpen: (group: "interested" | "undecided") => void }) {
  const { session } = useClientRealm();
  const sorted = useSortedPeople(session, campaignId);
  const [chosen, setChosen] = useState<PeopleGroup | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const group = chosen ?? "not_reached";
  const people = useSortedGroup(session, campaignId, group, reason, chosen !== null);
  const act = useGroupActions(slug, campaignId, sorted.data, group, reason);
  if (sorted.error && !sorted.data)
    return (
      <Panel>
        <ProblemNotice what="Your people did not load." error={sorted.error} onRetry={() => void sorted.refetch()} />
      </Panel>
    );
  if (!sorted.data || sorted.data.called === 0) return null;
  const here = chosen ? sorted.data.groups[chosen] : undefined;
  const interested = sorted.data.groups.interested?.count ?? 0;
  return (
    <Panel className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-heading text-ink">{`Your ${formatCountOf(sorted.data.called, "person is", "people are")} sorted`}</h2>
          <p className="text-body text-ink-muted">{interested ? "Start with the interested ones." : "By what each one said."}</p>
        </div>
        {interested ? (
          <button type="button" className={PRIMARY_BUTTON} onClick={() => onOpen("interested")}>
            See the interested
          </button>
        ) : null}
      </div>
      <GroupTiles
        sorted={sorted.data}
        chosen={chosen}
        onChoose={(next) => {
          if (next === "interested" || next === "undecided") return onOpen(next);
          setReason(null);
          setChosen(chosen === next ? null : next);
        }}
      />
      {chosen && here ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body text-ink-muted">{GROUP[chosen].line}</p>
            {chosen === "not_reached" && here.to_call > 0 && act.mayDecide ? (
              <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => act.agent({ chosen: { group: chosen }, count: here.to_call })}>
                <PhoneCall aria-hidden className="h-3.5 w-3.5" /> Try {formatCount(here.to_call)} once more
              </button>
            ) : null}
          </div>
          {here.reasons.length > 1 ? <ChipGroup mode="single" label="Why" value={reason} onChange={(next) => setReason(next ?? null)} allLabel="Everyone" chips={chipsOf(here.reasons)} /> : null}
          <PeopleRows list={people} onPerson={act.open} />
        </div>
      ) : null}
      {act.panels}
    </Panel>
  );
}

const areOr = (n: number) => (n === 1 ? "is" : "are");

/**
 * "17 already done (Booked), 23 with your team, 3 waiting for the agent's call. 100 are left to call."
 * Everybody the headline counts is in one part, so the parts add up to it. The business's own word for
 * done stands by itself: it may be any words, and no sentence fits them all.
 */
export function leftToCall(here: Sorted["groups"][string], line: string): string {
  const done = here.left_out;
  const word = done && done.label.toLowerCase() !== "done" ? ` (${done.label})` : "";
  const parts: [number | undefined, string][] = [
    [done?.count, `already done${word}`],
    [here.given, "with your team"],
    [here.waiting, "waiting for the agent's call"],
    [here.never, "on your do-not-call list"],
    [here.off, "taken off this campaign"],
  ];
  const gone = parts.flatMap(([count, words]) => (count ? [`${formatCount(count)} ${words}`] : []));
  if (!gone.length) return line;
  return `${gone.join(", ")}. ${here.to_call ? `${formatCount(here.to_call)} ${areOr(here.to_call)}` : "Nobody is"} left to call.`;
}

/** One group somebody acts on: what can be done with all of it, then the people. */
export function PeopleOfGroup({ slug, campaignId, group, children }: { slug: string; campaignId: string; group: "interested" | "undecided"; children?: ReactNode }) {
  const { session } = useClientRealm();
  const phone = useMediaQuery(PHONE);
  const sorted = useSortedPeople(session, campaignId);
  const [reason, setReason] = useState<string | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const undecided = group === "undecided";
  const people = useSortedGroup(session, campaignId, group, reason, undecided);
  const act = useGroupActions(slug, campaignId, sorted.data, group, reason, () => setPicked(new Set()));
  // A campaign that plays a message sorts nobody: only the people under this are there to see.
  if (sorted.error instanceof ApiProblem && sorted.error.code === "campaign_plays_a_message") return <>{children}</>;
  if (sorted.error && !sorted.data)
    return (
      <>
        <ProblemNotice what="These people did not load." error={sorted.error} onRetry={() => void sorted.refetch()} />
        {children}
      </>
    );
  if (!sorted.data)
    return (
      <>
        <Skeleton rows={6} label="Loading your people" />
        {children}
      </>
    );
  const here = sorted.data.groups[group]!;
  const narrowed = here.reasons.find((each) => each.key === reason);
  // Those we could not read are only looked at, one by one.
  const placing = reason === NOT_CLEAR;
  const taken: Taken = picked.size
    ? { chosen: { contact_ids: [...picked] }, count: picked.size }
    : { chosen: narrowed ? { group, reason: narrowed.key } : { group }, count: narrowed ? narrowed.to_call : here.to_call };
  const whom = taken.count === here.count ? `all ${formatCount(taken.count)}` : `these ${formatCount(taken.count)}`;
  const bulk = act.mayDecide && !placing && taken.count > 0;
  const line = leftToCall(here, GROUP[group].line);
  const waiting = sorted.data.mine;
  const mine =
    waiting > 0 ? (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3">
        <p className="text-body text-ink">{waiting === 1 ? "1 person is yours to call." : `${formatCount(waiting)} people are yours to call.`}</p>
        <button type="button" className={SECONDARY_BUTTON_SM} onClick={act.mine}>
          <PhoneCall aria-hidden className="h-3.5 w-3.5" /> Start calling
        </button>
      </div>
    ) : null;
  const teamWords = act.alone ? "I call" : "My team calls";

  if (phone)
    return (
      <div className="flex flex-col gap-4">
        <div style={lightGround(undecided ? "festival" : "green")} className="rounded-[1.375rem] p-2.5">
          <div className="rounded-[0.9375rem] bg-surface p-4">
            <p className="flex items-baseline gap-2">
              <span className="text-[2.25rem] leading-none font-semibold tracking-tight tabular-nums text-ink">{formatCount(here.count)}</span>
              <span className="text-body text-ink-muted">{undecided ? "said neither yes nor no" : "said yes, or want the next step"}</span>
            </p>
            {line !== GROUP[group].line ? <p className="mt-2 text-body text-ink-muted">{line}</p> : null}
            {bulk ? (
              <div className="mt-4 grid grid-cols-2 gap-2">
                <WideAction icon={Bot} label="Agent calls" main={undecided} onPress={() => act.agent(taken)} />
                <WideAction icon={act.alone ? PhoneCall : Users} label={act.alone ? "I call them" : teamWords} main={!undecided} disabled={act.taking} onPress={() => act.team(taken)} />
              </div>
            ) : null}
          </div>
        </div>
        {mine}
        {undecided ? <ByReason reasons={here.reasons} list={people} open={reason} onOpen={setReason} act={act} /> : null}
        {children}
        {act.panels}
      </div>
    );

  return (
    <div className="flex flex-col gap-(--panel-gap)">
      {mine}
      <Panel className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-heading text-ink">{GROUP[group].title(here.count)}</h2>
            <p className="text-body text-ink-muted">{line}</p>
          </div>
          {bulk ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={undecided ? PRIMARY_BUTTON : SECONDARY_BUTTON} onClick={() => act.agent(taken)}>
                <Bot aria-hidden className="h-4 w-4" /> Agent calls {whom}
              </button>
              <button type="button" disabled={act.taking} className={undecided ? `${SECONDARY_BUTTON} -order-1` : PRIMARY_BUTTON} onClick={() => act.team(taken)}>
                {act.alone ? <PhoneCall aria-hidden className="h-4 w-4" /> : <Users aria-hidden className="h-4 w-4" />} {teamWords} {whom}
              </button>
            </div>
          ) : null}
        </div>
        {undecided ? (
          <>
            {here.reasons.length ? (
              <ChipGroup
                mode="single"
                label="Why"
                value={reason}
                onChange={(next) => {
                  setReason(next ?? null);
                  setPicked(new Set());
                }}
                allLabel="Everyone"
                chips={chipsOf(here.reasons)}
              />
            ) : null}
            {placing ? <p className="text-body text-ink-muted">{PLACE_THEM}</p> : null}
            <PeopleRows list={people} days={!placing} picked={placing || !act.mayDecide ? undefined : picked} onPick={setPicked} onPerson={act.open} onResult={act.result} />
          </>
        ) : null}
      </Panel>
      {children}
      {act.panels}
    </div>
  );
}

const PLACE_THEM = "We could not tell from these calls. Hear one and place it, if you have a minute.";

/** How many of a reason stand under its name before the rest are asked for. */
const FIRST = 2;
const REASON_PLACES: readonly Place[] = ["festival", "sea", "rose", "evening", "garden", "sunrise"];

type List = ReturnType<typeof useSortedGroup>;
const held = (list: List) => list.data?.pages.flatMap((page) => page.items);

/** What a list says while it loads, when it did not, and when there is more of it. */
function ListEnd({ list, shown }: { list: List; shown: number }) {
  if (list.error && !list.data) return <ProblemNotice what="These people did not load." error={list.error} onRetry={() => void list.refetch()} />;
  const total = list.data?.pages[0]?.total ?? 0;
  if (!list.hasNextPage) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
      <p className="text-meta text-ink-muted">
        {formatCount(shown)} of {formatCount(total)}
      </p>
      <button type="button" className={SECONDARY_BUTTON_SM} disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
        {list.isFetchingNextPage ? "Loading…" : "Show more"}
      </button>
    </div>
  );
}

/** On a phone: the reasons as the headings, a few people under each, in the rows of every other list. */
function ByReason({ reasons, list, open, onOpen, act }: { reasons: readonly SortedReason[]; list: List; open: string | null; onOpen: (reason: string | null) => void; act: ReturnType<typeof useGroupActions> }) {
  const people = held(list);
  return (
    <div className="flex flex-col gap-3">
      {reasons.map((reason, at) => {
        if (open && open !== reason.key) return null;
        const unclear = reason.key === NOT_CLEAR;
        // The not clear are only a name and a count until they are asked for.
        const shown = (people ?? []).filter((person) => person.reason === reason.key).slice(0, open ? undefined : unclear ? 0 : FIRST);
        return (
          <section key={reason.key} data-place={unclear ? undefined : REASON_PLACES[at % REASON_PLACES.length]} className="overflow-hidden rounded-card border border-line bg-surface [--panel-x:0.875rem]">
            <button
              type="button"
              aria-expanded={open === reason.key}
              onClick={() => onOpen(open ? null : reason.key)}
              className={`press flex w-full items-center gap-2 px-3.5 py-2.5 text-left ${unclear ? "bg-surface [--place:var(--color-ink-muted)]" : "bg-(--place-tint)"}`}
            >
              <span className="min-w-0 flex-1 truncate text-body font-semibold text-ink">{reason.label}</span>
              <span className="text-body font-semibold tabular-nums text-(--place)">{formatCount(reason.count)}</span>
              <ChevronRight aria-hidden className={`size-4 text-(--place) transition-transform ${open ? "rotate-90" : ""}`} />
            </button>
            {open && unclear ? <p className="border-t border-line px-3.5 py-2.5 text-body text-ink-muted">{PLACE_THEM}</p> : null}
            {open && !people ? <Skeleton rows={4} /> : null}
            <ul aria-label={reason.label} className="divide-y divide-line">
              {shown.map((person) => (
                <li key={person.id}>
                  <ReasonRow person={person} plain={unclear || !act.mayDecide} act={act} />
                </li>
              ))}
            </ul>
            {open ? (
              <div className="px-3.5 pb-3">
                <ListEnd list={list} shown={shown.length} />
              </div>
            ) : null}
          </section>
        );
      })}
      {list.error && !list.data ? <ListEnd list={list} shown={0} /> : null}
      <p className="text-center text-meta text-ink-muted">{open ? "Press the heading for every reason." : act.mayDecide ? "Press a person to hear why, or swipe to act." : "Press a person to hear why."}</p>
    </div>
  );
}

function ReasonRow({ person, plain, act }: { person: SortedPerson; plain: boolean; act: ReturnType<typeof useGroupActions> }) {
  const row = (
    <div className="pr-1.5">
      <PersonRow
        name={
          <button type="button" className={`${PERSON_NAME} text-left`} onClick={() => act.open(person)}>
            {calledName(person)}
          </button>
        }
        when={{ words: person.call_on ? `Call ${formatDayShort(person.call_on)}` : "" }}
      >
        <span className="truncate text-body text-ink-muted">{person.why}</span>
        {person.result || person.with_name ? (
          <span className="shrink-0 rounded-md bg-surface-muted px-1.5 py-0.5 text-meta font-semibold text-ink-muted">{person.result ?? person.with_name?.split(" ")[0]}</span>
        ) : null}
      </PersonRow>
    </div>
  );
  if (plain || !(person.to_call || person.with_id)) return row;
  const Team = act.alone ? PhoneCall : Users;
  return (
    <SwipeActions
      label={calledName(person)}
      ends="none"
      primary={person.to_call ? { id: "agent", label: "Agent calls", icon: <Bot className="size-5" />, onSelect: () => act.agent(one(person)) } : undefined}
      secondary={[
        person.with_id
          ? { id: "result", label: "Add result", icon: <Check className="size-5" />, onSelect: () => act.result(person) }
          : { id: "team", label: act.alone ? "I call" : "My team", icon: <Team className="size-5" />, onSelect: () => act.team(one(person)) },
      ]}
    >
      {row}
    </SwipeActions>
  );
}

function PeopleRows({
  list,
  days = false,
  picked,
  onPick,
  onPerson,
  onResult,
}: {
  list: List;
  /** Whether the day each asked to be called on is part of this list. */
  days?: boolean;
  /** The ticked people, where something can be done with them. */
  picked?: ReadonlySet<string>;
  onPick?: (next: ReadonlySet<string>) => void;
  onPerson: (person: SortedPerson) => void;
  onResult?: (person: SortedPerson) => void;
}) {
  const people = held(list);
  if (!people) return list.error ? <ListEnd list={list} shown={0} /> : <Skeleton rows={5} label="Loading these people" />;
  if (!people.length) return <p className="text-body text-ink-muted">Nobody here.</p>;
  return (
    <div>
      <ul className="divide-y divide-line border-y border-line">
        {people.map((person) => (
          <li key={person.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
              {picked && onPick ? (
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0 accent-brand-strong touch:h-5 touch:w-5"
                  checked={picked.has(person.id)}
                  disabled={!person.to_call}
                  aria-label={`Pick ${calledName(person)}`}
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
                  {calledName(person)}
                </button>
                {person.name ? <span className="block text-meta tabular-nums text-ink-muted">{formatPhone(person.phone_e164)}</span> : null}
              </span>
            </div>
            <p className="min-w-0 flex-[2] basis-72 text-body text-ink max-sm:basis-full [text-wrap:pretty]">{person.why}</p>
            {days ? (
              <p className="basis-32 text-meta text-ink-muted max-sm:basis-auto">
                {person.call_on ? (
                  <>
                    Call on <b className="font-semibold text-ink">{formatDayShort(person.call_on)}</b>
                  </>
                ) : (
                  "No day given"
                )}
              </p>
            ) : null}
            <div className="flex basis-52 items-center justify-end gap-3 max-sm:ml-auto max-sm:basis-auto">
              {person.with_id ? <span className="text-meta text-ink-muted">With {person.with_name?.split(" ")[0] ?? "somebody who left"}</span> : null}
              {person.result ? (
                <StatusPill tone="ok">{person.result}</StatusPill>
              ) : person.with_id && onResult ? (
                <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => onResult(person)}>
                  Add result
                </button>
              ) : person.call_id ? (
                <button type="button" aria-label={`Hear why ${calledName(person)} is here`} className={TEXT_ACTION_SM} onClick={() => onPerson(person)}>
                  <Play aria-hidden className="h-3.5 w-3.5" /> Hear why
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      <ListEnd list={list} shown={people.length} />
    </div>
  );
}
