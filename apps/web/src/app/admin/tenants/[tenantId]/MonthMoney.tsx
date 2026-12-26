"use client";

import { Scale } from "lucide-react";

import { PanelBoundary } from "@/app/admin/PanelBoundary";
import { useMargin } from "@/lib/api/admin";
import { formatPayableINR } from "@/lib/numberDisplay";

import { ClientRow, RowParts } from "./clientRows";
import { MarginPanel } from "./MarginPanel";
import { ROW } from "./tenantSections";
import { UsagePanel } from "./UsagePanel";

/** What this client costs us this month and what we keep. A month below cost says so while folded. */
export function MonthMoneyRow({ tenantId }: { tenantId: string }) {
  const margin = useMargin(tenantId);
  // Read gently: a malformed answer must reach the panel inside its boundary, not stop this one.
  const kept = typeof margin.data?.paid_margin_inr === "string" ? margin.data.paid_margin_inr : null;
  return (
    <ClientRow
      id={ROW.month}
      title="Cost and margin"
      tone="progress"
      icon={Scale}
      failed={margin.isError && !margin.data}
      value={kept === null ? null : `Margin ${formatPayableINR(kept)} this month`}
      chip={kept?.trim().startsWith("-") ? "Below cost" : undefined}
      chipTone="stop"
    >
      <RowParts>
        <PanelBoundary title="Usage">
          <UsagePanel tenantId={tenantId} />
        </PanelBoundary>
        <PanelBoundary title="Margin">
          <MarginPanel tenantId={tenantId} />
        </PanelBoundary>
      </RowParts>
    </ClientRow>
  );
}
