"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Ban, Bot, Check, ChevronLeft, ChevronRight, Download, MessageCircleQuestion, Minus, PhoneCall, PhoneMissed, Plus, Trophy, Users, type LucideIcon } from "lucide-react";

import { ChipGroup } from "@/components/arc/chip-group";
import { AgentMark } from "@/components/console/agentMark";
import { SegmentedControl } from "@/components/interior/segmented-control";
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
          See who to call
        </button>
      </div>
      <GroupTiles sorted={sorted.data} onChoose={onOpen} />
    </Panel>
  );
}

type Sheet = { kind: "agent" | "team"; count: number } | { kind: "result"; person: SortedPerson } | null;

/**
 * Who to call after a campaign's calls: everybody sorted by what they said, one group at a time, with
 * what can be done with the whole group first and the people under it.
 */
export function SortedPeople({ slug, campaignId, start = "interested", interested }: { slug: string; campaignId: string; start?: PeopleGroup; interested: ReactNode }) {
  const { session, href } = useClientRealm();
  const sorted = useSortedPeople(session, campaignId);
  const [group, setGroup] = useState<PeopleGroup>(start);
  const [reason, setReason] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [sheet, setSheet] = useState<Sheet>(null);
  const listed = group === "undecided" || open;
  const people = useSortedGroup(session, campaignId, group, reason, listed && group !== "interested");
  if (!sorted.data) return <Skeleton rows={6} label="Loading your people" />;
  const here = sorted.data.groups[group];
  const say = GROUP[group];
  const choose = (next: PeopleGroup) => {
    setGroup(next);
    setReason(null);
    setOpen(false);
    setPicked(new Set());
  };
  const reasonCount = here.reasons.find((each) => each.key === reason)?.count;
  const count = picked.size || (reasonCount ?? here.count);
  const whom = picked.size ? `these ${formatCount(count)}` : reasonCount !== undefined ? `these ${formatCount(count)}` : `all ${formatCount(count)}`;
  const agent = (main: boolean, words: string) => (
    <button type="button" className={main ? PRIMARY_BUTTON : SECONDARY_BUTTON} onClick={() => setSheet({ kind: "agent", count })}>
      <Bot aria-hidden className="h-4 w-4" /> {words}
    </button>
  );
  const team = (main: boolean) => (
    <button type="button" className={main ? PRIMARY_BUTTON : SECONDARY_BUTTON} onClick={() => setSheet({ kind: "team", count })}>
      <Users aria-hidden className="h-4 w-4" /> My team calls {whom}
    </button>
  );

  return (
    <div className="flex flex-col gap-(--panel-gap)">
      <GroupTiles sorted={sorted.data} chosen={group} onChoose={choose} />
      <Panel className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-heading text-ink">{say.title(formatCount(here.count))}</h2>
            <p className="text-body text-ink-muted">{say.line}</p>
          </div>
          <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>*]:flex-auto">
            {group === "interested" ? (
              <>
                {agent(false, `Agent calls ${whom}`)}
                {team(true)}
              </>
            ) : group === "undecided" ? (
              <>
                {team(false)}
                {agent(true, `Agent calls ${whom} again`)}
              </>
            ) : group === "not_reached" ? (
              <>
                <button type="button" className={SECONDARY_BUTTON}>
                  <Download aria-hidden className="h-4 w-4" /> Download
                </button>
                <button type="button" className={SECONDARY_BUTTON} onClick={() => setSheet({ kind: "agent", count: here.can_try ?? count })}>
                  <Bot aria-hidden className="h-4 w-4" /> Try {formatCount(here.can_try ?? count)} once more
                </button>
              </>
            ) : (
              <button type="button" className={SECONDARY_BUTTON}>
                <Download aria-hidden className="h-4 w-4" /> Download
              </button>
            )}
          </div>
        </div>
        {group !== "interested" ? (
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
        ) : null}
        {group === "interested" ? null : listed ? (
          <PeopleRows
            people={people.data?.items}
            total={people.data?.total ?? 0}
            picked={picked}
            onPick={setPicked}
            callHref={(id) => href(`/c/${slug}/calls/${id}`)}
            onResult={(person) => setSheet({ kind: "result", person })}
          />
        ) : (
          <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setOpen(true)}>
            Show the people
          </button>
        )}
      </Panel>
      {group === "interested" ? interested : null}
      <AgentAgain key={sheet?.kind} sheet={sheet} sorted={sorted.data} onClose={() => setSheet(null)} />
      <GiveToTeam sheet={sheet} onClose={() => setSheet(null)} />
      <HowItWent sheet={sheet} sorted={sorted.data} onClose={() => setSheet(null)} />
    </div>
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

