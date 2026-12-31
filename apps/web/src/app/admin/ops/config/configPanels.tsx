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
import { KeyManagementPanel, SecretsPanel } from "@/app/admin/ops/SecretsPanel";
import { MonoValue } from "@/app/admin/ops/opsLanguage";
import { Panel } from "@/components/console/panel";
import { NoticeBox, formatIST } from "@/components/ui";
import { Why } from "@/components/why";
import { lookup } from "@/lib/lookup";
import type { ConfigList } from "@/lib/api/opsConfig";

import { EnvOnlyKeys } from "./ConfigStatus";
import { LiveApplyStatus } from "./LiveApplyStatus";
import { KEYS_PANEL, panelAnchor } from "./configTopics";

type Access = { allowed: boolean; reason: string | null };

/** The settings and prices are on `platform:config`, the keys on `platform:secrets`. */
export type PanelAccess = { settings: Access; keys: Access & { refused: boolean } };

/**
 * The panels a topic opens on, keyed by the id the server serves in `panels`
 * (`apps/api/ops/config_page.json`). The server decides WHERE a panel sits; this table only knows
 * how to draw each one. Each panel owns its read and its refusal, so it renders whether or not the
 * settings list did.
 */
export const PANELS: Record<string, (access: Access, config: ConfigList) => ReactNode> = {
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
  // From the store's own marker, not from any row's `updated_at`: a reset deletes the row and takes
  // that time with it.
  what_changed: (_access, config) => (
    <LiveApplyStatus
      version={
        <>
          Version <MonoValue>{config.config_version}</MonoValue>
          {config.config_changed_at ? `, last changed ${formatIST(config.config_changed_at)}` : ", never changed here"}
        </>
      }
    />
  ),
};

/**
 * The drawer's title already names a panel that stands alone in it, and the drawer is its frame: its
 * own title is read out and not drawn, with its ⓘ after the line under it, and it has no second box.
 */
const NAMED_ABOVE =
  "[&>*>section:first-child>div:first-child_h2]:sr-only [&>*>section:first-child>div:first-child>div:first-child]:flex " +
  "[&>*>section:first-child>div:first-child>div:first-child]:flex-row-reverse [&>*>section:first-child>div:first-child>div:first-child]:items-center " +
  "[&>*>section:first-child>div:first-child>div:first-child]:justify-end [&>*>section:first-child>div:first-child_p]:mt-0";
const NO_BOX = "border-0! px-0! py-0!";

/** One served panel, or a statement that this console build cannot draw it. */
export function ConfigPanel({
  id,
  access,
  config,
  named = false,
}: {
  id: string;
  access: PanelAccess;
  /** Undefined where the settings could not be read: only the keys, which have a read of their own, show then. */
  config: ConfigList | undefined;
  named?: boolean;
}) {
  if (id === KEYS_PANEL) {
    return (
      <div id={panelAnchor(id)} className="flex min-w-0 scroll-mt-4 flex-col gap-5">
        <Keys access={access.keys} />
      </div>
    );
  }
  const render = lookup(PANELS, id);
  if (render && config) {
    // The id is what a link scrolls to and outlines (`configTopics.panelAnchor`).
    return (
      <div id={panelAnchor(id)} className={`scroll-mt-4 rounded-card ${named ? NAMED_ABOVE : ""}`}>
        <Panel className={`empty:hidden ${named ? NO_BOX : ""}`}>{render(access.settings, config)}</Panel>
      </div>
    );
  }
  return (
    <NoticeBox tone="warn" title="This page cannot show one of its parts">
      <p className="mt-1">
        Unknown panel <MonoValue>{id}</MonoValue>. Reload after the console is updated.
      </p>
    </NoticeBox>
  );
}

/**
 * The keys, on a permission of their own. THE SHARPEST EDGE IN EITHER CONSOLE: refused, this says what
 * each part is for and nothing whatever about what is installed.
 */
function Keys({ access }: { access: PanelAccess["keys"] }) {
  if (access.refused) {
    return (
      <Withheld
        reason={access.reason ?? "Your admin account cannot save or replace credentials."}
        holds={[
          ["Vendor credentials", "Key names and their last four characters."],
          ["Key management", "The active master key and how many keys still use an older one."],
        ]}
      />
    );
  }
  return (
    <>
      <SecretsPanel access={access} />
      <KeyManagementPanel access={access} />
    </>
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
        ["AI prices", "Each model, its company and its price per million tokens."],
        ["What AI companies do with calls", "Whether call speech may use our own model key, and its data-use record."],
        ["What AI companies do with our data", "The models Pip may run on, and each one's data-use record."],
        ["Published dollar rate", "The dollar-to-rupee rate for vendor costs, and its age."],
      ]}
    />
  );
}
