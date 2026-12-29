"use client";

import { ArrowUpFromLine, AudioLines, ChevronDown, RotateCw, Type, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { useId, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FileDrop } from "@/components/fileDrop";
import { MessagePlayer } from "@/components/messagePlayer";
import { ProblemNotice, Skeleton, formatClock, formatCount } from "@/components/ui";
import { useAgents } from "@/lib/api/agents";
import { useEngineCatalogue } from "@/lib/api/engineCatalogue";
import {
  useMakeMessage,
  useUploadMessage,
  type CampaignMessage,
  type PlayedMessage,
  type useCampaignMessage,
} from "@/lib/api/playedMessage";
import { useClientRealm } from "@/lib/api/session";
import { SoundRefused, toPhoneSound } from "@/lib/phoneSound";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { FoldSection, NOT_LOADED, useFoldHidden } from "./FoldSection";
import { MESSAGE_SECTION } from "./campaignSections";

const VoiceChooser = dynamic(() => import("../agents/panels/VoicePicker").then((m) => m.VoiceChooser), { ssr: false });

/** What the picker offers first. Any other sound the browser can open is taken as well. */
const SOUND_FILES = "audio/*,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac";
const KINDS = "MP3, WAV or M4A";

type Props = {
  campaignId: string;
  agentId: string;
  read: ReturnType<typeof useCampaignMessage>;
  canWrite: boolean;
  refusal: string | undefined;
};

/** "24 seconds, Clear 1", or "24 seconds, yours". */
export function messageLine(message: PlayedMessage): string {
  const seconds = message.seconds === null ? null : Math.max(1, Math.round(message.seconds));
  return [
    seconds === null ? null : `${formatCount(seconds)} ${seconds === 1 ? "second" : "seconds"}`,
    message.source === "recording" ? "yours" : message.voice_name,
  ]
    .filter(Boolean)
    .join(", ");
}

const NOT_MADE = "It could not be made. Try again.";

function rowValue(view: CampaignMessage): string {
  if (view.making?.status === "making") return "Being made";
  if (view.making?.status === "failed") return view.making.problem ?? NOT_MADE;
  return view.message ? messageLine(view.message) : "Not made yet";
}

/**
 * THE MESSAGE A CAMPAIGN PLAYS (D-1335): typed for one of our voices to say, or the owner's own
 * recording. The one calls play now stays to be heard while another is made, and stays in use if
 * that one fails.
 */
export function MessageSection({ campaignId, agentId, read, canWrite, refusal }: Props) {
  const view = read.data;
  const failed = view?.making?.status === "failed";
  return (
    <FoldSection
      id={MESSAGE_SECTION}
      title="Message"
      tone="message"
      value={
        view ? (
          <span className={failed ? "text-danger" : undefined}>{rowValue(view)}</span>
        ) : read.error ? (
          NOT_LOADED()
        ) : undefined
      }
      done={view?.message?.status === "ready" && view.making === null}
      // The first thing it needs.
      defaultOpen
    >
      {view ? (
        <Message campaignId={campaignId} agentId={agentId} read={read} view={view} canWrite={canWrite} refusal={refusal} />
      ) : read.error ? (
        <ProblemNotice what="The message did not load." error={read.error} onRetry={() => void read.refetch()} />
      ) : (
        <Skeleton rows={4} label="Loading the message" />
      )}
    </FoldSection>
  );
}

type Source = PlayedMessage["source"];

function Message({ campaignId, agentId, read, view, canWrite, refusal }: Props & { view: CampaignMessage }) {
  const newest = view.making ?? view.message;
  const [picked, setPicked] = useState<Source | null>(null);
  const source = picked ?? newest?.source ?? "typed";
  const hidden = useFoldHidden();
  const held = !canWrite || !view.can_change;
  const own = { campaignId, view, held, refusal };
  return (
    <div className="flex flex-col gap-3.5">
      <SourcePick value={source} onChange={setPicked} />
      {/* Both stay: words typed on one side are there again after a look at the other. */}
      <div hidden={source !== "typed"}>
        <TypeIt {...own} agentId={agentId} />
      </div>
      <div hidden={source !== "recording"}>
        <OwnRecording {...own} />
      </div>
      <Making view={view} />
      {view.message?.audio_url ? (
        <MessagePlayer
          key={view.message.id}
          src={view.message.audio_url}
          seconds={view.message.seconds}
          bars={view.message.bars}
          quiet={hidden}
          onExpired={async () => (await read.refetch()).data?.message?.audio_url ?? null}
        />
      ) : null}
    </div>
  );
}

const SOURCES: { value: Source; label: string; Icon: LucideIcon }[] = [
  { value: "typed", label: "Type it", Icon: Type },
  { value: "recording", label: "Use my recording", Icon: ArrowUpFromLine },
];

const PICK = {
  chosen: "border-brand-strong bg-brand-soft font-semibold text-brand-strong",
  other: "border-line bg-surface text-ink",
} as const;

function SourcePick({ value, onChange }: { value: Source; onChange: (next: Source) => void }) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label="Where the message comes from" className="flex flex-wrap gap-2">
      {SOURCES.map(({ value: source, label, Icon }) => (
        <label
          key={source}
          className={`press inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3.5 py-2 text-body transition-colors duration-(--duration-fast) select-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong touch:min-h-11 ${source === value ? PICK.chosen : PICK.other}`}
        >
          <input type="radio" name={name} checked={source === value} onChange={() => onChange(source)} className="sr-only" />
          <Icon aria-hidden className="size-3.75 shrink-0" />
          {label}
        </label>
      ))}
    </div>
  );
}

