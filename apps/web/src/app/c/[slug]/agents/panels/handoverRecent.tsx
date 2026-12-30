"use client";

import { History } from "lucide-react";
import { useState } from "react";

import { OpenUnder, SentenceCard, SentenceRow, ValueChip } from "@/components/callSentence";
import { formatIST } from "@/components/ui";
import type { HandoffAttempt } from "@/lib/api/agents";

const PEOPLE = new Intl.ListFormat("en-IN", { type: "conjunction" });

function whoTook({ outcome, member }: HandoffAttempt): string {
  if (outcome === "unreached") return "Nobody answered";
  if (outcome === "connected") return member ? `${member} took it` : "Taken by someone since removed";
  if (outcome === "started") return "Being put through";
  return member ?? "Not known who took it";
}

/** The latest callers put through: who took each, or that nobody answered. */
export function RecentHandovers({ recent }: { recent: readonly HandoffAttempt[] }) {
  const [open, setOpen] = useState(false);
  return (
    <SentenceCard title="Recent handovers">
      <SentenceRow icon={History} place="evening">
        Handovers lately:{" "}
        <ValueChip name="Recent handovers" verb="Open" open={open} onPress={() => setOpen(!open)}>
          {recent.length === 1 ? "1 call" : `${recent.length} calls`}
        </ValueChip>
        <OpenUnder open={open}>
          <ul className="-my-2.5 divide-y divide-line text-body leading-normal">
            {recent.map((attempt) => (
              <li key={attempt.id} className="py-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {attempt.urgent ? <span className="font-semibold text-danger">Urgent: </span> : null}
                    <span className="font-semibold">{whoTook(attempt)}</span>
                  </span>
                  <span className="text-meta text-ink-muted">{formatIST(attempt.started_at)}</span>
                </div>
                <p className="mt-1 text-ink-muted">
                  {attempt.explanation}
                  {attempt.rang.length > 0 && attempt.outcome !== "connected" ? <> Rang {PEOPLE.format(attempt.rang)}.</> : null}
                </p>
                {attempt.second_recording_at_platform && (
                  <p className="mt-1 text-meta text-ink-faint">Recorded separately. Kept like the rest of the call.</p>
                )}
              </li>
            ))}
          </ul>
        </OpenUnder>
      </SentenceRow>
    </SentenceCard>
  );
}
