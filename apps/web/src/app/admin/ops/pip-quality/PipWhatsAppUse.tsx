"use client";

import Link from "next/link";

import { configFindHref } from "@/app/admin/ops/config/configSections";
import { ReadFailure } from "@/components/admin/readFailure";
import { WaitingFigures } from "@/components/arc/waiting";
import { Metric, MetricRow } from "@/components/console/metric";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { formatCount } from "@/components/ui";
import { usePipWhatsAppUse } from "@/lib/copilot/whatsapp";
import { lookup } from "@/lib/lookup";

const SWITCH = "pip_whatsapp_enabled";

/** What each setting Pip on WhatsApp may still need is called on its own screen. */
const NEEDS: Record<string, string> = {
  whatsapp_cloud_access_token: "WhatsApp access token",
  whatsapp_cloud_phone_number_id: "WhatsApp sending number ID",
  whatsapp_cloud_account_id: "WhatsApp business account ID",
  meta_app_secret: "Meta app secret",
  pip_whatsapp_number: "our WhatsApp number",
};

/** Pip on our WhatsApp number (D-1320): the switch, what it still needs, and counts. No name, no
 *  number and no message reaches this screen. */
export function PipWhatsAppUse({ enabled }: { enabled: boolean }) {
  const use = usePipWhatsAppUse(enabled);
  const data = use.data;
  return (
    <Section
      panel
      title="Pip on WhatsApp"
      action={
        <Link href={configFindHref(SWITCH)} className={TEXT_ACTION}>
          Settings
        </Link>
      }
    >
      {use.error != null ? (
        <ReadFailure error={use.error} what="Pip on WhatsApp did not load." onRetry={() => void use.refetch()} />
      ) : !data ? (
        <WaitingFigures label="Loading Pip on WhatsApp" />
      ) : (
        <div className="space-y-4">
          <p className="text-body text-ink">
            {!data.switched_on
              ? "Switched off. Clients see “Not available yet”."
              : data.missing.length > 0
                ? "Switched on, but not answering yet."
                : "On. People who linked their number can ask Pip there."}
          </p>
          {data.missing.length > 0 && (
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-body" aria-label="Still to fill in">
              {data.missing.map((key) => (
                <li key={key}>
                  <Link href={configFindHref(key)} className={TEXT_ACTION}>
                    Add {lookup(NEEDS, key) ?? key}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <MetricRow label="Use of Pip on WhatsApp" className="border-b-0 pb-0 md:grid-cols-3">
            <Metric label="People linked" value={formatCount(data.people)} />
            <Metric label="Accounts" value={formatCount(data.accounts)} />
            <Metric label="Messages from them" value={formatCount(data.messages)} />
          </MetricRow>
        </div>
      )}
    </Section>
  );
}
