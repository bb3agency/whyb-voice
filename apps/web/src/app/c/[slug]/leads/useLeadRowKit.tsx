"use client";

import Link from "next/link";
import { useCallback, useMemo, useRef } from "react";
import { ChevronDown } from "lucide-react";

import type { FollowUpActions, FollowUpTarget, RowActions } from "@/components/calls/followUpActions";
import { MonoValue, formatCount, formatIST, formatPhone } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import {
  useLeadRowEdit,
  useMembers,
  type Lead,
  type LeadColumn,
} from "@/lib/api/leads";

import { AssigneeSelect } from "./AssigneeSelect";
import { CallControl } from "./CallControl";
import { EMPTY_SELECTION, type BulkSelection } from "./BulkActionBar";
import { InlineName } from "./InlineName";
import { RowFailure } from "./RowFailure";
import { LastCallChip } from "./LastCallChip";
import { StageChipSelect } from "./StatusSelect";
import { INLINE_EDIT, cellValue } from "./leadsTable";
import { outcomeWords } from "@/lib/callReview";
import { leadNextStep, sourceLabel, stageSetBy } from "@/lib/leadLabels";
import { useStageLabels } from "@/lib/api/leadStages";
import type { StageLabels } from "@/lib/goalStage";
import type { LeadCells, LeadRowKit } from "./leadRowKit";
import type { ReadAheadProps } from "@/lib/readAhead";
import { say } from "@/lib/words/say";

const lastCallWords = (lead: Lead) =>
  outcomeWords({
    outcome_tag: lead.last_call_outcome ?? null,
    business_outcome_label: lead.last_call_business_outcome_label,
  });

/** An answer in at most two lines; the whole of it on hover, and on the person's own page. */
function TwoLines({ words }: { words: string }) {
  return (
    <span title={words === "—" ? undefined : words} className="line-clamp-2 [overflow-wrap:anywhere]">
      {words}
    </span>
  );
}

/**
 * HOW ONE LEAD IS DRAWN — the cells, the two inline editors, the dispatch control and the
 * per-row failure slot.
 *
 * Extracted from `LeadsScreen.tsx` (UX-DOCTRINE §6). One subject, and the table and the
 * phone list share every line of it: they draw the SAME row, so a second copy of any of this
 * would be the drift `leadRowKit.ts` exists to prevent.
 *
 * Calling a lead goes through the screen's follow-up actions (`followUp`), which keep each
 * lead's answer against that lead: one mutation slot would move the first row's verdict
 * onto the second, and a compliance refusal moving rows is worse than none.
 */
