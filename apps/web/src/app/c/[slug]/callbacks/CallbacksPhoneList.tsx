"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { CalendarClock, Check, PhoneCall, PhoneOff } from "lucide-react";

import { ActionButton } from "@/components/arc/feedback";
import { SwipeActions, type SwipeAction } from "@/components/arc/swipe-actions";
import { PERSON_NAME, PersonList, PersonRow, PersonTile } from "@/components/console/personRow";
import { ResultChip } from "@/components/console/resultChip";
import { ModalDialog } from "@/components/modalDialog";
import { SECONDARY_BUTTON, formatIST } from "@/components/ui";
import type { ScheduledCallback } from "@/lib/api/callbacks";
import { callbackFamily } from "@/lib/resultTone";
import { hourOf } from "@/lib/shortWhen";

/** Everything about one call-back that its two short lines have no room for. */
export type CallbackFact = { label: string; value: ReactNode };

/**
 * The call-backs on a phone, two short lines each: who and when, then where it stands and what it is about.
 * Pressing one opens the rest of it, with every button, in a sheet: a call-back has no page of its own.
 *
 * Ringing them now is the button at the row's end and a pull to the right; move and cancel are a pull to the
 * left. One that can no longer be rung by hand ends in its ⋯.
 *
 * `choosing` puts a tick box on each one that is still waiting, for the bar that moves or cancels many.
 */
export function CallbacksPhoneList({
  label,
  rows,
  whoFor,
  standing,
  factsOf,
  actionsOf,
  choosing,
  selected,
  canSelect,
  onToggle,
}: {
  label: string;
  rows: ScheduledCallback[];
  whoFor: (row: ScheduledCallback) => string;
  /** Where it stands in a word: late, soon, or its status. */
  standing: (row: ScheduledCallback) => { words: string; late: boolean };
  factsOf: (row: ScheduledCallback) => CallbackFact[];
  actionsOf: (row: ScheduledCallback) => { primary?: SwipeAction; secondary: SwipeAction[]; links: { id: string; label: string; href: string }[] };
  choosing: boolean;
  selected: ReadonlySet<string>;
  canSelect: (row: ScheduledCallback) => boolean;
  onToggle: (row: ScheduledCallback) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  // Read live, so an open sheet follows its row, and closes with one that is gone.
  const open = rows.find((row) => row.id === openId);
  return (
    <>
      <PersonList label={label} hint="Swipe right to call now, left to move or cancel.">
        {rows.map((row) => {
          const { words, late } = standing(row);
          const family = late ? "callback" : callbackFamily(row.status);
          const live = row.status === "dialing";
          const Icon = live ? PhoneCall : row.status === "scheduled" ? CalendarClock : row.status === "completed" ? Check : PhoneOff;
          const who = whoFor(row);
          const said = (
            <>
              {/* The chip is cut before it can run under the hour. The note gives way first: on the narrowest phones it was one letter, and the sheet has it whole. */}
              <ResultChip family={family} className="min-w-0">
                <span className="truncate">{words}</span>
              </ResultChip>
              {row.note ? <span className="min-w-0 shrink-[99999] truncate text-meta text-ink-muted max-[22rem]:hidden">{row.note}</span> : null}
            </>
          );
          const at = { when: { at: row.requested_at }, side: hourOf(row.requested_at) };
          if (choosing)
            return (
              <li key={row.id}>
                <label className={`block ${canSelect(row) ? "cursor-pointer" : "opacity-60"}`}>
                  <PersonRow
                    tile={
                      <span className="flex size-10 shrink-0 items-center justify-center">
                        <input
                          type="checkbox"
                          checked={selected.has(row.id)}
                          disabled={!canSelect(row)}
                          onChange={() => onToggle(row)}
                          aria-label={`Select the call-back to ${who}`}
                        />
                      </span>
                    }
                    name={<span className="block truncate text-body font-semibold text-ink">{who}</span>}
                    {...at}
                  >
                    {said}
                  </PersonRow>
                </label>
              </li>
            );
          const { primary, secondary } = actionsOf(row);
          return (
            <li key={row.id}>
              <SwipeActions label={`the call-back to ${who}`} primary={primary} secondary={secondary} ends="primary">
                <PersonRow
                  tile={
                    <PersonTile family={family} live={live}>
                      <Icon aria-hidden className="size-4.5" />
                    </PersonTile>
                  }
                  name={
                    <button type="button" aria-haspopup="dialog" onClick={() => setOpenId(row.id)} title={who} className={`${PERSON_NAME} max-w-full`}>
                      {who}
                    </button>
                  }
                  {...at}
                >
                  {said}
                </PersonRow>
              </SwipeActions>
            </li>
          );
        })}
      </PersonList>
      {open ? <CallbackSheet row={open} title={whoFor(open)} facts={factsOf(open)} {...actionsOf(open)} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

function CallbackSheet({
  row,
  title,
  facts,
  primary,
  secondary,
  links,
  onClose,
}: {
  row: ScheduledCallback;
  title: string;
  facts: CallbackFact[];
  primary?: SwipeAction;
  secondary: SwipeAction[];
  links: { id: string; label: string; href: string }[];
  onClose: () => void;
}) {
  const buttons = [...(primary ? [primary] : []), ...secondary.filter((action) => !links.some((link) => link.id === action.id))];
  return (
    <ModalDialog
      title={title}
      onClose={onClose}
      description={
        <dl className="grid grid-cols-[max-content_1fr] gap-x-5 gap-y-2.5">
          {[{ label: "Asked for", value: formatIST(row.requested_at) }, ...facts].map((fact) => (
            <div key={fact.label} className="contents">
              <dt>{fact.label}</dt>
              <dd className="min-w-0 text-ink [overflow-wrap:anywhere]">{fact.value}</dd>
            </div>
          ))}
        </dl>
      }
    >
      <div className="mt-5 grid grid-cols-2 gap-2">
        {buttons.map((action) => (
          <ActionButton
            key={action.id}
            variant={action === primary ? "primary" : "secondary"}
            status={action.status}
            disabled={action.disabled}
            title={action.hint}
            onClick={() => {
              onClose();
              action.onSelect();
            }}
            className="justify-center"
          >
            {action.icon}
            {action.label}
          </ActionButton>
        ))}
        {links.map((link) => (
          <Link key={link.id} href={link.href} className={`${SECONDARY_BUTTON} justify-center`}>
            {link.label}
          </Link>
        ))}
        {/* Fills the last line whichever way the buttons over it add up. */}
        <button type="button" onClick={onClose} className={`${SECONDARY_BUTTON} justify-center odd:col-span-2`}>
          Close
        </button>
      </div>
    </ModalDialog>
  );
}
