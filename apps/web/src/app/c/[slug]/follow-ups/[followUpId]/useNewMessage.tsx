"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

import { TEXT_ACTION } from "@/components/console/section";
import type { OfferedMessage } from "@/lib/api/followUpPeople";
import { followUpKeys } from "@/lib/api/followUps";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { TEMPLATE_REVIEW_HOURS, useWhatsApp, useWhatsAppTemplates, whatsappConnectPath, type WhatsAppTemplate } from "@/lib/api/whatsapp";
import { listWords } from "@/lib/dayWords";
import { plainWords } from "@/lib/plainWords";
import { FOLLOW_UP_REPLIES } from "@/lib/whatsappMessage";

import { NewMessage } from "../../integrations/whatsapp/MessageEditor";

const named = (name: string) => `“${plainWords(name)}”`;

/**
 * Writing a WhatsApp message without leaving the card that will send it, in the same editor as
 * Integrations. Meta has to approve it first, so until then it is said to wait and cannot be chosen;
 * approved at once, it is chosen, and the owner's own Save puts it into force.
 */
export function useNewMessage({
  enabled,
  offered,
  used,
  onUse,
}: {
  enabled: boolean;
  offered: readonly OfferedMessage[];
  /** The messages the card sends already. */
  used: readonly string[];
  /** Null while the card holds as many as it takes. */
  onUse: ((templateId: string) => void) | null;
}): { /** Null where this person cannot write one here. */ write: (() => void) | null; standing: ReactNode; drawer: ReactNode } {
  const { session, href } = useClientRealm();
  const client = useQueryClient();
  const may = useWriteAccess(session, "org:manage", "write a WhatsApp message").allowed && enabled;
  const account = useWhatsApp(session, may).data?.accounts.find((each) => each.status === "connected");
  const templates = useWhatsAppTemplates(session, may && account !== undefined).data;
  const [open, setOpen] = useState(false);
  /** The one written here last. */
  const [made, setMade] = useState<WhatsAppTemplate | null>(null);

  /** Meta took it at once, so it goes onto the card as soon as the card may send it. */
  const [choose, setChoose] = useState(false);

  const now = templates?.find((each) => each.id === made?.id) ?? made;
  const waits = (each: WhatsAppTemplate) => each.status === "pending" || each.status === "draft";
  const waiting = [
    ...new Set([...(templates ?? []).filter((each) => each.account_id === account?.id && each.origin === "client" && waits(each)), ...(now && waits(now) ? [now] : [])].map((each) => each.name)),
  ];
  const allowed = now && !used.includes(now.id) ? offered.find((each) => each.template_id === now.id) : undefined;
  const ready = allowed?.fills_itself ? allowed : null;
  const readyId = ready?.template_id;
  useEffect(() => {
    if (!choose || !readyId || !onUse) return;
    setChoose(false);
    onUse(readyId);
  }, [choose, readyId, onUse]);
  const failed = now && ["rejected", "submit_failed", "disabled", "paused"].includes(now.status) ? now : null;

  const standing =
    waiting.length > 0 || allowed || failed ? (
      <div role="status" className="mt-3 space-y-1.5 rounded-md bg-(--place-tint) px-3 py-2 text-body text-ink">
        {waiting.length > 0 ? (
          <p>{`Waiting for Meta: ${listWords(waiting.map(named))}. It answers in up to ${TEMPLATE_REVIEW_HOURS} hours. Once approved, you can choose ${waiting.length === 1 ? "it" : "them"} here.`}</p>
        ) : null}
        {ready ? (
          <p className="flex flex-wrap items-center gap-x-4">
            {`${named(ready.name)} is approved.`}
            {onUse ? (
              <button type="button" className={TEXT_ACTION} onClick={() => onUse(ready.template_id)}>
                Use it
              </button>
            ) : null}
          </p>
        ) : null}
        {allowed && !ready ? <p>{`${named(allowed.name)} is approved, but it has a blank only you can fill.`}</p> : null}
        {failed ? (
          <p className="flex flex-wrap items-center gap-x-4">
            {failed.status === "submit_failed" ? `${named(failed.name)} did not reach Meta.` : `Meta does not allow ${named(failed.name)}.`}
            <Link href={href(whatsappConnectPath(session.orgSlug))} className={TEXT_ACTION}>
              Open it in WhatsApp
            </Link>
          </p>
        ) : null}
      </div>
    ) : null;

  return {
    write: may && account ? () => setOpen(true) : null,
    standing,
    drawer:
      open && account ? (
        <NewMessage
          session={session}
          account={account}
          button={FOLLOW_UP_REPLIES}
          onMade={(template) => {
            setMade(template);
            setChoose(template.status === "approved");
            // What the cards may send is the server's to say again.
            void client.invalidateQueries({ queryKey: followUpKeys.all(session.orgSlug) });
          }}
          onClose={() => setOpen(false)}
        />
      ) : null,
  };
}