export function useLeadRowKit({
  session,
  href,
  items,
  columns,
  rows,
  mayEditLead,
  members,
  readOnly,
  canCall,
  followUp,
  selection,
  setSelection,
  filtered,
  askTerm,
  onClearFilters,
  readAhead,
  oneLine,
}: {
  session: { orgSlug: string };
  href: (path: string) => string;
  items: Lead[];
  columns: LeadColumn[];
  rows: ReturnType<typeof useLeadRowEdit>;
  mayEditLead: ReturnType<typeof useWriteAccess>;
  members: ReturnType<typeof useMembers>;
  readOnly: boolean;
  canCall: boolean;
  followUp: FollowUpActions;
  selection: BulkSelection;
  setSelection: (update: (prev: BulkSelection) => BulkSelection) => void;
  /** Is ANY filter narrowing the rows — one answer off the lens; see `leadRowKit.ts`. */
  filtered: boolean;
  askTerm: string;
  onClearFilters: () => void;
  readAhead?: (leadId: string) => ReadAheadProps;
  /** A row is one line (no columns chosen), rather than a row of the table. */
  oneLine: boolean;
}): LeadRowKit {
  const stageLabels = useStageLabels();
  const now = useRef({ rows, items, onClearFilters, setSelection });
  now.current = { rows, items, onClearFilters, setSelection };
  const { orgSlug } = session;
  const stageShown = columns.some((column) => column.kind === "fixed" && column.key === "status");
  const actions = followUp.rows;
  const [canEdit, editReason, team, teamError] = [mayEditLead.allowed, mayEditLead.reason, members.data, members.error];
  const cells = useMemo(
    () =>
      cellsOf({
        edits: () => now.current.rows, orgSlug, href, actions, canCall, readOnly, stageLabels, stageShown,
        canEdit, editReason, team, teamError, readAhead, oneLine,
      }),
    [orgSlug, href, actions, canCall, readOnly, stageLabels, stageShown, canEdit, editReason, team, teamError, readAhead, oneLine],
  );

  const maySelect = canEdit;
  const ticked = useMemo(
    () => new Set(selection.wholeQuery ? items.map((lead) => lead.id) : selection.ids),
    [selection, items],
  );

  const toggleRow = useCallback((leadId: string) => {
    const pageIds = now.current.items.map((lead) => lead.id);
    now.current.setSelection((prev) => {
      // Ticking a row out of a whole-query selection narrows it back to THIS PAGE, and
      // says so through the bar's sentence. Silently keeping the query scope while a row
      // looks unticked would be the scope ambiguity in its most confusing form.
      const base = prev.wholeQuery ? pageIds : prev.ids;
      const next = base.includes(leadId)
        ? base.filter((id) => id !== leadId)
        : [...base, leadId];
      return { ids: next, wholeQuery: false };
    });
  }, []);
  // The table's own select-all is page-scoped; narrowing a whole-query selection by
  // unticking a row lands here too, as an explicit page set (see `toggleRow`).
  const setTicked = useCallback((next: Set<string>) => {
    const pageIds = now.current.items.map((lead) => lead.id);
    now.current.setSelection(() =>
      next.size === 0 ? EMPTY_SELECTION : { ids: pageIds.filter((id) => next.has(id)), wholeQuery: false },
    );
  }, []);
  const clearFilters = useCallback(() => now.current.onClearFilters(), []);
  const { marking } = followUp;

  /**
   * ONE OBJECT FOR A ROW, because the table and the phone list draw the same row. Built here
   * because every gate on it (`maySelect`, `readOnly`, `canCall`) is an answer from
   * `/v1/me` that this component already holds — see `leadRowKit.ts`.
   */
  return useMemo(
    () => ({
      ...cells, columns, items, canCall, maySelect, readOnly, ticked, toggleRow, setTicked, edits: rows,
      readAhead, actions, marking, filtered, askTerm, onClearFilters: clearFilters,
    }),
    [cells, columns, items, canCall, maySelect, readOnly, ticked, toggleRow, setTicked, rows, readAhead, actions, marking, filtered, askTerm, clearFilters],
  );
}

const targetOf = (lead: Lead): FollowUpTarget => ({
  key: lead.id,
  name: lead.name ?? formatPhone(lead.phone_e164),
  phone: lead.phone_e164,
  leadId: lead.id,
  leadStatus: lead.status,
});

/**
 * The cells, as functions that stay the same until something every row is drawn from changes, so typing in the
 * search box or ticking one person leaves the other rows alone. What belongs to ONE row, an edit on its way or
 * refused, is read as the cell is drawn (`edits`), and the row is drawn again for it (`editOf`).
 */
