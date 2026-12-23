"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { AgentMark } from "@/components/console/agentMark";
import { TEXT_ACTION } from "@/components/console/section";
import type { Agent } from "@/lib/api/agents";
import { useClientRealm } from "@/lib/api/session";
import { workHref, type FirstWork } from "@/lib/firstAgent";

import { VoiceLine } from "./AgentTakingShape";
import { FirstWordsButton, FirstWordsSaid, NO_CALL_NOTE, useFirstWordsSound } from "./FirstWordsPlayer";
import { NO_OPENING } from "./OpeningLine";
import { VoiceBars } from "./VoiceBars";

const SPEECH = "w-fit max-w-full rounded-xl rounded-tl-sm px-4 py-3 text-ink";

/** What the agent says stands on white with its corner at the agent's mark. */
export const AGENT_BUBBLE = `${SPEECH} bg-surface ring-1 ring-line`;

/** Indian scripts carry signs above and below the letter, so their lines need more room than Latin's. */
const SPOKEN = "break-words text-[1.125rem] leading-[1.75] xl:text-[1.1875rem]";

/**
 * THE AGENT SAYING ITS FIRST WORDS: its mark, its name and voice, and the opening in a bubble, as
 * the person on the phone gets it. With a voice that can be heard in the page the bubble is a voice
 * note: press it, the line moves for as long as it speaks, and the words being said are in full ink.
 */
export function AgentSays({
  agent,
  work,
  sayWhyNot = false,
  job = null,
  onWhite = false,
}: {
  agent: Agent;
  work: FirstWork;
  /** Say why a Clear voice cannot be heard here; left out where typing to it stands right under. */
  sayWhyNot?: boolean;
  /** What it does, under its name, where nothing else on the screen says so. */
  job?: string | null;
  /** It stands on the white half, so the bubble is tinted instead. */
  onWhite?: boolean;
}) {
  const { session, href } = useClientRealm();
  const sound = useFirstWordsSound(session, agent.id, work.ready ? work : null, work.opening);
  return (
    <div className="min-w-0">
      <AgentHead agent={agent}>
        {job ? <p className="text-meta text-ink-muted">{job}</p> : null}
        <VoiceLine agent={agent} note={null} named />
      </AgentHead>
      <div className={`stage-in mt-3 ${onWhite ? `${SPEECH} bg-brand-soft` : AGENT_BUBBLE}`}>
        {sound.parts.length > 0 ? (
          <p lang={agent.language_primary} className={SPOKEN}>
            <FirstWordsSaid sound={sound} inkAtRest />
          </p>
        ) : work.opening ? (
          <p lang={agent.language_primary} className={SPOKEN}>
            {work.opening}
          </p>
        ) : (
          // The script is saved without one: said as it is, the words the work's page uses.
          <p className="flex flex-wrap items-center gap-x-3 text-body text-ink-muted">
            {NO_OPENING}
            <Link href={href(workHref(session.orgSlug, work))} className={TEXT_ACTION}>
              Write one
            </Link>
          </p>
        )}
        {sound.playable ? (
          <div className="mt-3 flex items-center gap-3">
            <FirstWordsButton sound={sound} />
            <VoiceBars live={sound.playing} className="h-6 flex-1" />
          </div>
        ) : null}
      </div>
      {sound.playable ? <p className="mt-2 text-meta text-ink-muted">{NO_CALL_NOTE}</p> : null}
      {sayWhyNot && sound.unavailable ? <p className="mt-2 text-meta text-ink-muted">{sound.unavailable}</p> : null}
      {sound.failure ? (
        <p role="status" className="mt-2 text-meta text-warn">
          {sound.failure}
        </p>
      ) : null}
      {sound.audio}
    </div>
  );
}

/** Its mark and name over whatever is known about it. */
export function AgentHead({ agent, children }: { agent: Agent; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-3">
      <AgentMark id={agent.id} name={agent.name} size="xl" />
      <div className="min-w-0 flex-1">
        <p className="break-words text-heading text-ink">{agent.name}</p>
        {children}
      </div>
    </div>
  );
}
