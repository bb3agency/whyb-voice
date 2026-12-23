"use client";

import { Download, SlidersHorizontal } from "lucide-react";

import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import { SearchField } from "@/components/arc/search-field";

import { InfoTip } from "@/components/console/infoTip";
import { SECONDARY_BUTTON } from "@/components/ui";

import { type LeadList } from "@/lib/api/leads";
import { isImeComposing } from "@/lib/imeEnter";

import { ColumnChooser } from "./ColumnChooser";

/**
 * TAKE AWAY the rows and columns on screen, as a file. It stands at the top of the page.
 *
 * Fetched, not linked: the endpoint authenticates from the session headers, which a browser
 * navigation does not send, so a plain `<a>` answers 401. It takes the same lens as the table, so
 * the file is what the screen is showing.
 *
 * Gated on the permission the route requires: this is the one endpoint where a client's contact
 * list leaves us with full phone numbers, so it needs `calls:read_raw` (owner, never `staff`) and
 * every download is audited. The button previews the server's answer and never replaces it. The
 * refusal is also printed on the screen (`RestrictionNote`), because a disabled button's `title`
 * is unreachable by keyboard and on touch.
 */
export function ExportLeads({
  status,
  onExport,
  mayExport,
  ranked,
  refusal,
  note,
}: {
  /** The export's state, from the screen's `useActionFeedback`. */
  status: FeedbackStatus;
  onExport: () => void;
  mayExport: boolean;
  /** A question is in force: a ranking is not the whole filtered set the file promises. */
  ranked: boolean;
  /** Why the export is refused (`leadsTable.exportRefusal`), or null. */
  refusal: string | null;
  /** What the file holds, in a sentence, behind the ⓘ beside the button. */
  note: string;
}) {
  return (
    <span className="inline-flex items-center gap-1 max-[18rem]:flex-wrap">
      <ActionButton
        variant="secondary"
        status={status}
        pendingLabel="Preparing…"
        successLabel="Downloaded"
        disabled={!mayExport || ranked}
        onClick={onExport}
        className="max-sm:flex-1 max-[18rem]:basis-full"
        title={refusal ?? (mayExport ? "Downloads these leads with full phone numbers." : "Checking you can export…")}
      >
        <Download aria-hidden className="h-4 w-4" />
        Export CSV
      </ActionButton>
      <InfoTip label="the CSV export" align="end">
        <p>{note}</p>
      </InfoTip>
    </span>
  );
}

/**
 * FIND AND SHAPE — the strip above the table: which rows, which columns, and the button that
 * opens every other filter (`MoreFilters`).
 *
 * ON A PHONE ONLY SEARCH AND THE BUTTON STAY OUT: the question box and Columns open with the
 * other filters, so the first person sits under the search and stage controls instead of under
 * a screen of controls. The button counts the filters in force, so a closed panel never hides
 * that rows are narrowed. It is CSS, not a width check, so the table and every control render
 * at every width.
 */
export function LeadsToolbar({
  search,
  onSearch,
  ask,
  onAsk,
  onAskSubmit,
  leads,
  chosenColumns,
  onColumns,
  columnsShown,
  filtersOpen,
  onFiltersOpen,
  filtersInUse,
  filtersPanelIds,
}: {
  search: string;
  onSearch: (value: string) => void;
  ask: string;
  onAsk: (value: string) => void;
  onAskSubmit: () => void;
  leads: { data: LeadList | undefined; error: unknown };
  chosenColumns: string[] | undefined;
  onColumns: (columns: string[] | undefined) => void;
  /** False where there are no columns to choose: the desk. */
  columnsShown: boolean;
  filtersOpen: boolean;
  onFiltersOpen: (open: boolean) => void;
  /** Filters narrowing the rows besides the stage, which has its own control. */
  filtersInUse: number;
  /** Space-separated ids of every region the button shows, for `aria-controls`. */
  filtersPanelIds: string;
}) {
  const [panelId] = filtersPanelIds.split(" ");
  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* A row of its own on the narrowest phones, where its placeholder was cut. */}
      <div className="min-w-0 flex-1 max-[22.4375rem]:basis-full sm:max-w-56">
        {/* The lens debounces what reaches the API (`useLeadsLens`), so every keystroke
              goes to it. The API caps `search` at 60 characters and 422s beyond it. */}
        <SearchField
          label="Search leads"
          hideLabel
          value={search}
          onValueChange={onSearch}
          maxLength={60}
          placeholder="Name or last digits"
          slashToFocus
          deferred
        />
      </div>

      <button
        type="button"
        aria-expanded={filtersOpen}
        aria-controls={filtersPanelIds}
        onClick={() => onFiltersOpen(!filtersOpen)}
        className={`${SECONDARY_BUTTON} shrink-0 aria-expanded:bg-ink/[0.06] sm:order-last`}
      >
        <SlidersHorizontal aria-hidden className="h-4 w-4" />
        Filters
        {filtersInUse > 0 ? <span className="tabular-nums text-ink-muted">· {filtersInUse}</span> : null}
      </button>

      <div
        id={panelId}
        className={`${filtersOpen ? "flex" : "hidden"} w-full flex-wrap items-center gap-2 sm:flex sm:w-auto sm:flex-[2] sm:flex-nowrap`}
      >
        {/* THE QUESTION BOX (D-504). It fires when the person says so, on Enter, never while
            they type: each submission buys one embedding against this account's AI ceiling.
            Clearing the box clears the question, because `askTerm` is what the lens reads. */}
        <form
          className="w-full sm:w-auto sm:min-w-0 sm:flex-1 lg:max-w-md"
          /* See `SavedViewBar`: the browser never refuses a form on a client screen,
             including the ones with no rule for it to refuse on. */
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            onAskSubmit();
          }}
        >
          <SearchField
            label="Find leads by what they asked for"
            hideLabel
            value={ask}
            onValueChange={onAsk}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || isImeComposing(e)) return;
              e.preventDefault();
              onAskSubmit();
            }}
            maxLength={2000}
            clearLabel="Clear the question"
            placeholder="What did they ask for?"
          />
        </form>

        {columnsShown ? (
          <div className="shrink-0 sm:ml-auto">
            {/* It decides what the table shows AND what the CSV holds; its own heading says so. */}
            <ColumnChooser
              available={leads.data?.available_columns}
              chosen={chosenColumns}
              onChange={onColumns}
              unavailableReason={
                leads.error
                  ? "The columns did not load. Reload to try again."
                  : null
              }
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
