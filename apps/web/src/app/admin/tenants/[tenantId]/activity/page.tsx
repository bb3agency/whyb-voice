"use client";

import { use } from "react";

import { AccountTab } from "../account/AccountTab";

/** The activity address: its row of the tab, open and in view. */
export default function TenantActivityPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <AccountTab tenantId={tenantId} at="/activity" />;
}
