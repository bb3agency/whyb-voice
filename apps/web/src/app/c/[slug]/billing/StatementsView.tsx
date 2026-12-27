"use client";

import { useRef, useState } from "react";

import { ActionButton } from "@/components/arc/feedback";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { Drawer } from "@/components/console/drawer";
import { Panel } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { InvoiceDocument } from "@/components/invoiceDocument";
import {
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatINRExact,
  hasNonZeroDigit,
} from "@/components/ui";
import { useStatements, type StatementSummary } from "@/lib/api/billingHistory";
import type { Session } from "@/lib/api/client";
import { useClientInvoice } from "@/lib/api/invoice";
import { formatBillingMonth } from "@/lib/billingMonth";
import { PRINT_FAILED, usePrintDocument } from "@/lib/printDocument";
import { say } from "@/lib/words/say";

/**
 * One row per IST month since the account opened, newest first, each opening that
 * month's statement. The list is the server's (`useStatements`); a row's document is the
 * existing statement fetch for that month, so the sheet a client prints is the same one
 * an operator sees — this screen never assembles a statement of its own. Its figures are
 * paisa-exact (`formatINRExact`), the tax-document exception to the one-decimal display
 * rule, so a row matches the statement it opens.
 */
export function StatementsView({ session, allowed }: { session: Session; allowed: boolean | null }) {
  const statements = useStatements(session, { enabled: allowed === true });
  const [open, setOpen] = useState<string | null>(null);

  if (allowed === false) {
    return (
      <Panel>
        <RestrictionNote reason={say("Only an account owner can see statements.")} />
      </Panel>
    );
  }

  const rows = statements.data?.pages.flatMap((page) => page.statements) ?? [];
  const columns: DataColumn<StatementSummary>[] = [
    {
      id: "month",
      header: say("Month"),
      cell: (row) => (
        <span className="block whitespace-nowrap">
          <span className="font-emphasis text-ink">{formatBillingMonth(row.month)}</span>
          {!row.closed && <span className="ml-1.5 text-meta text-ink-muted">{say("so far")}</span>}
          <span className="block font-mono text-meta text-ink-muted">
            {row.invoice_number ?? say("Not issued yet")}
          </span>
        </span>
      ),
    },
    {
      id: "total",
      header: say("Statement total"),
      align: "right",
      cell: (row) => <span className="font-semibold tabular-nums">{formatINRExact(row.total_inr)}</span>,
    },
    {
      id: "added",
      header: say("Credit added"),
      align: "right",
      hideBelow: "md",
      cell: (row) => <span className="tabular-nums text-ink-muted">{formatINRExact(row.credit_added_inr)}</span>,
    },
    {
      id: "spent",
      header: say("Spent"),
      align: "right",
      hideBelow: "sm",
      cell: (row) => (
        <span className="tabular-nums text-ink-muted">
          {formatINRExact(row.wallet_spent_inr)}
          {hasNonZeroDigit(row.credit_expired_inr) ? (
            <span className="hidden text-meta md:block 2xl:hidden">{say("{creditExpired} expired", { creditExpired: formatINRExact(row.credit_expired_inr) })}</span>
          ) : null}
        </span>
      ),
    },
    {
      // Lapsed credit left the balance but was not spent, so it is its own column. Beside the
      // calling-credit card that column pushed each row's Open button out of the panel, so
      // until there is room for it the figure stands under "Spent".
      id: "expired",
      header: say("Credit expired"),
      align: "right",
      hideBelow: "2xl",
      cell: (row) => <span className="tabular-nums text-ink-muted">{formatINRExact(row.credit_expired_inr)}</span>,
    },
    {
      id: "calls",
      header: say("Calls"),
      align: "right",
      hideBelow: "md",
      cell: (row) => <span className="tabular-nums text-ink-muted">{formatCount(row.calls)}</span>,
    },
    {
      id: "open",
      header: say("Statement"),
      align: "right",
      card: "block",
      cell: (row) => (
        <button
          type="button"
          onClick={() => setOpen(row.month)}
          aria-label={say("Open the statement for {month}", { month: formatBillingMonth(row.month) })}
          className={SECONDARY_BUTTON_SM}
        >
          {say("Open")}
        </button>
      ),
    },
  ];

  return (
    <Section panel title={say("Your statements")}>
      <div className="space-y-3">
      {!statements.data ? (
        statements.error ? (
          <ProblemNotice what={say("Your statements did not load.")} error={statements.error} onRetry={() => void statements.refetch()} />
        ) : (
          <Skeleton rows={4} label={say("Loading your statements")} />
        )
      ) : rows.length === 0 ? (
        <EmptyState
          illustration={<EmptySketch kind="deliveries" />}
          message={say("No statements yet.")}
          hint={say("Your first one comes after your first month.")}
        />
      ) : (
        <>
          <DataTable
            label={say("Your monthly statements, newest first")}
            columns={columns}
            rows={rows}
            getRowId={(row) => row.month}
          />
          {statements.hasNextPage && (
            <ActionButton
              variant="secondary"
              status={statements.isFetchingNextPage ? "pending" : statements.isFetchNextPageError ? "error" : "idle"}
              className="max-sm:mt-3"
              onClick={() => void statements.fetchNextPage()}
            >
              {say("Show earlier months")}
            </ActionButton>
          )}
          {/* The months already here stay; only the page that was asked for is missing. */}
          {statements.isFetchNextPageError ? (
            <ProblemNotice what={say("The earlier months did not load.")} error={statements.error} />
          ) : null}
        </>
      )}
      {open !== null && (
        <StatementDrawer session={session} month={open} onClose={() => setOpen(null)} />
      )}
      </div>
    </Section>
  );
}

/**
 * One month's statement, read from the existing statement fetch and printed through
 * `printDocument`, which copies only the document into a hidden frame — `window.print()`
 * printed the console's fixed-height shell and cut the statement off after one screen.
 * The document itself is the shared `InvoiceDocument`, unchanged: its tax wording is the
 * server's (`tax_note`, `document_type`).
 */
function StatementDrawer({
  session,
  month,
  onClose,
}: {
  session: Session;
  month: string;
  onClose: () => void;
}) {
  const invoice = useClientInvoice(session, month);
  const sheet = useRef<HTMLDivElement>(null);
  const printing = usePrintDocument();
  const label = formatBillingMonth(month);
  return (
    <Drawer
      open
      onClose={onClose}
      title={say("Statement for {label}", { label })}
      width="lg"
      initialFocus="container"
      footer={
        <div className="flex flex-wrap items-center gap-3">
          <ActionButton
            status={printing.preparing ? "pending" : "idle"}
            pendingLabel={say("Preparing…")}
            disabled={!invoice.data}
            onClick={() => {
              if (sheet.current) printing.print(sheet.current, { title: say("Statement {month}", { month }) });
            }}
          >
            {say("Print or save as PDF")}
          </ActionButton>
          {printing.failed && <p role="alert" className="text-meta text-danger">{PRINT_FAILED}</p>}
        </div>
      }
    >
      {/* §52: loading is a skeleton and failure is a refusal; neither is a ₹0.00 sheet. */}
      {invoice.error ? (
        <ProblemNotice what={say("This statement did not load.")} error={invoice.error} onRetry={() => void invoice.refetch()} />
      ) : !invoice.data ? (
        <Skeleton rows={8} label={say("Loading your statement")} />
      ) : (
        <div ref={sheet}>
          <InvoiceDocument data={invoice.data} />
        </div>
      )}
    </Drawer>
  );
}
