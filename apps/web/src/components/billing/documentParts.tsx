// Layout adapted from Invoicely (https://github.com/legions-developer/invoicely), commit
// 820d3c51604faa10d44126e019c1fad51b54d96f, apps/web/src/components/pdf/default.tsx and
// apps/web/src/components/pdf/vercel.tsx. MIT licence, Copyright (c) 2025 Invoicely.
// Full notice: ./LICENSE.
//
// What was taken is the DESIGN: the masthead with the document number set large in a
// monospace face, the label/value metadata rows, the side-by-side party cards, the
// filled header bar over the line items, and the right-hand totals block with the total
// set largest. Their components draw a PDF through @react-pdf/renderer; these are plain
// HTML, and the PDF is the browser's own print-to-PDF via `lib/printDocument.ts`, which
// both callers already use. Taking react-pdf would add a second renderer for the same
// sheet (two drawings of one bill drift, and the first thing they drift on is a figure)
// plus its font and layout dependency tree, for no gain: an HTML table prints with
// selectable text, repeats its header row across pages, and is the same markup the
// accessibility suite already scans.
//
// Their colours were not taken: the bar and the cards are one pale neutral tint, as the console's
// tables are, and no grey lighter than neutral-600 sits on it (WCAG 1.4.3).

import type { ReactNode } from "react";

import clsx from "clsx";

/**
 * The paper. White with dark ink rather than theme tokens, because browsers drop
 * background colours when printing and a themed sheet prints blank in dark mode; the
 * reasoning is `invoiceDocument.tsx`'s and applies to every billing document.
 */
export function DocumentSheet({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={clsx(
        "rounded-card border border-neutral-200 bg-white p-4 text-neutral-900 sm:p-6 print:rounded-none print:border-0 print:p-0",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * The document's name and its number. The name is a heading on its own, with nothing
 * else inside it, because the heading text is a legal claim (BILL OF SUPPLY, Receipt) and
 * tests find it by its exact words.
 */
export function Masthead({
  title,
  numberLabel,
  number,
}: {
  title: string;
  numberLabel: string;
  number: string;
}) {
  return (
    <header className="border-b border-neutral-200 pb-4">
      <h2 className="text-body font-bold uppercase tracking-[0.2em]">{title}</h2>
      <p className="mt-3 text-meta text-neutral-600">{numberLabel}</p>
      <p className="break-all font-mono text-2xl font-semibold tracking-tight">{number}</p>
    </header>
  );
}

/** Label/value pairs under the masthead: dates, the billing month, what was paid for. */
export function MetaRows({ rows }: { rows: ReadonlyArray<readonly [string, ReactNode]> }) {
  return (
    <dl className="mt-4 space-y-1 text-meta">
      {rows.map(([label, value]) => (
        <div key={label} className="flex gap-2">
          <dt className="font-semibold sm:min-w-[7.5rem]">{label}</dt>
          <dd className="text-neutral-600">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One party to the document, or the place of supply, on a tinted card. */
export function PartyCard({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <section className="rounded-lg bg-neutral-100 p-3 text-body break-inside-avoid">
      <h3 className="text-meta font-semibold text-neutral-600">{heading}</h3>
      <div className="mt-1.5 space-y-0.5">{children}</div>
    </section>
  );
}

/** A party's secondary line: an address, an email, a GSTIN sentence. */
export function PartyDetail({ children, preLine = false }: { children: ReactNode; preLine?: boolean }) {
  return (
    <p className={clsx("text-meta text-neutral-700", preLine && "whitespace-pre-line")}>{children}</p>
  );
}

/**
 * The totals block, right-aligned under the line items. Every value is already formatted
 * by the caller from the server's decimal string; nothing here adds anything up.
 */
export function TotalsBlock({
  rows,
  totalLabel,
  total,
}: {
  rows: ReadonlyArray<readonly [string, string]>;
  totalLabel: string;
  total: string;
}) {
  return (
    <dl className="w-full space-y-1 text-body break-inside-avoid sm:w-auto sm:min-w-80 sm:shrink-0">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-center justify-between gap-4 max-[18rem]:flex-wrap max-[18rem]:gap-y-0">
          <dt className="text-neutral-600">{label}</dt>
          <dd className="font-mono tabular-nums">{value}</dd>
        </div>
      ))}
      <div
        className={clsx(
          "flex items-baseline justify-between gap-4 max-[18rem]:flex-wrap",
          rows.length > 0 && "mt-2 border-t border-neutral-200 pt-2",
        )}
      >
        <dt className="whitespace-nowrap text-body font-semibold">{totalLabel}</dt>
        <dd className="font-mono text-xl font-bold tracking-tight tabular-nums">{total}</dd>
      </div>
    </dl>
  );
}
