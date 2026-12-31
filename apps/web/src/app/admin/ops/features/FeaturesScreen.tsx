"use client";

import { useSearchParams } from "next/navigation";

import { identityAnswerPending, useAdminAccess, useAdminMe } from "@/app/admin/access";
import { WithheldSettings } from "@/app/admin/ops/config/configPanels";
import { StoreHealth } from "@/app/admin/ops/config/ConfigStatus";
import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { ReadFailure } from "@/components/admin/readFailure";
import { PageStack, Panel } from "@/components/console/panel";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { Skeleton } from "@/components/ui";
import { useClientFeatures, type ClientFeatures } from "@/lib/api/clientFeatures";
import { useOpsConfig, type ConfigList } from "@/lib/api/opsConfig";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { FeatureRow } from "./FeatureRow";

type Access = ReturnType<typeof useAdminAccess>;

/**
 * WHAT CLIENTS CAN USE (D-1403): one switch per feature over every client, how many used it lately,
 * and what a client starts with until it chooses. The rows and their words are served
 * (`GET /v1/ops/client-features`); each switch is a setting, read and written as the configuration's
 * own are, so every change is confirmed, reasoned and audited there.
 */
export function FeaturesScreen() {
  const access = useAdminAccess("platform:config", "switch client features on or off");
  const waiting = identityAnswerPending(useAdminMe());
  useCopilotSurface({
    route: "/admin/ops/features",
    title: "Client features",
    realm: "admin",
    fields: [],
    facts: [
      {
        key: "what_is_here",
        label: "What this page holds",
        value:
          "One switch per client feature. Off stops it for every client at once and hides it from them, with their own choices kept. " +
          "On, each client chooses. Starting values are what a client has until it chooses its own.",
      },
    ],
    apply: noFill,
  });
  return (
    <PageStack rows>
      <CampaignTop list />
      {waiting ? (
        <Panel>
          <Skeleton rows={8} label="Loading what clients can use" />
        </Panel>
      ) : access.refused ? (
        <Panel>
          <WithheldSettings reason={access.reason} />
        </Panel>
      ) : (
        <Features access={access} />
      )}
    </PageStack>
  );
}

/** Mounted only for a session that may read the settings, so the reads fire only then. */
function Features({ access }: { access: Access }) {
  const features = useClientFeatures();
  const config = useOpsConfig();
  const failed = [features, config].find((read) => read.error && !read.data);
  if (failed) {
    return (
      <Panel>
        <ReadFailure error={failed.error} what="What clients can use did not load." onRetry={() => void failed.refetch()} />
      </Panel>
    );
  }
  if (!features.data || !config.data) {
    return (
      <Panel>
        <Skeleton rows={8} label="Loading what clients can use" />
      </Panel>
    );
  }
  return (
    <>
      <p className="text-body text-ink-muted">Off stops it for every client at once. On, each client chooses for themselves.</p>
      {config.error ? (
        <Panel>
          <ReadAgainFailed what="The switches did not refresh." read={config} />
        </Panel>
      ) : null}
      <StoreHealth config={config.data} />
      <Groups features={features.data} config={config.data} access={access} />
    </>
  );
}

function Groups({ features, config, access }: { features: ClientFeatures; config: ConfigList; access: Access }) {
  const wanted = useSearchParams().get("setting");
  const fields = new Map(config.fields.map((field) => [field.key, field]));
  return features.groups.map((group) => (
    <Panel key={group.id} as="section">
      <h2 className="text-heading text-ink">{group.label}</h2>
      <ul className="-mx-(--panel-x) -mb-(--panel-y) mt-(--panel-y) divide-y divide-line border-t border-line">
        {group.features.map((feature) => {
          const field = fields.get(feature.master);
          return field ? (
            <FeatureRow key={feature.id} feature={feature} field={field} days={features.days} fields={fields} access={access} wanted={wanted} />
          ) : (
            <li key={feature.id} className="px-(--panel-x) py-3.5">
              <h3 className="text-body font-semibold text-ink">{feature.label}</h3>
              <p className="text-meta text-warn">This page and the platform are on different versions. Reload it.</p>
            </li>
          );
        })}
      </ul>
    </Panel>
  ));
}
