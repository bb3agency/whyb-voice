"use client";

/**
 * SETTINGS — how the agent behaves wherever it calls for, as three cards (founder, 26 Dec 2026): how
 * calls are handled, what the agent is, and what it does for callers and for your team. After the
 * first, every setting is one sentence whose value or switch is pressed where it stands; what a
 * setting does waits behind its (i), and money, a pause and a refusal never do.
 *
 * Delete is last and plain, because it is rare but high-consequence (UX-DOCTRINE §3); while the
 * agent is taking calls it cannot be deleted, so the line says and does the one move that changes that.
 */

import Link from "next/link";
import { Brain } from "lucide-react";

import { OneEditorOpen } from "@/components/callHandlingRows";
import { OpenUnder, SentenceRow, ValueChip, useOpenRow } from "@/components/callSentence";
import { TEXT_ACTION, TEXT_ACTION_SM } from "@/components/console/section";
import { movesFor } from "@/lib/agentState";
import type { Agent } from "@/lib/api/agents";
import { useWriteAccess } from "@/lib/api/hooks";
import { agentLlmView } from "@/lib/api/llmModels";
import { useClientRealm, useClientSession } from "@/lib/api/session";

import { AgentIdentity } from "../../AgentIdentity";
import { AgentModel } from "../../AgentModel";
import { CALLING_HOURS_ANCHOR } from "../../../lead-sources/callingHours";
import { CallerScreen } from "../../panels/callerScreen";
import { CallerContinuity } from "../../panels/callerContinuity";
import { TeamAlertsPanel } from "../../panels/teamAlerts";
import { RowCards, SentenceCard } from "./agentRows";
import { CALL_HANDLING_ANCHOR, WHAT_IT_IS_ANCHOR } from "./agentSections";
import { CallHandlingSection } from "./deliverySections";

export function SettingsTab({
  agent,
  slug,
  onDelete,
}: {
  agent: Agent;
  slug: string;
  /** Opens the delete question, which on a working agent is switching it off. */
  onDelete: () => void;
}) {
  const { href } = useClientRealm();
  const canDelete = movesFor(agent.status).includes("archive");
  const session = useClientSession();
  const remove = useWriteAccess(session, "org:manage", "delete an agent");
  return (
    <RowCards>
      <CallHandlingSection
        agent={agent}
        anchor={CALL_HANDLING_ANCHOR}
        foot={
          <div className="flex flex-wrap items-center gap-x-2 text-meta text-ink-muted">
            <p>Calling hours are set once for your whole business.</p>
            <Link href={href(`/c/${slug}/lead-sources#${CALLING_HOURS_ANCHOR}`)} className={`${TEXT_ACTION_SM} -mx-2 -my-1.5 touch:-my-3`}>
              Open Sources and hours
            </Link>
          </div>
        }
      />
      <OneEditorOpen>
        <SentenceCard id={WHAT_IT_IS_ANCHOR} title="What it is">
          <AgentIdentity agent={agent} />
          <Thinks agent={agent} slug={slug} />
        </SentenceCard>
      </OneEditorOpen>
      <SentenceCard title="What it does for callers and your team">
        <CallerContinuity agent={agent} />
        <CallerScreen agent={agent} />
        <TeamAlertsPanel agent={agent} />
      </SentenceCard>
      <button
        type="button"
        className={`${TEXT_ACTION} -mx-0 text-ink-muted!`}
        disabled={!remove.allowed}
        title={remove.reason ?? undefined}
        onClick={onDelete}
      >
        {canDelete ? "Delete this agent" : "Switch off to delete this agent"}
      </button>
    </RowCards>
  );
}

/** How well it thinks: the level it is on, which opens the levels to choose from. */
function Thinks({ agent, slug }: { agent: Agent; slug: string }) {
  const [open, setOpen, row] = useOpenRow("how-it-thinks");
  return (
    <SentenceRow ref={row} id="how-it-thinks" icon={Brain} place="evening">
      Thinks at{" "}
      <ValueChip name="How well it thinks" open={open} onPress={() => setOpen(!open)}>
        {agentLlmView(agent).label}
      </ValueChip>
      <OpenUnder open={open} drawn>
        <AgentModel agent={agent} slug={slug} />
      </OpenUnder>
    </SentenceRow>
  );
}
