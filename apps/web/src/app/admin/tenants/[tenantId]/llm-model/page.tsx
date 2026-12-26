"use client";

import { use } from "react";

import { AgentsTab } from "../agents/AgentsTab";

/** The llm model address: its row of the tab, open and in view. */
export default function LlmModelPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <AgentsTab tenantId={tenantId} at="/llm-model" />;
}
