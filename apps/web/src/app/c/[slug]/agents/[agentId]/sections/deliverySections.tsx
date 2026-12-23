"use client";

/**
 * VOICE and CALL HANDLING — the two sections built on `GET /v1/agents/{id}/pending`.
 *
 * Each reads the same cached query; a failed read is one refusal per section, never a zero
 * and never an empty picker.
 */

import type { ReactNode } from "react";

import { PageColumns, Panel, PanelSections } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ProblemNotice, Skeleton } from "@/components/ui";
import { SettingRows } from "@/components/console/settingRow";
import type { Agent } from "@/lib/api/agents";
import { pauseLabel, sourceLabel, useAgentCallHandling } from "@/lib/api/callHandling";
import { usePendingChanges } from "@/lib/api/publishing";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { AgentCallHandlingRows } from "../../panels/callHandling";
import { CallerContinuity } from "../../panels/callerContinuity";
import { BackgroundSound, CallCapChoice, VoiceChoice } from "../../panels/delivery";
import { Handover } from "../../panels/handover";
import { VoiceNow, WorstCaseCost } from "../../panels/publishing";
import { ClientVoiceTuning } from "../../panels/voiceTuning";
import { AgentVoiceNotes } from "../../panels/voiceNotes";

function usePending(agentId: string) {
  const session = useClientSession();
  return usePendingChanges(session, agentId);
}

/** The voices on the left; beside them how the chosen one sounds, and `children` (its languages). */
export function VoiceSection({ agent, children }: { agent: Agent; children: ReactNode }) {
  const pending = usePending(agent.id);
  const { session, href } = useClientRealm();
  if (!pending.data) {
    return (
      <PageColumns side={children}>
        <Panel>
          {pending.isLoading ? (
            <Skeleton rows={4} />
          ) : (
            <ProblemNotice
              what="Its voice did not load."
              error={pending.error ?? new Error("Nothing came back.")}
              onRetry={() => void pending.refetch()}
            />
          )}
        </Panel>
      </PageColumns>
    );
  }
  return (
    <PageColumns
      side={
        <>
          <ClientVoiceTuning agentId={agent.id} voiceId={agent.engine_voice_id ?? null} />
          <Panel className="empty:hidden">
            <BackgroundSound agentId={agent.id} />
          </Panel>
          <AgentVoiceNotes agentId={agent.id} />
          {children}
        </>
      }
    >
      <Section panel headingLevel={3} title="Voice">
        <PanelSections>
          <div>
            <ReadAgainFailed className="pb-3" what="Its voice did not load again." read={pending} />
            <SettingRows>
              <VoiceNow
                state={pending.data}
                published={agent.published}
                creditHref={href(`/c/${session.orgSlug}/billing`)}
              />
            </SettingRows>
          </div>
          <VoiceChoice agentId={agent.id} state={pending.data} />
        </PanelSections>
      </Section>
    </PageColumns>
  );
}

export function CallHandlingSection({
  agent,
  anchor,
  foot,
}: {
  agent: Agent;
  anchor: string;
  /** A last line inside the panel: where what is set for the whole business is changed. */
  foot?: ReactNode;
}) {
  const pending = usePending(agent.id);
  const session = useClientSession();
  const handling = useAgentCallHandling(session, agent.id);
  const unread = handling.error ? "could not be read" : "still loading";
  useCopilotSurface({
    route: "/c/{slug}/agents/{id}",
    title: "Agent: call handling",
    realm: "client",
    fields: [],
    facts: [
      { key: "agent_id", label: "Agent id", value: agent.id },
      {
        key: "call_cap_s",
        label: "Longest one call may run (seconds)",
        value: pending.data ? String(pending.data.effective_call_cap_s) : pending.error ? "could not be read" : "still loading",
      },
      {
        key: "worst_case_call_cost_inr",
        label: "Most one call can cost (INR)",
        value: pending.data ? (pending.data.worst_case_call_cost_inr ?? "no limit set") : "not loaded",
      },
      { key: "caller_memory", label: "Remembers callers between calls", value: agent.caller_memory_enabled ? "yes" : "no" },
      { key: "caller_has_screen", label: "Guides callers through their screen", value: agent.caller_has_screen ? "yes" : "no" },
      {
        key: "pause_before_reply",
        label: "Pause before the agent replies",
        value: handling.data
          ? `${pauseLabel(handling.data.turn_silence_ms_effective)}, ${sourceLabel(handling.data.turn_silence_source).toLowerCase()}`
          : unread,
      },
      {
        key: "hang_up_when_finished",
        label: "Hangs up when the conversation ends",
        value: handling.data
          ? `${handling.data.end_call_on_finish_effective ? "yes" : "no, the call stays connected and charged until the caller hangs up"}, ${sourceLabel(handling.data.end_call_on_finish_source).toLowerCase()}`
          : unread,
      },
      {
        key: "waits_for_hello",
        label: "Waits for the first words of the person who picks up before speaking",
        value: handling.data ? (handling.data.opening_waits_for_caller ? "yes" : "no") : unread,
      },
    ],
    apply: noFill,
  });
  return (
    <>
      <div id={anchor} className="scroll-mt-24">
        <Section
          panel
          headingLevel={3}
          title="How it handles calls"
          description="Call length, pauses, handing over, memory."
        >
          {/* One list: the call-handling rows continue the call-limit rows. */}
          <div className="-mb-2 divide-y divide-line">
            {pending.isLoading ? (
              <div className="pb-2">
                <Skeleton rows={2} />
              </div>
            ) : !pending.data ? (
              <ProblemNotice
                what="The longest call and its cost did not load."
                error={pending.error ?? new Error("Its longest call did not load.")}
                onRetry={() => void pending.refetch()}
              />
            ) : (
              <>
                <ReadAgainFailed className="pb-3" what="The longest call and its cost did not load again." read={pending} />
                <SettingRows>
                  <CallCapChoice agentId={agent.id} state={pending.data} />
                  <WorstCaseCost state={pending.data} />
                </SettingRows>
              </>
            )}
            <AgentCallHandlingRows agentId={agent.id} agentName={agent.name} />
          </div>
          {foot && <div className="mt-2 border-t border-line pt-3">{foot}</div>}
        </Section>
      </div>
      <Handover agent={agent} />
      <CallerContinuity agent={agent} />
    </>
  );
}
