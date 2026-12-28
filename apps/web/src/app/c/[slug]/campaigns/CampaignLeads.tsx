"use client";

import type { CampaignResults } from "@/lib/api/campaigns";

import { LeadsScreen } from "../leads/LeadsScreen";

/** The leads one campaign made: the account's own Leads list, held to this campaign, so the rows, the
 *  actions and the CSV are the same ones. */
export function CampaignLeads({ id, name, results }: { id: string; name: string; results: CampaignResults | undefined }) {
  return <LeadsScreen campaign={{ id, name, leads: results?.interested_leads, called: results?.leads }} />;
}
