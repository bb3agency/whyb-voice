"use client";

import { Check, Clock, Minus, X, type LucideIcon } from "lucide-react";
import { type ReactNode } from "react";

import { SentenceList, SentenceRow } from "@/components/callSentence";
import { MonoValue, formatIST } from "@/components/ui";
import { lookup } from "@/lib/lookup";
import type { Place } from "@/lib/places";
import { CONSENT_SOURCES, type MessagingConsent } from "@/lib/api/messagingConsent";

import { CONSENT_COPY as COPY, lapsedOn } from "./copy";

/**
 * The verdict, rendered from `messageable` and never recomputed from `status`.
 *
 * The distinction that matters: a `granted` row that has gone stale is NOT a green
 * tick. It gets the amber treatment and the date it lapsed, because the campaign
 * worker will refuse it and the client needs to know why before they wonder where
 * their follow-ups went.
 */
export function Verdict({ state, end }: { state: MessagingConsent; /** What can be done next with the number. */ end?: ReactNode }) {
  if (state.messageable) {
    return (
      <Box tone="ok" end={end} state={COPY.chipYes}>
        <span>{COPY.yes}</span>
        <Lines lines={[describeCapture(state), `${COPY.until} ${formatIST(state.expires_at)}.`]} />
      </Box>
    );
  }

  if (state.status === "granted") {
    return (
      <Box tone="warn" end={end} state={COPY.chipExpired}>
        <span>{COPY.expired}</span>
        <Lines lines={[describeCapture(state), lapsedOn(formatIST(state.expires_at)), COPY.askAgain]} />
      </Box>
    );
  }

  if (state.status === "declined" || state.status === "withdrawn") {
    return (
      <Box tone="stop" end={end} state={COPY.chipNo}>
        <span>
          {state.status === "withdrawn" ? COPY.stopped : COPY.declined}
        </span>
        <Lines lines={[describeCapture(state)]} />
      </Box>
    );
  }

  // `status: "none"` — nobody has ever asked this person. A 200 and the normal state of
  // the world, not a 404 and not an error (MessagingConsentOut says so in its docstring),
  // so it is neutral in tone and still a no.
  if (state.status === "none") {
    return (
      <Box tone="neutral" end={end} state={COPY.chipNone}>
        <span>{COPY.none}</span>
        <Lines lines={[COPY.noneSkip, COPY.noneHow]} />
      </Box>
    );
  }

  /* Any status this build predates. `MessagingConsentOut.status` is a bare `string`, so
     the API can grow a member without this file changing — and "nobody has asked them
     yet" would then be a confident, wrong sentence about a person whose record we simply
     cannot read. The verdict is unaffected (it comes from `messageable`, which is false
     here); what changes is that the screen stops explaining a record it does not
     understand, and shows the value so support can. */
  return (
    <Box tone="neutral" end={end} state={COPY.chipUnknown}>
      <span>{COPY.unknown}</span>
      <span className="mt-0.5 block text-meta text-ink-muted">
        {COPY.unknownQuote} <MonoValue className="text-xs">{state.status}</MonoValue>{" "}
        {COPY.unknownTail}
      </span>
    </Box>
  );
}

function describeCapture(state: MessagingConsent): string {
  // `source` is `string | null` on the wire — a `consent_ledger` column, never narrowed
  // by the schema — so this is a lookup that must tolerate a member this build predates.
  // It used to be a `value in CONSENT_SOURCES` guard, which walks the prototype chain:
  // a source of "constructor" passed the guard, the table handed back `Object`, and
  // `.label.toLowerCase()` threw during render. The whole verdict box — the one thing on
  // this screen that answers "may we message them?" — went blank. `lookup` (lib/lookup.ts)
  // is the one way this codebase reads a wire string out of a copy table.
  // Fail direction: an unnameable source is OMITTED, not printed. The sentence is about
  // where the consent came from, and rendering a raw enum name to a client says nothing;
  // the verdict itself comes from `messageable` and is unaffected either way.
  const source = lookup(CONSENT_SOURCES, state.source);
  const when = state.captured_at ? formatIST(state.captured_at) : null;
  if (source && when) return `Recorded ${when}, ${source.label.toLowerCase()}.`;
  if (when) return `Recorded ${when}.`;
  return "";
}

/** The detail under a verdict, one short line each, blanks dropped. */
function Lines({ lines }: { lines: string[] }) {
  const shown = lines.filter((line) => line.trim() !== "");
  if (shown.length === 0) return null;
  return (
    <>
      {shown.map((line) => (
        <span key={line} className="mt-0.5 block text-meta text-ink-muted">
          {line}
        </span>
      ))}
    </>
  );
}

type Tone = "ok" | "warn" | "stop" | "neutral";

/** A mark and a colour for each answer; the word beside it says the same. */
const MARK: Record<Tone, { icon: LucideIcon; place: Place }> = {
  ok: { icon: Check, place: "green" },
  warn: { icon: Clock, place: "festival" },
  stop: { icon: X, place: "rose" },
  neutral: { icon: Minus, place: "sea" },
};

/** The verdict: its answer in a word, then the sentence that says what it means. */
function Box({ tone, state, end, children }: { tone: Tone; state: string; end?: ReactNode; children: ReactNode }) {
  return (
    <SentenceList bare label="Answer">
      <SentenceRow icon={MARK[tone].icon} place={MARK[tone].place} plain end={end} endBelow>
        <span className="font-semibold">{state}.</span> {children}
      </SentenceRow>
    </SentenceList>
  );
}
