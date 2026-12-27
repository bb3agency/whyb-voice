"use client";

import Link from "next/link";

import { TEXT_ACTION } from "@/components/console/section";
import { NoticeBox, SECONDARY_BUTTON, formatISTDay } from "@/components/ui";
import type { CampaignNumber } from "@/lib/api/campaigns";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { say, sayCount } from "@/lib/words/say";

/** The page the button opens is closed to staff, so they are told who can act instead. */
export const ASK_OWNER = () => say("Ask the account owner to add credit.");

export function useCanAddCredit(): boolean {
  return useWriteAccess(useClientRealm().session, "org:manage", say("add credit")).allowed;
}

/**
 * A HELD NUMBER (D-860): the account's credit has been below zero for too long, so calls to
 * a number it rents have stopped and it will be given up on a date unless the owner tops up.
 *
 * The date is the headline because it is the one fact the owner can act against; topping up
 * is the whole fix, so it is the only action. A closed account cannot sign in, so the top-up
 * is the only way back this screen can offer. `release_at` is null for the moment between a
 * hold starting and its date being worked out, and the sentence then says so rather than
 * printing a placeholder date.
 */
export function HeldNumberNotice({
  numbers,
  topUpHref,
}: {
  numbers: CampaignNumber[];
  topUpHref: string;
}) {
  const canAddCredit = useCanAddCredit();
  const held = numbers.filter((number) => number.held);
  if (held.length === 0) return null;
  const days = held
    .map((number) => number.release_at)
    .filter((at): at is string => typeof at === "string")
    .sort();
  const first = formatISTDay(days[0]);
  const plural = held.length > 1;
  const when = first
    ? plural
      ? say("The first is released on {first}.", { first })
      : say("Released on {first}.", { first })
    : say("Released soon.");
  return (
    <NoticeBox
      tone="stop"
      role="alert"
      title={sayCount(held.length, "Calls stopped. Add credit to keep your number.", "Calls stopped. Add credit to keep your numbers.")}
      action={
        canAddCredit ? (
          <Link href={topUpHref} className={TEXT_ACTION}>
            {say("Add credit")}
          </Link>
        ) : undefined
      }
    >
      <p>{when}</p>
      <p>{sayCount(held.length, "Nobody answers it, and no rent is charged.", "Nobody answers them, and no rent is charged.")}</p>
      {canAddCredit ? null : <p>{ASK_OWNER()}</p>}
      {/* Kept on screen, not behind a tap: a released number is lost for good. */}
      <p>{sayCount(held.length, "Once released, we cannot get it back.", "Once released, we cannot get them back.")}</p>
    </NoticeBox>
  );
}

/** The same notice for one number, on its own card. */
export function HeldNumberLine({ number, topUpHref }: { number: CampaignNumber; topUpHref: string }) {
  const canAddCredit = useCanAddCredit();
  if (!number.held) return null;
  const day = formatISTDay(number.release_at);
  return (
    <NoticeBox
      tone="stop"
      role="status"
      title={say("Calls stopped. Add credit to keep this number.")}
      action={
        canAddCredit ? (
          <Link href={topUpHref} className={SECONDARY_BUTTON}>
            {say("Add credit")}
          </Link>
        ) : undefined
      }
    >
      <p>{day ? say("You lose it on {day}.", { day }) : say("You lose it soon.")}</p>
      {canAddCredit ? null : <p>{ASK_OWNER()}</p>}
    </NoticeBox>
  );
}
