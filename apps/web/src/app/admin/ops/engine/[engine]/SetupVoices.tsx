"use client";

import { useState } from "react";

import { sentenceCase } from "@/components/admin/kit";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import {
  FIELD,
  FIELD_LABEL,
  ProblemNotice,
  Skeleton,
  ToggleSwitch,
  formatCount,
  formatCountOf,
} from "@/components/ui";
import { VoicePreviewButton } from "@/components/voicePreviewButton";
import { adminSession } from "@/lib/api/admin";
import {
  setupPath,
  useOfferSetupVoice,
  useRefreshSetupVoices,
  useSetupVoices,
  type SetupVoice,
  type SetupVoices as Voices,
} from "@/lib/api/engineSetup";
import type { EngineName } from "@/lib/api/engineSwitch";

/**
 * The Clear voices clients may choose on this engine, one language at a time: the whole list
 * is hundreds of voices, and the job is "a good voice for each language our agents speak".
 */
export function SetupVoices({ engine }: { engine: EngineName }) {
  const query = useSetupVoices(engine);
  const refresh = useRefreshSetupVoices(engine);
  const feedback = useActionFeedback(refresh, { errorDisplay: "inline" });
  if (query.error !== null) {
    return <ProblemNotice error={query.error} what="We could not load its voices" onRetry={() => void query.refetch()} />;
  }
  if (!query.data) return <Skeleton rows={4} label="Reading the voices" />;
  const empty = query.data.voices.length === 0;
  return (
    <div className="space-y-4">
      {empty ? (
        <p className="text-body text-ink-muted">Its voices have not been read yet.</p>
      ) : (
        <VoicesByLanguage engine={engine} voices={query.data} />
      )}
      {refresh.error !== null && (
        <ProblemNotice error={refresh.error} what="The list was not read" />
      )}
      <ActionButton
        variant={empty ? "primary-sm" : "secondary-sm"}
        status={feedback.status}
        pendingLabel="Reading…"
        successLabel="Up to date"
        onClick={() => feedback.run()}
      >
        {empty ? "Get its voices" : "Read the list again"}
      </ActionButton>
    </div>
  );
}

function speaks(voice: SetupVoice, language: string): boolean {
  return voice.language === null || voice.language === language;
}

/** Voices shown for a language before "Show all". */
const FIRST_SHOWN = 8;

function VoicesByLanguage({ engine, voices }: { engine: EngineName; voices: Voices }) {
  const onOffer = (tag: string) =>
    voices.voices.filter((voice) => voice.offered && speaks(voice, tag)).length;
  // The first language nobody can be answered in yet, else the first of ours.
  const [language, setLanguage] = useState(
    () =>
      (voices.languages.find(({ tag }) => onOffer(tag) === 0) ?? voices.languages[0])?.tag ?? "",
  );
  const [all, setAll] = useState(false);
  // One that speaks every language comes after the ones recorded for this language.
  const shown = voices.voices
    .filter((voice) => speaks(voice, language))
    .sort((a, b) => Number(a.language === null) - Number(b.language === null));
  const name = voices.languages.find(({ tag }) => tag === language)?.name ?? language;
  return (
    <div className="space-y-3">
      <label className="block max-w-xs">
        <span className={FIELD_LABEL}>Language</span>
        <select
          className={FIELD}
          value={language}
          onChange={(event) => {
            setLanguage(event.target.value);
            setAll(false);
          }}
        >
          {voices.languages.map(({ tag, name: label }) => {
            const on = onOffer(tag);
            return (
              <option key={tag} value={tag}>
                {label} ({on === 0 ? "none on offer" : `${formatCount(on)} on offer`})
              </option>
            );
          })}
        </select>
      </label>
      {shown.length === 0 ? (
        <p className="text-body text-ink-muted">It has no {name} voice.</p>
      ) : (
        <>
          <p className="text-meta text-ink-muted">
            {formatCountOf(shown.length, "voice")}. Clients choose from the ones switched on.
          </p>
          <ul aria-label={`${name} voices`} className="divide-y divide-line border-y border-line">
            {(all ? shown : shown.slice(0, FIRST_SHOWN)).map((voice) => (
              <VoiceRow
                key={voice.voice_id}
                engine={engine}
                voice={voice}
                sample={voices.samples ? `${setupPath(engine, "voices/sample")}?language=${language}` : null}
              />
            ))}
          </ul>
          {!all && shown.length > FIRST_SHOWN && (
            <button type="button" className={TEXT_ACTION} onClick={() => setAll(true)}>
              Show all {formatCount(shown.length)}
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** One voice with its own save, so switching one greys and answers on that row alone. */
function VoiceRow({
  engine,
  voice,
  sample,
}: {
  engine: EngineName;
  voice: SetupVoice;
  /** Where its sample is read, or null when this engine has none. */
  sample: string | null;
}) {
  const offer = useOfferSetupVoice(engine);
  const feedback = useActionFeedback(offer, { errorDisplay: "inline" });
  const about = [voice.gender, voice.language === null ? "speaks every language" : null]
    .filter(Boolean)
    .join(", ");
  return (
    <li className="space-y-2 py-2.5">
      <div className="flex items-center gap-3">
        <ToggleSwitch
          className="min-w-0 flex-1"
          label={voice.label}
          hint={about ? sentenceCase(about) : undefined}
          checked={offer.isPending ? offer.variables.offered : voice.offered}
          status={feedback.status}
          onChange={(offered) => offer.mutate({ voiceId: voice.voice_id, offered })}
        />
        {sample !== null && (
          <VoicePreviewButton
            compact
            session={adminSession()}
            path={sample}
            voiceId={voice.voice_id}
            label={voice.label}
          />
        )}
      </div>
      {offer.error !== null && (
        <ProblemNotice error={offer.error} what="The voice was not changed" />
      )}
    </li>
  );
}
