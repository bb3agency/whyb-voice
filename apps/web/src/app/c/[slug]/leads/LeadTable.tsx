"use client";

import { memo, useCallback, useMemo, useRef, type ReactNode } from "react";
import { Copy, MessageSquareText, UserRound } from "lucide-react";

import { formatIST, formatPhone } from "@/components/ui";
import { EmptyState } from "@/components/console/emptyState";
import { EmptySketch } from "@/components/console/emptySketch";
import { Panel } from "@/components/console/panel";
import { RowMenu } from "@/components/arc/menu";
import { copyText } from "@/components/interior/copy-button";
import { DataTable, sortRows, type DataColumn, type SortState } from "@/components/console/dataTable";
import { IN_CARD, LIST_TABLE, LIST_TABLE_NAMED, ROW_MENU } from "@/components/console/listTools";
import type { Lead, LeadColumn } from "@/lib/api/leads";
import { useOwnWords } from "@/lib/api/ownWords";
import { useStageLabels } from "@/lib/api/leadStages";
import { goalReachedWords } from "@/lib/goalStage";
import { shortWhen } from "@/lib/shortWhen";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { say } from "@/lib/words/say";

import { LeadsPhoneList } from "./LeadsPhoneList";
import { LEADS_AS_LIST, USUAL_COLUMNS, cellClass, cellWidth, columnName, sortFor } from "./leadsTable";
import { STATUSES } from "./StatusSelect";
import { editOf, type LeadRowKit } from "./leadRowKit";

/** The server's own name column, for a list whose chosen columns leave it out. */
const NAME_COLUMN: LeadColumn = { key: "name", get label() { return say("Name"); }, kind: "fixed", type: "text" };

/** The orders a one-line row can be put in, which has no column name to press. `id` as in `lineColumns`. */
export const LINE_ORDERS = [
  { value: "when desc", get label() { return say("Latest call first"); } },
  { value: "when asc", get label() { return say("Oldest call first"); } },
  { value: "name asc", get label() { return say("Name, A to Z"); } },
  { value: "name desc", get label() { return say("Name, Z to A"); } },
  { value: "status asc", get label() { return say("Stage, first to last"); } },
  { value: "status desc", get label() { return say("Stage, last to first"); } },
] as const;

const LINE_SORT: Record<string, DataColumn<Lead>["sort"]> = {
  name: { value: (lead) => lead.name },
  status: { value: (lead) => STATUSES.indexOf(lead.status), kind: "number" },
  when: { value: (lead) => lead.last_call_at ?? lead.created_at, kind: "time", first: "desc" },
};

const idOf = (lead: Lead) => lead.id;

function sortOf(order: string): SortState {
  const [id, direction] = order.split(" ");
  return id ? { id, direction: direction === "desc" ? "desc" : "asc" } : null;
}

/**
 * THE LEADS — every person an agent captured, ONE LINE EACH (founder, 26 Dec 2026): who, their stage, what
 * the last call came to, when, and the call button. Choosing columns turns the same rows into the table of
 * those columns; choosing people brings the tick boxes and the column names.
 *
 * In the table the data columns are the SERVER's resolved list in the server's order — the same list
 * `export.csv` writes its header from — so the screen and the file cannot hold different
 * columns. Headers sort the rows on this page; `partialNote` says so when the filter
 * matches more than one page. Loading and failure are given once by the screen, so this
 * only ever receives rows the server sent.
 *
 * On a phone or a tablet the same leads are a list (`LeadsPhoneList`) whose rows swipe to their
 * follow-up actions: a table there scrolls sideways under the thumb, which a swipe cannot
 * share. The ⋯ menu carries the same actions wherever there is a mouse or a keyboard.
 */
