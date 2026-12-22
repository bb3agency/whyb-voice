"use client";

import Link from "next/link";
import { useState } from "react";

import { ResultChip } from "@/components/console/resultChip";
import { TEXT_ACTION } from "@/components/console/section";
import { SwipeActions } from "@/components/arc/swipe-actions";
import { MonoValue, formatIST, formatPhone } from "@/components/ui";
import { useLeadNouns } from "@/lib/businessCapabilities";
import { outcomeWords } from "@/lib/callReview";
import { leadNextStep } from "@/lib/leadLabels";
import { useStageLabel } from "@/lib/api/leadStages";
import type { Lead, LeadColumn } from "@/lib/api/leads";
import { stageResult } from "@/lib/resultTone";

import { LastCallChip } from "./LastCallChip";
import { cellValue } from "./leadsTable";
import type { LeadRowKit } from "./leadRowKit";

/**
 * The leads on a phone (founder, 24 Oct 2026): who and why on the left — name, number and
 * what the last call was about (its headline, else what is next) — and how it ended and
 * when on the right, with the follow-up actions a swipe away (right: call now; left: mark,
 * call back later, WhatsApp). The row fits the screen, so a sideways swipe only ever means
 * the actions. The business's own captured fields follow as one quiet line; the full set
 * is on the lead's own screen. "Choose people" puts a tick box on every row, for the same
 * bulk bar as the table.
 */
export function LeadsPhoneList({ kit, choosePeople = false }: { kit: LeadRowKit; choosePeople?: boolean }) {
  const { items, columns, rowFailure, hrefFor, readAhead, followUp, targetOf, maySelect, ticked, setTicked, toggleRow } = kit;
  const captured = columns.filter((column) => column.kind !== "fixed");
  const nouns = useLeadNouns();
  const [choosing, setChoosing] = useState(choosePeople);
  const done = () => {
    setTicked(new Set());
    setChoosing(false);
  };
  return (
    <div>
      {maySelect ? (
        <div className="flex items-center justify-end gap-4 pb-1">
          {choosing ? (
            <button type="button" className={TEXT_ACTION} onClick={() => setTicked(new Set(items.map((lead) => lead.id)))}>
              Choose all on this page
            </button>
          ) : null}
          <button type="button" className={TEXT_ACTION} onClick={choosing ? done : () => setChoosing(true)}>
            {choosing ? "Done" : "Choose people"}
          </button>
        </div>
      ) : null}
      <ul aria-label={nouns.Leads} className="-mx-(--panel-x,1rem) divide-y divide-line">
        {items.map((lead) => {
          const target = targetOf(lead);
          if (choosing)
            return (
              <li key={lead.id}>
                <label className="flex cursor-pointer items-start gap-3 px-(--panel-x,1rem) py-3">
                  <input
                    type="checkbox"
                    checked={ticked.has(lead.id)}
                    onChange={() => toggleRow(lead.id)}
                    aria-label={`Select ${target.name}`}
                    className="mt-0.5 size-4.5 shrink-0 accent-brand-strong"
                  />
                  <LeadCard lead={lead} name={target.name} captured={captured} />
                </label>
                {rowFailure(lead)}
              </li>
            );
          const { primary, secondary } = followUp.actionsFor(target);
          return (
            <li key={lead.id}>
              <SwipeActions label={target.name} primary={primary} secondary={secondary}>
                <Link
                  href={hrefFor(lead)}
                  {...readAhead?.(lead.id)}
                  className="block min-w-0 px-(--panel-x,1rem) py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
                >
                  <LeadCard lead={lead} name={target.name} captured={captured} />
                </Link>
                {rowFailure(lead)}
              </SwipeActions>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Who, beside how the last call ended and when; then why, and the captured details with the stage. */
function LeadCard({ lead, name, captured }: { lead: Lead; name: string; captured: LeadColumn[] }) {
  const reason = lead.last_call_headline ?? leadNextStep(lead);
  // A lead no call has reached yet is described by its stage instead.
  const outcome = lead.last_call_id
    ? outcomeWords({ outcome_tag: lead.last_call_outcome ?? null, business_outcome_label: lead.last_call_business_outcome_label })
    : null;
  const details = captured
    .map((column) => ({ label: column.label, value: cellValue(lead, column) }))
    .filter((detail) => detail.value !== "—")
    .map((detail) => `${detail.label}: ${detail.value}`)
    .join(" · ");
  return (
    <span className="block min-w-0 flex-1">
      {/* On the narrowest phones the chip and date go under the name: beside it, both broke word by word. */}
      <span className="flex items-start justify-between gap-3 max-[22.4375rem]:flex-col max-[22.4375rem]:gap-1">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-ink [overflow-wrap:anywhere]">{name}</span>
          {lead.name ? (
            <MonoValue className="block text-meta tabular-nums text-ink-faint">{formatPhone(lead.phone_e164)}</MonoValue>
          ) : null}
        </span>
        <span className="flex max-w-[52%] shrink-0 flex-col items-end gap-1 max-[22.4375rem]:max-w-full max-[22.4375rem]:flex-row max-[22.4375rem]:flex-wrap max-[22.4375rem]:items-center">
          {outcome ? <LastCallChip lead={lead} /> : <StageWord stage={lead.status} />}
          <span className="whitespace-nowrap text-meta tabular-nums text-ink-faint">{formatIST(lead.last_call_at ?? lead.created_at)}</span>
        </span>
      </span>
      {/* The card's whole width: beside the chips a sentence broke after two words. */}
      {reason ? <span title={reason} className="mt-1 line-clamp-2 text-meta text-ink-muted">{reason}</span> : null}
      {details || outcome ? (
        <span className="mt-1 flex items-center justify-between gap-3">
          <span title={details || undefined} className="min-w-0 flex-1 truncate text-meta text-ink-faint">
            {details}
          </span>
          {/* The stage as well once a call heads the card, so every row says it. */}
          {outcome ? <StageWord stage={lead.status} /> : null}
        </span>
      ) : null}
    </span>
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
