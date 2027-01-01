"use client";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { LightBand, LightTile } from "@/components/console/lightCards";
import { ProblemNotice } from "@/components/ui";
import { useTurnOnSituations } from "@/lib/api/followUpPeople";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientSession } from "@/lib/api/session";
import { listWords } from "@/lib/dayWords";

import { NewFollowUpButton } from "./Starters";
import { situationName } from "./situationCopy";
import type { SituationCard } from "./useSituationCards";

/** How many the one button switches on at a time. */
const AT_ONCE = 2;

/** Nobody is in a Follow-up yet: what this is for, and one button for what can run now. */
export function FirstDay({
  cards,
  canChange,
  canChangeBookings,
  onTrial,
}: {
  cards: readonly SituationCard[];
  canChange: boolean;
  canChangeBookings: boolean;
  onTrial: boolean;
}) {
  const own = useOwnWords();
  const turnOn = useTurnOnSituations(useClientSession());
  const feedback = useActionFeedback(turnOn, { errorDisplay: "inline", successToast: "Switched on" });
  const named = (list: readonly SituationCard[]) => listWords(list.map((card) => `“${situationName(card.situation.key, own)}”`));
  const mine = cards.filter((card) => (card.situation.managed_in === "appointments" ? canChangeBookings : canChange));
  // On a free trial nothing of this goes out yet, so nothing is offered as if it did.
  const next = onTrial ? [] : mine.filter((card) => card.ready).slice(0, AT_ONCE);
  const on = cards.filter((card) => card.situation.state === "on");
  return (
    <LightBand light="evening">
      <LightTile className="sm:px-6! sm:py-5!">
        <h2 className="text-title font-semibold text-ink">Nobody is forgotten</h2>
        <p className="mt-1 max-w-[65ch] text-body text-ink-muted">
          People ask, then get busy. Your agent comes back to each one at the right time, and stops when it is done.
        </p>
        {on.length > 0 ? <p className="mt-2 text-body text-ink">{`On now: ${named(on)}. Nobody is in a Follow-up yet.`}</p> : null}
        {canChange ? (
          <div className="mt-4 flex flex-wrap gap-2 max-sm:[&>button]:w-full">
            {next.length > 0 ? (
              <ActionButton
                status={feedback.status}
                retryable={feedback.retryable}
                pendingLabel="Switching on…"
                successLabel="On"
                onClick={() => feedback.run(next.map((card) => card.situation.key))}
              >
                {next.length === 1 ? "Turn on the next one" : "Turn on the next two"}
              </ActionButton>
            ) : null}
            <NewFollowUpButton quiet={next.length > 0} />
          </div>
        ) : null}
        {next.length > 0 && canChange ? (
          <p className="mt-3 text-body text-ink-muted">{`The next ${next.length === 1 ? "one" : "two"}: ${named(next)}.`}</p>
        ) : null}
        {turnOn.error ? (
          <div className="mt-3">
            <ProblemNotice what="Not all of it was switched on." error={turnOn.error} />
          </div>
        ) : null}
      </LightTile>
    </LightBand>
  );
}
