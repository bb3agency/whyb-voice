"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";

import { AgentMark } from "@/components/console/agentMark";
import { TEXT_ACTION } from "@/components/console/section";
import { VoicePreviewButton } from "@/components/voicePreviewButton";
import type { Agent } from "@/lib/api/agents";
import { useEngineCatalogue } from "@/lib/api/engineCatalogue";
import type { FirstRunDocument, FirstRunJob } from "@/lib/api/firstRun";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { useKnows } from "@/lib/api/teach";
import { CLIENT_PREVIEW_PATH } from "@/lib/api/voicePreview";
import {
  documentLine,
  jobCard,
  jobsTitle,
  languageLabel,
  sortJobs,
  type FirstWork,
  type FirstWorkJob,
  type Piece,
  type PieceId,
} from "@/lib/firstAgent";

import { CallToCome } from "./CallToCome";

/**
 * THE AGENT TAKING SHAPE (D-854, D-855; the call card since 24 Dec 2026): its first call, drawn as
 * the product draws one, with what the owner has given so far in it.
 *
 * Every value is read from the server (the first run, the agent row, the voice list, the
 * script), so it shows what the agent IS, never what a screen said it would be. The one line that is
 * not the owner's, what a caller may ask, comes from the account's own examples and says so. The
 * voice line stands still until the agent has a voice, and moves only while its words are being
 * written.
 *
 * Two shapes. Beside the steps on a wide screen it is the whole card. On a phone it is one
 * line (mark, name, job) that opens into the card, so the step stays the first thing
 * under the thumb. Neither shape counts pieces: the step rail is the one counter on the
 * screen, and the card's progress is its rows ticking as they fill in.
 */
export function AgentTakingShape({
  agent,
  jobs,
  language,
  brief,
  pieces,
  loaded,
  compact = false,
  voiceNote = null,
  voiceNoteFor = null,
  documents = [],
  work = null,
  picked = null,
  picking = false,
  proposed = null,
}: {
  agent: Agent | null;
  jobs: readonly FirstRunJob[];
  language: string | null;
  brief: string | null;
  pieces: readonly Piece[];
  /** False until the reads the pieces come from have answered, so nothing pops on arrival. */
  loaded: boolean;
  compact?: boolean;
  /** Why the build chose this voice when it is not a woman's Studio voice (`voicePickNote`). */
  voiceNote?: string | null;
  /** The voice `voiceNote` is about, by name. */
  voiceNoteFor?: string | null;
  /** The files added on the brief step (D-918). */
  documents?: readonly FirstRunDocument[];
  /** The first work it was given (Phase 3b), whose script says what it says. */
  work?: FirstWork | null;
  /** The job ticked on the first card, before the work it becomes exists. */
  picked?: FirstWorkJob | null;
  /** The step on the screen is the one that asks for the job. */
  picking?: boolean;
  /** The name in the box while the agent is being named. */
  proposed?: string | null;
}) {
  const fresh = useFreshlyDone(pieces, loaded);
  const title = agent?.name ?? (proposed?.trim() || null);
  const job = work ? (sortJobs(jobs)[0] ?? null) : picked;

  const call = (
    <CallToCome
      agentId={agent?.id ?? null}
      name={title}
      language={language ?? agent?.language_primary ?? null}
      places={job === "call_leads"}
      voiced={Boolean(agent?.engine_voice_id)}
      work={work}
    />
  );
  const rows = (
    <>
      <ol className="space-y-4">
        <Row id="voice" title="Voice" pieces={pieces} fresh={fresh}>
          <VoiceLine agent={agent} note={voiceNote} noteFor={voiceNoteFor} />
        </Row>
        <Row id="work" title="Its first work" pieces={pieces} fresh={fresh}>
          {picking && picked === null && !work ? (
            <p className="text-meta text-ink-muted">You pick this here.</p>
          ) : (
            <JobsLine jobs={work ? jobs : picked ? [picked] : []} />
          )}
        </Row>
        <Row id="about" title="What it knows" pieces={pieces} fresh={fresh}>
          <KnowsLine brief={brief} documents={documents} />
        </Row>
      </ol>
      <Announcer pieces={pieces} fresh={fresh} />
    </>
  );

  if (compact) {
    return (
      <details className="group rounded-card border border-line bg-surface">
        <summary className="flex cursor-pointer list-none items-center gap-3 px-(--panel-x) py-3 [&::-webkit-details-marker]:hidden">
          <Monogram id={agent?.id ?? null} name={title} />
          <span className="min-w-0 flex-1">
            <span className="block break-words text-heading text-ink">{title ?? "Your agent"}</span>
            <span className="block text-pretty break-words text-meta text-ink-muted">
              {[jobsTitle(work ? jobs : picked ? [picked] : []), language ? languageLabel(language) : null]
                .filter(Boolean)
                .join(" · ") || "Its first call takes shape here."}
            </span>
          </span>
          <ChevronDown
            aria-hidden
            className="h-4 w-4 shrink-0 text-ink-muted transition-transform duration-(--duration-fast) group-open:rotate-180 motion-reduce:transition-none"
          />
          <span className="sr-only">Show your agent so far</span>
        </summary>
        <div className="space-y-5 border-t border-line bg-brand-soft/50 px-(--panel-x) py-(--panel-y)">
          {call}
          {rows}
        </div>
      </details>
    );
  }

  return (
    <section aria-labelledby="first-agent-card" className="space-y-5">
      <h2 id="first-agent-card" className="text-heading text-ink">
        {title ? `${title}\u2019s first call` : "Your agent\u2019s first call"}
      </h2>
      {call}
      {rows}
    </section>
  );
}

