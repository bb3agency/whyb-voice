"use client";

import { use } from "react";

import { MoneyTab } from "../credits/MoneyTab";

/** The spend address: its row of the tab, open and in view. */
export default function TenantSpendPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <MoneyTab tenantId={tenantId} at="/spend" />;
}
