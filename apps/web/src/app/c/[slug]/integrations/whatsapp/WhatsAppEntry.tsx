import { StatusPill } from "@/components/console/statusPill";
import { SECONDARY_BUTTON_SM, type NoticeTone } from "@/components/ui";
import { PROVIDER_LABELS, type CredentialUsage, type IntegrationCredential } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";
import { WHATSAPP_ANCHOR, useWhatsApp } from "@/lib/api/whatsapp";
import { wordsFor } from "@/lib/plainWords";

import { AccountLine, ProviderBox } from "../ProviderBox";
import { UsedBy } from "../UsedBy";
import { connectionSteps, headline } from "./steps";

/**
 * What the list of accounts knows about WhatsApp: a number connected in the section below, or else
 * a key pasted for it, which is tested and removed with the keys.
 */
export function useWhatsAppState(session: Session, providerKeys: IntegrationCredential[]) {
  const overview = useWhatsApp(session);
  const live = overview.data?.accounts.filter((a) => a.status !== "disconnected") ?? [];
  const state: { text: string; tone: NoticeTone } | null = live[0]
    ? headline(live[0], connectionSteps(live[0]))
    : providerKeys.length > 0
      ? { text: "Connected", tone: "ok" }
      : null;
  return {
    /** Which group it stands in is not known yet, unless a pasted key already answers it. */
    loading: overview.isPending && state === null,
    connected: state !== null,
    state,
    /** Nothing is claimed while it is not known. */
    unread: overview.isError || overview.data === undefined,
    names:
      live.length > 0
        ? live.map((a) => a.display_phone_number ?? "Number being set up")
        : providerKeys.map((c) => `${c.label}, ${wordsFor(PROVIDER_LABELS, c.kind)}`),
    connections: live.length > 0 ? live.flatMap((a) => a.credential_id ?? []) : providerKeys.map((c) => c.id),
  };
}

/** WhatsApp among the accounts agents use. Its state is the section's own word,
 *  and its button goes to that section: connecting takes several steps and does not fit here. */
export function WhatsAppEntry({
  whatsApp,
  usage,
}: {
  whatsApp: ReturnType<typeof useWhatsAppState>;
  usage: readonly CredentialUsage[] | undefined;
}) {
  const { state, unread, names, connections } = whatsApp;
  const about = { service: "whatsapp", name: "WhatsApp", what: "Send confirmations and payment links during calls." };
  const button = (words: string) => (
    <a href={`#${WHATSAPP_ANCHOR}`} className={SECONDARY_BUTTON_SM}>
      {words}
    </a>
  );
  if (state === null) return <ProviderBox {...about} action={button(unread ? "See WhatsApp" : "Connect WhatsApp")} />;
  return (
    <ProviderBox
      {...about}
      state={<StatusPill wrap tone={state.tone}>{state.text}</StatusPill>}
      action={button("Manage WhatsApp")}
    >
      <AccountLine>
        {names.map((name, i) => (
          <p key={`${i}-${name}`} className="text-body font-semibold text-ink tabular-nums [overflow-wrap:anywhere]">
            {name}
          </p>
        ))}
        <UsedBy usage={usage} ids={connections} />
      </AccountLine>
    </ProviderBox>
  );
}