/** The agent's own mark, in its own colour from the moment it exists; its dashed outline before. */
export function Monogram({ id, name }: { id: string | null; name: string | null }) {
  if (name) return <AgentMark id={id} name={name} size="lg" />;
  return (
    <span
      aria-hidden
      className="size-9 shrink-0 rounded-[30%] rounded-bl-[10%] border-[1.5px] border-dashed border-ink/20"
    />
  );
}

function Row({
  id,
  title,
  pieces,
  fresh,
  children,
}: {
  id: PieceId;
  title: string;
  pieces: readonly Piece[];
  fresh: ReadonlySet<PieceId>;
  children: ReactNode;
}) {
  const done = pieces.find((piece) => piece.id === id)?.done === true;
  return (
    <li className="flex gap-3">
      <Tick done={done} pop={fresh.has(id)} />
      <div className="min-w-0 flex-1">
        <h3 className="text-meta font-semibold text-ink">
          <span className="sr-only">{done ? "Done: " : "To do: "}</span>
          {title}
        </h3>
        <div className="mt-0.5">{children}</div>
      </div>
    </li>
  );
}

function Tick({ done, pop }: { done: boolean; pop: boolean }) {
  return (
    <span
      aria-hidden
      className={`relative mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
        done ? `bg-brand-strong text-white ${pop ? "piece-done" : ""}` : "border-[1.5px] border-ink/30 bg-surface"
      }`}
    >
      {done ? <Check className="relative h-3 w-3" strokeWidth={3} /> : null}
    </span>
  );
}

export function VoiceLine({
  agent,
  note,
  noteFor = null,
  named = false,
}: {
  agent: Agent | null;
  note: string | null;
  /** The voice the note is about (the one the build chose, by name): once the owner picks
   *  another, the note no longer describes the voice shown and is not said. */
  noteFor?: string | null;
  /** Say the word "voice" in the line, where nothing above it does. */
  named?: boolean;
}) {
  const session = useClientSession();
  const { href } = useClientRealm();
  const catalogue = useEngineCatalogue(session);
  const voiceId = agent?.engine_voice_id ?? null;
  if (agent === null) return <p className="text-meta text-ink-muted">Chosen with its name.</p>;
  const change = (
    <Link href={href(`/c/${session.orgSlug}/agents/${agent.id}?section=voice`)} className={TEXT_ACTION}>
      {voiceId ? "Change" : "Choose one"}
    </Link>
  );
  if (voiceId === null) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-meta text-ink-muted">No voice yet. It needs one before it can ring you.</p>
        {change}
      </div>
    );
  }
  const voice = catalogue.data?.voices.find((entry) => entry.voice_id === voiceId);
  const label = voice?.label ?? "Chosen";
  const said = !named ? label : voice ? `Voice: ${label}` : "Voice: chosen";
  return (
    <div className="space-y-1">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 break-words text-body text-ink">
          {said}
          {voice ? <span className="text-ink-muted"> · {voice.rung === "studio" ? "Studio" : "Clear"}</span> : null}
        </p>
        <span className="flex items-center gap-3">
          {voice?.preview_available ? (
            <VoicePreviewButton session={session} path={CLIENT_PREVIEW_PATH} voiceId={voiceId} label={label} />
          ) : null}
          {change}
        </span>
      </div>
      {note && (noteFor === null || voice?.label === noteFor) ? <p className="text-meta text-ink-muted">{note}</p> : null}
    </div>
  );
}

