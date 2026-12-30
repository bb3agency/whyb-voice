"use client";

import { Fragment, useId, type ReactNode } from "react";

import { OpenUnder, PickChip, ValueChip } from "@/components/callSentence";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { FIELD, FIELD_LABEL, ToggleSwitch, formatPhone } from "@/components/ui";
import type { BusinessContact } from "@/lib/api/businessProfile";

import { add, moveCaller, type HandoverDraft } from "./handoverDraft";

/** What both cards of the panel edit with: the people it may choose from, one open editor at a time,
 *  and no way to change anything for somebody who may not. */
export type HandoverTools = {
  contacts: readonly BusinessContact[];
  rows: HandoverDraft[];
  setRows: (rows: HandoverDraft[]) => void;
  open: string | null;
  setOpen: (id: string | null) => void;
  canChange: boolean;
};

/** The people of one of the two lists, inside its sentence: each a value that opens what is kept about
 *  them, and one more to add. */
export function PeopleChips({
  list,
  between,
  about,
  tools,
}: {
  list: "calls" | "urgent";
  /** Between two people: "then" where they are tried in order. */
  between?: ReactNode;
  /** Which calls, as a screen reader hears it after a name: "for urgent calls". */
  about: string;
  tools: HandoverTools;
}) {
  const { contacts, rows, setRows, open, setOpen, canChange } = tools;
  const addId = useId();
  const chosen = rows.filter((row) => row[list]);
  const left = contacts.filter((contact) => !chosen.some((row) => row.contact_id === contact.id));
  const patch = (key: string, next: Partial<HandoverDraft>) =>
    setRows(rows.map((row) => (row.key === key ? { ...row, ...next } : row)));
  return (
    <>
      {chosen.map((row, index) => {
        const contact = contacts.find((one) => one.id === row.contact_id);
        const name = contact?.label ?? "Someone since removed";
        const id = `${list}:${row.contact_id}`;
        return (
          <Fragment key={row.contact_id}>
            {index > 0 && between ? <> {between} </> : null}
            <ValueChip
              name={`${name}, ${about}`}
              open={open === id}
              onPress={canChange ? () => setOpen(open === id ? null : id) : undefined}
            >
              {row.active ? name : `${name}, away`}
            </ValueChip>{" "}
            <OpenUnder open={open === id}>
              <PersonDetails
                row={row}
                name={name}
                phone={contact?.phone_e164}
                onChange={(next) => patch(row.key, next)}
                onEarlier={list === "calls" && index > 0 ? () => setRows(moveCaller(rows, row.key, -1)) : undefined}
                onLater={list === "calls" && index < chosen.length - 1 ? () => setRows(moveCaller(rows, row.key, 1)) : undefined}
                ordered={list === "calls" && chosen.length > 1}
                onRemove={() => {
                  patch(row.key, { [list]: false });
                  setOpen(null);
                  // The button pressed goes with the person: the keyboard goes on from the list.
                  requestAnimationFrame(() => document.getElementById(addId)?.focus());
                }}
              />
            </OpenUnder>
          </Fragment>
        );
      })}
      {left.length > 0 && canChange ? (
        <PickChip
          id={addId}
          label={`Add someone, ${about}`}
          value=""
          onChange={(contact) => contact && setRows(add(rows, contact, list))}
          options={[{ value: "", label: "+ Add" }, ...left.map((contact) => ({ value: contact.id, label: contact.label }))]}
        />
      ) : null}
    </>
  );
}

/** Round a row's sentence: a chip that starts a line stands under the words, not two pixels past them. */
export const FLUSH = "contents [&_[data-chip]]:ml-0";

/** What was noted about the people of a list, in sight without opening each of them. */
export function PeopleNotes({ list, tools: { contacts, rows } }: { list: "calls" | "urgent"; tools: HandoverTools }) {
  return rows
    .filter((row) => row[list] && row.note.trim() !== "")
    .map((row) => (
      <span key={row.contact_id} className="block text-meta leading-normal text-ink-muted [overflow-wrap:anywhere]">
        {contacts.find((one) => one.id === row.contact_id)?.label}: {row.note}
      </span>
    ));
}

function PersonDetails({
  row,
  name,
  phone,
  ordered,
  onChange,
  onEarlier,
  onLater,
  onRemove,
}: {
  row: HandoverDraft;
  name: string;
  phone: string | undefined;
  ordered: boolean;
  onChange: (next: Partial<HandoverDraft>) => void;
  onEarlier: (() => void) | undefined;
  onLater: (() => void) | undefined;
  onRemove: () => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-4">
        <p className="min-w-0 text-body leading-snug text-ink">
          <span className="font-semibold [overflow-wrap:anywhere]">{name}</span>{" "}
          {phone ? <span className="whitespace-nowrap tabular-nums text-ink-muted">{formatPhone(phone)}</span> : null}
          <span className="block text-meta text-ink-muted">
            {row.active ? "Rings when a call comes." : "Away. Not rung for any call."}
          </span>
        </p>
        <ToggleSwitch
          checked={row.active}
          onChange={(active) => onChange({ active })}
          label={<span className="sr-only">{name} can be rung now</span>}
        />
      </div>
      <label className="block">
        <span className={FIELD_LABEL}>Note (optional)</span>
        <input
          className={FIELD}
          value={row.note}
          maxLength={500}
          placeholder="Ask for the manager first"
          onChange={(event) => onChange({ note: event.target.value })}
        />
      </label>
      <div className="-mx-2 flex flex-wrap gap-x-2">
        {ordered ? (
          <>
            <Step label="Try earlier" about={name} onPress={onEarlier} />
            <Step label="Try later" about={name} onPress={onLater} />
          </>
        ) : null}
        <button type="button" aria-label={`Remove ${name}`} className={`${TEXT_ACTION_SM} text-danger!`} onClick={onRemove}>
          Remove
        </button>
      </div>
    </div>
  );
}

/** Greyed at the end of the order rather than disabled, which would drop a keyboard user's place. */
function Step({ label, about, onPress }: { label: string; about: string; onPress: (() => void) | undefined }) {
  return (
    <button
      type="button"
      aria-disabled={!onPress}
      aria-label={`${label}: ${about}`}
      className={`${TEXT_ACTION_SM} aria-disabled:cursor-default aria-disabled:text-ink-faint aria-disabled:no-underline`}
      onClick={onPress}
    >
      {label}
    </button>
  );
}
