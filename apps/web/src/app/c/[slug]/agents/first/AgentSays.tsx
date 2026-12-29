"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { TEXT_ACTION } from "@/components/console/section";
import { AGENT_SAYS, CallCard } from "@/components/onboarding/callCard";
import { VoicePreviewButton } from "@/components/voicePreviewButton";
import type { Agent } from "@/lib/api/agents";
import { useEngineCatalogue } from "@/lib/api/engineCatalogue";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { CLIENT_PREVIEW_PATH } from "@/lib/api/voicePreview";
import { workHref, type FirstWork } from "@/lib/firstAgent";

import { FirstWordsButton, FirstWordsSaid, NO_CALL_NOTE, useFirstWordsSound } from "./FirstWordsPlayer";
import { VoiceBars } from "./VoiceBars";

const NO_OPENING = "No opening line yet.";

/** The agent's own voice, from the voices this account may use. */
function useAgentVoice(agent: Agent) {
  const session = useClientSession();
  const catalogue = useEngineCatalogue(session);
  return catalogue.data?.voices.find((voice) => voice.voice_id === agent.engine_voice_id);
}

/**
 * THE AGENT SAYING ITS FIRST WORDS: its card on the light, with the opening as the person on the
 * phone gets it. "Listen" plays those very words where the voice can be heard in the page, and
 * otherwise the voice's own sample; the sound line moves only while the words are being spoken.
 */
export function AgentSays({
  agent,
  work,
  status = "Ready",
  sayWhyNot = false,
  foot,
  children,
}: {
  agent: Agent;
  work: FirstWork;
  status?: string;
  /** Say why a Clear voice cannot be heard here; left out where typing to it stands right under. */
  sayWhyNot?: boolean;
  foot?: ReactNode;
  /** What follows its first words on the card: the conversation. */
  children?: ReactNode;
}) {
  const { session, href } = useClientRealm();
  const sound = useFirstWordsSound(session, agent.id, work.ready ? work : null, work.opening);
  const voice = useAgentVoice(agent);
  // The saved opening stands in only until the server says what the call really opens with.
  const words = sound.words ?? work.opening;
  return (
    <CallCard
      name={agent.name}
      status={status}
      live
      right={
        sound.playable ? (
          <FirstWordsButton sound={sound} short />
        ) : voice?.preview_available ? (
          <VoicePreviewButton session={session} path={CLIENT_PREVIEW_PATH} voiceId={voice.voice_id} label={voice.label} language={agent.language_primary} />
        ) : null
      }
      strip={<VoiceBars live={sound.playing} flat={!agent.engine_voice_id} bars={60} className="h-10" />}
      foot={foot}
    >
      <div className={`stage-in ${AGENT_SAYS}`}>
        {sound.parts.length > 0 ? (
          <p lang={agent.language_primary}>
            <FirstWordsSaid sound={sound} inkAtRest />
          </p>
        ) : words ? (
          <p lang={agent.language_primary}>{words}</p>
        ) : (
          // The script is saved without one: said as it is, the words the work's page uses.
          <p className="flex flex-wrap items-center gap-x-3 text-ink-muted">
            {NO_OPENING}
            <Link href={href(workHref(session.orgSlug, work))} className={TEXT_ACTION}>
              Write one
            </Link>
          </p>
        )}
      </div>
      {sound.playable ? <p className="self-end text-sm text-ink-muted">{NO_CALL_NOTE}</p> : null}
      {sayWhyNot && sound.unavailable ? <p className="text-sm leading-5 text-pretty text-ink-muted">{sound.unavailable}</p> : null}
      {sound.failure ? (
        <p role="status" className="text-sm leading-5 text-warn">
          {sound.failure}
        </p>
      ) : null}
      {sound.audio}
      {children}
    </CallCard>
  );
}

/** A line of a step's list: what it is at the left, what it is now, and the way to change it. */
export const LIST_ROW = "flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-2 text-base leading-6 text-ink";

/** The voice it speaks in, with the way to another. */
export function VoiceRow({ agent }: { agent: Agent }) {
  const { session, href } = useClientRealm();
  const voice = useAgentVoice(agent);
  const chosen = agent.engine_voice_id !== null && agent.engine_voice_id !== undefined;
  return (
    <div className={LIST_ROW}>
      <span className="grow">Its voice</span>
      <span className="text-ink-muted">
        {voice ? voice.label : chosen ? "Chosen" : "None yet"}
      </span>
      <Link href={href(`/c/${session.orgSlug}/agents/${agent.id}?section=voice`)} className={`${TEXT_ACTION} text-base`}>
        {chosen ? "Change" : "Choose one"}
      </Link>
      {chosen ? null : <span className="basis-full text-sm text-ink-muted">It needs one before it can ring you.</span>}
    </div>
  );
}
