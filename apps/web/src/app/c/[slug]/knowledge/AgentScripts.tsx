"use client";

import Link from "next/link";
import { ScrollText } from "lucide-react";

import { TEXT_ACTION_SM } from "@/components/console/section";
import { formatCountOf } from "@/components/ui";
import { useCampaigns } from "@/lib/api/campaigns";
import { useInboundLines } from "@/lib/api/inboundLines";
import { useClientRealm, useClientSession } from "@/lib/api/session";

import { Group } from "./KnowledgeGroup";

/**
 * WHAT ONE JOB KNOWS THAT THE OTHERS DO NOT: its own script. An agent has no script of its
 * own (founder, 16 Nov 2026); each Inbound line and each campaign has one, and only its calls
 * use it. Everything else on this page is shared by every agent (D-689), so the scripts are
 * named here and opened where they are written rather than copied in.
 */
const PLACES = [
  { id: "inbound", name: "Inbound lines", line: "What each of your numbers says when called.", path: "inbound", open: "Open Inbound" },
  { id: "campaigns", name: "Campaigns", line: "What each campaign says on the calls it makes.", path: "campaigns", open: "Open Campaigns" },
] as const;

export function AgentScripts({ id, query }: { id: string; query: string }) {
  const session = useClientSession();
  const { href } = useClientRealm();
  // The lists Inbound and Campaigns keep, for the two counts. One that did not load says no count:
  // the ways to both places below need neither.
  const lines = useInboundLines(session).data;
  const campaigns = useCampaigns(session).data?.filter((campaign) => !campaign.archived_at);
  const counts = [
    lines && formatCountOf(lines.length, "line"),
    campaigns && formatCountOf(campaigns.length, "campaign"),
  ].filter(Boolean);
  const q = query.trim().toLocaleLowerCase();
  const shown = PLACES.filter((place) => !q || place.name.toLocaleLowerCase().includes(q) || "script".includes(q));

  return (
    <Group
      id={id}
      title="Scripts"
      tone="script"
      icon={ScrollText}
      value={counts.join(", ")}
      searching={q !== ""}
      hidden={q !== "" && shown.length === 0}
      info={<p>Each Inbound line and campaign has its own script. Everything above is shared.</p>}
    >
      <ul className="divide-y divide-line border-y border-line" aria-label="Where scripts are written">
        {shown.map((place) => (
          <li key={place.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
            <div className="min-w-0">
              <p className="text-body font-semibold text-ink">{place.name}</p>
              <p className="text-meta text-ink-muted">{place.line}</p>
            </div>
            <Link
              href={href(`/c/${session.orgSlug}/${place.path}`)}
              className={`${TEXT_ACTION_SM} -mx-2 -my-1.5 touch:-my-3`}
            >
              {place.open}
            </Link>
          </li>
        ))}
      </ul>
    </Group>
  );
}
