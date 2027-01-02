"use client";

import { DoorClosed, Flag, History, Pause, PhoneForwarded, Play, Store, UserPlus, CircleDot } from "lucide-react";

import { openFold } from "@/app/c/[slug]/campaigns/FoldSection";
import { Panel } from "@/components/console/panel";
import { SECONDARY_BUTTON_SM, formatCountOf, formatIST } from "@/components/ui";
import { adminSession, useCachedTenant, useTenant, useTenantInvitations, type TenantSummary } from "@/lib/api/admin";
import { useTenantActivity } from "@/lib/api/adminAccount";
import { useAdminBusinessProfile } from "@/lib/api/businessProfile";
import { agentOverridesSummary, pauseLabel, useAdminOrganizationCallHandling } from "@/lib/api/callHandling";
import { useClosure } from "@/lib/api/closure";
import { useTenantErasures } from "@/lib/api/erasure";
import { useFeatureFlags } from "@/lib/api/featureFlags";
import { useTenantMembers } from "@/lib/api/tenantMembers";

import { ActivityScreen, actionWords } from "../activity/ActivityScreen";
import { CallHandlingScreen } from "../call-handling/CallHandlingScreen";
import { ClientRow, ClientRows, ClientTab } from "../clientRows";
import { ClosureScreen, closureWords } from "../closure/ClosureScreen";
import { FeatureFlagsScreen } from "../feature-flags/FeatureFlagsScreen";
import { LifecycleScreen } from "../lifecycle/LifecycleScreen";
import { PeopleScreen } from "../members/PeopleScreen";
import { ProfileScreen } from "../profile/ProfileScreen";
import { tenantStateLabel } from "../statePill";
import { ROW } from "../tenantSections";

/** The account's own record: who they are, who may sign in, its state and its end. */
export function AccountTab({ tenantId, at }: { tenantId: string; at: string }) {
  // The layout has made this read. The closing address asks the cache alone: an erased client's is a 404
  // that the layout deliberately mounts past.
  useTenant(at === "/closure" ? "" : tenantId);
  const tenant = useCachedTenant(tenantId).data;
  if (!tenant && at === "/closure") {
    // Of an erased client only the closing record is left to read.
    return (
      <Panel>
        <ClosureScreen tenantId={tenantId} />
      </Panel>
    );
  }
  return (
    <ClientTab tenantId={tenantId} tab="Account" at={at}>
      <ClientRows>
        <BusinessRow tenantId={tenantId} />
        <TeamRow tenantId={tenantId} />
        <HandlingRow tenantId={tenantId} />
        <ActivityRow tenantId={tenantId} />
        <FlagsRow tenantId={tenantId} />
        {tenant && <StateRow tenant={tenant} />}
        <CloseRow tenantId={tenantId} />
      </ClientRows>
    </ClientTab>
  );
}

function BusinessRow({ tenantId }: { tenantId: string }) {
  const profile = useAdminBusinessProfile(tenantId);
  const data = profile.data;
  const steps = data?.setup.steps ?? [];
  // As the client's own page counts them: one they skipped is not an answer.
  const answered = steps.filter((step) => step.state === "done").length;
  const ready = data?.blockers.length === 0;
  return (
    <ClientRow
      id={ROW.business}
      title="Business details"
      tone="settings"
      icon={Store}
      failed={profile.isError && !data}
      value={data ? `${answered} of ${steps.length} answered` : null}
      chip={data && !ready ? "Not ready for calls" : undefined}
      chipTone="warn"
      done={ready && data.setup.complete}
    >
      <ProfileScreen tenantId={tenantId} />
    </ClientRow>
  );
}

function TeamRow({ tenantId }: { tenantId: string }) {
  const members = useTenantMembers(tenantId);
  const invitations = useTenantInvitations(tenantId);
  const people = members.data;
  const invited = invitations.data?.length;
  // As the server counts them (`tenancy/members.lock_owner_ids`).
  const owned = people?.some((person) => person.role === "owner" && !person.deactivated);
  return (
    <ClientRow
      id={ROW.team}
      title="Team"
      tone="results"
      icon={UserPlus}
      failed={(members.isError && !people) || (invitations.isError && !invitations.data)}
      value={
        people && invited !== undefined
          ? `${formatCountOf(people.length, "person", "people")}, ${invited} invited`
          : null
      }
      chip={people && !owned ? "No owner" : undefined}
      chipTone="warn"
    >
      <PeopleScreen tenantId={tenantId} />
    </ClientRow>
  );
}

