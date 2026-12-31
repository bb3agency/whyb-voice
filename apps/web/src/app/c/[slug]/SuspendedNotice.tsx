"use client";

import { PhoneOff } from "lucide-react";

import { NoticePill } from "@/components/noticePill";
import { useMe } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useWallet } from "@/lib/api/wallet";
import { say } from "@/lib/words/say";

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
      title={say("Outgoing calls are stopped")}
      brief={say("Callers still get through")}
      details={
        <>
          <p className="font-semibold text-ink">{say("We suspended this account and emailed the owner why.")}</p>
          <ul className="mt-1 space-y-0.5">
            <li>{say("Campaigns and every other call out wait.")}</li>
            <li>{say("Your agents still answer the people who ring you.")}</li>
            <li>{say("To put it right, the owner can reply to that email.")}</li>
          </ul>
        </>
      }
    />
  );
}

/**
 * A payment is disputed with the client's bank: the dial gate refuses every outgoing call until it is
 * decided, and adding credit does not change that. Not shown while the account is suspended, which
 * stops the same calls.
 */
export function DisputeNotice() {
  const { session } = useClientRealm();
  const disputed = useWallet(session).data?.payment_disputed === true;
  const suspended = useMe(session).data?.organization?.status === "suspended";
  if (!disputed || suspended) return null;
  return (
    <NoticePill
      icon={PhoneOff}
      tone="stop"
      title={say("Outgoing calls are stopped")}
      brief={say("A payment is disputed")}
      details={
        <>
          <p className="font-semibold text-ink">{say("Your bank is deciding a disputed payment.")}</p>
          <ul className="mt-1 space-y-0.5">
            <li>{say("Campaigns and every other call out wait.")}</li>
            <li>{say("This pause does not stop incoming calls.")}</li>
            <li>{say("We email you once it is decided.")}</li>
          </ul>
        </>
      }
    />
  );
}
