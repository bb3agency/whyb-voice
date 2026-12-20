import { IconTile } from "@/components/console/iconTile";
import { StatusPill } from "@/components/console/statusPill";
import { SECONDARY_BUTTON_SM, type NoticeTone } from "@/components/ui";
import { PROVIDER_LABELS, type CredentialUsage, type IntegrationCredential } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";
import { WHATSAPP_ANCHOR, useWhatsApp } from "@/lib/api/whatsapp";
import { wordsFor } from "@/lib/plainWords";

import { UsedBy } from "../UsedBy";
import { connectionSteps, headline } from "./steps";

/** WhatsApp in the list of accounts agents use. Its state is the section's own word, and its
 *  button goes to that section: connecting takes several steps and does not fit a row. */
export function WhatsAppRow({
  session,
  usage,
  providerKeys,
}: {
  session: Session;
  usage: readonly CredentialUsage[] | undefined;
  /** Keys pasted for WhatsApp, which are tested and removed beside the list. */
  providerKeys: IntegrationCredential[];
}) {
  const overview = useWhatsApp(session);
  const unread = overview.isError || overview.data === undefined;
  const live = overview.data?.accounts.filter((a) => a.status !== "disconnected") ?? [];
  // Nothing is claimed while the state is unknown, unless a pasted key already answers it.
  const state: { text: string; tone: NoticeTone } | null = live[0]
    ? headline(live[0], connectionSteps(live[0]))
    : providerKeys.length > 0
      ? { text: "Connected", tone: "ok" }
      : overview.data
        ? { text: "Not connected", tone: "neutral" }
        : null;
  const names =
    live.length > 0
      ? live.map((a) => a.display_phone_number ?? "Number being set up")
      : providerKeys.map((c) => `${c.label}, ${wordsFor(PROVIDER_LABELS, c.kind)}`);
  const connections =
    live.length > 0 ? live.flatMap((a) => a.credential_id ?? []) : providerKeys.map((c) => c.id);

  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="flex min-w-0 items-start gap-4">
        <IconTile service="whatsapp" />
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-body font-semibold text-ink">
            WhatsApp
            {state ? <StatusPill tone={state.tone}>{state.text}</StatusPill> : null}
          </p>
          <p className="text-meta text-ink-muted">Send confirmations and payment links during calls.</p>
        </div>
      </div>
      <div className="min-w-0 space-y-1.5 sm:text-right">
        {names.length > 0 ? (
          <div>
            {names.map((name, i) => (
              <p key={`${i}-${name}`} className="text-body text-ink tabular-nums [overflow-wrap:anywhere]">
                {name}
              </p>
            ))}
            <UsedBy usage={usage} ids={connections} />
          </div>
        ) : null}
        <a href={`#${WHATSAPP_ANCHOR}`} className={SECONDARY_BUTTON_SM}>
          {names.length > 0 ? "Manage WhatsApp" : unread ? "See WhatsApp" : "Connect WhatsApp"}
        </a>
      </div>
    </li>
  );
}
