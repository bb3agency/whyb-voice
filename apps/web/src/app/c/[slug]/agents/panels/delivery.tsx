"use client";

/**
 * HOW THE AGENT SOUNDS, AND HOW LONG ONE CALL MAY RUN — the two settings D-586 put in the
 * account's own hands, as controls. The state they change (`panels/publishing.tsx`) is a
 * read; these are the decision.
 *
 * ## Both apply to the NEXT call, and the copy says so
 *
 * What a client must be told is the one thing a save cannot decide: a call already in
 * progress finishes as it started. "Applies immediately" without that sentence is how
 * somebody comes to believe a shorter cap cuts off the call they are listening to.
 *
 * ## Nothing here composes a refusal of its own
 *
 * A voice that cannot be chosen carries the server's own sentence; a cap outside the range is
 * refused with `call_cap_out_of_range` and the bounds come from `GET /v1/agents/lanes`. A
 * vendor refusal on the re-publish arrives as a `dependency` problem with NOTHING saved, and
 * `ProblemNotice` says so in the server's words.
 *
 * No permission gate: `agents:write` is held by `owner` and `staff`, every role that can
 * open this screen, so the server's 403 rendered by `ProblemNotice` is the enforcement.
 */

import { useState } from "react";
import { Volume2 } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { NumberField } from "@/components/arc/number-field";
import {
  CALL_HANDLING_EDITOR,
  DefaultLine,
  EditableSetting,
  RowEditor,
  useRowChange,
  useRowEditor,
} from "@/components/callHandlingRows";
import { AgentVoiceRows, SOUND_SAMPLE_NOTE } from "@/components/callHandlingVoiceRows";
import { RowInfo, SentenceRow } from "@/components/callSentence";
import { Panel } from "@/components/console/panel";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { PRIMARY_BUTTON_SM, ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCallCap } from "@/components/ui";
import { SilentDisc, VoiceDisc, voiceLight } from "@/components/voiceDisc";
import { useVoiceClip } from "@/components/voicePreviewButton";
import type { Agent } from "@/lib/api/agents";
import {
  callsFollow,
  othersWithOwn,
  useAgentCallHandling,
  useOrganizationCallHandling,
  useSaveCallHandling,
} from "@/lib/api/callHandling";
import type { Session } from "@/lib/api/client";
import { clientCatalogueAudience, useEngineCatalogue, useHeldVoiceRead, type EngineCatalogueVoice } from "@/lib/api/engineCatalogue";
import { useWriteAccess } from "@/lib/api/hooks";
import { useLanes, useSetMyCallCap, type PendingState } from "@/lib/api/publishing";
import { useClientSession } from "@/lib/api/session";
import { CLIENT_PREVIEW_PATH } from "@/lib/api/voicePreview";
import type { LightName } from "@/lib/light/palettes";
import { unspokenNote, voiceFacts } from "@/lib/voiceShelf";

import { useRowSurface } from "../rowSurface";
import { VoiceNow } from "./publishing";
import { VoicePicker } from "./VoicePicker";

/**
 * THE VOICE: what callers hear, to be played, and Change, which opens the voices in a drawer
 * (`VoicePicker`) whose save closes it.
 */
