"use client";

import Link from "next/link";
import { UserRound } from "lucide-react";

import { SwipeActions } from "@/components/arc/swipe-actions";
import { PERSON_NAME, PersonList, PersonRow, PersonTile } from "@/components/console/personRow";
import { ResultChip } from "@/components/console/resultChip";
import { initialsOf } from "@/components/ui";
import { useLeadNouns } from "@/lib/businessCapabilities";
import { useStageLabel } from "@/lib/api/leadStages";
import type { Lead } from "@/lib/api/leads";
import { stageResult } from "@/lib/resultTone";

import { LastCallChip } from "./LastCallChip";
import { cellValue } from "./leadsTable";
import type { LeadRowKit } from "./leadRowKit";

/**
 * The leads on a phone or a tablet, two short lines each: who and when they last spoke, then their stage,
 * changeable in place, and whether they wait on somebody. The tile has the stage's colour.
 *
 * Calling them is the button at the row's end and a pull to the right; mark, call back later and WhatsApp are
 * a pull to the left (`SwipeActions`), and all of them stand on the lead's own page with the number, what they
 * said and the business's own captured details. A tablet has room for what the last call came to.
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
  const { failure, hrefFor, readAhead, followUp, targetOf, ticked, toggleRow, stageChip, lastLine } = kit;
  const nouns = useLeadNouns();
  const captured = detailed ? kit.columns.filter((column) => column.kind !== "fixed") : [];
  const detailsOf = (lead: Lead) =>
    captured
      .map((column) => ({ label: column.label, value: cellValue(lead, column) }))
      .filter((detail) => detail.value !== "—")
      .map((detail) => `${detail.label}: ${detail.value}`)
      .join(", ");
  return (
    <PersonList label={nouns.Leads} hint="Swipe right to call, left for more.">
      {items.map((lead) => {
        const target = targetOf(lead);
        const when = { at: lead.last_call_at ?? lead.created_at };
        const details = detailsOf(lead);
        const waits =
          lead.last_call_outcome === "needs_you" ? (
            <span className="shrink-0 sm:hidden">
              <LastCallChip lead={lead} />
            </span>
          ) : null;
        if (choosing)
          return (
            <li key={lead.id}>
              <label className="block cursor-pointer">
                <PersonRow
                  tile={
                    <span className="flex size-10 shrink-0 items-center justify-center">
                      <input
                        type="checkbox"
                        checked={ticked.has(lead.id)}
                        onChange={() => toggleRow(lead.id)}
                        aria-label={`Select ${target.name}`}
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
        const { primary, secondary } = followUp.actionsFor(target);
        return (
          <li key={lead.id}>
            <SwipeActions label={target.name} primary={primary} secondary={secondary} ends="primary">
              <PersonRow
                tile={
                  <PersonTile family={stageResult(lead.status).family}>
                    {/* A number has no initials. */}
                    {lead.name?.trim() ? <span aria-hidden>{initialsOf(lead.name)}</span> : <UserRound aria-hidden className="size-4.5" />}
                  </PersonTile>
                }
                name={
                  <Link href={hrefFor(lead)} {...readAhead?.(lead.id)} title={target.name} className={PERSON_NAME}>
                    {target.name}
                  </Link>
                }
                when={when}
              >
                {/* Taller to the finger than the line it stands on, so the line keeps its height. */}
                <span className="relative z-raised -my-2.5 flex min-w-0">{stageChip(lead)}</span>
                {waits}
                <span className="hidden min-w-0 flex-1 text-body text-ink-muted sm:block">{lastLine(lead)}</span>
              </PersonRow>
              {details ? <p className="line-clamp-2 pb-3 pl-[calc(var(--panel-x,1rem)+3.25rem)] pr-2 text-meta text-ink-muted">{details}</p> : null}
              {failure(lead)}
            </SwipeActions>
          </li>
        );
      })}
    </PersonList>
  );
}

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
