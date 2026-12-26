"use client";

import { use } from "react";

import { ComplianceTab } from "../compliance/ComplianceTab";

/** The kyc address: its row of the tab, open and in view. */
export default function TenantKycPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <ComplianceTab tenantId={tenantId} at="/kyc" />;
}
