"use client";

import { use } from "react";

import { PersonPlanScreen } from "./PersonPlanScreen";

/** `/c/{slug}/follow-ups/people/{leadId}`: what comes next for one person. The route stays thin. */
export default function PersonPlanPage({ params }: { params: Promise<{ slug: string; leadId: string }> }) {
  const { leadId } = use(params);
  return <PersonPlanScreen leadId={leadId} />;
}
