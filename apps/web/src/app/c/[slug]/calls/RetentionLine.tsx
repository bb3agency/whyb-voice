"use client";

/**
 * How long this account keeps what its calls leave behind (W12.9), under the call log. The
 * days are the account's own retention settings read from the server (`GET /v1/calls/kept`),
 * never a constant, so a changed setting changes the sentence. Says nothing until they load,
 * and nothing about a kind with no period.
 */

import { formatCount } from "@/components/ui";
import { useCallRetention } from "@/lib/api/inboundToday";
import { useClientRealm } from "@/lib/api/session";
import { say, sayCount } from "@/lib/words/say";

const days = (n: number) => sayCount(n, "{n} day", "{n} days", { n: formatCount(n) });

export function RetentionLine() {
  const { session } = useClientRealm();
  const kept = useCallRetention(session);
  const recording = kept.data?.recording_days;
  const transcript = kept.data?.transcript_days;
  if (recording == null && transcript == null) return null;
  const said =
    recording == null
      ? say("We keep transcripts for {transcripts}.", { transcripts: days(transcript!) })
      : transcript == null
        ? say("We keep recordings for {recordings}.", { recordings: days(recording) })
        : say("We keep recordings for {recordings} and transcripts for {transcripts}.", {
            recordings: days(recording),
            transcripts: days(transcript),
          });
  return <p className="text-meta text-ink-muted">{said}</p>;
}
