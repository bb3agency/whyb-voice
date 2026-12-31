"use client";

// Layout adapted from Invoicely (https://github.com/legions-developer/invoicely), commit
// 820d3c51604faa10d44126e019c1fad51b54d96f, apps/web/src/components/pdf/default.tsx.
// MIT licence, Copyright (c) 2025 Invoicely. Full notice: ./billing/LICENSE.

import { Check } from "lucide-react";

import { formatDateShort } from "@/components/arc/ist-dates";
import {
  DocumentSheet,
  Masthead,
  PartyCard,
  PartyDetail,
} from "@/components/billing/documentParts";
import { formatINRExact, formatIST } from "@/components/ui";
import { WrapAddress } from "@/components/wrapAddress";
import type { PaymentReceipt } from "@/lib/api/wallet";
import { SUPPLIER_NAME, SUPPORT_EMAIL } from "@/lib/companyFacts";

/**
 * THE receipt sheet for one credit payment — a document, not a panel.
 *
 * The paper is white with slate ink for `invoiceDocument.tsx`'s reason (a themed sheet
 * prints blank in dark mode). `tests/contrast.test.ts` scopes its grey-literal ban to
 * `src/app/` so a document under `src/components/` can argue this where it lives; the
 * chrome around the sheet belongs to the drawer and is `print:hidden` there.
 *
 * Saving it as a PDF is the browser's print-to-PDF of this markup, through
 * `lib/printDocument.ts` from `ReceiptSheet.tsx`; `billing/documentParts.tsx` says why that
 * was kept over a PDF library.
 *
 * ## Why it is not called a tax invoice, and why that word is not decided here
 *
 * The business is not registered for GST, being below the registration threshold (D-659),
 * so there is no GSTIN to print and no tax may lawfully be collected (CGST s.32;
 * `billing/gst.py` refuses to render a tax invoice without one). What this is, is a
 * RECEIPT: an acknowledgement that money was received for prepaid calling credit.
 *
 * `document_type` and the qualifying sentence both come off the WIRE, because whether a
 * document is a lawful tax invoice depends on facts only the server holds. An unrecognised
 * value prints as itself rather than as a stronger claim.
 *
 * ## Money
 *
 * Every figure is an exact decimal STRING and is never parsed (hard rule 7's frontend
 * shadow). `formatINRExact` groups the digits the server sent, to the paisa, because a receipt
 * is a tax document and the exception to the one-decimal display rule
 * (`lib/numberDisplay.ts`); nothing here adds, subtracts or
 * rounds — `amount_inr` is the total the SERVER summed across every ledger row that
 * belongs to this payment, including rows that have scrolled off the client's page. It is
 * printed ONCE, at the top: a one-item receipt has no line table whose row would
 * only repeat the same figure.
 */
export function ReceiptDocument({ data }: { data: PaymentReceipt }) {
  // Who was paid is always named: the configured legal name, else the registered enterprise
  // name every legal document uses (`invoiceDocument.tsx` falls back the same way). No
  // address is invented when none is configured (D-532).
  const supplierName = data.supplier_legal_name ?? SUPPLIER_NAME;

  return (
    <DocumentSheet>
      <Masthead
        title={data.document_type === "receipt" ? "Receipt" : data.document_type}
        numberLabel="Reference"
        number={data.payment_ref}
      />

      <div className="mt-6 border-t border-neutral-200 pt-6">
        <p className="text-meta text-neutral-600">Amount received</p>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-[2.75rem] font-semibold leading-none tracking-tight tabular-nums">
            {formatINRExact(data.amount_inr)}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-current px-2.5 py-0.5 text-meta font-semibold text-[#0b6b3d]">
            <Check aria-hidden className="size-3.5" strokeWidth={2.75} />
            Paid
          </span>
        </p>
        <p className="mt-2 text-body text-neutral-700">
          {data.paid_on
            ? `For calling credit, paid on ${formatDateShort(data.paid_on)} and recorded on `
            : "For calling credit, on "}
          {formatIST(data.received_at, { year: true })}
        </p>
        {/* A payment recorded across more than one entry is one we later corrected upwards.
            The amount above is the TOTAL, and saying how it got there is what stops a client
            comparing a single ledger row against a bank statement and finding it short. */}
        {data.entries > 1 && (
          <p className="mt-1 text-meta text-neutral-600">
            This payment was recorded in {data.entries} parts; the amount above is the total.
          </p>
        )}
      </div>

      <div className="mt-6 grid grid-cols-[repeat(auto-fit,minmax(min(100%,14.5rem),1fr))] gap-3">
        <PartyCard heading="Paid by">
          <p className="font-semibold">{data.organization_name}</p>
          {data.organization_billing_email !== null && (
            <PartyDetail>
              <WrapAddress>{data.organization_billing_email}</WrapAddress>
            </PartyDetail>
          )}
        </PartyCard>
        <PartyCard heading="Paid to">
          <p className="font-semibold">{supplierName}</p>
          {data.supplier_address !== null && (
            <PartyDetail preLine>{data.supplier_address}</PartyDetail>
          )}
        </PartyCard>
      </div>

      <div className="mt-6 space-y-2 border-t border-neutral-200 pt-4 text-xs text-neutral-600">
        <p>{data.note}</p>
        <p>Questions about this payment? Write to {SUPPORT_EMAIL}.</p>
      </div>
    </DocumentSheet>
  );
}
