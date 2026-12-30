"use client";

import { use } from "react";

import { TransferPage } from "./TransferPage";

/** `/c/{slug}/agents/{id}/transfer`: who this agent puts a caller through to. The route stays thin
 *  (D-196); the screen is `./TransferPage.tsx`. */
export default function AgentTransferPage({ params }: { params: Promise<{ slug: string; agentId: string }> }) {
  const { slug, agentId } = use(params);
  return <TransferPage slug={slug} agentId={agentId} />;
}