const TEAM: { id: string; name: string; short: string; doing: number; place: Place }[] = [
  { id: "1", name: "Priya Nair", short: "Priya", doing: 12, place: "rose" },
  { id: "2", name: "Kiran Teja", short: "Kiran", doing: 3, place: "sea" },
  { id: "3", name: "Anil Kumar", short: "Anil", doing: 0, place: "evening" },
];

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
function GiveToTeam({ sheet, onClose }: { sheet: Sheet; onClose: () => void }) {
  const total = sheet?.kind === "team" ? sheet.count : 0;
  const even = (ids: readonly string[]) =>
    Object.fromEntries(ids.map((id, at) => [id, Math.floor(total / ids.length) + (at < total % ids.length ? 1 : 0)]));
  const [asked, setAsked] = useState<Record<string, number> | null>(null);
  if (sheet?.kind !== "team") return null;
  const shares = asked ?? even(["1", "2"]);
  const on = TEAM.filter((member) => shares[member.id] !== undefined);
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
          {TEAM.map((member) => {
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

/** How a result is drawn and what it does; what it is called is the business's own. */
const KIND: Record<"won" | "thinking" | "no_answer" | "lost", { place: Place; icon: LucideIcon; does: string }> = {
  won: { place: "green", icon: Trophy, does: "Done" },
  thinking: { place: "festival", icon: MessageCircleQuestion, does: "Call again" },
  no_answer: { place: "sea", icon: PhoneMissed, does: "Call again" },
  lost: { place: "rose", icon: Ban, does: "No more calls" },
};

/** What came of a call somebody of the team made on their own phone. */
function HowItWent({ sheet, sorted, onClose }: { sheet: Sheet; sorted: Sorted; onClose: () => void }) {
  const [result, setResult] = useState("thinking");
  const [day, setDay] = useState("2027-01-04");
  if (sheet?.kind !== "result") return null;
  const person = sheet.person;
  const again = result === "thinking" || result === "no_answer";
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
          <p className="text-meta text-ink-muted">{again ? `You are reminded on ${formatDayShort(day)}` : result === "won" ? "Counted as a result of this campaign" : "Taken off the list"}</p>
          <button type="button" className={PRIMARY_BUTTON} onClick={onClose}>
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
        <div role="radiogroup" aria-label="How did it go?" className="grid grid-cols-2 gap-2">
          {sorted.results.map((each) => (
            <Pick key={each.kind} place={KIND[each.kind].place} icon={KIND[each.kind].icon} label={each.label} hint={KIND[each.kind].does} on={result === each.kind} onPick={() => setResult(each.kind)} />
          ))}
        </div>
        {again ? (
          <section>
            <h3 className={SECTION}>Call again on</h3>
            <ChipGroup
              mode="single"
              label="Call again on"
              className="mt-2.5"
              value={day}
              onChange={(next) => setDay(next ?? day)}
              chips={["2027-01-02", "2027-01-04", "2027-01-08", "2027-01-18"].map((each, at) => ({ value: each, label: at === 0 ? "Tomorrow" : formatDayShort(each) }))}
            />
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
