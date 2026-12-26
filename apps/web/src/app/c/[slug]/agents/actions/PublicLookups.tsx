"use client";

import { Globe } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { OpenUnder, RowInfo, SentenceRow } from "@/components/callSentence";
import { ProblemNotice, ToggleSwitch, formatCount } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { usePublicLookups, useSetPublicLookups } from "@/lib/api/publicLookups";

/**
 * The owner's switch for an agent checking public facts on a call (D-1164). Nothing is shown to
 * an account that cannot use it, unless one of its agents still has it on from when it could.
 */
export function PublicLookups({
  agentId,
  session,
  canChange,
  onWithheld,
}: {
  agentId: string;
  session: Session;
  canChange: boolean;
  /** Why this session may not switch it on, when it may not (`useSwitchOnWithheld`). */
  onWithheld: string | null;
}) {
  const lookups = usePublicLookups(session, agentId);
  const set = useSetPublicLookups(session, agentId);
  const feedback = useActionFeedback(set, { errorDisplay: "inline" });
  const data = lookups.data;
  if (!data || (!data.available && !data.enabled)) return null;
  const both = data.web && data.weather;
  const what = both ? "the weather and the web" : data.web ? "the web" : "the weather";
  return (
    <SentenceRow
      icon={Globe}
      place="sea"
      plain
      end={
        <ToggleSwitch
          label={<span className="sr-only">{data.available ? `Check ${what} for callers` : "Check live information for callers"}</span>}
          checked={data.enabled}
          status={feedback.status}
          disabled={!canChange || (!data.enabled && (onWithheld !== null || !data.available))}
          onChange={(next) => set.mutate(next)}
        />
      }
    >
      Checks <span className="font-semibold">{data.available ? what : "live information"}</span> for callers
      <RowInfo about="live information">
        <p>
          No extra charge{data.available ? `, up to ${data.per_call} times a call` : ""}. Used only when a caller asks for something public, like a market rate or tomorrow&apos;s rain, and
          never for questions about your business. A question holding a caller&apos;s number or saved name is
          not sent.
        </p>
      </RowInfo>
      <span className="mt-0.5 block text-meta text-ink-muted">
        {data.available
          ? `${formatCount(data.used_this_month)} of ${formatCount(data.per_month)} used this month by all your agents.`
          : "Not working just now. Your agent tells callers it cannot check."}
      </span>
      <OpenUnder open={set.error != null}>
        <ProblemNotice error={set.error} />
      </OpenUnder>
    </SentenceRow>
  );
}
