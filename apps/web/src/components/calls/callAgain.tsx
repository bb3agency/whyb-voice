"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { fixDestination } from "@/app/c/[slug]/campaigns/blockerCopy";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ProblemNotice, SECONDARY_BUTTON_SM } from "@/components/ui";
import { usePlaceCallAgain } from "@/lib/api/cutShort";
import { useWriteAccess } from "@/lib/api/hooks";
import { makeCallHref } from "@/lib/api/oneCall";
import { useClientRealm } from "@/lib/api/session";
import { useFromHere } from "@/lib/useWayBack";
import { useMarkCallFollowUp } from "@/lib/api/swipe";
import { say, sayGiven } from "@/lib/words/say";

/** A row's title as a link, beside buttons of its own. */
export const ROW_LINK =
  "rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:relative touch:after:absolute touch:after:-inset-y-4 touch:after:inset-x-0 touch:after:content-['']";

/**
 * The two answers to a call we cut short: ring them again, or no need. The buttons
 * and what the server said go in different places of a row, so this gives both. A refusal
 * stays in the row with its way out; out of hours, that is picking a time.
 */
export function useCallAgain(
  callId: string,
  who: string,
  { variant = "secondary-sm", label, icon }: { variant?: "primary-sm" | "secondary-sm"; label?: string; icon?: ReactNode } = {},
): { /** The first of them alone. */ call: ReactNode; buttons: ReactNode; answer: ReactNode } {
  const { session, href } = useClientRealm();
  const dial = useWriteAccess(session, "calls:place", say("place calls"));
  const mark = useWriteAccess(session, "leads:write", say("mark calls"));
  const place = usePlaceCallAgain(session);
  const placing = useActionFeedback(place, {
    errorDisplay: "inline",
    successToast: (out) => (out.status === "queued" ? say("Calling them now") : null),
  });
  const setMark = useMarkCallFollowUp(session);
  const marking = useActionFeedback(setMark, {
    errorTitle: say("Could not take them off"),
    successToast: (out) => (out.state === "resolved" ? say("Taken off the list") : null),
    undo: (out) => setMark.mutate({ callId, state: out.previous_state, expectedState: out.state }),
  });

  const blocked = place.data?.status === "blocked" ? place.data : null;
  const from = useFromHere();
  const at = (path: string) => from(href(`/c/${session.orgSlug}${path}`));
  const fix =
    blocked?.blocked_rule === "calling_hours"
      ? { href: href(makeCallHref(session.orgSlug, { call: callId, later: true })), label: say("Pick a time") }
      : fixDestination(blocked?.blocked_rule ?? "", at);

  const call = (
        <ActionButton
          variant={variant}
          // A refusal is said in the row; a tick on the button would say it rang.
          status={blocked ? "idle" : placing.status}
          retryable={placing.retryable}
          pendingLabel={say("Calling…")}
          successLabel={say("Calling")}
          disabled={!dial.allowed}
          title={dial.reason ?? undefined}
          aria-label={label ? `${label}: ${who}` : say("Call again: {who}", { who })}
          onClick={() => placing.run(callId)}
        >
          {icon}
          {label ?? say("Call again")}
        </ActionButton>
  );
  return {
    call,
    buttons: (
      <>
        {call}
        <ActionButton
          variant="text"
          status={marking.status}
          retryable={marking.retryable}
          successLabel={say("Done")}
          disabled={!mark.allowed || placing.status === "pending"}
          title={mark.reason ?? undefined}
          aria-label={say("No need to call: {who}", { who })}
          onClick={() => marking.run({ callId, state: "resolved" })}
        >
          {say("No need")}
        </ActionButton>
      </>
    ),
    answer: blocked ? (
      <span role="status" className="mt-1 block text-ink">
        {sayGiven(blocked.blocked_reason)}
        {fix ? (
          <span className="mt-2 flex">
            <Link href={fix.href} className={SECONDARY_BUTTON_SM}>
              {fix.label}
            </Link>
          </span>
        ) : null}
      </span>
    ) : place.error ? (
      <span className="mt-2 block">
        <ProblemNotice error={place.error} />
      </span>
    ) : null,
  };
}
