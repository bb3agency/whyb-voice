"use client";

import { useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ProblemNotice, SECONDARY_BUTTON_SM } from "@/components/ui";
import type { KbUpload } from "@/lib/api/kb";
import { useCallsUse, type Digest, type DigestState, type DigestTopic } from "@/lib/api/knowledgeReading";
import { useClientSession } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";

import { asksAboutCalls } from "./uploadCopy";

/**
 * WHAT A SOURCE SAYS, IN SHORT (D-1349): read before its full words, which stay one tap away
 * because they are still what calls search.
 */

/** In the order an owner checks them. A topic this list does not know joins the last. */
const TOPICS: readonly { topic: DigestTopic; title: string }[] = [
  { topic: "offer", title: "What it offers" },
  { topic: "price", title: "Prices" },
  { topic: "who_for", title: "Who it is for" },
  { topic: "place", title: "Where" },
  { topic: "hours", title: "Hours" },
  { topic: "contact", title: "Contact" },
  { topic: "how", title: "How it works" },
  { topic: "rules", title: "Rules" },
  { topic: "other", title: "Also" },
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
export const PAGES_BELOW = "Its pages are below.";

/** On the row itself: what it is about, or why that is not there. */
export function DigestAbout({ of, full }: { of: Reads; full: string }) {
  const digest = shownDigest(of);
  if (digest) return <p className="mt-1.5 max-w-prose text-body text-ink [overflow-wrap:anywhere]">{digest.about}</p>;
  const line = digestLine(of, full);
  if (line === null) return null;
  return (
    <p role={of.digest_state === "writing" ? "status" : undefined} className="mt-1.5 text-meta text-ink-muted">
      {of.digest_state === "writing" ? <span className="text-shimmer">{line}</span> : line}
    </p>
  );
}

/** The points, each under what it is about. */
export function DigestPoints({ digest }: { digest: Digest }) {
  const known = new Set<string>(TOPICS.map(({ topic }) => topic));
  const groups = TOPICS.map(({ topic, title }) => ({
    title,
    points: digest.points.filter((point) => point.topic === topic || (topic === "other" && !known.has(point.topic))),
  })).filter(({ points }) => points.length > 0);
  if (groups.length === 0) return null;
  return (
    <dl aria-label="What it says" className="divide-y divide-line border-y border-line">
      {groups.map(({ title, points }) => (
        <div key={title} className="grid grid-cols-1 gap-x-4 gap-y-0.5 py-2.5 sm:grid-cols-[8rem_minmax(0,1fr)]">
          <dt className="text-meta font-semibold text-ink-muted sm:pt-0.5">{title}</dt>
          {points.map((point, index) => (
            <dd key={index} className="text-body text-ink [overflow-wrap:anywhere] sm:col-start-2">
              {point.text}
            </dd>
          ))}
        </div>
      ))}
    </dl>
  );
}

/** The points first, then everything it says behind one button. With no points, all of it at once. */
export function DigestFirst({ of, children }: { of: Reads; children: ReactNode }) {
  const digest = shownDigest(of);
  const [all, setAll] = useState(false);
  if (digest === null || digest.points.length === 0) return children;
  return (
    <div className="space-y-3">
      <DigestPoints digest={digest} />
      <button type="button" className={SECONDARY_BUTTON_SM} aria-expanded={all} onClick={() => setAll((open) => !open)}>
        {all ? "Hide everything on it" : "Show everything on it"}
      </button>
      {all ? children : null}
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
 * THE ONE QUESTION A FILE CAN ASK: may agents use it on calls. It stands on the row while it is
 * asked; a "no" leaves "Use it" there (`UseOnCalls`), so the answer is never a dead end.
 */
export function CallsQuestion({ upload, canWrite }: { upload: KbUpload; canWrite: boolean }) {
  const session = useClientSession();
  const answer = useCallsUse(session);
  // The notice goes with the answer, so the toast says what was done.
  const feedback = useActionFeedback(answer, {
    errorDisplay: "inline",
    successToast: (_upload, { use }) => (use ? "Agents can use it on calls" : "Kept off calls"),
  });
  const status = (use: boolean) => (answer.variables?.use === use ? feedback.status : "idle");
  const say = (use: boolean) => answer.mutate({ uploadId: upload.id, use });

  if (!asksAboutCalls(upload)) return null;
  return (
    <div role="group" aria-label={`Use ${upload.name} on calls?`} className="my-2.5 rounded-md bg-warn-soft p-3">
      <p className="text-body text-ink">
        {writtenForLine(upload.digest)} <span className="font-emphasis">Should agents use it on calls?</span>
      </p>
      {canWrite ? (
        <div className="mt-2.5 flex flex-wrap gap-2">
          <ActionButton
            variant="secondary-sm"
            status={status(true)}
            pendingLabel="Saving…"
            successLabel="Saved"
            disabled={answer.isPending && !answer.variables.use}
            onClick={() => say(true)}
          >
            Yes, use it
          </ActionButton>
          <ActionButton
            variant="secondary-sm"
            status={status(false)}
            pendingLabel="Saving…"
            successLabel="Saved"
            disabled={answer.isPending && answer.variables.use}
            onClick={() => say(false)}
          >
            No, keep it off calls
          </ActionButton>
        </div>
      ) : null}
      {answer.error ? (
        <div className="mt-2">
          <ProblemNotice what="Your answer was not saved." error={answer.error} />
        </div>
      ) : null}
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
      variant="secondary-sm"
      status={feedback.status}
      pendingLabel="Saving…"
      successLabel="Saved"
      onClick={() => feedback.run({ uploadId: upload.id, use: true })}
    >
      Use it
    </ActionButton>
  );
}
