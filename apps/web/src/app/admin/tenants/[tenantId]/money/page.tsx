"use client";

import { use } from "react";

import { MoneyTab } from "../credits/MoneyTab";

/** The Money tab, every row folded. */
export default function TenantMoneyPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <MoneyTab tenantId={tenantId} at="/money" />;
}
