"use client";

/** Everybody this agent may ring, each once, with a tick for either kind of caller. The order of the
 *  list is the order they are rung in for a caller who asks for a person. */

import { ArrowDown, ArrowUp, Moon, Pencil, Phone, Sun, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { RowMenu } from "@/components/arc/menu";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { FIELD, FIELD_LABEL, formatPhone } from "@/components/ui";
import type { BusinessContact } from "@/lib/api/businessProfile";

import { AddPerson } from "./AddPerson";
import { CardHead, CardIcon, TickMark } from "./parts";
import { move, turns, type Kind, type PersonDraft } from "./transferDraft";

const KIND_WORDS: Readonly<Record<Kind, string>> = { urgent: "Urgent calls", calls: "Asks for a person" };

const ordinals = new Intl.PluralRules("en", { type: "ordinal" });
const ENDS: Readonly<Record<string, string>> = { one: "st", two: "nd", few: "rd", other: "th" };
export const nth = (n: number) => `${n}${ENDS[ordinals.select(n)]}`;

/** The columns of the wide list, header and rows alike. */
const COLUMNS = {
  both: "@2xl:grid-cols-[minmax(0,1fr)_9rem_11rem_2.75rem]",
  one: "@2xl:grid-cols-[minmax(0,1fr)_11rem_2.75rem]",
} as const;

export function TeamList({
  people,
  contacts,
  on,
  urgentToo,
  suggested,
  canChange,
  onChange,
}: {
  people: PersonDraft[];
  contacts: readonly BusinessContact[];
  /** Which kinds are switched on: the other's ticks are kept, and quiet. */
  on: Readonly<Record<Kind, boolean>>;
  /** Urgent calls are open to this account. */
  urgentToo: boolean;
  /** The AI found that this business's callers can have something urgent. */
  suggested: boolean;
  canChange: boolean;
  onChange: (people: PersonDraft[]) => void;
}) {
  const id = useId();
  const adding = useRef<HTMLButtonElement>(null);
  const [said, setSaid] = useState("");
  const kinds: readonly Kind[] = urgentToo ? ["urgent", "calls"] : ["calls"];
  const columns = urgentToo ? COLUMNS.both : COLUMNS.one;
  const order = turns(people);
  const nameOf = (person: PersonDraft) => contacts.find((one) => one.id === person.contact_id)?.label ?? "Someone since removed";
  const patch = (contact: string, next: Partial<PersonDraft>) =>
    onChange(people.map((person) => (person.contact_id === contact ? { ...person, ...next } : person)));
  const add = (contact: string) => {
    if (people.some((person) => person.contact_id === contact)) return;
    onChange([...people, { contact_id: contact, active: true, note: "", hours: null, calls: true, urgent: urgentToo }]);
  };
  const left = contacts.filter((contact) => !people.some((person) => person.contact_id === contact.id));

  if (people.length === 0) {
    return (
      <Panel>
        <section aria-labelledby={id}>
          <CardHead id={id} title="Your team" />
          <div className="flex flex-col items-center pt-3 text-center">
            <CardIcon icon={Phone} tone={urgentToo ? "danger" : "brand"} />
            <p className="mt-2.5 text-[1rem] leading-6 font-semibold text-ink">Who should we ring?</p>
            <p className="mt-0.5 mb-3.5 max-w-prose text-body text-ink-muted">
              {suggested ? "Your callers may have emergencies. " : null}Add at least one person.
            </p>
            <AddPerson ref={adding} contacts={left} onAdd={add} canChange={canChange} first />
          </div>
        </section>
      </Panel>
    );
  }
  return (
    <Panel className="overflow-clip p-0!">
      <section aria-labelledby={id} className="@container">
        <div className="px-(--panel-x) py-4">
          <CardHead
            id={id}
            title="Your team"
            line={
              <>
                Tick who we ring<span className="hidden @2xl:inline"> for each kind of call</span>
              </>
            }
            end={<AddPerson ref={adding} contacts={left} onAdd={add} canChange={canChange} />}
          />
        </div>
        {/* Each tick says its own kind; this row is for the eye. */}
        <div aria-hidden className={`hidden border-t border-line bg-app px-(--panel-x) py-2 text-meta leading-5 font-semibold text-ink-muted @2xl:grid ${columns}`}>
          <span>Name</span>
          {kinds.map((kind) => (
            <span key={kind} className="text-center">
              {KIND_WORDS[kind]}
              {on[kind] ? null : <span className="font-normal"> (off)</span>}
            </span>
          ))}
        </div>
        <ul aria-label="Who we ring">
          {people.map((person, index) => (
            <Person
              key={person.contact_id}
              person={person}
              name={nameOf(person)}
              phone={contacts.find((one) => one.id === person.contact_id)?.phone_e164}
              turn={order.get(person.contact_id)}
              kinds={kinds}
              on={on}
              columns={columns}
              canChange={canChange}
              onChange={(next) => patch(person.contact_id, next)}
              onUp={index > 0 ? () => moved(person, -1) : undefined}
              onDown={index < people.length - 1 ? () => moved(person, 1) : undefined}
              onRemove={() => {
                onChange(people.filter((one) => one !== person));
                setSaid(`${nameOf(person)} is off the list.`);
                // The menu gives the keyboard back to a button that is gone.
                requestAnimationFrame(() => adding.current?.focus());
              }}
            />
          ))}
        </ul>
        <p role="status" className="sr-only">
          {said}
        </p>
      </section>
    </Panel>
  );

  function moved(person: PersonDraft, by: -1 | 1) {
    const next = move(people, person.contact_id, by);
    const turn = turns(next).get(person.contact_id);
    onChange(next);
    setSaid(turn ? `${nameOf(person)} is now rung ${nth(turn)}.` : `${nameOf(person)} moved ${by < 0 ? "up" : "down"}.`);
  }
}

function Person({
  person,
  name,
  phone,
  turn,
  kinds,
  on,
  columns,
  canChange,
  onChange,
  onUp,
  onDown,
  onRemove,
}: {
  person: PersonDraft;
  name: string;
  phone: string | undefined;
  turn: number | undefined;
  kinds: readonly Kind[];
  on: Readonly<Record<Kind, boolean>>;
  columns: string;
  canChange: boolean;
  onChange: (next: Partial<PersonDraft>) => void;
  onUp: (() => void) | undefined;
  onDown: (() => void) | undefined;
  onRemove: () => void;
}) {
  const [noting, setNoting] = useState(false);
  const note = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (noting) note.current?.focus();
  }, [noting]);
  const written = person.note.trim();
  return (
    <li className={`grid grid-cols-[minmax(0,1fr)_2.75rem] items-center gap-x-0 gap-y-2.5 border-t border-line px-(--panel-x) py-3 ${columns}`}>
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-body leading-5.5 font-semibold text-ink [overflow-wrap:anywhere]">
          {name}
          {person.active ? null : <StatusPill tone="warn">Away</StatusPill>}
        </p>
        {phone || (written && !noting) ? (
          <p className="text-meta leading-5 text-ink-muted [overflow-wrap:anywhere]">
            {phone ? <span className="whitespace-nowrap tabular-nums">{formatPhone(phone)}</span> : null}
            {written && !noting ? (
              <>
                {phone ? <span aria-hidden className="hidden @2xl:inline"> · </span> : null}
                <span className="block @2xl:inline">{written}</span>
              </>
            ) : null}
          </p>
        ) : null}
      </div>
      {canChange ? (
        <div className="col-start-2 row-start-1 flex justify-end self-start @2xl:-col-start-2 @2xl:self-center">
          <RowMenu
            label={name}
            className="touch:-mr-2!"
            items={[
              { id: "note", label: written ? "Change the note" : "Add a note", icon: <Pencil className="size-4" />, onSelect: () => setNoting(true) },
              person.active
                ? { id: "away", label: "Mark as away", ariaLabel: `Mark ${name} as away`, icon: <Moon className="size-4" />, onSelect: () => onChange({ active: false }) }
                : { id: "back", label: "Back, ring again", ariaLabel: `${name} is back, ring again`, icon: <Sun className="size-4" />, onSelect: () => onChange({ active: true }) },
              { id: "up", label: "Move up", ariaLabel: `Move ${name} up`, disabled: !onUp, separated: true, icon: <ArrowUp className="size-4" />, onSelect: onUp },
              { id: "down", label: "Move down", ariaLabel: `Move ${name} down`, disabled: !onDown, icon: <ArrowDown className="size-4" />, onSelect: onDown },
              { id: "remove", label: "Remove", ariaLabel: `Remove ${name}`, tone: "danger", separated: true, icon: <Trash2 className="size-4" />, onSelect: onRemove },
            ]}
          />
        </div>
      ) : null}
      <div className={`col-span-2 grid gap-2 @2xl:contents ${kinds.length > 1 ? "grid-cols-2" : ""}`}>
        {kinds.map((kind) => (
          <KindTick
            key={kind}
            kind={kind}
            name={name}
            checked={person[kind]}
            quiet={!on[kind]}
            turn={kind === "calls" ? turn : undefined}
            onChange={(next) => onChange({ [kind]: next })}
          />
        ))}
      </div>
      {noting ? (
        <div className="col-span-full flex items-end gap-2">
          <label className="min-w-0 flex-1">
            <span className={FIELD_LABEL}>Note about {name}</span>
            <input
              ref={note}
              className={FIELD}
              value={person.note}
              maxLength={500}
              placeholder="After 11 in the morning"
              onChange={(event) => onChange({ note: event.target.value })}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                setNoting(false);
              }}
            />
          </label>
          <button type="button" aria-label={`Done with the note about ${name}`} className={`${TEXT_ACTION_SM} min-h-9`} onClick={() => setNoting(false)}>
            Done
          </button>
        </div>
      ) : null}
    </li>
  );
}

