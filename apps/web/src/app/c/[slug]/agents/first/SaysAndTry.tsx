"use client";

import Link from "next/link";
import { useState } from "react";
import { PencilLine } from "lucide-react";

import { EMPTY_REHEARSAL, RehearsePanel, type Rehearsal } from "@/components/rehearse/RehearsePanel";
import { Disclosure, SECONDARY_BUTTON } from "@/components/ui";
import type { Agent } from "@/lib/api/agents";
import { useCampaignWorkspace } from "@/lib/api/campaignWorkspace";
import { useActAccess } from "@/lib/api/hooks";
import { useInboundLine } from "@/lib/api/inboundLines";
import { useClientRealm } from "@/lib/api/session";
import { workHref, type FirstWork } from "@/lib/firstAgent";

import { ScriptSummary } from "../../campaigns/CampaignWorkspace";

/** The work's saved script, from the read its own page makes. */
function useWorkScript(work: FirstWork) {
  const { session } = useClientRealm();
  const line = useInboundLine(session, work.kind === "line" ? work.id : "", work.kind === "line");
  const campaign = useCampaignWorkspace(session, work.kind === "campaign" ? work.id : "", work.kind === "campaign");
  return (work.kind === "line" ? line.data?.script : campaign.data?.script) ?? null;
}

/**
 * EVERYTHING IT SAYS, behind one line. The script is what the owner's answers became, and the
 * first run used to end without showing any of it (founder, 24 Dec 2026).
 */
export function EverythingItSays({ work, open = false }: { work: FirstWork; open?: boolean }) {
  const script = useWorkScript(work);
  if (script === null) return null;
  return (
    <Disclosure variant="inline" headingLevel={3} title="Everything it says" defaultOpen={open}>
      <ScriptSummary script={script} direction={work.kind === "campaign" ? "outbound" : "both"} />
    </Disclosure>
  );
}

/**
 * TRY IT BY TYPING: the owner types as the person on the call and the agent answers with this
 * very script. It stands on this step while no test call can be placed, so the first run ends
 * with the agent answering and not with a phone that cannot ring.
 */
export function TypeToIt({ agent, work }: { agent: Agent; work: FirstWork }) {
  const { session, href } = useClientRealm();
  const [rehearsal, setRehearsal] = useState<Rehearsal>(EMPTY_REHEARSAL);
  const access = useActAccess(session, "leads:dispatch", "billing.ai_assist", "try this agent");
  return (
    <section aria-label={`Type to ${agent.name}`} className="space-y-4">
      <RehearsePanel
        session={session}
        holder={{ kind: work.kind, id: work.id }}
        rehearsal={rehearsal}
        onChange={setRehearsal}
        canWrite={access.allowed}
        refusal={access.reason ?? undefined}
      />
      <Link href={href(workHref(session.orgSlug, work))} className={SECONDARY_BUTTON}>
        <PencilLine aria-hidden className="h-4 w-4" />
        Change what it says
      </Link>
    </section>
  );
}
