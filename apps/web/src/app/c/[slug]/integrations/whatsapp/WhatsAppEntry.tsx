import { StatusPill } from "@/components/console/statusPill";
import { SECONDARY_BUTTON_SM, type NoticeTone } from "@/components/ui";
import type { IntegrationCredential } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";
import { WHATSAPP_ANCHOR, useWhatsApp } from "@/lib/api/whatsapp";

import { ServiceBox } from "../ProviderBox";
import { rowState } from "./steps";

/**
 * What the accounts know about WhatsApp: a number connected in its own row, or else
 * a key pasted for it, which is tested and removed with the keys.
 */
export function useWhatsAppState(session: Session, providerKeys: IntegrationCredential[]) {
  const overview = useWhatsApp(session);
  const live = overview.data?.accounts.filter((a) => a.status !== "disconnected") ?? [];
  const state: { text: string; tone: NoticeTone } | null = live[0]
    ? (live.map(rowState).find((waits) => waits !== null) ?? { text: "Connected", tone: "ok" })
    : providerKeys.length > 0
      ? { text: "Connected", tone: "ok" }
      : null;
  return {
    /** Its state is not known yet, unless a pasted key already answers it. */
    loading: overview.isPending && state === null,
    state,
    /** Nothing is claimed while it is not known. */
    unread: overview.isError || overview.data === undefined,
    connections: live.length > 0 ? live.flatMap((a) => a.credential_id ?? []) : providerKeys.map((c) => c.id),
  };
}

/** WhatsApp among the accounts agents use. Its state is its row's own word, and its button opens
 *  that row: connecting takes several steps and does not fit here. */
export function WhatsAppEntry({ whatsApp }: { whatsApp: ReturnType<typeof useWhatsAppState> }) {
  const { state, unread } = whatsApp;
  const words = state !== null ? "Manage" : unread ? "See" : "Connect";
  return (
    <ServiceBox
      service="whatsapp"
      name="WhatsApp"
      about={<p>Send confirmations and payment links during calls.</p>}
      state={state ? <StatusPill wrap tone={state.tone}>{state.text}</StatusPill> : null}
      action={
        <a href={`#${WHATSAPP_ANCHOR}`} aria-label={`${words} WhatsApp`} className={SECONDARY_BUTTON_SM}>
          {words}
        </a>
      }
    />
  );
}
