"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { PhoneIncoming, PhoneOutgoing } from "lucide-react";

import { ActionButton, useActionFeedback, useOnePress } from "@/components/arc/feedback";
import { ProblemNotice, SECONDARY_BUTTON } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { useCreateInboundLine, useInboundLines } from "@/lib/api/inboundLines";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { useMadeRow } from "@/lib/useMadeRow";

import { AGENT_PARAM } from "../../campaigns/NewCampaignScreen";

/**
 * GIVE IT A JOB (founder, 16 Nov 2026). An agent is staff with no script of its own: what a
 * call says is written on an Inbound line or a campaign, in this agent's voice. So the end of
 * making an agent is one of those two, made with it:
 *
 * - **New Inbound line** makes a draft line in its voice at once and opens it (the line
 *   names itself, as the Inbound list's New line does);
 * - **New campaign** opens a new draft campaign with it as the agent (`?agent=`).
 */
export function GiveItAJob({
  agentId,
  slug,
  first = true,
}: {
  agentId: string;
  slug: string;
  /** Whether this is the screen's main action; false when something else comes before it. */
  first?: boolean;
}) {
  const session = useClientSession();
  const { href } = useClientRealm();
  const router = useRouter();
  const createLine = useCreateInboundLine(session);
  const lineFeedback = useActionFeedback(createLine, { errorDisplay: "inline" });
  const write = useWriteAccess(session, "org:manage", "give this agent a job");
  const onePress = useOnePress();
  const open = (line: { id: string }) => router.push(href(`/c/${slug}/inbound/${line.id}`));
  const sending = useMadeRow(createLine.error, useInboundLines(session).data, (line) => line.agent_id === agentId, open);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        <ActionButton
          variant={first ? "primary" : "secondary"}
          status={lineFeedback.status}
          pendingLabel="Making the line…"
          successLabel="Made"
          disabled={!write.allowed}
          title={write.reason ?? undefined}
          onClick={() =>
            onePress((release) => {
              sending();
              createLine.mutate({ agent_id: agentId }, { onSuccess: open, onError: release });
            })
          }
        >
          <PhoneIncoming aria-hidden className="h-4 w-4" />
          New Inbound line
        </ActionButton>
        <Link href={href(`/c/${slug}/campaigns/new?${AGENT_PARAM}=${agentId}`)} className={SECONDARY_BUTTON}>
          <PhoneOutgoing aria-hidden className="h-4 w-4" />
          New campaign
        </Link>
      </div>
      {createLine.error ? <ProblemNotice error={createLine.error} /> : null}
    </div>
  );
}
