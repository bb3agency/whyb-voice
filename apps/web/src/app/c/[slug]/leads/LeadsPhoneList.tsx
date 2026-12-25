"use client";

import Link from "next/link";

import { ResultChip } from "@/components/console/resultChip";
import { SwipeActions } from "@/components/arc/swipe-actions";
import { formatIST } from "@/components/ui";
import { useLeadNouns } from "@/lib/businessCapabilities";
import { useStageLabel } from "@/lib/api/leadStages";
import type { Lead } from "@/lib/api/leads";
import { stageResult } from "@/lib/resultTone";
import { shortWhen } from "@/lib/shortWhen";

import { LastCallChip } from "./LastCallChip";
import { cellValue } from "./leadsTable";
import type { LeadRowKit } from "./leadRowKit";

const ROW = "relative flex min-h-14.5 items-center gap-2.5 py-2 px-(--panel-x,1rem)";

/**
 * The leads on a phone or a tablet, a line each: who, their stage (changeable in place) and the call button,
 * with the follow-up actions a swipe or a ⋯ away (right: call now; left: mark, call back later, WhatsApp).
 * The row fits the screen, so a sideways swipe only ever means the actions. The number, what they said and
 * the business's own captured details are on the lead's own page. A tablet has room for what the last call
 * came to and when.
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
  const { failure, hrefFor, readAhead, followUp, targetOf, ticked, toggleRow, stageChip, lastLine, callIcon, canCall } = kit;
  const nouns = useLeadNouns();
  const captured = detailed ? kit.columns.filter((column) => column.kind !== "fixed") : [];
  const detailsOf = (lead: Lead) =>
    captured
      .map((column) => ({ label: column.label, value: cellValue(lead, column) }))
      .filter((detail) => detail.value !== "—")
      .map((detail) => `${detail.label}: ${detail.value}`)
      .join(", ");
  return (
    <ul aria-label={nouns.Leads} className="divide-y divide-line">
      {items.map((lead) => {
        const target = targetOf(lead);
        const at = lead.last_call_at ?? lead.created_at;
        const details = detailsOf(lead);
        if (choosing)
          return (
            <li key={lead.id}>
              <label className={`${ROW} cursor-pointer`}>
                <input
                  type="checkbox"
                  checked={ticked.has(lead.id)}
                  onChange={() => toggleRow(lead.id)}
                  aria-label={`Select ${target.name}`}
                />
                <span className="min-w-0 flex-1 text-body font-semibold text-ink [overflow-wrap:anywhere]">{target.name}</span>
                <StageWord stage={lead.status} />
              </label>
              {failure(lead)}
            </li>
          );
        const { primary, secondary } = followUp.actionsFor(target);
        return (
          <li key={lead.id}>
            <SwipeActions label={target.name} primary={primary} secondary={secondary}>
              <div className={ROW}>
                <span className="min-w-0 flex-1 sm:w-44 sm:flex-none">
                  <Link
                    href={hrefFor(lead)}
                    {...readAhead?.(lead.id)}
                    className="rounded-sm text-body font-semibold text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand"
                  >
                    {target.name}
                  </Link>
                  {/* Work waiting is said on every width; the sentence only where it fits. */}
                  {lead.last_call_outcome === "needs_you" ? (
                    <span className="block sm:hidden">
                      <LastCallChip lead={lead} />
                    </span>
                  ) : null}
                </span>
                <span className="hidden min-w-0 flex-1 text-body text-ink-muted sm:block">{lastLine(lead)}</span>
                <time dateTime={at} title={formatIST(at)} className="hidden shrink-0 text-body tabular-nums text-ink-muted sm:block">
                  {shortWhen(at)}
                </time>
                <span className="relative z-raised flex max-w-[45%] shrink-0">{stageChip(lead)}</span>
                {canCall ? callIcon(lead) : null}
              </div>
              {details ? <p className="line-clamp-2 px-(--panel-x,1rem) pb-3 text-meta text-ink-muted">{details}</p> : null}
              {failure(lead)}
            </SwipeActions>
          </li>
        );
      })}
    </ul>
  );
}

/** A stage in its chip, as the table's stage column draws it. */
function StageWord({ stage }: { stage: string }) {
  const stageLabel = useStageLabel();
  const { family, mark } = stageResult(stage);
  return (
    <ResultChip family={family} mark={mark} className="whitespace-normal!">
      {stageLabel(stage)}
    </ResultChip>
  );
}