function JobsLine({ jobs }: { jobs: readonly FirstRunJob[] }) {
  const cards = sortJobs(jobs)
    .map((job) => jobCard(job))
    .filter((card) => card !== null);
  if (cards.length === 0) return <p className="text-meta text-ink-muted">Not picked yet.</p>;
  return (
    <ul className="space-y-1">
      {cards.map((card) => (
        <li key={card.job} className="flex items-center gap-2 text-body text-ink">
          <card.icon aria-hidden className="h-4 w-4 shrink-0 text-ink-muted" />
          {card.title}
        </li>
      ))}
    </ul>
  );
}

/** How many of the brief step's files the card names. */
const DOCUMENTS_SHOWN = 3;

/**
 * What it knows: the owner's description, the files added on the brief step, and how much
 * else the knowledge base holds. Every agent of the business knows the same (D-689).
 */
function KnowsLine({ brief, documents }: { brief: string | null; documents: readonly FirstRunDocument[] }) {
  const session = useClientSession();
  const { href } = useClientRealm();
  const knows = useKnows(session);
  const described = Boolean((brief ?? "").trim());
  // How much else Knowledge holds is said only once the read has answered: while it is in
  // flight nothing is claimed, and a failed read says so rather than reading as none.
  let more: ReactNode = null;
  if (knows.isError) {
    more = <p className="text-meta text-ink-muted">Could not check the rest of what your agents know.</p>;
  } else if (!knows.isPending) {
    const added = new Set(documents.map((document) => document.name));
    const extra = knows.data.items.filter((item) => !added.has(item.name)).length + knows.data.facts.length;
    if (extra > 0)
      more = (
        <Link href={href(`/c/${session.orgSlug}/knowledge`)} className={TEXT_ACTION}>
          {extra} more in What your agents know
        </Link>
      );
  }
  if (!described && documents.length === 0 && more === null)
    return <p className="text-meta text-ink-muted">What you tell it here.</p>;
  return (
    <div className="space-y-1">
      <ul className="space-y-1 text-meta text-ink">
        {described ? <li>Your description</li> : null}
        {documents.slice(0, DOCUMENTS_SHOWN).map((document) => (
          <li key={document.upload_id} className="break-words">
            {document.name}
            <span className="text-ink-muted"> · {documentLine(document)}</span>
          </li>
        ))}
      </ul>
      {more}
    </div>
  );
}

/**
 * The pieces that turned done since the reads first answered. The first answer is the
 * baseline, so a resumed screen does not celebrate pieces finished last week.
 */
function useFreshlyDone(pieces: readonly Piece[], loaded: boolean): ReadonlySet<PieceId> {
  const seen = useRef<ReadonlySet<PieceId> | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<PieceId>>(() => new Set());
  const doneKey = pieces
    .filter((piece) => piece.done)
    .map((piece) => piece.id)
    .join(",");
  useEffect(() => {
    if (!loaded) return;
    const now = new Set(doneKey.split(",").filter(Boolean) as PieceId[]);
    const before = seen.current;
    seen.current = now;
    if (before === null) return;
    const added = [...now].filter((id) => !before.has(id));
    if (added.length > 0) setFresh((previous) => new Set([...previous, ...added]));
  }, [doneKey, loaded]);
  return fresh;
}

/** One polite sentence per piece that lands, so a screen reader hears the progress too. */
function Announcer({ pieces, fresh }: { pieces: readonly Piece[]; fresh: ReadonlySet<PieceId> }) {
  const last = [...fresh].at(-1);
  const piece = pieces.find((entry) => entry.id === last);
  return (
    <p aria-live="polite" className="sr-only">
      {piece ? `${piece.label} is done.` : ""}
    </p>
  );
}