export const LeadTable = memo(function LeadTable({
  kit,
  partialNote,
  addSource,
  choosing = false,
  oneLine,
  order = "",
}: {
  kit: LeadRowKit;
  partialNote?: string;
  /** What an account with nobody yet can do about it: a link to its lead sources. */
  addSource?: ReactNode;
  /** The rows show their tick boxes. */
  choosing?: boolean;
  /** No columns chosen: a line each rather than the table. */
  oneLine: boolean;
  /** One of `LINE_ORDERS`, over the rows on this page; empty is the server's own order. */
  order?: string;
}) {
  const reached = goalReachedWords(useStageLabels());
  const own = useOwnWords();
  const {
    items, columns, canCall, maySelect, ticked, setTicked,
    renderCell, rowFailure, callCell, callIcon, stageChip, lastLine, failure,
    filtered, askTerm, onClearFilters, hrefFor, callHref, actions, marking, targetOf, edits,
  } = kit;
  const asList = useMediaQuery(LEADS_AS_LIST);

  // Read as a menu opens, so a mark on its way changes no row's columns.
  const mark = useRef(marking);
  mark.current = marking;
  const rowMenu = useCallback(
    (lead: Lead, className?: string) => (
      <RowMenu
        label={lead.name ?? formatPhone(lead.phone_e164)}
        className={className}
        items={() => [
          ...actions.menuItems(targetOf(lead), mark.current(targetOf(lead))).filter((item) => !(canCall && item.id === "call")),
          { id: "open", label: say("Open their page"), icon: <UserRound className="h-4 w-4" />, href: hrefFor(lead), separated: true },
          ...(lead.last_call_id
            ? [
                {
                  id: "last-call",
                  label: say("Open the last call"),
                  icon: <MessageSquareText className="h-4 w-4" />,
                  href: callHref(lead.last_call_id),
                },
              ]
            : []),
          {
            id: "copy",
            label: say("Copy phone number"),
            hint: formatPhone(lead.phone_e164),
            icon: <Copy className="h-4 w-4" />,
            onSelect: () => void copyText(lead.phone_e164),
          },
        ]}
      />
    ),
    [canCall, hrefFor, callHref, actions, targetOf],
  );

  const tableColumns = useMemo(() => {
    const out: DataColumn<Lead>[] = [];
    columns.forEach((column, index) => {
      const width = cellWidth(column, columns.length <= USUAL_COLUMNS);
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
          {rowMenu(lead)}
        </span>
      ),
    });
    return out;
  }, [columns, canCall, renderCell, rowFailure, callCell, rowMenu]);

  const lineColumns = useMemo<DataColumn<Lead>[]>(() => {
    // The names of the columns are read out always, and drawn beside the tick box of them all.
    const named = choosing ? {} : { renderHeader: () => null };
    const name = columns.find((column) => column.kind === "fixed" && column.key === "name") ?? NAME_COLUMN;
    return [
      {
        id: "name",
        header: say("Name"),
        ...named,
        className: "sm:min-w-40 xl:min-w-52 max-w-64 text-body font-semibold text-ink",
        sort: LINE_SORT.name,
        cell: (lead) => (
          <>
            {renderCell(name, lead)}
            {failure(lead)}
          </>
        ),
      },
      {
        id: "status",
        header: say("Stage"),
        ...named,
        className: "xl:min-w-44",
        sort: LINE_SORT.status,
        cell: stageChip,
      },
      {
        id: "last",
        header: say("Last call"),
        ...named,
        width: "grow",
        className: "text-body text-ink-muted",
        cell: lastLine,
      },
      {
        id: "when",
        header: say("When"),
        ...named,
        align: "right",
        className: "whitespace-nowrap text-body tabular-nums text-ink-muted",
        sort: LINE_SORT.when,
        cell: (lead) => {
          const at = lead.last_call_at ?? lead.created_at;
          return (
            <time dateTime={at} title={lead.last_call_at ? say("Last called {start}", { start: formatIST(at) }) : `${say("Added")} ${formatIST(at)}`}>
              {shortWhen(at)}
            </time>
          );
        },
      },
      {
        id: "actions",
        header: canCall ? say("Call") : say("More"),
        renderHeader: () => null,
        className: "w-px",
        cell: (lead) => (
          <span className="flex items-center justify-end gap-3">
            {canCall ? callIcon(lead) : null}
            {rowMenu(lead, ROW_MENU)}
          </span>
        ),
      },
    ];
  }, [choosing, columns, canCall, renderCell, failure, stageChip, lastLine, callIcon, rowMenu]);
  const inOrder = useMemo(() => sortRows(items, lineColumns, sortOf(order)), [items, lineColumns, order]);

  return (
    <div>
      {items.length && asList ? (
        <LeadsPhoneList kit={kit} items={inOrder} choosing={choosing} detailed={!oneLine} />
      ) : items.length ? (
        <DataTable
          rows={oneLine ? inOrder : items}
          columns={oneLine ? lineColumns : tableColumns}
          getRowId={idOf}
          rowState={(lead) => editOf(edits, lead.id)}
          label={own.People}
          partialNote={partialNote}
          className={oneLine ? (choosing ? LIST_TABLE_NAMED : LIST_TABLE) : "border-0! rounded-none!"}
          // THE HEADER CHECKBOX IS PAGE-SCOPED; extending to the whole filtered query is a
          // separate, named act on the bulk bar (PatternFly, Helios).
          selection={
            maySelect && (choosing || !oneLine)
              ? {
                  selected: ticked,
                  onChange: setTicked,
                  // Names the LEAD: a hundred boxes called "select" cannot be told apart.
                  rowLabel: (lead) => say("Select {name}", { name: lead.name ?? lead.phone_e164 }),
                  allLabel: say("Select all people on this page"),
                }
              : undefined
          }
          // Said aloud only for what a person would turn round for (D-774); every other
          // arrival is visible, not spoken.
          announceArrivals={(arrived) => {
            const goal = arrived.filter((lead) => lead.status === "hot").length;
            if (goal === 0) return null;
            return goal === 1 ? say("Someone new {reached}.", { reached }) : say("{goal} new people {reached}.", { goal, reached });
          }}
        />
      ) : filtered || askTerm ? (
        // With a filter on, the emptiness belongs to the filter (`filtered` is one answer
        // over the whole lens), never to the business.
        <Panel className={IN_CARD}>
          <EmptyState
            variant="filtered"
            message={askTerm ? say("No answers match that question.") : say("No people match these filters.")}
            onClear={filtered ? onClearFilters : undefined}
            clearLabel={say("Clear filters")}
          />
        </Panel>
      ) : (
        <Panel className={IN_CARD}>
          <EmptyState
            illustration={<EmptySketch kind="leads" />}
            // People, not leads: a lead is only someone who showed interest
            // (crm/lead_definition.py), so "every answered call becomes a lead" was untrue.
            message={say("Nobody here yet.")}
            hint={say("Each answered call adds the caller here. Or send people in from your forms and ads.")}
            action={addSource}
          />
        </Panel>
      )}
    </div>
  );
});
