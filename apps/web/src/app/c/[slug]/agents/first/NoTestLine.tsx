"use client";

import Link from "next/link";

import { TEXT_ACTION } from "@/components/console/section";
import type { Agent } from "@/lib/api/agents";
import { useClientRealm } from "@/lib/api/session";
import { workHref, type FirstWork } from "@/lib/firstAgent";

import { VoiceRow } from "./AgentSays";
import { MeetStep } from "./MeetStep";
import { HowTheCallGoes } from "./SaysAndTry";
import { TalkCard, type TypedTalk } from "./TypeToIt";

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
  const { session, href } = useClientRealm();
  return (
    <MeetStep
      title={`Meet ${agent.name}`}
      hint="It is ready to talk. Ask it what a caller would."
      onBack={onBack}
      primary="Continue"
      onSubmit={onSkip}
      aside={
        <Link href={href(workHref(session.orgSlug, work))} className={TEXT_ACTION}>
          Change what it says
        </Link>
      }
      side={<TalkCard agent={agent} work={work} talk={talk} />}
    >
      <div>
        <HowTheCallGoes work={work} lang={agent.language_primary} changeable={false} />
        <VoiceRow agent={agent} />
      </div>
      <p className="text-sm leading-5 text-pretty text-ink-muted">{detail ?? "Phone test calls are not switched on yet."}</p>
    </MeetStep>
  );
}
