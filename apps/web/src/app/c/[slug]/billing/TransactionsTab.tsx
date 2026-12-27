"use client";

import { Download } from "lucide-react";

import { ActionButton, useAsyncAction } from "@/components/arc/feedback";
import { istDateStamp } from "@/components/ui";
import { useWalletLedger, type WalletEntry } from "@/lib/api/wallet";
import type { Session } from "@/lib/api/client";
import { say } from "@/lib/words/say";

import { WalletLedgerPanel } from "./WalletLedgerPanel";
import type { TierLabels } from "./lots";
import { walletStatementCsv } from "./statementCsv";

/**
 * TRANSACTIONS — every movement on the wallet, with a receipt for each payment and a CSV
 * of the movements for the client who reconciles in a spreadsheet.
 *
 * The history and its receipts are `wallet:read`, which `staff` holds; the month's
 * statements are `billing:read` and live in the Statements view. The view computes
 * nothing: every figure is the server's string through `formatINR` (hard rule 7).
 */
export function TransactionsTab({
  session,
  labels,
}: {
  session: Session;
  labels: TierLabels | undefined;
}) {
  return (
    <WalletLedgerPanel
      session={session}
      labels={labels}
      action={(shown) => <WalletExport session={session} entries={shown} />}
    />
  );
}

/**
 * The CSV of the rows on screen, so a history narrowed to top-ups downloads the top-ups.
 * Nothing while the history loads, fails or has no row to put in a file: the panel below
 * already says which of those it is.
 */
function WalletExport({ session, entries }: { session: Session; entries: WalletEntry[] }) {
  const ledger = useWalletLedger(session);
  const download = useAsyncAction(
    (entries: WalletEntry[]) => {
      // A BOM so Excel opens the file as UTF-8 — a ₹ or a Telugu agent name otherwise opens
      // as mojibake (the leads export settled the same question, `lib/api/leads.ts`).
      const blob = new Blob(["﻿", walletStatementCsv(entries)], {
        type: "text/csv;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `whyb-transactions-${istDateStamp()}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    },
    { errorTitle: say("Could not make the CSV") },
  );
  if (ledger.isPending || ledger.isError || entries.length === 0) return null;
  return (
    <ActionButton
      variant="secondary-sm"
      status={download.status}
      successLabel={say("Downloaded")}
      onClick={() => download.run(entries)}
    >
      <Download className="h-3.5 w-3.5" aria-hidden />
      {say("Export CSV")}
    </ActionButton>
  );
}
