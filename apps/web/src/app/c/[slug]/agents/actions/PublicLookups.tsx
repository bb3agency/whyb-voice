"use client";

import { useActionFeedback } from "@/components/arc/feedback";
import { Section } from "@/components/console/section";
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
  onWithheld,
}: {
  agentId: string;
  session: Session;
  /** Why this session may not switch it on, when it may not (`useSwitchOnWithheld`). */
  onWithheld: string | null;
}) {
  const lookups = usePublicLookups(session, agentId);
  const set = useSetPublicLookups(session, agentId);
  useActionFeedback(set, { errorDisplay: "inline" });
  const data = lookups.data;
  if (!data || (!data.available && !data.enabled)) return null;
  const both = data.web && data.weather;
  const what = both ? "the weather and the web" : data.web ? "the web" : "the weather";
  return (
    <Section
      panel
      headingLevel={3}
      title="Live information"
      info={
        <p>
          Used only when a caller asks for something public, like a market rate or tomorrow&apos;s rain, and
          never for questions about your business. A question holding a caller&apos;s number or saved name is
          not sent.
        </p>
      }
    >
      <div className="space-y-3">
        <ToggleSwitch
          label={data.available ? `Check ${what} for callers` : "Check live information for callers"}
          hint={
            data.available
              ? `No extra charge. Up to ${data.per_call} a call and ${formatCount(data.per_month)} a month for all your agents. ${formatCount(data.used_this_month)} used this month.`
              : "Not working just now. Your agent tells callers it cannot check."
          }
          checked={data.enabled}
          disabled={set.isPending || (!data.enabled && (onWithheld !== null || !data.available))}
          onChange={(next) => set.mutate(next)}
        />
        {set.error ? <ProblemNotice error={set.error} /> : null}
      </div>
    </Section>
  );
}
