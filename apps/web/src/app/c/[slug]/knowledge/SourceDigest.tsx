"use client";

import { Clock, IndianRupee, ListChecks, MapPin, MessageCircle, Phone, ShieldCheck, Tag, Users, type LucideIcon } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { TintCard } from "@/components/console/lightCards";
import type { KbUpload } from "@/lib/api/kb";
import { useCallsUse, type Digest, type DigestState, type DigestTopic } from "@/lib/api/knowledgeReading";
import { useClientSession } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";
import type { Place } from "@/lib/places";

import { TINT_ROWS } from "./cards";

/**
 * WHAT A SOURCE SAYS, IN SHORT (D-1349): read before its full words, which stay one tap away
 * because they are still what calls search.
 */

/** In the order an owner checks them, each as the question a caller would ask. A topic this list does not know joins the last. */
const TOPICS: readonly { topic: DigestTopic; title: string; icon: LucideIcon; place: Place }[] = [
  { topic: "price", title: "What does it cost?", icon: IndianRupee, place: "sunrise" },
  { topic: "offer", title: "What do you offer?", icon: Tag, place: "sea" },
  { topic: "rules", title: "What are the rules?", icon: ShieldCheck, place: "festival" },
  { topic: "hours", title: "When are you open?", icon: Clock, place: "evening" },
  { topic: "place", title: "Where are you?", icon: MapPin, place: "rose" },
  { topic: "contact", title: "How do people reach you?", icon: Phone, place: "green" },
  { topic: "who_for", title: "Who is it for?", icon: Users, place: "evening" },
  { topic: "how", title: "How does it work?", icon: ListChecks, place: "garden" },
  { topic: "other", title: "What else?", icon: MessageCircle, place: "sea" },
];

type Reads = { digest?: Digest | null; digest_state?: DigestState | null };

/** The digest to show. One that could not be written again is of words that have since changed. */
export function shownDigest({ digest, digest_state }: Reads): Digest | null {
  return digest && (digest_state === "ready" || digest_state === "writing") ? digest : null;
}

/** Why there is no short version, and where the full one is; null once there is one. */
export function digestLine(reads: Reads, full: string): string | null {
  if (shownDigest(reads)) return null;
  if (reads.digest_state === "writing") return "Writing it in short…";
  if (reads.digest_state === "no_allowance") return `This month's AI help is used up. ${full}`;
  return reads.digest_state === "failed" ? `Could not write it in short. ${full}` : null;
}

export const FULL_TEXT_BELOW = "The full text is below.";
/** On its card, where neither is. */
export const FULL_TEXT_INSIDE = "Open it to read all of it.";

/** What it is about, or why that is not there. */
export function DigestAbout({ of, full, className = "text-body" }: { of: Reads; full: string; className?: string }) {
  const digest = shownDigest(of);
  if (digest) return <p className={`max-w-prose text-ink [overflow-wrap:anywhere] ${className}`}>{digest.about}</p>;
  const line = digestLine(of, full);
  if (line === null) return null;
  return (
    <p role={of.digest_state === "writing" ? "status" : undefined} className="text-body text-ink-muted">
      {of.digest_state === "writing" ? <span className="text-shimmer">{line}</span> : line}
    </p>
  );
}

/** The points, each on the card of the question it answers. */
export function DigestCards({ digest }: { digest: Digest }) {
  const known = new Set<string>(TOPICS.map(({ topic }) => topic));
  const cards = TOPICS.map((topic) => ({
    ...topic,
    points: digest.points.filter((point) => point.topic === topic.topic || (topic.topic === "other" && !known.has(point.topic))),
  })).filter(({ points }) => points.length > 0);
  if (cards.length === 0) return null;
  return (
    <div className="@container">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 @4xl:grid-cols-3">
        {cards.map(({ topic, title, icon, place, points }) => (
          <TintCard key={topic} icon={icon} place={place} title={title}>
            <ul className={`mt-2 ${TINT_ROWS}`}>
              {points.map((point, index) => (
                <li key={index} className="py-2 text-body text-ink [overflow-wrap:anywhere]">
                  {point.text}
                </li>
              ))}
            </ul>
          </TintCard>
        ))}
      </div>
    </div>
  );
}

/** Who it was written for, where that is why it is asked. */
const WRITTEN_FOR: Record<string, string> = {
  investors: "This looks like it is for investors.",
  staff: "This looks like it is for your staff.",
};

export function writtenForLine(digest: Digest | null | undefined): string {
  return (
    lookup(WRITTEN_FOR, digest?.written_for ?? "") ??
    (digest?.private ? "This looks private." : "This may not be for callers.")
  );
}

/**
 * THE ONE QUESTION A FILE CAN ASK: may agents use it on calls. It stands where the file does until it is
 * answered; a "no" leaves "Use it" there (`UseOnCalls`), so the answer is never a dead end.
 */
export function CallsAnswer({ upload }: { upload: KbUpload }) {
  const answer = useCallsUse(useClientSession());
  // The buttons go with the answer, so the toast says what was done.
  const feedback = useActionFeedback(answer, {
    errorTitle: "Your answer was not saved",
    successToast: (_upload, { use }) => (use ? "Agents can use it on calls" : "Kept off calls"),
  });
  const choice = (use: boolean, words: string) => (
    <ActionButton
      variant="secondary"
      status={answer.variables?.use === use ? feedback.status : "idle"}
      pendingLabel="Saving…"
      successLabel="Saved"
      disabled={answer.isPending && answer.variables.use !== use}
      onClick={() => feedback.run({ uploadId: upload.id, use })}
    >
      {words}
    </ActionButton>
  );
  return (
    <div role="group" aria-label={`Use ${upload.name} on calls?`} className="flex flex-wrap gap-2">
      {choice(true, "Yes, use it")}
      {choice(false, "No, keep it off")}
    </div>
  );
}

/** Put a file kept off calls back on them. */
export function UseOnCalls({ upload }: { upload: KbUpload }) {
  const answer = useCallsUse(useClientSession());
  const feedback = useActionFeedback(answer, {
    errorTitle: "Your answer was not saved",
    successToast: "Agents can use it on calls",
  });
  return (
    <ActionButton
      variant="secondary"
      status={feedback.status}
      pendingLabel="Saving…"
      successLabel="Saved"
      onClick={() => feedback.run({ uploadId: upload.id, use: true })}
    >
      Use it on calls
    </ActionButton>
  );
}
