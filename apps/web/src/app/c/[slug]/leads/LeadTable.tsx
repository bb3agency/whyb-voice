"use client";

import { useMemo, type ReactNode } from "react";
import { Copy, MessageSquareText, UserRound } from "lucide-react";

import { formatPhone } from "@/components/ui";
import { EmptyState } from "@/components/console/emptyState";
import { EmptySketch } from "@/components/console/emptySketch";
import { RowMenu } from "@/components/arc/menu";
import { copyText } from "@/components/interior/copy-button";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import type { Lead } from "@/lib/api/leads";
import { useLeadNouns } from "@/lib/businessCapabilities";
import { useStageLabels } from "@/lib/api/leadStages";
import { goalReachedWords } from "@/lib/goalStage";
import { useMediaQuery } from "@/lib/useMediaQuery";

import { LeadsPhoneList } from "./LeadsPhoneList";
import { LEADS_AS_LIST, cellClass, cellWidth, columnName, sortFor } from "./leadsTable";
import type { LeadRowKit } from "./leadRowKit";


/**
 * THE LEADS TABLE — every lead an agent captured, one row each.
 *
 * The data columns are the SERVER's resolved list in the server's order — the same list
 * `export.csv` writes its header from — so the screen and the file cannot hold different
 * columns. Headers sort the rows on this page; `partialNote` says so when the filter
 * matches more than one page. Loading and failure are given once by the screen, so this
 * only ever receives rows the server sent.
 *
 * On a phone or a tablet the same leads are a list (`LeadsPhoneList`) whose rows swipe to their
 * follow-up actions: a table there scrolls sideways under the thumb, which a swipe cannot
 * share. The ⋯ menu carries the same actions wherever there is a mouse or a keyboard.
 */
export function LeadTable({
  kit,
  partialNote,
  addSource,
  choosePeople = false,
}: {
  kit: LeadRowKit;
  partialNote?: string;
  /** What an account with nobody yet can do about it: a link to its lead sources. */
  addSource?: ReactNode;
  /** The phone list opens with its tick boxes: the person came here to choose people. */
  choosePeople?: boolean;
}) {
  const reached = goalReachedWords(useStageLabels());
  const nouns = useLeadNouns();
  const {
    items, columns, canCall, maySelect, ticked, setTicked,
    renderCell, rowFailure, callCell,
    filtered, askTerm, onClearFilters, hrefFor, callHref, followUp, targetOf,
  } = kit;
  const asList = useMediaQuery(LEADS_AS_LIST);

  const tableColumns = useMemo(() => {
    const out: DataColumn<Lead>[] = [];
    columns.forEach((column, index) => {
      const width = cellWidth(column);
      out.push({
        id: column.key,
        header: columnName(column),
        className: cellClass(column),
        // Who the row is stays in view while the rest scrolls sideways.
        pin: column.key === "name" ? "left-0" : undefined,
        sort: sortFor(column),
        cell: (lead) => (
          <>
            {width ? <div className={width}>{renderCell(column, lead)}</div> : renderCell(column, lead)}
            {/* Once per row, in its first data cell — see `rowFailure`. */}
            {index === 0 && rowFailure(lead)}
          </>
        ),
      });
    });
    // The row's own actions in one cell held at the right edge: with many columns they were the
    // last thing a sideways scroll reached. Where the button is, the menu does not repeat it.
    out.push({
      id: "actions",
      header: canCall ? "Call" : "More",
      renderHeader: canCall ? undefined : () => null,
      pin: "right-0",
      width: "fit",
      cell: (lead) => (
        <span className="flex items-center justify-end gap-1">
          {canCall ? callCell(lead) : null}
          <RowMenu
            label={lead.name ?? formatPhone(lead.phone_e164)}
            items={[
              ...followUp.menuItems(targetOf(lead)).filter((item) => !(canCall && item.id === "call")),
              { id: "open", label: "Open lead", icon: <UserRound className="h-4 w-4" />, href: hrefFor(lead), separated: true },
              ...(lead.last_call_id
                ? [
                    {
                      id: "last-call",
                      label: "Open the last call",
                      icon: <MessageSquareText className="h-4 w-4" />,
                      href: callHref(lead.last_call_id),
                    },
                  ]
                : []),
              {
                id: "copy",
                label: "Copy phone number",
                icon: <Copy className="h-4 w-4" />,
                onSelect: () => void copyText(lead.phone_e164),
              },
            ]}
          />
        </span>
      ),
    });
    return out;
  }, [columns, canCall, renderCell, rowFailure, callCell, hrefFor, callHref, followUp, targetOf]);

  return (
    <div>
      {items.length && asList ? (
        <LeadsPhoneList kit={kit} choosePeople={choosePeople} />
      ) : items.length ? (
        <DataTable
          rows={items}
          columns={tableColumns}
          getRowId={(lead) => lead.id}
          label={nouns.Leads}
          partialNote={partialNote}
          // THE HEADER CHECKBOX IS PAGE-SCOPED; extending to the whole filtered query is a
          // separate, named act on the bulk bar (PatternFly, Helios).
          selection={
            maySelect
              ? {
                  selected: ticked,
                  onChange: setTicked,
                  // Names the LEAD: a hundred boxes called "select" cannot be told apart.
                  rowLabel: (lead) => `Select ${lead.name ?? lead.phone_e164}`,
                  allLabel: "Select all people on this page",
                }
              : undefined
          }
          // Said aloud only for what a person would turn round for (D-774); every other
          // arrival is visible, not spoken.
          announceArrivals={(arrived) => {
            const goal = arrived.filter((lead) => lead.status === "hot").length;
            if (goal === 0) return null;
            return goal === 1 ? `Someone new ${reached}.` : `${goal} new people ${reached}.`;
          }}
        />
      ) : filtered || askTerm ? (
        /* With a filter on, the emptiness belongs to the filter (`filtered` is one answer
           over the whole lens), never to the business. */
        <EmptyState
          variant="filtered"
          message={askTerm ? "No answers match that question." : "No people match these filters."}
          onClear={filtered ? onClearFilters : undefined}
          clearLabel="Clear the filters"
        />
      ) : (
        <EmptyState
          illustration={<EmptySketch kind="leads" />}
          // People, not leads: a lead is only someone who showed interest
          // (crm/lead_definition.py), so "every answered call becomes a lead" was untrue.
          message="Nobody here yet."
          hint="Each answered call adds the caller here. Or send in leads from your forms and ads."
          action={addSource}
        />
      )}
    </div>
  );
}
