"use client";

import { use } from "react";

import { AccountTab } from "../account/AccountTab";

/** The lifecycle address: its row of the tab, open and in view. */
export default function LifecyclePage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <AccountTab tenantId={tenantId} at="/lifecycle" />;
}
