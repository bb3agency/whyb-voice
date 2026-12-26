"use client";

import { InfoTip } from "@/components/console/infoTip";
import { StatusPill } from "@/components/console/statusPill";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { Fact, ProblemNotice, Skeleton } from "@/components/ui";
import { useAdminBusinessProfile } from "@/lib/api/businessProfile";
import { viewAsHref } from "@/lib/api/session";

const countOrNone = (count: number) => (count === 0 ? "None" : String(count));

/**
 * The client's business profile, read-only, as the operator sees it (D-695). It is the
 * same profile every agent of the client reads; it is edited by the client, or by an
 * operator through view-as, where the same audit applies.
 */
export function BusinessProfileSummary({ tenantId, slug }: { tenantId: string; slug: string | null }) {
  const profile = useAdminBusinessProfile(tenantId);
  if (profile.isPending) {
    return (
      <Section panel headingLevel={3} title="What they told us">
        <Skeleton rows={3} />
      </Section>
    );
  }
  if (profile.isError) {
    return (
      <Section panel headingLevel={3} title="What they told us">
        <ProblemNotice what="The business profile did not load." error={profile.error} onRetry={() => void profile.refetch()} />
      </Section>
    );
  }
  const data = profile.data;
  const done = data.setup.steps.filter((step) => step.state !== "todo").length;
  const asked = data.fact_slots.filter((slot) => data.facts.some((f) => f.slot === slot.key)).length;
  return (
    <Section
      panel
      headingLevel={3}
      title="What they told us"
      action={
        slug ? (
          <a href={viewAsHref(slug, "/settings/business")} className={TEXT_ACTION}>
            Edit as client
          </a>
        ) : undefined
      }
    >
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-x-4 gap-y-4">
        <Fact label="Setup">{done === data.setup.steps.length ? "Finished" : `${done} of ${data.setup.steps.length} steps done`}</Fact>
        <Fact label="Ready for calls">
          {data.blockers.length === 0 ? (
            <StatusPill tone="ok">Yes</StatusPill>
          ) : (
            <span className="text-warn">{data.blockers.map((b) => b.message).join(" ")}</span>
          )}
        </Fact>
        <Fact label="Opening hours">{data.hours.length === 0 ? "None" : `${data.hours.length} ${data.hours.length === 1 ? "day" : "days"} set`}</Fact>
        <Fact label="Addresses">{countOrNone(data.branches.length)}</Fact>
        <Fact label="Services">{countOrNone(data.services.length)}</Fact>
        <Fact label="Other facts">
          {countOrNone(data.facts.length)}
          {data.fact_slots.length > 0 && (
            <InfoTip label="Other facts">
              <p>
                {asked} of the {data.fact_slots.length} facts its business type is asked for are filled in.
              </p>
            </InfoTip>
          )}
        </Fact>
        <Fact label="People who take calls">{countOrNone(data.contacts.length)}</Fact>
        <Fact label="Legal name (verification)">{data.legal_name ?? "Not verified"}</Fact>
        {data.merge_notes.length > 0 && (
          <Fact label="Merged from several agents">
            {`${data.merge_notes.length} difference${data.merge_notes.length === 1 ? "" : "s"}`}
            <InfoTip label="merged answers">
              <p>
                When the per-agent answers moved into this profile, agents disagreed. The oldest
                agent&apos;s answer was kept; the others are recorded.
              </p>
            </InfoTip>
          </Fact>
        )}
      </dl>
    </Section>
  );
}
