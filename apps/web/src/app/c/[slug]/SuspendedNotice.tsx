"use client";

import { PhoneOff } from "lucide-react";

import { NoticePill } from "@/components/noticePill";
import { useMe } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";

/**
 * We suspended the account: every outgoing call is refused, whoever asks for it. Only the owner and
 * the billing address are emailed, so without this the rest of the team met a refusal with no reason.
 */
export function SuspendedNotice() {
  const { session } = useClientRealm();
  if (useMe(session).data?.organization?.status !== "suspended") return null;
  return (
    <NoticePill
      icon={PhoneOff}
      tone="stop"
      title="Outgoing calls are stopped"
      brief="Callers still get through"
      details={
        <>
          <p className="font-semibold text-ink">We suspended this account and emailed the owner why.</p>
          <ul className="mt-1 space-y-0.5">
            <li>Campaigns and every other call out wait.</li>
            <li>Your agents still answer the people who ring you.</li>
            <li>To put it right, the owner can reply to that email.</li>
          </ul>
        </>
      }
    />
  );
}
