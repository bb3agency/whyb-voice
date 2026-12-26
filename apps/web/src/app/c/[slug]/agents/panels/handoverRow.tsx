"use client";

import { ArrowDown, ArrowUp, Pencil, Trash2 } from "lucide-react";

import { useEffect, useRef, useState } from "react";

import { TEXT_ACTION_SM } from "@/components/console/section";
import { RowMenu } from "@/components/arc/menu";
import { FIELD, FIELD_LABEL, ToggleSwitch, formatPhone } from "@/components/ui";
import type { BusinessContact } from "@/lib/api/businessProfile";

import type { HandoverDraft } from "./handoverDraft";

/** One person on an agent's handover list: who they are (from the business profile),
 *  whether this agent may ring them now, and their place in the order. */
export function HandoverRow({
  row,
  index,
  last,
  contact,
  onChange,
  onMove,
  onRemove,
}: {
  row: HandoverDraft;
  index: number;
  last: boolean;
  contact: BusinessContact | undefined;
  onChange: (patch: Partial<HandoverDraft>) => void;
  onMove: (to: number) => void;
  onRemove: () => void;
}) {
  const name = contact?.label ?? "Someone since removed";
  // Most people need no note, so its box opens on asking; one already written is shown.
  const [noting, setNoting] = useState(false);
  const noteOpen = noting || row.note !== "";
  const noteBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (noting) noteBox.current?.focus();
  }, [noting]);
  return (
    <li className="py-3">
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          data-place="green"
          className="flex size-6.5 shrink-0 items-center justify-center rounded-full bg-(--place-tint) text-meta font-semibold tabular-nums text-(--place)"
        >
          {index + 1}
        </span>
        <div className="min-w-0 flex-1 leading-snug">
          <p className="text-body text-ink">
            <span className="font-semibold [overflow-wrap:anywhere]">{name}</span>{" "}
            {contact && <span className="whitespace-nowrap tabular-nums text-ink-muted">{formatPhone(contact.phone_e164)}</span>}
          </p>
          {noteOpen && !noting ? (
            <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{row.note}</p>
          ) : null}
          {row.active ? null : <p className="text-meta text-ink-muted">Away</p>}
          {noteOpen ? null : (
            <button
              type="button"
              className={`${TEXT_ACTION_SM} -mx-2 -my-1`}
              aria-label={`Add a note about ${name}`}
              onClick={() => setNoting(true)}
            >
              Add a note
            </button>
          )}
        </div>
        <ToggleSwitch
          checked={row.active}
          onChange={(next) => onChange({ active: next })}
          label={<span className="sr-only">{name} takes calls</span>}
        />
        <RowMenu
          label={name}
          items={[
            { id: "up", label: "Move up", ariaLabel: `Move ${name} up`, disabled: index === 0, icon: <ArrowUp className="h-4 w-4" />, onSelect: () => onMove(index - 1) },
            { id: "down", label: "Move down", ariaLabel: `Move ${name} down`, disabled: last, icon: <ArrowDown className="h-4 w-4" />, onSelect: () => onMove(index + 1) },
            { id: "note", label: row.note === "" ? "Add a note" : "Change the note", icon: <Pencil className="h-4 w-4" />, onSelect: () => setNoting(true) },
            { id: "remove", label: "Remove", ariaLabel: `Remove ${name}`, tone: "danger", separated: true, icon: <Trash2 className="h-4 w-4" />, onSelect: onRemove },
          ]}
        />
      </div>
      {noting ? (
        <label className="mt-2 block pl-9.5">
          <span className={FIELD_LABEL}>Note for this agent (optional)</span>
          <input
            className={FIELD}
            value={row.note}
            maxLength={500}
            placeholder="Ask for the manager first"
            ref={noteBox}
            onChange={(event) => onChange({ note: event.target.value })}
          />
        </label>
      ) : null}
    </li>
  );
}
