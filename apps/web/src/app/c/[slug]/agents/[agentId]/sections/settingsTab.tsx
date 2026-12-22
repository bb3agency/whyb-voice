"use client";

/**
 * SETTINGS — how the agent behaves wherever it calls for: how calls are handled, what the
 * agent is, its alerts, how well it thinks and deleting it. Its voice and what it notes are tabs of their own (redesign 28 Nov 2026).
 *
 * Order is by how often each is changed. Call handling (length, pauses, hand-over, memory)
 * is tuned after real calls; the model and what the agent is are set once. Delete is
 * foreground, not disclosed, because it is rare but high-consequence (UX-DOCTRINE §3); while
 * the agent is taking calls it cannot be deleted, and the notice carries the one move that
 * changes that.
 *
 * Each panel declares its own copilot surface; the tab's `CopilotSurfaceScope` merges them, so
 * the assistant sees call handling, the model and what the agent is together.
 */

import Link from "next/link";
import { Trash2 } from "lucide-react";

import { PageColumns, PageStack } from "@/components/console/panel";
import { Section, TEXT_ACTION_SM } from "@/components/console/section";
import { SECONDARY_BUTTON_SM } from "@/components/ui";
import { movesFor } from "@/lib/agentState";
import type { Agent } from "@/lib/api/agents";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { CopilotSurfaceScope } from "@/lib/copilot/registry";

import { AgentIdentity } from "../../AgentIdentity";
import { AgentModel } from "../../AgentModel";
import { TEAM_ALERTS_ANCHOR, TeamAlertsPanel } from "../../panels/teamAlerts";
import { WHAT_IT_IS_ANCHOR } from "./agentSections";
import { CallHandlingSection } from "./deliverySections";

/** The anchor a test result's "Open call handling" lands on. */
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

              <Section panel headingLevel={3} title="How well it thinks">
                <AgentModel agent={agent} slug={slug} />
              </Section>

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
                  <Trash2 aria-hidden className="h-3.5 w-3.5" />
                  {canDelete ? "Delete…" : "Switch off…"}
                </button>
              </Section>
            </>
          }
        >
          {/* Five panels: the rows, who takes a call, memory, the caller's screen, and what it is. */}
          <CallHandlingSection
            agent={agent}
            anchor={CALL_HANDLING_ANCHOR}
            foot={
              <p className="text-meta text-ink-muted">
                Calling hours are set once for your whole business.{" "}
                <Link href={href(`/c/${slug}/lead-sources`)} className={TEXT_ACTION_SM}>
                  Open leads and hours
                </Link>
              </p>
            }
          />
          <div id={WHAT_IT_IS_ANCHOR} className="scroll-mt-24">
            <Section
              panel
              headingLevel={3}
              title="What it is"
              description="Its name, job and languages."
              info={<p>Changing which way its calls go can stop it answering your numbers.</p>}
            >
              <AgentIdentity agent={agent} />
            </Section>
          </div>
        </PageColumns>
      </PageStack>
    </CopilotSurfaceScope>
  );
}