export function VoiceChoice({ agent, state, creditHref }: { agent: Agent; state: PendingState; creditHref: string }) {
  const session = useClientSession();
  const agentId = agent.id;
  const catalogue = useEngineCatalogue(session);
  const write = useWriteAccess(session, "org:manage", "choose this agent's voice");
  const mayChoose = write.unknown || write.reason === null;
  const voiceId = agent.engine_voice_id ?? null;
  const held = useHeldVoiceRead(session, clientCatalogueAudience(session), agentId, voiceId, catalogue.data);
  const saved = held.voice ?? catalogue.data?.voices.find((entry) => entry.voice_id === voiceId) ?? null;
  const toChoose = voiceId === null || held.unnamed;
  const [open, setOpen] = useState(false);
  // The voice the title names: the one on calls, which a choice not published yet is not.
  const liveId = state.voice?.live?.voice_id ?? null;
  const heard = (liveId !== null ? catalogue.data?.voices.find((entry) => entry.voice_id === liveId) : null) ?? saved;
  const warning = saved
    ? [saved.standing === "offered" ? null : saved.reason, unspokenNote(saved, agent.language_primary)].filter(Boolean).join(" ") || null
    : held.unnamed
      ? `This agent's voice is no longer on the list.${mayChoose ? " Pick another." : ""}`
      : voiceId === null && catalogue.data
        ? `It needs a voice before it can take or make calls.${mayChoose ? " Pick one." : ""}`
        : null;

  // THE VOICE SECTION, DECLARED TO THE ASSISTANT: which voice callers hear. The choice itself
  // is made on the cards; nothing changes until the owner saves it.
  useRowSurface({
    route: "/c/{slug}/agents/{id}",
    title: "Agent: voice",
    realm: "client",
    fields: [],
    facts: [
      { key: "voice_now", label: "What callers hear now", value: state.voice.headline },
      {
        key: "state",
        label: "What is on screen",
        value: catalogue.data ? "the voices have loaded" : catalogue.error ? "the voices failed to load" : "still loading",
      },
    ],
    unsaved: false,
    apply: () => undefined,
  });

  return (
    <Panel>
      <VoiceNow
        state={state}
        published={agent.published}
        creditHref={creditHref}
        warning={warning}
        facts={heard ? voiceFacts(heard) : null}
        lead={
          heard ? (
            <HeardVoice
              key={heard.voice_id}
              session={session}
              voice={heard}
              light={voiceLight(heard, catalogue.data?.voices ?? [])}
              language={agent.language_primary}
            />
          ) : null
        }
        action={
          <button
            type="button"
            aria-haspopup="dialog"
            className={toChoose && mayChoose ? PRIMARY_BUTTON_SM : SECONDARY_BUTTON_SM}
            onClick={() => setOpen(true)}
          >
            {!mayChoose ? "See voices" : toChoose ? "Choose" : "Change"}
            {mayChoose ? <> <span className="sr-only">the voice</span></> : null}
          </button>
        }
      />
      <VoicePicker
        open={open}
        onClose={() => setOpen(false)}
        session={session}
        agent={agent}
        held={held.voice}
        lockReason={write.unknown ? null : write.reason}
      />
    </Panel>
  );
}

/** The voice on the card, played in the agent's own language. */
function HeardVoice({
  session,
  voice,
  light,
  language,
}: {
  session: Session;
  voice: EngineCatalogueVoice;
  light: LightName;
  language: Agent["language_primary"];
}) {
  const clip = useVoiceClip(session, CLIENT_PREVIEW_PATH, voice.voice_id, language);
  return (
    <>
      {voice.preview_available ? <VoiceDisc clip={clip} light={light} label={voice.label} /> : <SilentDisc light={light} />}
      {clip.sound}
      {clip.failure ? (
        <p role="status" className="order-last basis-full text-meta text-warn">
          {clip.failure}
        </p>
      ) : null}
    </>
  );
}

/**
 * THE BACKGROUND SOUND, IN THE VOICE SECTION (W10.4): it is part of how the agent sounds, so
 * it sits beside the voice rather than among the call rules. Same read and same save as the
 * call-handling rows (`useAgentCallHandling`, `useSaveCallHandling`), with its own
 * "Just this agent" / "All my agents" choice. There is no clip of the sound to play: it is
 * mixed in on the call, and the row says so rather than playing something else.
 */
export function BackgroundSound({ agentId }: { agentId: string }) {
  const session = useClientSession();
  const state = useAgentCallHandling(session, agentId);
  const write = useWriteAccess(session, "org:manage", "change this agent's background sound");
  const account = useOrganizationCallHandling(session, { enabled: write.allowed });
  const save = useSaveCallHandling(session, agentId);
  const feedback = useActionFeedback(save, {
    errorDisplay: "inline",
    successToast: (_data, variables) =>
      variables.scope === "all" ? "Saved for all your agents" : null,
  });
  if (!state.data) {
    return (
      <SentenceRow icon={Volume2} place="sea" plain>
        {state.isLoading ? (
          <Skeleton rows={1} />
        ) : (
          <ProblemNotice
            what="Its background sound did not load."
            error={state.error ?? new Error("Nothing came back.")}
            onRetry={() => void state.refetch()}
          />
        )}
      </SentenceRow>
    );
  }
  if (!callsFollow(state.data.bounds, "background_sound")) return null;
  const others = write.allowed && account.data ? othersWithOwn(account.data, agentId) : null;
  return (
    <SentenceRow icon={Volume2} place="sea">
      <ReadAgainFailed what="Its background sound did not load again." read={state} />
      Background sound is{" "}
      <AgentVoiceRows
        idPrefix={`agent-${agentId}`}
        rows={["sound"]}
        data={state.data}
        canChange={write.allowed}
        status={feedback.status}
        error={save.error}
        others={others ?? undefined}
        onSave={(changes, done, scope) => save.mutate({ scope, changes }, { onSuccess: done })}
      />
      <RowInfo about="the background sound">
        <p>A quiet office sound behind the agent&apos;s voice, so the call sounds like it comes from a busy front desk.</p>
        <p>{SOUND_SAMPLE_NOTE}</p>
      </RowInfo>
    </SentenceRow>
  );
}

