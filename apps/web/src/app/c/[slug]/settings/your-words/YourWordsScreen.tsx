"use client";

import { useState } from "react";

import { ListCard } from "@/components/callSentence";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { ProblemNotice, RestrictionNote, Skeleton } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { useLeadStages, useStageSuggestions } from "@/lib/api/leadStages";
import { useOwnWordsRead } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { StageRow } from "./StageRow";
import { WordRow, WORD_ROWS } from "./WordRow";

/**
 * YOUR WORDS (D-1334): what the business calls its people and its bookings, and a name for each stage.
 * Each is filled in from the business's own details and is the owner's to change. A word opens its
 * box under its own row, one at a time.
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
  const filledIn = words.data !== undefined && words.data.owner_set.length === 0;
  return (
    <PageStack rows>
      <PageTop summary="Used on every page, alert, email and download." />
      <div className="empty:hidden">
        <RestrictionNote reason={write.reason} />
      </div>
      {words.data ? (
        <ListCard heading="h2" title="What you call them">
          {words.error ? <ProblemNotice what="Your words did not refresh." error={words.error} onRetry={() => void words.refetch()} /> : null}
          <ul className="divide-y divide-line">
            {WORD_ROWS.map((one) => (
              <WordRow key={one.key} row={one} words={words.data} {...row(one.key)} />
            ))}
          </ul>
        </ListCard>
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
        <ListCard heading="h2" title="Their stages" info={<p>Only the name changes. Counts, filters and alerts stay the same.</p>}>
          {stages.error ? <ProblemNotice what="Your stages did not refresh." error={stages.error} onRetry={() => void stages.refetch()} /> : null}
          <ul className="divide-y divide-line">
            {stages.data.stages.map((stage) => (
              <StageRow
                key={stage.key}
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
          </ul>
        </ListCard>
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
        <p data-place="evening" className="rounded-card bg-(--place-tint) px-(--panel-x,1.25rem) py-3.5 text-body text-ink">
          Filled in from your business details. Tap a word to change it.
        </p>
      ) : null}
    </PageStack>
  );
}
