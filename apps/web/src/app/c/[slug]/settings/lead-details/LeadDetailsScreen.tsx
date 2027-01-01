"use client";

import { useActionFeedback } from "@/components/arc/feedback";
import { PageStack, Panel } from "@/components/console/panel";
import { WhatIsNoted } from "@/components/leadFields/WhatIsNoted";
import { ProblemNotice, Skeleton } from "@/components/ui";
import { useCallOutcomes } from "@/lib/api/callOutcomes";
import { useWriteAccess } from "@/lib/api/hooks";
import { useOwnWords } from "@/lib/api/ownWords";
import {
  useReviewLeadFieldsDraft,
  useLeadFields,
  useNameCoreDetails,
  useReplaceLeadFields,
} from "@/lib/api/leadFields";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

/**
 * What is noted: its reads and writes, and what it tells Pip. Readable by everyone on the account;
 * changed by the owner, and by an operator in a view-as session.
 */
export function LeadDetailsScreen() {
  const { session } = useClientRealm();
  const fields = useLeadFields(session);
  const write = useWriteAccess(session, "org:manage", "change what is noted");
  const own = useOwnWords();
  const outcomes = useCallOutcomes(session);
  const reviewDraft = useReviewLeadFieldsDraft(session);
  const replaceFields = useReplaceLeadFields(session);
  const nameCore = useNameCoreDetails(session);
  // The views draw each write's busy face, saved tick and refusal beside its own button, so a
  // failure stays inline rather than being said twice in a toast.
  useActionFeedback(reviewDraft, { errorDisplay: "inline" });
  useActionFeedback(replaceFields, { errorDisplay: "inline" });
  useActionFeedback(nameCore, { errorDisplay: "inline" });
  const writes = {
    review: reviewDraft,
    replace: replaceFields,
    nameCore,
    reload: async () => {
      const read = await fields.refetch({ throwOnError: true });
      if (!read.data) throw new Error("No answer yet.");
      return read.data;
    },
  };

  // Nobody talks on their calls, so the endings they are listed with never happen.
  const playing = new Set(fields.data?.jobs.filter((job) => job.plays_message).map((job) => job.id));

  useCopilotSurface({
    route: "/c/{slug}/settings/lead-details",
    title: "What is noted",
    realm: "client",
    fields: [],
    facts: fields.data
      ? [
          { key: "business_type", label: "Business type", value: fields.data.business_type_label },
          {
            key: "always_captured",
            label: "Captured on every call, fixed",
            value: fields.data.core_fields.map((f) => f.label).join(", "),
          },
          {
            key: "starting_set",
            label: "What a new campaign or line starts with (names only)",
            value: fields.data.starting_fields.map((f) => f.label).join(", ") || "only the fixed details",
          },
          ...fields.data.jobs.map((job) => ({
            key: `${job.kind}_${job.id}`,
            label: `What the ${job.kind === "campaign" ? "campaign" : "line"} ${job.name} notes (names only; ${job.kind} id ${job.id})`,
            value: job.plays_message
              ? "nothing: its calls play a message and nobody talks"
              : job.fields.map((f) => f.label).join(", ") || "only the fixed details",
          })),
          {
            key: "draft",
            label: "Drafted once from the business profile",
            value:
              fields.data.draft?.status === "done" && !fields.data.draft.reviewed
                ? "drafted; waiting for the owner to keep the ones that fit, on this screen"
                : (fields.data.draft?.status ?? (fields.data.can_draft ? "not yet" : "not needed")),
          },
          ...(outcomes.data
            ? outcomes.data.jobs.filter((job) => !playing.has(job.id)).map((job) => ({
                key: `outcomes_${job.id}`,
                label: `How calls of the ${job.kind === "campaign" ? "campaign" : "line"} ${job.name} can end (names only)`,
                value: job.outcomes.map((o) => o.label).join(", ") || "none",
              }))
            : [
                {
                  key: "outcomes",
                  label: "How calls end",
                  value: outcomes.error ? "failed to load" : "still loading",
                },
              ]),
        ]
      : [{ key: "state", label: "What is on screen", value: fields.error ? "failed to load" : "still loading" }],
    apply: noFill,
  });

  // A later read that fails keeps each part, and with it what is typed there and not saved.
  if (!fields.data)
    return (
      <PageStack>
        {fields.error ? (
          <Panel>
            <ProblemNotice
              what={`Your ${own.person} details did not load.`}
              error={fields.error}
              onRetry={() => void fields.refetch()}
            />
          </Panel>
        ) : (
          <Panel>
            <Skeleton rows={8} label={`Loading the ${own.person} details`} />
          </Panel>
        )}
      </PageStack>
    );
  return (
    <PageStack>
      {fields.error ? <ProblemNotice what={`Your ${own.person} details did not load.`} error={fields.error} onRetry={() => void fields.refetch()} /> : null}
      <WhatIsNoted data={fields.data} outcomes={outcomes} canWrite={write.allowed} writeReason={write.reason} writes={writes} />
    </PageStack>
  );
}