const CHOSEN: Readonly<Record<Kind, string>> = {
  urgent: "has-checked:border-danger-line has-checked:bg-danger-soft/40 has-checked:text-danger",
  calls: "has-checked:border-success-line has-checked:bg-brand-soft/50 has-checked:text-brand-strong dark:has-checked:text-brand-bright",
};

/** One tick: in the wide list a box under its column's name, on a phone a button with its own words. */
function KindTick({
  kind,
  name,
  checked,
  quiet,
  turn,
  onChange,
}: {
  kind: Kind;
  name: string;
  checked: boolean;
  quiet: boolean;
  turn: number | undefined;
  onChange: (checked: boolean) => void;
}) {
  const turnId = useId();
  return (
    <label
      className={`flex min-h-12.5 cursor-pointer items-center gap-2 rounded-[0.6875rem] border-[1.5px] border-line px-2.5 py-1.5 text-meta leading-4.5 font-semibold text-ink-muted has-disabled:cursor-default @2xl:min-h-11 @2xl:justify-center @2xl:border-0 @2xl:bg-transparent! @2xl:p-0 ${quiet ? "" : CHOSEN[kind]}`}
    >
      <input
        type="checkbox"
        className="peer sr-only"
        checked={checked}
        aria-label={`${KIND_WORDS[kind]}: ${name}`}
        aria-describedby={turn ? turnId : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
      <TickMark tone={kind === "urgent" ? "danger" : "brand"} quiet={quiet} className="size-5.5 @2xl:size-6.5" />
      <span className="min-w-0 @2xl:hidden">
        {KIND_WORDS[kind]}
        {turn ? <span className="block font-normal">Rung {nth(turn)}</span> : null}
      </span>
      {/* As wide without a turn, so the boxes stand under one another. */}
      {kind === "calls" ? (
        <span className="hidden w-7 @2xl:inline">
          {turn ? nth(turn) : null}
        </span>
      ) : null}
      {turn ? (
        <span id={turnId} className="sr-only">
          Rung {nth(turn)}
        </span>
      ) : null}
    </label>
  );
}
