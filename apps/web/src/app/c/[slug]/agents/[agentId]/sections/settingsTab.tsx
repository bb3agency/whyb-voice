"use client";

/**
 * SETTINGS — how the agent behaves wherever it calls for: how calls are handled, what the
 * agent is, its alerts, how well it thinks and deleting it. Its voice and what it notes are tabs of their own (redesign 28 Nov 2026).
 *
 * Order is by how often each is changed. Call handling (length, pauses, hand-over, memory)
 * is tuned after real calls; the model, who takes a call and what the agent is are set once, so
 * each is one row that says how it stands until it is opened. Delete is
 * foreground, not disclosed, because it is rare but high-consequence (UX-DOCTRINE §3); while
 * the agent is taking calls it cannot be deleted, and the notice carries the one move that
 * changes that.
 *
 * Each panel declares its own copilot surface; the tab's `CopilotSurfaceScope` merges them, so
 * the assistant sees call handling, the model and what the agent is together.
 */

import Link from "next/link";
import { Power, Trash2 } from "lucide-react";

import { FoldPanel } from "@/components/console/foldPanel";
import { PageColumns, PageStack } from "@/components/console/panel";
import { Section, TEXT_ACTION_SM } from "@/components/console/section";
import { SECONDARY_BUTTON_SM } from "@/components/ui";
import { movesFor } from "@/lib/agentState";
import type { Agent } from "@/lib/api/agents";
import { useWriteAccess } from "@/lib/api/hooks";
import { agentLlmView } from "@/lib/api/llmModels";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { CopilotSurfaceScope } from "@/lib/copilot/registry";

import { AgentIdentity } from "../../AgentIdentity";
import { AgentModel } from "../../AgentModel";
import { CALLING_HOURS_ANCHOR } from "../../../lead-sources/callingHours";
import { CallerScreen } from "../../panels/callerScreen";
import { TEAM_ALERTS_ANCHOR, TeamAlertsPanel } from "../../panels/teamAlerts";
import { WHAT_IT_IS_ANCHOR } from "./agentSections";
import { CallHandlingSection } from "./deliverySections";

/** Where a link to how it handles calls lands. */
export const CALL_HANDLING_ANCHOR = "call-handling";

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
    <CopilotSurfaceScope
      route="/c/{slug}/agents/{id}"
      title={`Agent: settings (${agent.name})`}
      realm="client"
      facts={[{ key: "agent_id", label: "Agent id", value: agent.id }]}
    >
      <PageStack>
        <PageColumns
          side={
            <>
              <div id={TEAM_ALERTS_ANCHOR} className="scroll-mt-24">
                <Section
                  panel
                  headingLevel={3}
                  title={`Alerts from ${agent.name}`}
                  description="When it messages you and your team."
                  info={
                    <p>
                      Who hears: Settings, Alerts. Which calls: each campaign and Inbound line.
                    </p>
                  }
                >
                  <TeamAlertsPanel agent={agent} />
                </Section>
              </div>

              <CallerScreen agent={agent} />

              <FoldPanel
                id="how-it-thinks"
                title="How well it thinks"
                headingLevel={3}
                aside={agentLlmView(agent).label}
                defaultOpen={false}
              >
                <AgentModel agent={agent} slug={slug} />
              </FoldPanel>

              <Section panel headingLevel={3} title="Delete this agent"
                description={
                  canDelete ? "For an agent you no longer need." : "It is taking calls. Switch it off first."
                }
              >
                <button
                  type="button"
                  className={SECONDARY_BUTTON_SM}
                  disabled={!remove.allowed}
                  title={remove.reason ?? undefined}
                  onClick={onDelete}
                >
                  {canDelete ? (
                    <Trash2 aria-hidden className="h-3.5 w-3.5" />
                  ) : (
                    <Power aria-hidden className="h-3.5 w-3.5" />
                  )}
                  {canDelete ? "Delete…" : "Switch off…"}
                </button>
              </Section>
            </>
          }
        >
          {/* The rows, who takes a call, memory, and what it is. */}
          <CallHandlingSection
            agent={agent}
            anchor={CALL_HANDLING_ANCHOR}
            foot={
              <div className="flex flex-wrap items-center gap-x-2 text-meta text-ink-muted">
                <p>Calling hours are set once for your whole business.</p>
                <Link href={href(`/c/${slug}/lead-sources#${CALLING_HOURS_ANCHOR}`)} className={`${TEXT_ACTION_SM} -mx-2 -my-1.5 touch:-my-3`}>
                  Open Lead sources &amp; hours
                </Link>
              </div>
            }
          />
          <FoldPanel
            id={WHAT_IT_IS_ANCHOR}
            title="What it is"
            headingLevel={3}
            hint="Its name, job and languages."
            info={<p>Changing which way its calls go can stop it answering your numbers.</p>}
            defaultOpen={false}
          >
            <AgentIdentity agent={agent} />
          </FoldPanel>
        </PageColumns>
      </PageStack>
    </CopilotSurfaceScope>
  );
}
