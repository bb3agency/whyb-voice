"use client";

import { use } from "react";

import { ComplianceTab } from "../compliance/ComplianceTab";

/** The campaign setup address: its row of the tab, open and in view. */
export default function TenantCampaignSetupPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <ComplianceTab tenantId={tenantId} at="/campaign-setup" />;
}
