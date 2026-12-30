"use client";

import Link from "next/link";
import { memo, useMemo } from "react";

import type { FeedbackStatus } from "@/components/arc/feedback";
import { SwipeActions } from "@/components/arc/swipe-actions";
import { PERSON_NAME, PersonList, PersonRow } from "@/components/console/personRow";
import { ResultChip } from "@/components/console/resultChip";
import { istDateStamp } from "@/components/ui";
import { useOwnWords } from "@/lib/api/ownWords";
import { useStageLabel } from "@/lib/api/leadStages";
import type { Lead } from "@/lib/api/leads";
import { stageResult } from "@/lib/resultTone";
import { say } from "@/lib/words/say";

import { LastCallChip } from "./LastCallChip";
import { cellValue } from "./leadsTable";
import { editOf, type LeadRowKit } from "./leadRowKit";

/**
 * The leads on a phone or a tablet, two short lines each: who and when they last spoke, then their stage,
 * changeable in place, beside what the last call came to. The whole width is theirs.
 *
 * Calling them is a pull to the right; mark, call back later and WhatsApp are a pull to the left
 * (`SwipeActions`), and all of them stand on the lead's own page with the number, what they said and the
 * business's own captured details.
 *
 * `choosing` puts a tick box on every row, for the same bulk bar as the table.
 */
export function LeadsPhoneList({
  kit,
  items,
  choosing,
  detailed,
}: {
  kit: LeadRowKit;
  items: Lead[];
  choosing: boolean;
  /** Columns were chosen: the business's own details among them follow each row on a quiet line. */
  detailed: boolean;
}) {
  const { hrefFor, readAhead, actions, marking, targetOf, ticked, toggleRow, stageChip, lastLine, failure } = kit;
  const own = useOwnWords();
  const captured = useMemo(
    () => (detailed ? kit.columns.filter((column) => column.kind !== "fixed") : []),
    [detailed, kit.columns],
  );
  const cells = useMemo<RowCells>(
    () => ({ hrefFor, readAhead, actions, targetOf, toggleRow, stageChip, lastLine, failure, captured }),
    [hrefFor, readAhead, actions, targetOf, toggleRow, stageChip, lastLine, failure, captured],
  );
  const today = istDateStamp();
  return (
    <PersonList label={own.People} hint={say("Swipe right to call, left for more.")}>
      {items.map((lead) => {
        const [saving, refused, error] = editOf(kit.edits, lead.id);
        return (
          <LeadRow
            key={lead.id}
            lead={lead}
            cells={cells}
            choosing={choosing}
            ticked={choosing && ticked.has(lead.id)}
            marking={marking(targetOf(lead))}
            saving={saving}
            refused={refused}
            error={error}
            today={today}
          />
        );
      })}
    </PersonList>
  );
}

type RowCells = Pick<LeadRowKit, "hrefFor" | "readAhead" | "actions" | "targetOf" | "toggleRow" | "stageChip" | "lastLine" | "failure"> & {
  captured: LeadRowKit["columns"];
};

/** Drawn again only when something it was handed changes. `saving`, `refused` and `error` are what the stage and
 *  the failure are drawn from (`editOf`), and `today` what the time goes by. */
const LeadRow = memo(function LeadRow({
  lead,
  cells,
  choosing,
  ticked,
  marking,
}: {
  lead: Lead;
  cells: RowCells;
  choosing: boolean;
  ticked: boolean;
  marking: FeedbackStatus | undefined;
  saving: unknown;
  refused: unknown;
  error: unknown;
  today: string;
}) {
  const { hrefFor, readAhead, actions, toggleRow, stageChip, lastLine, failure } = cells;
  const target = cells.targetOf(lead);
  const when = { at: lead.last_call_at ?? lead.created_at };
  const waits =
    lead.last_call_outcome === "needs_you" ? (
      <span className="shrink-0 sm:hidden">
        <LastCallChip lead={lead} />
      </span>
    ) : null;
  if (choosing)
    return (
      <li>
        <label className="block cursor-pointer">
          <PersonRow
            tile={
              <span className="flex size-10 shrink-0 items-center justify-center">
                <input
                  type="checkbox"
                  checked={ticked}
                  onChange={() => toggleRow(lead.id)}
                  aria-label={say("Select {name}", { name: target.name })}
                />
              </span>
            }
            name={<span className="block truncate text-body font-semibold text-ink">{target.name}</span>}
            when={when}
          >
            <StageWord stage={lead.status} />
            {waits}
          </PersonRow>
        </label>
        {failure(lead)}
      </li>
    );
  const details = cells.captured
    .map((column) => ({ label: column.label, value: cellValue(lead, column) }))
    .filter((detail) => detail.value !== "—")
    .map((detail) => `${detail.label}: ${detail.value}`)
    .join(", ");
  const { primary, secondary } = actions.actionsFor(target, marking);
  return (
    <li>
      {/* No tile and no call button (founder, 28 Dec 2026): their room goes to what the person said. */}
      <SwipeActions label={target.name} primary={primary} secondary={secondary} ends="none">
        {/* The row's own end is short for the control that stands there in the other lists. */}
        <div className="touch:pr-[calc(var(--panel-x,1rem)-0.5rem)]">
        <PersonRow
          name={
            <Link href={hrefFor(lead)} {...readAhead?.(lead.id)} title={target.name} className={PERSON_NAME}>
              {target.name}
            </Link>
          }
          when={when}
        >
          {/* Taller to the finger than the line it stands on, so the line keeps its height. */}
          <span className="relative z-raised -my-2.5 flex min-w-0">{stageChip(lead)}</span>
          {/* On a phone the whole row opens the person; the words are a way to the call where there is room. */}
          <span className="min-w-0 flex-1 text-body text-ink-muted max-sm:[&_a]:pointer-events-none">{lastLine(lead)}</span>
        </PersonRow>
        </div>
        {details ? (
          // The room below is the box's own: inside the clamped words it would show the top of a third line.
          <div className="px-(--panel-x,1rem) pb-3">
            <p className="line-clamp-2 text-meta text-ink-muted [overflow-wrap:anywhere]">{details}</p>
          </div>
        ) : null}
        {failure(lead)}
      </SwipeActions>
    </li>
  );
});

/** A stage in its chip, as the table's stage column draws it. */
function StageWord({ stage }: { stage: string }) {
  const stageLabel = useStageLabel();
  const { family, mark } = stageResult(stage);
  return (
    <ResultChip family={family} mark={mark} className="min-w-0">
      <span className="truncate">{stageLabel(stage)}</span>
    </ResultChip>
  );
}
