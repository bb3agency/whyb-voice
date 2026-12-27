"use client";

/**
 * The strip above every client screen while the phone service is not answering.
 *
 * Driven by the platform's own health read (`GET /v1/phone-service`), not by the request a
 * screen happened to make, so every client sees the same thing at the same time and it goes
 * away by itself when the service answers. One line, and the rest when it is pressed: the
 * owner needs to know their calls are paused and that nothing is needed from them.
 *
 * It names no provider (D-679): to a client this is "our phone service".
 */

import { useEffect } from "react";
import { Phone, PhoneOff } from "lucide-react";

import { NoticePill } from "@/components/noticePill";
import { formatIST } from "@/components/ui";
import { siteUrl } from "@/lib/site";
import { ApiProblem } from "@/lib/api/client";
import { useMe } from "@/lib/api/hooks";
import {
  TEST_CALLS_PAUSED,
  isPhoneServiceDown,
  usePhoneService,
  usePhoneServiceDown,
  useRefreshPhoneService,
} from "@/lib/api/phoneService";
import { useClientRealm } from "@/lib/api/session";
import { say, sayWith } from "@/lib/words/say";

/**
 * For a test-call button: whether to disable it now, and whether its last error was the
 * outage rather than a failure. A press that met the outage refreshes the shared read, so
 * the banner and every other test-call button switch at once instead of at the next poll.
 * Disabling reads only the live state, so the button comes back as soon as it answers even
 * though the old error is still on the mutation.
 */
export function useTestCallsPaused(error: unknown): { paused: boolean; errorIsPause: boolean } {
  const { session } = useClientRealm();
  const paused = usePhoneServiceDown(session);
  const refresh = useRefreshPhoneService();
  const errorIsPause = isPhoneServiceDown(error);
  const errorIsOutage =
    errorIsPause || (error instanceof ApiProblem && error.code === "engine_unreachable");
  useEffect(() => {
    if (errorIsOutage) refresh();
    // Once per error, not per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error]);
  return { paused, errorIsPause };
}

/** The reason beside a disabled test-call button. */
export function TestCallsPausedNote({ className = "mt-2" }: { className?: string }) {
  return (
    <p role="status" className={`${className} text-meta text-ink-muted`}>
      {TEST_CALLS_PAUSED}
    </p>
  );
}

export function PhoneServiceBanner() {
  const { session } = useClientRealm();
  const service = usePhoneService(session);
  if (service.data?.state !== "not_answering") return null;
  return (
    <NoticePill
      icon={Phone}
      tone="stop"
      title={
        <>
          {sayWith("Calls {are} not connecting", { are: <span className="max-sm:sr-only">are</span> })}
        </>
      }
      brief={say("We are on it")}
      action={{ href: siteUrl("/status"), label: say("See status") }}
      details={
        <>
          <p className="font-semibold text-ink">{say("Our phone service is not answering. Your calls resume by themselves.")}</p>
          <ul className="mt-1 space-y-0.5">
            {service.data.since && <li>{say("Since {since}.", { since: formatIST(service.data.since) })}</li>}
            <li>{say("Callers may not get through to your own numbers until it is back.")}</li>
            <li>{say("Campaigns wait, then carry on where they stopped.")}</li>
            <li>{say("Anything you save is kept and goes live by itself.")}</li>
            <li>{say("Test calls come back when it answers.")}</li>
          </ul>
        </>
      }
    />
  );
}

/**
 * Our team stopped every outgoing call of the platform. Silent where a notice beside it already says
 * why no call goes out: the phone service not answering, or this account suspended.
 */
export function OutgoingStoppedNotice() {
  const { session } = useClientRealm();
  const service = usePhoneService(session).data;
  const suspended = useMe(session).data?.organization?.status === "suspended";
  if (!service?.outgoing_stopped || service.state === "not_answering" || suspended) return null;
  return (
    <NoticePill
      icon={PhoneOff}
      tone="stop"
      title={say("Outgoing calls are paused")}
      brief={say("Callers still get through")}
      details={
        <>
          <p className="font-semibold text-ink">{say("We have paused all outgoing calls for now. You do not need to do anything.")}</p>
          <ul className="mt-1 space-y-0.5">
            <li>{say("Your agents still answer the people who ring you.")}</li>
            <li>{say("Campaigns wait, then carry on where they stopped.")}</li>
            <li>{say("Test calls work again when calls go out.")}</li>
          </ul>
        </>
      }
    />
  );
}