/** How the newest one is getting on, over the one calls play until it is ready. */
function Making({ view }: { view: CampaignMessage }) {
  const { making, message } = view;
  if (!making || making.status === "ready") return null;
  if (making.status === "failed") {
    return (
      <p role="alert" className="text-body text-danger">
        {making.problem ?? NOT_MADE}
        {message ? <span className="text-ink-muted"> Calls still play the one below.</span> : null}
      </p>
    );
  }
  return (
    <p role="status" className="flex items-center gap-2.5 text-body text-ink">
      <span aria-hidden className="size-2.5 shrink-0 animate-pulse rounded-full bg-brand motion-reduce:animate-none" />
      {message ? "Being made. Calls play the one below until it is ready." : "Being made."}
    </p>
  );
}

type OwnProps = { campaignId: string; view: CampaignMessage; held: boolean; refusal: string | undefined };

function TypeIt({ campaignId, view, held, refusal, agentId }: OwnProps & { agentId: string }) {
  const { session } = useClientRealm();
  const box = useId();
  const make = useMakeMessage(session, campaignId);
  const feedback = useActionFeedback(make, { errorDisplay: "inline" });
  const saved = [view.making, view.message].find((one) => one?.source === "typed") ?? null;
  const savedText = saved?.text ?? "";
  // Words nobody has touched follow what is saved; ones being typed are left alone.
  const [opened, setOpened] = useState(savedText);
  const [text, setText] = useState(savedText);
  if (savedText !== opened) {
    setOpened(savedText);
    if (text === opened) setText(savedText);
  }
  const words = text.trim();
  useUnsavedGuard(words !== "" && words !== savedText.trim());

  const catalogue = useEngineCatalogue(session);
  const agent = useAgents(session).data?.find((one) => one.id === agentId);
  const offered = (catalogue.data?.voices ?? []).filter((voice) => voice.standing === "offered" && voice.offerable);
  const [chosen, setChosen] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  // The one it was made in, else its agent's own, else the first there is.
  const voiceId =
    chosen ??
    saved?.voice_id ??
    offered.find((voice) => voice.voice_id === agent?.engine_voice_id)?.voice_id ??
    offered[0]?.voice_id ??
    null;
  const voiceName =
    catalogue.data?.voices.find((voice) => voice.voice_id === voiceId)?.label ??
    (voiceId !== null && voiceId === saved?.voice_id ? saved.voice_name : null);

  // Counted as the server counts them: a letter outside the basic plane is one, not two.
  const count = [...words].length;
  const over = count > view.max_chars;
  const making = view.making?.status === "making";
  return (
    <div>
      {view.begins_with ? (
        <p className="mb-2 text-body text-ink-muted [overflow-wrap:anywhere]">
          Starts with: <span className="text-ink">{view.begins_with}</span>
        </p>
      ) : null}
      <label htmlFor={box} className="sr-only">
        What it says
      </label>
      <div className="relative">
        <textarea
          id={box}
          value={text}
          disabled={held}
          title={refusal}
          placeholder="Type what people will hear."
          aria-invalid={over || undefined}
          aria-describedby={`${box}-count`}
          onChange={(e) => setText(e.target.value)}
          className="field-sizing-content block min-h-24.5 w-full resize-none rounded-xl border border-line bg-surface px-3.75 pt-3 pb-8 text-body leading-[1.55] text-ink [overflow-wrap:anywhere] placeholder:text-ink-faint focus:border-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/25 disabled:cursor-not-allowed disabled:bg-surface-muted aria-[invalid=true]:border-danger"
        />
        <span
          id={`${box}-count`}
          className={`pointer-events-none absolute right-3.5 bottom-2 text-meta tabular-nums ${over ? "font-semibold text-danger" : "text-ink-muted"}`}
        >
          {formatCount(count)} of {formatCount(view.max_chars)}
          <span className="sr-only"> letters used</span>
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2.5">
        <span id={`${box}-voice`} className="text-body text-ink-muted">
          Voice
        </span>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-describedby={`${box}-voice`}
          disabled={held}
          title={refusal}
          onClick={() => setChoosing(true)}
          className="press inline-flex min-w-0 items-center gap-2 rounded-[10px] border border-line bg-surface px-3 py-2 text-body text-ink hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:text-ink-faint touch:min-h-11"
        >
          <span className="min-w-0 [overflow-wrap:anywhere]">{voiceName ?? "Choose"}</span>
          <ChevronDown aria-hidden className="size-3.5 shrink-0" />
        </button>
        <ActionButton
          variant={saved ? "secondary" : "primary"}
          className="ml-auto"
          status={feedback.status === "success" ? "idle" : feedback.status}
          pendingLabel="Sending…"
          disabled={held || making || count === 0 || over || voiceId === null}
          title={refusal}
          onClick={() => voiceId !== null && make.mutate({ text: words, voice_id: voiceId })}
        >
          {saved ? <RotateCw aria-hidden className="size-3.75" /> : null}
          {saved ? "Make it again" : "Make it"}
        </ActionButton>
      </div>
      {catalogue.error && !catalogue.data ? (
        <div className="mt-3">
          <ProblemNotice what="The voices did not load." error={catalogue.error} onRetry={() => void catalogue.refetch()} />
        </div>
      ) : null}
      {make.error != null ? (
        <div className="mt-3">
          <ProblemNotice error={make.error} />
        </div>
      ) : null}
      {choosing ? (
        <VoiceChooser
          open
          onClose={() => setChoosing(false)}
          session={session}
          inUse={voiceId}
          speaks={agent?.language_primary ?? ""}
          onUse={setChosen}
        />
      ) : null}
    </div>
  );
}

