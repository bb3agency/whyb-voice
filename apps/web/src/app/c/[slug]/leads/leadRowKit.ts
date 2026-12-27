import { type ReactNode } from "react";

import type { FeedbackStatus } from "@/components/arc/feedback";
import type { FollowUpTarget, RowActions } from "@/components/calls/followUpActions";
import type { Lead, LeadColumn, RowEditing } from "@/lib/api/leads";
import type { ReadAheadProps } from "@/lib/readAhead";

/**
 * WHAT A ROW NEEDS, whichever view is drawing it.
 *
 * The table and the phone list render the SAME leads with the same controls and the same
 * per-row failure slot, so they take the same object rather than fourteen props each.
 * The screen builds it once (`LeadsScreen.tsx`); everything on it is already gated —
 * `maySelect`, `readOnly` and `canCall` are answers from `/v1/me`, not guesses.
 */
export interface LeadRowKit extends LeadCells {
  columns: LeadColumn[];
  items: Lead[];
  canCall: boolean;
  maySelect: boolean;
  readOnly: boolean;
  ticked: Set<string>;
  toggleRow: (leadId: string) => void;
  /** The table's selection column hands back the whole ticked set. */
  setTicked: (next: Set<string>) => void;
  /** Every inline edit on its way or refused; what one row is drawn again for is `editOf`. */
  edits: RowEditing;
  /** Reads a lead's page ahead from its row link (`useReadAhead`). */
  readAhead?: (leadId: string) => ReadAheadProps;
  /** Call now, mark, call back later, WhatsApp: the swipe and the ⋯ menu. */
  actions: RowActions;
  marking: (target: FollowUpTarget) => FeedbackStatus | undefined;
  /**
   * IS ANY FILTER IN FORCE — one boolean, derived from the LENS the server was actually
   * given (`leadFilters.anyFilterInForce`), so the empty state can belong to the filters
   * and not to the business.
   *
   * It used to be `status` and `searchTerm` handed down raw, and the empty state built
   * its own `status || searchTerm` out of them — two of the screen's five filters. An
   * owner filtering by assignee or by a facet value was told "No leads yet". The
   * derivation is now in one place and is exhaustive over `LeadLens` by type, so a sixth
   * filter cannot arrive without it.
   */
  filtered: boolean;
  /** The semantic question in force, or "" — the empty state names what was asked. */
  askTerm: string;
  onClearFilters: () => void;
}

/** The cells one row is drawn with, the same functions for every row (`useLeadRowKit`). */
export interface LeadCells {
  renderCell: (column: LeadColumn, lead: Lead) => ReactNode;
  /** Once per row, in its first cell — an inline edit that failed and reverted. */
  rowFailure: (lead: Lead) => ReactNode;
  /** The same, whichever control it was about: for a row that shows the stage outside its column. */
  failure: (lead: Lead) => ReactNode;
  callCell: (lead: Lead) => ReactNode;
  /** The call button as an icon, for a one-line row. */
  callIcon: (lead: Lead) => ReactNode;
  /** The stage in its own chip, changeable in place, as wide as its words. */
  stageChip: (lead: Lead) => ReactNode;
  /** What the last call came to, else what is next, on one line. */
  lastLine: (lead: Lead) => ReactNode;
  hrefFor: (lead: Lead) => string;
  /** A call's screen, by id — the "Open the last call" row action. */
  callHref: (callId: string) => string;
  targetOf: (lead: Lead) => FollowUpTarget;
}

/** What an inline edit makes of ONE row: its values on their way, those refused, and why. A row is drawn again
 *  when one of them changes. */
export function editOf(edits: RowEditing, leadId: string): readonly unknown[] {
  return [edits.savingFor(leadId), edits.refusedFor(leadId), edits.errorFor(leadId)];
}
