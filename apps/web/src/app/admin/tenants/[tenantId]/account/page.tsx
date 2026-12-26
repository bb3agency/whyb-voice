"use client";

import { use } from "react";

import { AccountTab } from "./AccountTab";

/** The Account tab, every row folded. */
export default function TenantAccountPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <AccountTab tenantId={tenantId} at="/account" />;
}
