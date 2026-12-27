"use client";

import Link from "next/link";

import { TEXT_ACTION } from "@/components/console/section";
import { NoticeBox, SECONDARY_BUTTON, formatISTDay } from "@/components/ui";
import type { CampaignNumber } from "@/lib/api/campaigns";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";

/** The page the button opens is closed to staff, so they are told who can act instead. */
export const ASK_OWNER = "Ask the account owner to add credit.";

export function useCanAddCredit(): boolean {
  return useWriteAccess(useClientRealm().session, "org:manage", "add credit").allowed;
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
  const when = first ? `${plural ? "The first is released" : "Released"} on ${first}.` : "Released soon.";
  return (
    <NoticeBox
      tone="stop"
      role="alert"
      title={`Calls stopped. Add credit to keep your ${plural ? "numbers" : "number"}.`}
      action={
        canAddCredit ? (
          <Link href={topUpHref} className={TEXT_ACTION}>
            Add credit
          </Link>
        ) : undefined
      }
    >
      <p>{when}</p>
      <p>Nobody answers {plural ? "them" : "it"}, and no rent is charged.</p>
      {canAddCredit ? null : <p>{ASK_OWNER}</p>}
      {/* Kept on screen, not behind a tap: a released number is lost for good. */}
      <p>Once released, we cannot get {plural ? "them" : "it"} back.</p>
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
      title="Calls stopped. Add credit to keep this number."
      action={
        canAddCredit ? (
          <Link href={topUpHref} className={SECONDARY_BUTTON}>
            Add credit
          </Link>
        ) : undefined
      }
    >
      <p>{day ? `You lose it on ${day}.` : "You lose it soon."}</p>
      {canAddCredit ? null : <p>{ASK_OWNER}</p>}
    </NoticeBox>
  );
}
