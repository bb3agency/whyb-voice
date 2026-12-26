"use client";

import { use } from "react";

import { ComplianceTab } from "./ComplianceTab";

/** The Compliance tab, every row folded. */
export default function TenantCompliancePage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <ComplianceTab tenantId={tenantId} at="/compliance" />;
}
