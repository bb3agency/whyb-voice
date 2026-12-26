"use client";

import type { ReactNode } from "react";

import { DashboardDataUsePanel } from "@/app/admin/ops/DashboardDataUsePanel";
import { DigiLockerPanel } from "@/app/admin/ops/DigiLockerPanel";
import { EngineMinutePricePanel } from "@/app/admin/ops/EngineMinutePricePanel";
import { FxRatePanel } from "@/app/admin/ops/FxRatePanel";
import { InCallDataUsePanel } from "@/app/admin/ops/InCallDataUsePanel";
import { ModelPricingPanel } from "@/app/admin/ops/ModelPricingPanel";
import { NumberPricePanel } from "@/app/admin/ops/NumberPricePanel";
import { PublicLookupsPanel } from "@/app/admin/ops/PublicLookupsPanel";
import { RateCardPanel } from "@/app/admin/ops/RateCardPanel";
import { TtsPlanFeePanel } from "@/app/admin/ops/TtsPlanFeePanel";
import { MonoValue } from "@/app/admin/ops/opsLanguage";
import { Panel } from "@/components/console/panel";
import { NoticeBox } from "@/components/ui";
import { Why } from "@/components/why";
import { lookup } from "@/lib/lookup";
import type { ConfigList } from "@/lib/api/opsConfig";

import { EnvOnlyKeys } from "./ConfigStatus";
import { panelAnchor } from "./configSections";

type Access = { allowed: boolean; reason: string | null };

/**
 * The panels a section mounts beside its settings, keyed by the id the server serves in
 * `panels_before` / `panels_after` (`apps/api/ops/config_catalog.py`). The server decides
 * WHERE a panel sits; this table only knows how to draw each one. Each panel owns its read
 * and its refusal, so it renders whether or not the settings list did.
 */
const PANELS: Record<string, (access: Access, config: ConfigList) => ReactNode> = {
  // Above the self-serve price it dates (D-547): recording a card rewrites that price.
  rate_card: (access) => <RateCardPanel access={access} />,
  // A voice platform that reports no call cost is sold only at an attested rate.
  engine_minute_price: (access) => <EngineMinutePricePanel access={access} />,
  // Read-only: the operator's control over the live rate is its fallback setting.
  fx_rate: () => <FxRatePanel />,
  // Client number purchases are refused until this price is attested.
  number_price: () => <NumberPricePanel />,
  tts_plan_fee: (access) => <TtsPlanFeePanel access={access} />,
  // A model becomes available on a confirmed price, so prices sit with the models.
  model_pricing: (access) => <ModelPricingPanel access={access} />,
  // Our own model is switched on only once caller speech is attested for its provider.
  in_call_data_use: (access) => <InCallDataUsePanel access={access} />,
  dashboard_data_use: (access) => <DashboardDataUsePanel access={access} />,
  // Use and cost of agents looking public facts up, above the settings that limit them (D-1164).
  public_lookups: (access) => <PublicLookupsPanel access={access} />,
  // The address to register and whether the saved ID and secret are taken (D-1213).
  digilocker: (access) => <DigiLockerPanel access={access} />,
  server_only_keys: (_access, config) => <EnvOnlyKeys keys={config.bootstrap} />,
};

/** One served panel, or a statement that this console build cannot draw it. */
export function ConfigPanel({ id, access, config }: { id: string; access: Access; config: ConfigList }) {
  const render = lookup(PANELS, id);
  // The id is what the config search jumps to and highlights (`configSections.panelAnchor`).
  if (render) {
    return (
      <div id={panelAnchor(id)} className="scroll-mt-4 rounded-card">
        <Panel className="empty:hidden">{render(access, config)}</Panel>
      </div>
    );
  }
  return (
    <NoticeBox
      tone="warn"
      title="This console cannot show one of this section's panels"
    >
      <p className="mt-1">
        Unknown panel <MonoValue>{id}</MonoValue>. Reload after the console is updated.
      </p>
    </NoticeBox>
  );
}

/**
 * What a session without the permission is told: why, once, and what the section would hold.
 * Its subjects, never a value, and nothing about what is or is not set.
 */
export function Withheld({ reason, holds }: { reason: string; holds: readonly (readonly [string, string])[] }) {
  return (
    <Panel>
      <NoticeBox tone="neutral" title={reason}>
        <Why label="What is hidden?" className="mt-1">
          <ul className="space-y-1.5">
            {holds.map(([name, what]) => (
              <li key={name}>
                <span className="font-semibold text-ink">{name}.</span> {what}
              </li>
            ))}
          </ul>
        </Why>
      </NoticeBox>
    </Panel>
  );
}

export function WithheldSettings({ reason }: { reason: string | null }) {
  return (
    <Withheld
      reason={reason ?? "Your admin account cannot change platform configuration."}
      holds={[
        ["Platform configuration", "Every setting you can change here, with its current value."],
        ["Model prices", "Each model, its company and its price per million tokens."],
        ["In-call data use", "Whether call speech may use our own model key, and its data-use record."],
        ["Dashboard AI data use", "The models Pip may run on, and each one's data-use record."],
        ["Exchange rate", "The dollar-to-rupee rate for vendor costs, and its age."],
      ]}
    />
  );
}
