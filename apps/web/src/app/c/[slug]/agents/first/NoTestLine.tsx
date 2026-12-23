"use client";

import { ArrowRight } from "lucide-react";

import type { Agent } from "@/lib/api/agents";
import type { FirstWork } from "@/lib/firstAgent";

import { AgentSays } from "./AgentSays";
import { MeetSheet } from "./MeetSheet";
import { HowTheCallGoes } from "./SaysAndTry";
import { TypeToIt, type TypedTalk } from "./TypeToIt";

/**
 * NO TEST LINE: the agent is met by typing. It says its first words and answers what callers ask,
 * with the path of its call beside it, so the first run ends with the agent answering and not with a
 * phone that cannot ring. Why it cannot ring is said once, quietly, and Continue goes on.
 */
export function NoTestLine({
  agent,
  work,
  talk,
  detail,
  onBack,
  onSkip,
}: {
  agent: Agent;
  work: FirstWork;
  talk: TypedTalk;
  /** The server's own reason. */
  detail: string | null | undefined;
  onBack: () => void;
  onSkip: () => void;
}) {
  return (
    <MeetSheet
      title={`Meet ${agent.name}`}
      hint="It is ready to talk. Ask it what a caller would."
      onBack={onBack}
      asForm={false}
      primary={
        <>
          Continue
          <ArrowRight aria-hidden className="h-4 w-4" />
        </>
      }
      onSubmit={onSkip}
      sideLabel={`Talk to ${agent.name}`}
      side={
        <div className="space-y-5">
          <AgentSays agent={agent} work={work} />
          <TypeToIt agent={agent} talk={talk} />
        </div>
      }
    >
      <HowTheCallGoes work={work} lang={agent.language_primary} />
      <p className="text-meta text-ink-muted">{detail ?? "Phone test calls are not switched on yet."}</p>
    </MeetSheet>
  );
}
