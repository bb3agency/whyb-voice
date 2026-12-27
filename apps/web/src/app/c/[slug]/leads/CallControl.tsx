"use client";

import Link from "next/link";
import { Phone, PhoneOutgoing } from "lucide-react";

import { ROW_MENU } from "@/components/console/listTools";
import { SECONDARY_BUTTON_SM } from "@/components/ui";
import { say, sayWith } from "@/lib/words/say";

/**
 * CALL THIS LEAD — opens Make a call with the lead and this screen's agent filled in.
 *
 * It used to dial from the row and keep the gate's answer beside it. One form now places
 * every one-off call (founder, 5 Nov 2026), so the refusal, the next allowed time and the
 * live status are said there, once, in the same words for every door.
 */
export function CallControl({ href, name, icon = false }: { href: string; /** Who it calls, for a screen reader: a list has one of these on every row. */ name?: string; /** In a one-line row, which has no room for the word. */ icon?: boolean }) {
  if (icon)
    return (
      <Link
        href={href}
        aria-label={name ? say("Call now: {name}", { name }) : say("Call now")}
        title={say("Call now")}
        className={`press relative z-raised inline-flex shrink-0 items-center justify-center text-ink shadow-(--button-shadow) hover:bg-ink/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${ROW_MENU}`}
      >
        <Phone aria-hidden className="size-4" />
      </Link>
    );
  return (
    <Link href={href} aria-label={name ? say("Call now: {name}", { name }) : say("Call now")} className={`${SECONDARY_BUTTON_SM} whitespace-nowrap`}>
      <PhoneOutgoing aria-hidden className="h-3.5 w-3.5 shrink-0" />
      {/* One word on a laptop, where the last call's sentence needs the room. */}
      <span>
        {sayWith("Call{now}", { now: <span className="max-[89.99rem]:hidden"> {say("now")}</span> })}
      </span>
    </Link>
  );
}