function HandlingRow({ tenantId }: { tenantId: string }) {
  const handling = useAdminOrganizationCallHandling(tenantId);
  const data = handling.data;
  return (
    <ClientRow
      id={ROW.handling}
      title="Call handling"
      tone="people"
      icon={PhoneForwarded}
      failed={handling.isError && !data}
      value={data ? `Pause before replying: ${pauseLabel(data.turn_silence_ms_effective)}` : null}
      hint="For agents without their own settings, from the next call. A row with no note uses the WHYB Voice default."
      info={data ? <p>{agentOverridesSummary(data)}</p> : undefined}
    >
      <CallHandlingScreen tenantId={tenantId} />
    </ClientRow>
  );
}

function ActivityRow({ tenantId }: { tenantId: string }) {
  const activity = useTenantActivity(tenantId, { offset: 0, actorType: "all" });
  const newest = activity.data?.entries[0];
  return (
    <ClientRow
      id={ROW.activity}
      title="Activity"
      tone="progress"
      icon={History}
      failed={activity.isError && !activity.data}
      value={
        newest
          ? `Last: ${actionWords(newest.action).toLowerCase()}, ${formatIST(newest.at)}`
          : activity.data
            ? "Nothing recorded yet"
            : null
      }
    >
      <ActivityScreen tenantId={tenantId} />
    </ClientRow>
  );
}

function FlagsRow({ tenantId }: { tenantId: string }) {
  const flags = useFeatureFlags(tenantId);
  const own = flags.data?.items.filter((flag) => flag.override !== null).length;
  return (
    <ClientRow
      id={ROW.flags}
      title="Feature flags"
      tone="details"
      icon={Flag}
      failed={flags.isError && !flags.data}
      value={own === undefined ? null : own === 0 ? "All as usual" : `${own} set for this client`}
      hint="Betas and debug views for this client. Applies the next time they use it."
    >
      <FeatureFlagsScreen tenantId={tenantId} />
    </ClientRow>
  );
}

function StateRow({ tenant }: { tenant: TenantSummary }) {
  const suspended = tenant.status === "suspended";
  return (
    <ClientRow
      id={ROW.state}
      title="Account state"
      tone="agent"
      icon={CircleDot}
      value={suspended ? "Outgoing calls are stopped" : tenantStateLabel(tenant.status)}
      chip={suspended ? "Suspended" : undefined}
      chipTone="warn"
      action={
        // It opens the row: a suspension takes a reason, which the client is sent.
        suspended || tenant.status === "active" ? (
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            aria-label={suspended ? "Reactivate the account…" : "Suspend the account…"}
            onClick={() => openFold(ROW.state)}
          >
            {suspended ? <Play aria-hidden className="h-3.5 w-3.5" /> : <Pause aria-hidden className="h-3.5 w-3.5" />}
            {suspended ? "Reactivate" : "Suspend"}
          </button>
        ) : undefined
      }
    >
      <LifecycleScreen tenantId={tenant.id} />
    </ClientRow>
  );
}

function CloseRow({ tenantId }: { tenantId: string }) {
  const closure = useClosure(tenantId);
  const data = closure.data;
  const erasures = useTenantErasures(adminSession(), tenantId, data?.closed_at != null);
  const words = data ? closureWords(data, erasures.data?.some((row) => row.status !== "completed")) : null;
  return (
    <ClientRow
      id={ROW.close}
      title="Close the account"
      tone="test"
      icon={DoorClosed}
      failed={closure.isError && !data}
      value={data ? (words ? null : data.status === "churned" ? "Closed" : "Not closing") : null}
      chip={words}
      chipTone={data?.erased_at == null && data?.days_remaining != null ? "warn" : "neutral"}
      hint="End this client's relationship. It can be undone until their records are erased."
    >
      <ClosureScreen tenantId={tenantId} />
    </ClientRow>
  );
}
