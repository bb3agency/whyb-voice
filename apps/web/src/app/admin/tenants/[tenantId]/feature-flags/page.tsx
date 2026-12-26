"use client";

import { use } from "react";

import { AccountTab } from "../account/AccountTab";

/** The feature flags address: its row of the tab, open and in view. */
export default function FeatureFlagsPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <AccountTab tenantId={tenantId} at="/feature-flags" />;
}
