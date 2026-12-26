"use client";

/**
 * VOICE — how it sounds, as two cards (founder, 26 Dec 2026): the voice callers hear, with the
 * voices to choose from behind Change voice, and under it one sentence each for its speed, loudness
 * and emotion, the background sound, the languages it speaks and what it was taught.
 *
 * The languages are shown here and changed in Settings, What it is: a main-language change rewrites
 * the opening notices through it (`AgentIdentity`'s offer, D-838). A second language control here
 * would be two writers of one field.
 */

import Link from "next/link";
import { Languages } from "lucide-react";
import { languageLabel } from "@/lib/languageNames";

import { OneEditorOpen } from "@/components/callHandlingRows";
import { SentenceRow } from "@/components/callSentence";
import { TEXT_ACTION } from "@/components/console/section";
import type { Agent } from "@/lib/api/agents";
import { useClientRealm } from "@/lib/api/session";

import { languagesSaid } from "../../AgentIdentity";
import { BackgroundSound } from "../../panels/delivery";
import { AgentVoiceNotes } from "../../panels/voiceNotes";
import { ClientVoiceTuning } from "../../panels/voiceTuning";
import { RowCards, SentenceCard } from "./agentRows";
import { VoiceSection } from "./deliverySections";
import { WHAT_IT_IS_ANCHOR } from "./agentSections";

export function VoiceTab({ agent, slug }: { agent: Agent; slug: string }) {
  const { href } = useClientRealm();
  const also = agent.reply_languages.slice(1).map(languageLabel);
  return (
    <RowCards>
      <VoiceSection agent={agent} />
      <OneEditorOpen>
        <SentenceCard title="How it sounds">
          <ClientVoiceTuning agentId={agent.id} voiceId={agent.engine_voice_id ?? null} />
          <BackgroundSound agentId={agent.id} />
          <SentenceRow
            icon={Languages}
            place="green"
            plain
            end={
              <Link href={`${href(`/c/${slug}/agents/${agent.id}?section=settings`)}#${WHAT_IT_IS_ANCHOR}`} scroll={false} className={`${TEXT_ACTION} mx-0 -mr-2`}>
                Change<span className="sr-only">: its languages</span>
              </Link>
            }
          >
            Speaks <span className="font-semibold">{languageLabel(agent.language_primary)}</span> and{also.length ? " also" : ""}{" "}
            <span className="font-semibold">{also.length ? languagesSaid(also) : "no other language"}</span>
          </SentenceRow>
          <AgentVoiceNotes agentId={agent.id} />
        </SentenceCard>
      </OneEditorOpen>
    </RowCards>
  );
}
