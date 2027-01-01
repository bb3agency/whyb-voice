"use client";

import { useAppointmentSettings } from "@/lib/api/appointments";
import { useSituations, type Situation, type SituationNeed, type SituationStep } from "@/lib/api/followUpPeople";
import { useFollowUpStarters, useFollowUps, type FollowUpSummaryOut } from "@/lib/api/followUps";
import { useLeadCalling } from "@/lib/api/leadCalling";
import { useClientSession } from "@/lib/api/session";

import { CARD_STARTER, bookingsWhenOn, starterSteps } from "./situationCopy";

/** A card with what it would do and would need if it were on, for one that is off. */
export interface SituationCard {
  situation: Situation;
  steps: SituationStep[];
  needs: readonly SituationNeed[];
  /** The Follow-up behind it, where it is one and the list of them has come. */
  followUp: FollowUpSummaryOut | undefined;
  /** Off, and everything it needs is known to be there. */
  ready: boolean;
}

/**
 * The cards to draw. The server says what a card that is ON lacks. Of one that is off it says what it
 * knows; the rest comes from where it would be made: the ready-made one, or the booking settings.
 */
export function useSituationCards() {
  const session = useClientSession();
  const read = useSituations(session);
  const list = useFollowUps(session);
  const starters = useFollowUpStarters(session);
  // Asked only for a card of bookings that is off: the server has said what one that is on does.
  const asks = read.data !== undefined && read.data.items.some((item) => item.managed_in === "appointments" && item.state === "off");
  const bookings = useAppointmentSettings(session, asks).data;
  // On a free trial only test calls go out, whatever is switched on.
  const trialNotice = useLeadCalling(session).data?.trial_notice ?? null;

  const cards = read.data?.items
    .filter((item) => item.state !== "not_offered")
    .map((situation): SituationCard => {
      const followUp = list.data?.items.find((item) => item.id === situation.follow_up?.id);
      const resting = situation.state === "off";
      const card = { situation, steps: situation.steps, needs: situation.needs, followUp };
      if (!resting) return { ...card, ready: false };
      if (situation.key === "booked" || situation.key === "after") {
        const on = bookings && bookingsWhenOn(situation.key, bookings);
        return { ...card, steps: on?.steps ?? situation.steps, needs: on?.needs ?? [], ready: on !== undefined && on.steps.length > 0 && on.needs.length === 0 };
      }
      const starter = starters.data?.items.find((item) => item.key === CARD_STARTER[situation.key]);
      const steps = situation.steps.length > 0 ? situation.steps : starterSteps(starter);
      if (situation.key === "deciding" || situation.follow_up) {
        // A draft is somebody's unfinished work: it is opened and published, not switched on unseen.
        const known = situation.follow_up === null || (followUp !== undefined && !followUp.has_unpublished_changes && followUp.status !== "draft");
        return { ...card, steps, ready: known && situation.needs.length === 0 };
      }
      const needs: SituationNeed[] = starter?.needs.includes("outbound_agent") ? ["outbound_agent"] : [];
      return { ...card, steps, needs, ready: starter !== undefined && needs.length === 0 };
    });
  return { read, cards, others: read.data?.others, list, starters, trialNotice };
}
