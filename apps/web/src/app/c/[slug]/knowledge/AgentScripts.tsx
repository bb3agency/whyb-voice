"use client";

import { ScrollText } from "lucide-react";

import { TintCard } from "@/components/console/lightCards";
import { formatCountOf } from "@/components/ui";
import { useCampaigns } from "@/lib/api/campaigns";
import { useInboundLines } from "@/lib/api/inboundLines";
import { useClientRealm } from "@/lib/api/session";

import { CARD_END, GoOn } from "./cards";
import { ANCHORS } from "./tally";

/** "2 inbound lines and 3 campaigns each have their own." Null counts are lists that did not load. */
export function scriptsLine(lines: number | null, campaigns: number | null): string {
  const held = [
    lines ? formatCountOf(lines, "inbound line") : null,
    campaigns ? formatCountOf(campaigns, "campaign") : null,
  ].filter(Boolean);
  if (lines === null || campaigns === null) return "Each inbound line and campaign has its own.";
  if (held.length === 0) return "An inbound line or a campaign brings its own.";
  return lines + campaigns === 1 ? `${held[0]} has its own.` : `${held.join(" and ")} each have their own.`;
}

/**
 * WHAT ONE JOB KNOWS THAT THE OTHERS DO NOT: its own script. An agent has no script of its own
 * (founder, 16 Nov 2026); each Inbound line and each campaign has one, and only its calls use it.
 * Everything else on this page is shared by every agent (D-689), so the scripts are counted here and
 * opened where they are written.
 */
export function AgentScripts() {
  const { session, href } = useClientRealm();
  const lines = useInboundLines(session).data?.length ?? null;
  // One that plays a message says its script on no call.
  const campaigns = useCampaigns(session).data?.filter((campaign) => !campaign.archived_at && !campaign.plays_message).length ?? null;
  return (
    <div id={ANCHORS.scripts} className="grid min-w-0 scroll-mt-24">
      <TintCard icon={ScrollText} place="sunrise" title="Scripts add to this">
        <p className="mt-3 text-body text-ink">{scriptsLine(lines, campaigns)}</p>
        <div className={CARD_END}>
          <GoOn href={href(`/c/${session.orgSlug}/inbound`)}>Open Inbound</GoOn>
          <GoOn href={href(`/c/${session.orgSlug}/campaigns`)}>Open Campaigns</GoOn>
        </div>
      </TintCard>
    </div>
  );
}
