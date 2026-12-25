"use client";

import { useActionFeedback } from "@/components/arc/feedback";
import { CallOutcomesView } from "@/components/leadFields/CallOutcomesView";
import { PageTop } from "@/components/console/pageTop";
import { PageColumns, PageStack, Panel } from "@/components/console/panel";
import { LEAD_DETAILS_LINE, LeadDetailsView, type JobLinks } from "@/components/leadFields/LeadDetailsView";
import { StageNamesView } from "@/components/leadFields/StageNamesView";
import { ProblemNotice, Skeleton, formatCountOf } from "@/components/ui";
import { useCallOutcomes, useDraftCallOutcomes, useSaveCallOutcomes } from "@/lib/api/callOutcomes";
import { useWriteAccess } from "@/lib/api/hooks";
import { useLeadStages, useSaveLeadStages, useStageSuggestions } from "@/lib/api/leadStages";
import { useLeadNouns } from "@/lib/businessCapabilities";
import {
  useReviewLeadFieldsDraft,
  useLeadFields,
  useNameCoreDetails,
  useReplaceLeadFields,
} from "@/lib/api/leadFields";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { useVerticalExamples } from "@/lib/useVerticalExamples";

import { CLIENT_JOB_NOTES } from "../../campaigns/CampaignNotes";

/**
 * Lead details: what every call of this business writes down (founder decision 15), one card
 * per campaign and Inbound line (D-1029). Readable by everyone on the account; changed by the
 * owner, and by an operator in a view-as session.
 */
export function LeadDetailsScreen() {
  const { session, href } = useClientRealm();
  const slug = session.orgSlug;
  const fields = useLeadFields(session);
  const write = useWriteAccess(session, "org:manage", "change the lead details");
  const eg = useVerticalExamples();
  const nouns = useLeadNouns();
  const outcomes = useCallOutcomes(session);
  const saveOutcomes = useSaveCallOutcomes(session);
  const draftOutcomes = useDraftCallOutcomes(session);
  const reviewDraft = useReviewLeadFieldsDraft(session);
  const replaceFields = useReplaceLeadFields(session);
  const nameCore = useNameCoreDetails(session);
  const stages = useLeadStages(session);
  const saveStages = useSaveLeadStages(session);
  // Offered only to someone who may rename; the read is `org:manage`.
  const stageSuggestions = useStageSuggestions(session, write.allowed);
  // The views draw each write's busy face, saved tick and refusal beside its own button, so a
  // failure stays inline rather than being said twice in a toast.
  useActionFeedback(saveOutcomes, { errorDisplay: "inline" });
  useActionFeedback(draftOutcomes, { errorDisplay: "inline-only" });
  useActionFeedback(reviewDraft, { errorDisplay: "inline" });
  useActionFeedback(replaceFields, { errorDisplay: "inline" });
  useActionFeedback(nameCore, { errorDisplay: "inline" });
  useActionFeedback(saveStages, { errorDisplay: "inline" });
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
  const links: JobLinks = {
    open: (kind, id) => href(kind === "campaign" ? `/c/${slug}/campaigns/${id}` : `/c/${slug}/inbound/${id}`),
    create: (kind) => href(kind === "campaign" ? `/c/${slug}/campaigns/new` : `/c/${slug}/inbound`),
  };

  useCopilotSurface({
    route: "/c/{slug}/settings/lead-details",
    title: nouns.LeadDetails,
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
            value: job.fields.map((f) => f.label).join(", ") || "only the fixed details",
          })),
          {
            key: "draft",
            label: "Drafted once from the business profile",
            value:
              fields.data.draft?.status === "done" && !fields.data.draft.reviewed
                ? "drafted; waiting for the owner to keep the ones that fit, on this screen"
                : (fields.data.draft?.status ?? (fields.data.can_draft ? "not yet" : "not needed")),
          },
          {
            key: "stage_names",
            label: "Lead stages, by the names the business reads (stage key: name)",
            value: stages.data
              ? stages.data.stages.map((s) => `${s.key}: ${s.label}`).join(", ")
              : stages.error
                ? "failed to load"
                : "still loading",
          },
          ...(outcomes.data
            ? outcomes.data.agents.map((agent) => ({
                key: `outcomes_${agent.id}`,
                label: `How ${agent.name}'s calls can end for the business (names only)`,
                value: agent.outcomes.map((o) => o.label).join(", ") || "none",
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
        <PageTop summary={LEAD_DETAILS_LINE} />
        {fields.error ? (
          <Panel>
            <ProblemNotice
              what={`Your ${nouns.lead} details did not load.`}
              error={fields.error}
              onRetry={() => void fields.refetch()}
            />
          </Panel>
        ) : (
          <PageColumns
            side={
              <Panel>
                <Skeleton rows={4} />
              </Panel>
            }
          >
            <Panel>
              <Skeleton rows={8} label={`Loading the ${nouns.lead} details`} />
            </Panel>
          </PageColumns>
        )}
      </PageStack>
    );
  const adding = fields.data.jobs.filter((job) => job.fields.length > 0).length;
  return (
    <PageStack>
      <PageTop
        summary={
          <>
            {LEAD_DETAILS_LINE} <b>{formatCountOf(fields.data.core_fields.length, "detail")}</b> on every call
            {adding > 0 ? (
              <>
                , and <b>{formatCountOf(adding, "campaign or line", "campaigns and lines")}</b>{" "}
                {adding === 1 ? "adds" : "add"} more
              </>
            ) : null}
            .
          </>
        }
      />
      {fields.error ? <ProblemNotice what={`Your ${nouns.lead} details did not load.`} error={fields.error} onRetry={() => void fields.refetch()} /> : null}
      <LeadDetailsView
        data={fields.data}
        audience="client"
        canWrite={write.allowed}
        writeReason={write.reason}
        writes={writes}
        source={CLIENT_JOB_NOTES}
        links={links}
        after={
          !outcomes.data ? (
            <Panel>
              {outcomes.error ? (
                <ProblemNotice what="How calls end did not load." error={outcomes.error} onRetry={() => void outcomes.refetch()} />
              ) : (
                <Skeleton rows={4} label="Loading how calls end" />
              )}
            </Panel>
          ) : (
            <CallOutcomesView
              data={outcomes.data}
              canWrite={write.allowed}
              save={saveOutcomes}
              reload={async () => {
                const read = await outcomes.refetch({ throwOnError: true });
                return read.data ?? outcomes.data;
              }}
              draft={draftOutcomes}
              examples={eg}
            />
          )
        }
        side={
          !stages.data ? (
            <Panel>
              {stages.error ? (
                <ProblemNotice what="Your stage names did not load." error={stages.error} onRetry={() => void stages.refetch()} />
              ) : (
                <Skeleton rows={3} label="Loading the stage names" />
              )}
            </Panel>
          ) : (
            <StageNamesView
              data={stages.data}
              suggestions={stageSuggestions}
              canWrite={write.allowed}
              save={saveStages}
              reload={async () => {
                const read = await stages.refetch({ throwOnError: true });
                return read.data ?? stages.data;
              }}
            />
          )
        }
      />
    </PageStack>
  );
}