/** The longest one call may run, as one row: the limit in force, and an inline edit. */
export function CallCapChoice({ agentId, state }: { agentId: string; state: PendingState }) {
  const session = useClientSession();
  const lanes = useLanes(session);
  const save = useSetMyCallCap(session, agentId);
  // The row says "Saved" once its form has closed.
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const ours = lanes.data ? toMinutes(lanes.data.call_cap_default_s) : null;
  // Asked in minutes, whatever the row says; the server keeps seconds. It opens on the limit in
  // force, which is ours while the agent has none of its own.
  const editor = useRowEditor(
    () => ({ standard: state.call_cap_is_platform_default, minutes: toMinutes(state.effective_call_cap_s) }),
    save.error,
  );
  const { editing, form, setForm, close } = editor;
  const next = form.standard ? null : Math.round(form.minutes * 60);
  const changed =
    editing &&
    (form.standard !== state.call_cap_is_platform_default ||
      (next !== null && next !== state.effective_call_cap_s));
  useRowChange(editor, changed);

  return (
    <EditableSetting
        name="Longest one call may run"
        hint={state.call_cap_is_platform_default ? undefined : "Just this agent"}
        info={
          <p>
            A safety limit. It never changes what the agent says. Ours
            is {lanes.data ? formatCallCap(lanes.data.call_cap_default_s) : "used unless you set one"}.
          </p>
        }
        value={formatCallCap(state.effective_call_cap_s)}
        canChange
        editing={editing}
        changed={changed}
        status={saveFeedback.status}
        onOpen={editor.open}
        onClose={close}
      >
        <RowEditor
          label="Set limit"
          changed={changed}
          status={saveFeedback.status}
          refusal={editor.refusal}
          onCancel={close}
          onSave={() => {
            if (!save.isPending && changed) save.mutate({ max_call_duration_s: next }, { onSuccess: close });
          }}
        >
          <div className={CALL_HANDLING_EDITOR}>
            {/* The box keeps the limits it is given: typing past one is pulled back to it and
                said under the box, so an out-of-range number never reaches the server. */}
            <NumberField
              label="Minutes"
              unit="minutes"
              min={Math.ceil(toMinutes(lanes.data?.call_cap_min_s ?? 60))}
              max={lanes.data ? Math.floor(toMinutes(lanes.data.call_cap_max_s)) : undefined}
              step={Number.isInteger(form.minutes) ? 1 : 0.5}
              largeStep={5}
              value={form.minutes}
              onChange={(typed) => setForm((f) => ({ standard: false, minutes: typed ?? f.minutes }))}
            />
            {/* A failed `lanes` read removes this input's bounds, so it says so. */}
            {lanes.isError ? (
              <p className="text-meta text-ink-muted">
                The range did not load. A wrong number is refused on save.
              </p>
            ) : null}
            <DefaultLine
              label={`WHYB Voice default${ours === null ? "" : `: ${minutesWords(ours)}`}`}
              following={form.standard}
              onFollow={() => setForm((f) => ({ standard: true, minutes: ours ?? f.minutes }))}
            />
            <p className="text-meta text-ink-muted">A call in progress is not cut.</p>
          </div>
        </RowEditor>
    </EditableSetting>
  );
}

function toMinutes(seconds: number): number {
  return Math.round((seconds / 60) * 100) / 100;
}

function minutesWords(minutes: number): string {
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}
