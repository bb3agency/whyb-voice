"use client";

import Link from "next/link";
import { useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { ProblemNotice, SECONDARY_BUTTON_SM, ToggleSwitch } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import { useChangeSituation, type OtherFollowUp, type Situation } from "@/lib/api/followUpPeople";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { whatsappConnectPath } from "@/lib/api/whatsapp";
import { listWords } from "@/lib/dayWords";

import { situationName } from "./situationCopy";

/**
 * The switch of one situation. Off is asked about first, because it ends everybody's way through it. A
 * refusal puts the switch back (`ToggleSwitch`) and says why under the card: `said`.
 */
export function useSituationSwitch(
  situation: Situation,
  {
    allowed,
    waits,
    others,
  }: {
    allowed: boolean;
    /** It lacks something, which the card says: it can be switched off and not on. */
    waits: boolean;
    others: readonly OtherFollowUp[];
  },
) {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const change = useChangeSituation(session, situation.key);
  const [asking, setAsking] = useState(false);
  const feedback = useActionFeedback(change, { errorDisplay: "inline" });
  const name = situationName(situation.key, own);
  const bookings = situation.managed_in === "appointments";
  // Switching one of these two off switches off every other that starts the same way (`situations._turn_off`).
  const alsoOff =
    situation.key === "new" || situation.key === "missed"
      ? others.filter((other) => other.situation === situation.key && (other.status === "live" || other.status === "paused") && other.starter !== "campaign_whatsapp")
      : [];
  const refusal = change.error instanceof ApiProblem ? change.error.code : null;
  const way =
    refusal === "whatsapp_not_connected"
      ? { label: "Open WhatsApp", path: whatsappConnectPath(session.orgSlug) }
      : refusal === "situation_needs_message"
        ? { label: "Add a message", path: `/c/${session.orgSlug}/follow-ups/${situation.key}` }
        : null;

  return {
    toggle: (
      <ToggleSwitch
        label={<span className="sr-only">{name}</span>}
        checked={situation.on}
        disabled={!allowed || (waits && !situation.on)}
        status={asking ? "idle" : feedback.status}
        onChange={(on) => {
          change.reset();
          if (on) change.mutate({ on: true });
          else setAsking(true);
        }}
      />
    ),
    said: !asking && change.error ? (
      <div className="mt-3 space-y-2">
        <ProblemNotice what={`${name} was not switched on.`} error={change.error} />
        {way ? (
          <Link href={href(way.path)} className={SECONDARY_BUTTON_SM}>
            {way.label}
          </Link>
        ) : null}
      </div>
    ) : null,
    dialog: asking ? (
      <ConfirmDialog
        title={`Switch off “${name}”?`}
        confirmLabel="Switch it off"
        pendingLabel="Switching off…"
        cancelLabel="Keep it on"
        status={feedback.status}
        error={change.error}
        onCancel={() => {
          change.reset();
          setAsking(false);
        }}
        onConfirm={() => change.mutate({ on: false }, { onSuccess: () => setAsking(false) })}
      >
        {bookings ? (
          <>
            <p>
              <strong className="font-semibold text-ink">
                {situation.key === "booked" ? `Nobody is confirmed or reminded of ${own.aBooking}.` : `Nobody hears from you after ${own.aBooking}.`}
              </strong>
            </p>
            <p>{`The ${own.bookings} themselves stay.`}</p>
            {situation.key === "booked" && situation.steps.some((step) => step.when === "now") ? (
              <p>Switched on again, it reminds. The message at once is turned on with the bookings.</p>
            ) : null}
          </>
        ) : (
          <>
            <p>
              <strong className="font-semibold text-ink">It stops for everyone in it now.</strong>
            </p>
            {situation.key === "new" ? <p>{`New ${own.people} are still saved, but this no longer calls them.`}</p> : <p>Nobody new starts it.</p>}
            {alsoOff.length > 0 ? <p>{`This also switches off ${listWords(alsoOff.map((other) => `“${other.name}”`))}.`}</p> : null}
          </>
        )}
      </ConfirmDialog>
    ) : null,
  };
}
