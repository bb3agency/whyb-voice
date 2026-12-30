"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen } from "lucide-react";

import { AGENT_SAYS, CALLER_SAYS, CallCard, CallLine, CardFoot, NOT_SAID_YET } from "@/components/onboarding/callCard";
import type { Agent } from "@/lib/api/agents";
import type { FirstRunDocument } from "@/lib/api/firstRun";
import { useMe } from "@/lib/api/hooks";
import type { SiteOut } from "@/lib/api/knowledgeReading";
import { useClientSession } from "@/lib/api/session";
import { jobCard, languageShortLabel, type FirstWorkJob, type Piece, type PieceId } from "@/lib/firstAgent";
import { useExampleQuestions } from "@/lib/useVerticalExamples";

import { FIRST } from "../../_ui/copy";
import { VoiceBars } from "./VoiceBars";

/** A thing a caller says and what the agent now answers, from what the owner has just given. */
export interface Heard {
  asked: string;
  says: string;
}

/**
 * THE AGENT TAKING SHAPE (D-854, D-855): the home page's call card, for the call this agent has not
 * taken yet, with what the owner has given so far on it.
 *
 * Every value is the owner's or the server's (the first run, the agent row), so it shows what the
 * agent IS. The one line that is neither, what a caller may ask, comes from the account's own
 * examples. The sound line stands still until the agent has a voice, and moves only while one is
 * being heard.
 *
 * Two shapes: the whole card beside the steps on a wide screen, and one line of it over them on a
 * phone, so the question stays the first thing under the thumb.
 */
export function AgentTakingShape({
  agent,
  language,
  brief,
  pieces,
  loaded,
  compact = false,
  documents = [],
  websites = [],
  answered = 0,
  job = null,
  naming = false,
  proposed = null,
  sounding = null,
  heard = null,
}: {
  agent: Agent | null;
  language: string | null;
  brief: string | null;
  pieces: readonly Piece[];
  /** False until the reads the pieces come from have answered, so nothing is announced on arrival. */
  loaded: boolean;
  compact?: boolean;
  /** The files added on the brief step (D-918). */
  documents?: readonly FirstRunDocument[];
  /** The websites given there (D-1351). */
  websites?: readonly SiteOut[];
  /** How many of the follow-up questions were answered. */
  answered?: number;
  /** What it does first, once picked. */
  job?: FirstWorkJob | null;
  /** The step on the screen is the one that names it. */
  naming?: boolean;
  /** The name in the box while the agent is being named. */
  proposed?: string | null;
  /** The voice being played on the step, by name. */
  sounding?: string | null;
  heard?: Heard | null;
}) {
  const session = useClientSession();
  const business = useMe(session).data?.organization?.name ?? null;
  const example = useExampleQuestions()[0] ?? null;
  const fresh = useFreshlyDone(pieces, loaded);
  const given = proposed ?? agent?.name ?? null;
  const name = given?.trim() || "Your agent";
  const voiced = Boolean(agent?.engine_voice_id);
  const status = sounding ? `Playing ${sounding}` : compact && !naming ? "Learning your business" : "Not on calls yet";
  const live = sounding !== null;

  if (compact)
    return (
      <CallLine
        name={name}
        status={status}
        live={live}
        strip={<VoiceBars live={live} flat={!voiced} bars={13} className="h-9" />}
      />
    );

  const exchange: Heard | null =
    naming && given?.trim()
      ? { asked: "Who is speaking?", says: `This is ${given.trim()}${business ? ` from ${business}` : ""}.` }
      : heard;
  const spoken = [...new Set(agent?.reply_languages ?? (language ? [language] : []))].map(languageShortLabel);
  const work = job ? jobCard(job) : null;
  return (
    <>
      <CallCard
        name={name}
        status={status}
        live={live}
        right={naming && language ? languageShortLabel(language) : business ? <BusinessName name={business} /> : null}
        strip={<VoiceBars live={live} flat={!voiced} bars={60} className="h-10" />}
        foot={
          naming && work && job ? (
            <CardFoot icon={<work.icon />} title={job === "answer_calls" ? "Answers your calls" : "Calls people"}>
              {spoken.length > 0 ? `In ${listed(spoken)}` : null}
            </CardFoot>
          ) : (
            <CardFoot icon={<BookOpen />} title="What it knows">
              {knownSoFar({ brief, documents, websites, answered })}
            </CardFoot>
          )
        }
      >
        {exchange ? (
          <>
            <p className={CALLER_SAYS}>{exchange.asked}</p>
            <p className={AGENT_SAYS}>{exchange.says}</p>
          </>
        ) : (
          <>
            {example ? (
              <p className={CALLER_SAYS}>
                <span className="sr-only">A caller may ask: </span>
                {example}
              </p>
            ) : null}
            <p className={NOT_SAID_YET}>{FIRST.wordsToCome}</p>
          </>
        )}
      </CallCard>
      <Announcer pieces={pieces} fresh={fresh} />
    </>
  );
}

function BusinessName({ name }: { name: string }) {
  return (
    <span title={name} className="block max-w-32 truncate">
      {name}
    </span>
  );
}

/** "A", "A and B", "A, B and C". */
export function listed(words: readonly string[]): string {
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

export function knownSoFar({
  brief,
  documents,
  websites = [],
  answered,
}: {
  brief: string | null;
  documents: readonly FirstRunDocument[];
  websites?: readonly SiteOut[];
  answered: number;
}): string {
  const files = documents.filter((document) => document.state !== "failed").length;
  const sites = websites.filter((site) => site.state !== "failed").length;
  return listed([
    (brief ?? "").trim() ? "Your description" : "Your business profile",
    ...(sites > 0 ? [sites === 1 ? "your website" : `${sites} websites`] : []),
    ...(files > 0 ? [files === 1 ? "1 file" : `${files} files`] : []),
    ...(answered > 0 ? [answered === 1 ? "1 answer" : `${answered} answers`] : []),
  ]);
}

/**
 * The pieces that turned done since the reads first answered. The first answer is the
 * baseline, so a resumed screen does not announce pieces finished last week.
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
