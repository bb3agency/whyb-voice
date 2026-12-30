"use client";

import Link from "next/link";
import { PhoneForwarded } from "lucide-react";

import { TEXT_ACTION } from "@/components/console/section";
import { ANY_LENGTH_LABEL, PRIMARY_BUTTON, ProblemNotice, RestrictionNote, SECONDARY_BUTTON_SM, Skeleton } from "@/components/ui";
import type { useCallbackEligibility, useWriteAccess } from "@/lib/api/hooks";
import { say, sayGiven } from "@/lib/words/say";

/** The eligibility rule for "a call back booked on this call is still to come". */
const ALREADY_BOOKED = "callback_already_booked";
/** The eligibility rule for "this call's outcome needs no call back". */
const NOT_NEEDED = "callback_not_needed";
/** The eligibility rule for "a test call": the owner rang themselves, so nothing is said. */
const TEST_CALL = "callback_test_call";

/** What a call back does for somebody a campaign's message was played to (D-1335). In English for every
 *  account until its Telugu is given. */
export const HEARS_IT_AGAIN = "They hear this campaign's message again. No agent talks to them.";

/**
 * THE ONE THING THIS SCREEN OFFERS TO DO, and why it cannot when it cannot.
 *
 * "Call back" opens Make a call, the one form for one call (founder, 5 Nov 2026), with
 * this call filled in: it places the follow-up through the same call-back door, and shows
 * the gate's answer and the live status there. What stays here is the eligibility verdict
 * and the write gate, so a call that cannot be followed up says why beside it.
 *
 * A refusal by eligibility is a SENTENCE, not a dead button. A refusal by permission keeps
 * the disabled control with the reason on screen (UX-DOCTRINE §4), because the action
 * exists and someone else in the account can take it.
 */
export function CallBackAction({
  fix,
  eligibility,
  callHref,
  write,
  leadHref,
  leadLabel,
  bookedShown = false,
  verdictSaysDone = false,
  buttonAbove = false,
  spoke = true,
}: {
  /** Where the reason it cannot be called back is cleared, when a screen clears it. */
  fix?: { href: string; label: string };
  eligibility: ReturnType<typeof useCallbackEligibility>;
  /** Make a call, pre-filled with this call. */
  callHref: string;
  write: ReturnType<typeof useWriteAccess>;
  leadHref: string | null;
  leadLabel: string;
  /** The call's booked call back is on screen beside this action. */
  bookedShown?: boolean;
  /** The verdict above already says nothing is left for the owner. */
  verdictSaysDone?: boolean;
  /** The button itself stands at the top of the page (`CallBackButton`); here is what it does. */
  buttonAbove?: boolean;
  /** Somebody spoke, so there is a conversation for the next call to pick up. */
  spoke?: boolean;
}) {
  const lead = leadHref ? (
    <Link href={leadHref} className={`${TEXT_ACTION} ${ANY_LENGTH_LABEL}`}>
      {leadLabel}
    </Link>
  ) : null;

  if (eligibility.isLoading) {
    return (
      <div className="max-w-xs">
        <Skeleton rows={1} label={say("Checking whether this call can be called back")} />
      </div>
    );
  }
  if (eligibility.error != null) {
    return (
      <div className="space-y-3">
        <ProblemNotice
          what={say("We cannot tell yet if they can be called back.")}
          error={eligibility.error}
          onRetry={() => void eligibility.refetch()}
        />
        {lead}
      </div>
    );
  }
  if (!eligibility.data) return lead;

  if (!eligibility.data.eligible) {
    // The booked call back is already its own line above, with its time; the refusal saying
    // the same thing again in other words read as a second booking.
    // Likewise "no call-back is due" under a verdict that already says nothing more was
    // asked of the owner.
    const repeats =
      (bookedShown && eligibility.data.rule === ALREADY_BOOKED) ||
      (verdictSaysDone && eligibility.data.rule === NOT_NEEDED) ||
      eligibility.data.rule === TEST_CALL;
    return (
      <div className="space-y-3">
        {eligibility.data.reason && !repeats && (
          // The icon ties the sentence to calling back: alone, the calling-hours rule read
          // as something that happened on this call (4 Nov 2026 call review).
          <p className="flex items-start gap-2 text-body text-ink-muted [text-wrap:pretty]">
            <PhoneForwarded aria-hidden className="mt-1 h-4 w-4 shrink-0" />
            {sayGiven(eligibility.data.reason)}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 empty:hidden">
          {fix && !repeats && (
            <Link href={fix.href} className={SECONDARY_BUTTON_SM}>
              {fix.label}
            </Link>
          )}
          {lead}
        </div>
      </div>
    );
  }

  const picksUp = !write.allowed ? (
    // Beside the button, wherever that stands.
    buttonAbove ? null : <RestrictionNote reason={write.reason} />
  ) : eligibility.data.plays_message ? (
    <p className="text-meta text-ink-muted">{HEARS_IT_AGAIN}</p>
  ) : spoke ? (
    <p className="text-meta text-ink-muted">{say("Call back and your agent picks up where this call stopped.")}</p>
  ) : null;

  if (buttonAbove) {
    if (!picksUp && !lead) return null;
    return (
      <div className="space-y-2">
        {picksUp}
        {lead}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <CallBackButton callHref={callHref} write={write} />
        {lead}
      </div>
      {picksUp}
    </div>
  );
}

/** The one filled button: Make a call, with this call filled in; held, with its reason, for a role that may not. */
export function CallBackButton({ callHref, write }: { callHref: string; write: ReturnType<typeof useWriteAccess> }) {
  return write.allowed ? (
    <Link href={callHref} className={PRIMARY_BUTTON}>
      <PhoneForwarded aria-hidden className="h-4 w-4" />
      {say("Call back")}
    </Link>
  ) : (
    <button type="button" disabled title={write.reason ?? undefined} className={PRIMARY_BUTTON}>
      <PhoneForwarded aria-hidden className="h-4 w-4" />
      {say("Call back")}
    </button>
  );
}
