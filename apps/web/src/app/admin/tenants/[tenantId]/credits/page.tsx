"use client";

import { use } from "react";

import { MoneyTab } from "./MoneyTab";

/** The credits address: its row of the tab, open and in view. */
export default function TenantCreditsPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <MoneyTab tenantId={tenantId} at="/credits" />;
}
