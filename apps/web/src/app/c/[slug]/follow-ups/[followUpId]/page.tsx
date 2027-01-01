"use client";

import { use } from "react";

import type { SituationKey } from "@/lib/api/followUpPeople";

import { FollowUpScreen } from "./FollowUpScreen";
import { MADE_HERE, SituationScreen } from "./SituationScreen";

/** `/c/{slug}/follow-ups/{id}`: one Follow-up. One of the situations that are Follow-ups answers to its
 *  own word as well (`/follow-ups/deciding`), for while it has no id. */
export default function FollowUpPage({
  params,
}: {
  params: Promise<{ slug: string; followUpId: string }>;
}) {
  const { followUpId } = use(params);
  return MADE_HERE.has(followUpId) ? <SituationScreen name={followUpId as SituationKey} /> : <FollowUpScreen followUpId={followUpId} />;
}
