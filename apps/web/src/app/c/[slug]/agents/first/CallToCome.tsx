"use client";

import { StatusPill } from "@/components/console/statusPill";
import { useMe } from "@/lib/api/hooks";
import { useClientSession } from "@/lib/api/session";
import { languageShortLabel, type FirstWork } from "@/lib/firstAgent";
import { useBusinessSuggestions } from "@/lib/useVerticalExamples";

import { Monogram } from "./AgentTakingShape";
import { VoiceBars } from "./VoiceBars";

/**
 * THE CALL TO COME: the console's own call card, for the call this agent has not taken yet. Its
 * bubbles are the ones a finished call shows (agent on the left, the other person on the right), so
 * the owner meets the real thing here and not a picture of it.
 */
export function CallToCome({
  agentId,
  name,
  language,
  places,
  voiced,
  work,
}: {
  agentId: string | null;
  name: string | null;
  language: string | null;
  /** It rings people, rather than being rung. */
  places: boolean;
  /** It has a voice: until then its line is silent. */
  voiced: boolean;
  work: FirstWork | null;
}) {
  const session = useClientSession();
  const business = useMe(session).data?.organization?.name ?? null;
  const asked = useBusinessSuggestions().exampleQuestions[0] ?? null;
  const writing = work !== null && !work.ready && !work.failed;
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-3 text-meta text-ink-muted">
        <span>{places ? "Outgoing call" : "Incoming call"}</span>
        {language ? <StatusPill>{languageShortLabel(language)}</StatusPill> : null}
      </div>

      <div className="mt-3 flex items-center gap-3">
        <Monogram id={agentId} name={name} />
        <div className="min-w-0 flex-1">
          <p className={`truncate text-body font-semibold ${name ? "text-ink" : "text-ink-muted"}`}>
            {name ?? "Your agent"}
          </p>
          {business ? <p className="truncate text-meta text-ink-muted">{business}</p> : null}
        </div>
      </div>

      <VoiceBars live={writing} flat={!voiced} bars={36} className="mt-3 h-9" />

      <div className="mt-3 flex flex-col gap-2">
        {work?.opening ? (
          <p
            lang={language ?? undefined}
            className="stage-in max-w-[92%] self-start rounded-xl rounded-bl-sm bg-brand-soft px-3 py-2 text-body leading-relaxed text-ink [overflow-wrap:anywhere]"
          >
            {work.opening}
          </p>
        ) : (
          <p className="max-w-[92%] self-start rounded-xl rounded-bl-sm border border-dashed border-brand/50 px-3 py-2 text-meta text-ink-muted">
            {writing ? "Pip is writing its first words." : "Its first words come from your answers."}
          </p>
        )}
        {asked ? (
          <p className="max-w-[88%] self-end rounded-xl rounded-br-sm bg-surface-muted px-3 py-2 text-body text-ink">
            <span className="block text-meta text-ink-muted">A caller may ask</span>
            {asked}
          </p>
        ) : null}
      </div>
    </div>
  );
}
