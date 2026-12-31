"use client";

import { Phone } from "lucide-react";

import { TEXT_ACTION } from "./console/section";

import { say } from "@/lib/words/say";

/**
 * Ring somebody from the phone in the owner's own hand. "Call now" sends the agent; when the next
 * step says "Ring Suresh now", this is how. Only where a finger is the pointer: a computer has no
 * phone to ring from.
 *
 * A press and not a `tel:` link: a caller's number is never put in an `href` (hard rule 6).
 */
export function RingButton({ phone }: { phone: string }) {
  return (
    <button
      type="button"
      className={`${TEXT_ACTION} hidden items-center gap-1.5 touch:inline-flex`}
      aria-label={say("Ring from your own phone")}
      onClick={() => {
        window.location.href = `tel:${phone}`;
      }}
    >
      <Phone aria-hidden className="size-4" />
      {say("Ring yourself")}
    </button>
  );
}
