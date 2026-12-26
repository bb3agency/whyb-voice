"use client";

import Link from "next/link";
import { useState } from "react";
import { ShieldBan } from "lucide-react";

import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  ProblemNotice,
  Skeleton,
  formatWholeCount,
} from "@/components/ui";
import { sentenceCase } from "@/components/admin/kit";
import { useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { hasOpenDrafts } from "@/lib/useUnsavedGuard";
import { EmptyState } from "@/components/console/emptyState";
import { PageColumns, Panel } from "@/components/console/panel";
import { useAdminAccess } from "@/app/admin/access";
import { Term } from "@/lib/glossary";
import { useTenant } from "@/lib/api/admin";
import {
  needsPreferenceScrub,
  scrubBlocker,
  useRecordPreferenceScrub,
  useTenantCampaigns,
  useTenantLaunchCheck,
} from "@/lib/api/preferenceScrub";
import type { CampaignSummary } from "@/lib/api/campaigns";

import { WriteReceipt } from "@/components/admin/writeEnd";

import { ClientRow, RowParts } from "../clientRows";
import { ROW } from "../tenantSections";
import { ScrubForm } from "./ScrubForm";
import { ScrubResult, scrubResultTitle } from "./ScrubResult";

/**
 * THE NATIONAL DND SCRUB — the only thing that unblocks promotional dialling.
 *
 * `national_dnd_blocker` refuses every promotional campaign until a run is on file
 * (`national_dnd_scrub_missing`) and again once it has aged out
 * (`national_dnd_scrub_expired`), at launch and on every dispatch tick. The only writer of
 * `preference_scrub_runs` is the admin route this screen calls.
 *
 * THE EXPIRY IS THE THING MOST EASILY GOT WRONG, so it is said three ways: a scrub is good
 * until 23:59:59 IST on the day the provider ran it, the campaign keeps dialling past
 * midnight, and `is_current` is the SERVER's verdict — never `expires_at > now` computed
 * here, because only the server may say whether a late-recorded run satisfies the gate.
 */
export function ScrubRow({ tenantId, slug }: { tenantId: string; slug: string }) {
  const campaigns = useTenantCampaigns(slug);
  const scrubbable = campaigns.data?.filter(needsPreferenceScrub).length;
  return (
    <ClientRow
      id={ROW.scrub}
      title="DND scrub"
      tone="people"
      icon={ShieldBan}
      failed={campaigns.isError && !campaigns.data}
      value={
        scrubbable === undefined
          ? null
          : scrubbable === 0
            ? "Not needed now"
            : `${scrubbable} promotional ${scrubbable === 1 ? "campaign needs" : "campaigns need"} one each day`
      }
      hint={
        <>
          Record a provider&apos;s <Term id="dnd" /> scrub of one promotional campaign. It
          opens that campaign&apos;s launch gate until midnight IST.
        </>
      }
      info={
        <>
          <p>
            It is not the platform-wide do-not-call list (that one is on{" "}
            <Link href="/admin/ops/dnc" className="font-semibold underline">
              Messages, Do-not-call list
            </Link>
            ) and it is not the client&apos;s own suppression list.
          </p>
          <p>
            It is a per-campaign scrub run by a provider against the national register,
            recorded against the campaign it was run for. Only promotional campaigns are
            scoped by the register; transactional and service traffic is not, and no
            scrub is offered for them.
          </p>
        </>
      }
    >
      <ScrubScreen tenantId={tenantId} />
    </ClientRow>
  );
}

function ScrubScreen({ tenantId }: { tenantId: string }) {
  const tenant = useTenant(tenantId).data;
  const slug = tenant?.slug ?? "";
  const campaigns = useTenantCampaigns(slug);
  // `null` until the operator chooses; with exactly one campaign to scrub there is nothing
  // to choose between, so that one is preselected.
  const [chosenId, setChosenId] = useState<string | null>(null);
  // Another campaign was picked while its form was half filled: asked before it is thrown away.
  const [asking, setAsking] = useState<string | null>(null);

  // The tenant layout resolves this before mounting the page.
  if (!tenant) return null;

  const scrubbable = (campaigns.data ?? []).filter(needsPreferenceScrub);
  const campaignId = chosenId ?? (scrubbable.length === 1 ? scrubbable[0].id : "");
  const selected = scrubbable.find((campaign) => campaign.id === campaignId) ?? null;

  return (
    <RowParts>
      {campaigns.error && (
        <div>
          {/* Withheld, not empty: "no campaign needs a scrub" is also a real state, and an
              operator who reads it over a failed read believes there is nothing to unblock. */}
          <ProblemNotice
            what="This client's campaigns did not load."
            error={campaigns.error}
            onRetry={() => campaigns.refetch()}
            note="This is not the same as having none."
          />
        </div>
      )}

      {campaigns.isLoading ? (
        <Skeleton rows={4} />
      ) : !campaigns.data ? null : scrubbable.length === 0 ? (
        <Panel>
        <EmptyState
          message={
            <>
              <span className="block font-semibold text-ink">No campaign here needs a scrub</span>
              <span className="mt-1 block">
                {campaigns.data.length === 0
                  ? "No campaigns yet. Promotional ones appear here."
                  : "All are transactional or service traffic, or finished. Nothing is held."}
              </span>
            </>
          }
        />
        </Panel>
      ) : (
        <>
          <Panel>
            <label htmlFor="scrub-campaign" className={FIELD_LABEL}>
              Promotional campaign
            </label>
            <select
              id="scrub-campaign"
              value={campaignId}
              onChange={(e) => (hasOpenDrafts() ? setAsking(e.target.value) : setChosenId(e.target.value))}
              aria-describedby="scrub-campaign-hint"
              className={FIELD}
            >
              <option value="">Choose a campaign</option>
              {scrubbable.map((campaign) => (
                <option key={campaign.id} value={campaign.id}>
                  {campaign.name} · {campaign.status} ·{" "}
                  {formatWholeCount(String(campaign.contacts))} contacts
                </option>
              ))}
            </select>
            <span id="scrub-campaign-hint" className={FIELD_HINT}>
              A scrub covers one campaign&apos;s list, the one the provider saw.
            </span>
            {/* A phone cuts the closed list after the name, so the rest is said again under it. */}
            {selected && (
              <p className="mt-2 text-meta text-ink-muted sm:hidden">
                {sentenceCase(selected.status)}, {formatWholeCount(String(selected.contacts))} contacts
              </p>
            )}
          </Panel>
          {/* Keyed by campaign: switching campaigns must not carry a half-typed reference
              or a previous result into another campaign's record. */}
          {selected && (
            <ScrubForCampaign key={selected.id} tenantId={tenantId} slug={slug} campaign={selected} />
          )}
          {asking !== null && (
            <ConfirmDialog
              title="Change campaign without saving?"
              confirmLabel="Discard changes"
              cancelLabel="Keep editing"
              pendingLabel="Discarding…"
              error={null}
              onCancel={() => setAsking(null)}
              onConfirm={() => {
                setChosenId(asking);
                setAsking(null);
              }}
            >
              What you typed for this campaign is lost.
            </ConfirmDialog>
          )}
        </>
      )}
    </RowParts>
  );
}

/** The gate's live state for this campaign, then the form that changes it. */
function ScrubForCampaign({
  tenantId,
  slug,
  campaign,
}: {
  tenantId: string;
  slug: string;
  campaign: CampaignSummary;
}) {
  const check = useTenantLaunchCheck(slug, campaign.id);
  const record = useRecordPreferenceScrub(tenantId, slug, campaign.id);
  const recordFeedback = useActionFeedback(record, { errorDisplay: "inline" });
  const write = useAdminAccess("admin:tenants", "record a national DND scrub");
  const blocker = scrubBlocker(check.data);

  // The gate comes first on a phone too: it says whether a scrub is needed at all.
  const gate = (
    <>
      <Panel className="space-y-3">
      {check.isLoading ? (
        <Skeleton rows={2} />
      ) : !check.data ? (
        <ProblemNotice
          what="This campaign's launch check did not load."
          error={check.error ?? new Error("No answer came back.")}
          onRetry={() => check.refetch()}
          note="You can still record a scrub."
        />
      ) : blocker ? (
        <NoticeBox
          tone="stop"
          title={
            blocker.rule === "national_dnd_scrub_expired"
              ? "The scrub on file has expired. This campaign is held"
              : "No scrub on file. This campaign is held"
          }
        >
          {/* The SERVER's sentence, which names the remedy: the launch preview, the
              dispatch tick and this screen must say the same thing. */}
          <p className="mt-1 text-meta opacity-90">{blocker.reason}</p>
        </NoticeBox>
      ) : (
        <NoticeBox
          tone="ok"
          title="The preference-register gate is open for this campaign"
        >
          <p className="text-meta">
            It stops being current at midnight IST.{" "}
            {check.data.ready
              ? "Nothing else is holding this campaign."
              : "Other blockers remain, on the client's campaign screen."}
          </p>
        </NoticeBox>
      )}

      </Panel>
    </>
  );
  return (
    <PageColumns side={gate} sideFirst>
      {/* The result stands in the form's place: everything typed is filed, and one more press
          would only file it again. */}
      {record.data ? (
        <Panel>
          <WriteReceipt
            label={scrubResultTitle(record.data)}
            againLabel="Record another scrub"
            onAgain={() => record.reset()}>
            <ScrubResult result={record.data} />
          </WriteReceipt>
        </Panel>
      ) : (
        <ScrubForm campaign={campaign} record={record} status={recordFeedback.status} write={write} />
      )}
    </PageColumns>
  );
}