function cellsOf({
  edits,
  orgSlug,
  href,
  actions,
  canCall,
  readOnly,
  stageLabels,
  stageShown,
  canEdit,
  editReason,
  team,
  teamError,
  readAhead,
  oneLine,
}: {
  edits: () => ReturnType<typeof useLeadRowEdit>;
  orgSlug: string;
  href: (path: string) => string;
  actions: RowActions;
  canCall: boolean;
  readOnly: boolean;
  stageLabels: StageLabels;
  stageShown: boolean;
  canEdit: boolean;
  editReason: string | null;
  team: ReturnType<typeof useMembers>["data"];
  teamError: unknown;
  readAhead?: (leadId: string) => ReadAheadProps;
  oneLine: boolean;
}): LeadCells {
  // Opens Make a call with this lead and the agent chosen under the table.
  const callCell = (lead: Lead, icon = false) =>
    canCall ? <CallControl icon={icon} href={actions.callHref(targetOf(lead))} name={lead.name ?? formatPhone(lead.phone_e164)} /> : null;

  const stageChip = (lead: Lead, inColumn = false) => (
    <StageChipSelect
      inColumn={inColumn}
      fit={!inColumn}
      value={edits().savingFor(lead.id)?.status ?? lead.status}
      label={say("Stage for {name}", { name: lead.name ?? lead.phone_e164 })}
      labels={stageLabels}
      disabled={edits().pendingFor(lead.id) || readOnly}
      saving={edits().savingFor(lead.id)?.status !== undefined}
      onChange={(next) => edits().edit(lead.id, { status: next })}
    />
  );

  /** The one line about a lead: the last call's headline and the way to that call, else what is next. A call
   *  that asked for a person says so first, because that is work waiting. */
  const lastLine = (lead: Lead) => {
    const words = lead.last_call_headline ?? leadNextStep(lead) ?? lastCallWords(lead);
    const asked = lead.last_call_outcome === "needs_you";
    if (!words && !asked) return null;
    // Said once where the outcome is all there is to say.
    const line = asked && words === lastCallWords(lead) ? null : words;
    return (
      <span className="flex min-w-0 items-center gap-2.5">
        {asked ? <LastCallChip lead={lead} /> : null}
        {line && lead.last_call_id && line === lead.last_call_headline ? (
          <Link
            href={href(`/c/${orgSlug}/calls/${lead.last_call_id}`)}
            title={line}
            className="relative z-raised -mx-1 min-w-0 rounded-sm px-1 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand touch:-my-3 touch:py-3"
          >
            {/* The cut stands inside: on the link itself its padding would show the next line. */}
            <span className="line-clamp-1">{line}</span>
          </Link>
        ) : line ? (
          <span title={line} className="line-clamp-1">
            {line}
          </span>
        ) : null}
      </span>
    );
  };

  const ownerCell = (lead: Lead, className: string) => (
    <AssigneeSelect
      lead={lead}
      members={team}
      // The picker is only offered when the team list actually ARRIVED. An empty
      // `<select>` over a failed `/v1/members` would read as "you have no colleagues",
      // which is a statement about the business made from a request that never landed.
      unavailableReason={
        teamError
          ? say("Your team did not load. Reload to change owner.")
          : editReason
      }
      // Per-ROW pending, not the mutation's global flag: one saving row must not freeze
      // every other row's controls.
      disabled={!canEdit || edits().pendingFor(lead.id)}
      onChange={(userId) => edits().edit(lead.id, { assigned_to: userId })}
      className={className}
    />
  );

  /** What the last call came to: how it ended, and its headline when one was written, linked to that call. */
  const lastCallCell = (lead: Lead) => {
    const headline = lead.last_call_headline;
    const words = headline ?? lastCallWords(lead);
    if (!words) return "—";
    const chip = <LastCallChip lead={lead} />;
    const said = headline ? <span title={headline} className="line-clamp-3 min-[85.375rem]:line-clamp-2">{headline}</span> : chip;
    return (
      <span className="flex flex-col items-start gap-1">
        {headline ? chip : null}
        {lead.last_call_id ? (
          <Link
            href={href(`/c/${orgSlug}/calls/${lead.last_call_id}`)}
            title={words}
            className="-mx-1 block rounded-sm px-1 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            {said}
          </Link>
        ) : (
          said
        )}
      </span>
    );
  };

  /**
   * THE FAILURE, IN THE ROW IT BELONGS TO — once per row, in its FIRST cell.
   *
   * An inline edit that fails and reverts is a lie the user cannot see: the control snaps
   * back to the stored value because the row re-renders from a cache the server never
   * changed, and without this the only evidence is a value that did not stick. A single
   * page-level notice cannot do that job on a hundred-row table — it says an edit failed
   * without saying which row.
   *
   * The first cell rather than the edited one, and that is not laziness: the column
   * chooser can drop the name, the status or the owner, so a message anchored to any one
   * of them would disappear exactly when that column was hidden — and a row can only have
   * one failure at a time (one mutation, one error slot), so one place per row is the
   * honest number of places.
   */
  const failure = (lead: Lead) => <RowFailure row={edits()} leadId={lead.id} />;
  /** A refused stage says so under its own chip while that column is on screen. */
  const stageRefused = (lead: Lead) => stageShown && edits().refusedFor(lead.id)?.status !== undefined;
  const rowFailure = (lead: Lead) => (stageRefused(lead) ? null : failure(lead));

  /**
   * ONE CELL, chosen by the server's column key.
   *
   * The switch is the price of a chooseable table and it is worth paying here rather
   * than in a generic renderer: `status` and `owner` are interactive controls rather
   * than text, `name` is the link to the lead, and `phone` is plain text on purpose —
   * a `tel:` link would put the number in an `href`, which is the one place it still
   * must not go. Anything the switch does not name is an extraction field.
   */
  const renderCell = (column: LeadColumn, lead: Lead) => {
    switch (column.kind === "fixed" ? column.key : "") {
      case "name":
        // The link AND the inline text edit (SURFACES §2: "exit via Enter/click-out; no
        // modal"). `InlineName` carries the interaction and the row-level failure; the
        // gate is the same `leads:write` the two selects use.
        return (
          <InlineName
            lead={lead}
            href={href(`/c/${orgSlug}/leads/${lead.id}`)}
            readAhead={readAhead?.(lead.id)}
            canEdit={canEdit}
            editReason={editReason}
            saving={edits().savingFor(lead.id)?.name !== undefined}
            onCommit={(name) => edits().edit(lead.id, { name })}
            oneLine={oneLine}
          />
        );
      case "phone":
        // IN FULL (D-436). Text, not a `tel:` href — see `renderCell` above. Mono and
        // tabular for the same reason the detail screen and the DNC console are: a
        // number a person compares against their own records is read character by
        // character.
        return <MonoValue className="tabular-nums">{formatPhone(lead.phone_e164)}</MonoValue>;
      case "status":
        return (
          <span title={stageSetBy(lead.status_set_by, lead.status) ?? undefined} className="block">
            {stageChip(lead, true)}
            {stageRefused(lead) ? failure(lead) : null}
          </span>
        );
      case "next_step":
        return <TwoLines words={leadNextStep(lead) ?? "—"} />;
      case "last_call":
        return lastCallCell(lead);
      case "owner":
        return (
          // Its words start where the column's name does, and its arrow is the one every other choice has.
          <span className="relative -ml-[5px] inline-flex items-center">
            {ownerCell(lead, `${INLINE_EDIT} ${team ? "appearance-none pr-6!" : ""} hover:border-line`)}
            {team ? (
              <ChevronDown aria-hidden className="pointer-events-none absolute right-1.5 size-3.5 text-ink-muted" />
            ) : null}
          </span>
        );
      case "source":
        return sourceLabel(lead.source);
      case "calls":
        return formatCount(lead.call_count);
      case "created_at":
        return formatIST(lead.created_at);
      case "updated_at":
        return formatIST(lead.updated_at);
      default:
        return <TwoLines words={cellValue(lead, column)} />;
    }
  };

  return {
    renderCell,
    rowFailure,
    failure,
    callCell: (lead) => callCell(lead),
    callIcon: (lead) => callCell(lead, true),
    stageChip: (lead) => (
      <span title={stageSetBy(lead.status_set_by, lead.status) ?? undefined} className="flex min-w-0">
        {stageChip(lead)}
      </span>
    ),
    lastLine,
    hrefFor: (lead) => href(`/c/${orgSlug}/leads/${lead.id}`),
    callHref: (callId) => href(`/c/${orgSlug}/calls/${callId}`),
    targetOf,
  };
}
