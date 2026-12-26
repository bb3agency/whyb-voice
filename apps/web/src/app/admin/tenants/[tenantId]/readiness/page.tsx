"use client";

import { use } from "react";

import { ComplianceTab } from "../compliance/ComplianceTab";

/** The readiness address: its row of the tab, open and in view. */
export default function TenantReadinessPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <ComplianceTab tenantId={tenantId} at="/readiness" />;
}
