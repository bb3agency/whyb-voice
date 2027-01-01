"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";

import { InfoTip } from "@/components/console/infoTip";
import { LightBand } from "@/components/console/lightCards";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { ProblemNotice, RestrictionNote, Skeleton } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { useLeadStages, useStageSuggestions } from "@/lib/api/leadStages";
import { useOwnWordsRead } from "@/lib/api/ownWords";
import { OWN_WORD_KEYS } from "@/lib/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { StageStep } from "./StageStep";
import { WordTile, WORD_ROWS } from "./WordTile";

/**
 * YOUR WORDS (D-1334): what the business calls its people and its bookings, and a name for each stage.
 * Each is filled in from the business's own details and is the owner's to change. One word or stage is
 * open at a time, its form where it stands.
 */
export function YourWordsScreen() {
  const { session } = useClientRealm();
  const words = useOwnWordsRead(session);
  const stages = useLeadStages(session);
  const write = useWriteAccess(session, "org:manage", "change your words");
  // Offered only to someone who may rename; the read is `org:manage`.
  const suggestions = useStageSuggestions(session, write.allowed);
  const [open, setOpen] = useState<string | null>(null);
  const row = (id: string) => ({
    open: open === id,
    canWrite: write.allowed,
    onOpen: () => setOpen(open === id ? null : id),
    onClose: () => setOpen(null),
  });

  useCopilotSurface({
    route: "/c/{slug}/settings/your-words",
    title: "Your words",
    realm: "client",
    fields: [],
    facts: [
      ...WORD_ROWS.map(({ key, label }) => ({
        key,
        label,
        value: words.data ? words.data[key] : words.error ? "failed to load" : "still loading",
      })),
      {
        key: "stage_names",
        label: "The stages, by the names the business reads (stage key: name)",
        value: stages.data
          ? stages.data.stages.map((stage) => `${stage.key}: ${stage.label}`).join(", ")
          : stages.error
            ? "failed to load"
            : "still loading",
      },
    ],
    apply: noFill,
  });

  // Offers beside a box that works without them, so a read that failed only leaves them out.
  const offered = (key: string) => suggestions.data?.suggestions.find((one) => one.key === key)?.names;
  // Said once something was: a business we know nothing of has the neutral words ("person" for a person)
  // and the usual stages.
  const filledIn =
    words.data !== undefined &&
    words.data.owner_set.length === 0 &&
    stages.data?.stages.some((stage) => stage.named) !== true &&
    (OWN_WORD_KEYS.some((key) => words.data[key] !== key) || stages.data?.stages.some((stage) => stage.suggested) === true);
  return (
    <PageStack>
      <PageTop summary="Used on every page, alert, email and download." />
      <div className="empty:hidden">
        <RestrictionNote reason={write.reason} />
      </div>
      {words.data ? (
        <section aria-label="What you call them" className="space-y-3">
          <h2 className="sr-only">What you call them</h2>
          {words.error ? <ProblemNotice what="Your words did not refresh." error={words.error} onRetry={() => void words.refetch()} /> : null}
          <LightBand light="festival" className="md:grid-cols-3">
            {WORD_ROWS.map((one) => (
              <WordTile key={one.key} row={one} words={words.data} {...row(one.key)} />
            ))}
          </LightBand>
        </section>
      ) : (
        <Panel>
          {words.error ? (
            <ProblemNotice what="Your words did not load." error={words.error} onRetry={() => void words.refetch()} />
          ) : (
            <Skeleton rows={3} label="Loading your words" />
          )}
        </Panel>
      )}
      {stages.data ? (
        <section aria-label="Their stages" className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-heading text-ink">Their stages</h2>
            <InfoTip label="their stages" align="end">
              <p>Only the name changes. Counts, filters and alerts stay the same.</p>
            </InfoTip>
          </div>
          {stages.error ? <ProblemNotice what="Your stages did not refresh." error={stages.error} onRetry={() => void stages.refetch()} /> : null}
          <Panel>
            <div className="@container">
              <ol className="@4xl:grid @4xl:grid-cols-6">
                {stages.data.stages.map((stage, at, every) => (
                  <StageStep
                    key={stage.key}
                    at={at + 1}
                    last={at === every.length - 1 || every[at + 1]?.key === "lost"}
                    stage={stage}
                    all={stages.data}
                    booked={words.data?.takes_bookings === true}
                    offered={offered(stage.key)}
                    reload={async () => {
                      const read = await stages.refetch({ throwOnError: true });
                      return read.data ?? stages.data;
                    }}
                    {...row(`stage-${stage.key}`)}
                  />
                ))}
              </ol>
            </div>
          </Panel>
        </section>
      ) : (
        <Panel>
          {stages.error ? (
            <ProblemNotice what="Your stages did not load." error={stages.error} onRetry={() => void stages.refetch()} />
          ) : (
            <Skeleton rows={6} label="Loading your stages" />
          )}
        </Panel>
      )}
      {filledIn ? (
        <div data-place="evening" className="flex items-center gap-2.75 rounded-[1.125rem] bg-(--place-tint) px-4.25 py-3.25">
          <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-surface text-(--place)">
            <Sparkles className="size-4.5" />
          </span>
          <p className="text-body text-ink">Filled in from your business details.{write.allowed ? " Change any of them." : ""}</p>
        </div>
      ) : null}
    </PageStack>
  );
}
