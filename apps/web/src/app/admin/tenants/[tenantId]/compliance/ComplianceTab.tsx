"use client";

import { useTenant } from "@/lib/api/admin";

import { CampaignSetupRow } from "../CampaignSetup";
import { ClientRows, ClientTab } from "../clientRows";
import { ScrubRow } from "../dnd-scrub/ScrubScreen";
import { IdentityRow } from "../kyc/IdentityRow";
import { ReadinessRow } from "../readiness/ReadinessScreen";

/** What the law and the registers ask of this client, and whose move each is. */
export function ComplianceTab({ tenantId, at }: { tenantId: string; at: string }) {
  const tenant = useTenant(tenantId).data;
  // The layout resolves the tenant before this page mounts.
  if (!tenant) return null;
  return (
    <ClientTab tenantId={tenantId} tab="Compliance" at={at}>
      <ClientRows>
        <IdentityRow tenantId={tenantId} tenantName={tenant.name} slug={tenant.slug} />
        <ReadinessRow tenantId={tenantId} />
        <ScrubRow tenantId={tenantId} slug={tenant.slug} />
        <CampaignSetupRow tenantId={tenantId} slug={tenant.slug} />
      </ClientRows>
    </ClientTab>
  );
}