function refusedWords(refused: SoundRefused, maxSeconds: number): string {
  if (refused.why === "empty") return "There is no sound in that file.";
  if (refused.why === "unreadable") return `That file did not open. Use ${KINDS}.`;
  const longest = `The longest is ${formatClock(maxSeconds)}.`;
  return refused.seconds === null ? `That is too long. ${longest}` : `That is ${formatClock(Math.ceil(refused.seconds))} long. ${longest}`;
}

function OwnRecording({ campaignId, view, held }: OwnProps) {
  const { session } = useClientRealm();
  const send = useUploadMessage(session, campaignId);
  useActionFeedback(send, { errorDisplay: "inline" });
  // The file being opened and sent; the one on the campaign is named by the server.
  const [reading, setReading] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const busy = reading !== null || send.isPending;
  const making = view.making?.status === "making";
  const shut = held || busy || making;
  const saved = [view.making, view.message].find((one) => one?.source === "recording") ?? null;
  const name = reading ?? saved?.file_name ?? (saved ? "Your recording" : null);

  const take = async (file: File | undefined) => {
    if (!file || shut) return;
    setRefused(null);
    send.reset();
    setReading(file.name);
    try {
      const sound = await toPhoneSound(file, view.max_seconds);
      if (sound.size > view.max_upload_bytes) throw new SoundRefused("too_long");
      await send.mutateAsync({ sound, fileName: file.name });
    } catch (error) {
      // What the server refused is `send.error`, said below.
      if (error instanceof SoundRefused) setRefused(refusedWords(error, view.max_seconds));
    } finally {
      setReading(null);
    }
  };

  return (
    <div>
      <FileDrop
        label="Choose a sound file"
        hint={`${KINDS}, up to ${formatClock(view.max_seconds)} long.`}
        accept={SOUND_FILES}
        // What it is gets found out by opening it.
        validate={() => null}
        disabled={shut}
        current={
          name === null
            ? undefined
            : {
                name,
                icon: <AudioLines aria-hidden data-place="evening" className="size-4.75 shrink-0 text-(--place)" />,
                busy: busy ? "Sending…" : null,
              }
        }
        onFiles={(files) => void take(files[0])}
      />
      {refused ? (
        <p role="alert" className="mt-2 text-body text-danger">
          {refused}
        </p>
      ) : null}
      {send.error != null ? (
        <div className="mt-3">
          <ProblemNotice error={send.error} />
        </div>
      ) : null}
    </div>
  );
}
