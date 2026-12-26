"use client";

import { use } from "react";

import { MoneyTab } from "../credits/MoneyTab";

/** The commercials address: its row of the tab, open and in view. */
export default function TenantCommercialsPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <MoneyTab tenantId={tenantId} at="/commercials" />;
}
