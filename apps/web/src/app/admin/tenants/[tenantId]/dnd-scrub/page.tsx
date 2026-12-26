"use client";

import { use } from "react";

import { ComplianceTab } from "../compliance/ComplianceTab";

/** The dnd scrub address: its row of the tab, open and in view. */
export default function PreferenceScrubPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <ComplianceTab tenantId={tenantId} at="/dnd-scrub" />;
}
